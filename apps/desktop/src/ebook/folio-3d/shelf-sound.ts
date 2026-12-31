import type { BookshelfCabinetMaterial } from './spine-palette';

const SHELF_SOUND_STORAGE_KEY = 'seamind:ebook:shelf3d-sound:v1';

const SAMPLE_URLS = {
  lift: new URL('./paper-lift.wav', import.meta.url).href,
  rub: new URL('./paper-turn.wav', import.meta.url).href,
  land: new URL('./paper-land.wav', import.meta.url).href,
} as const;

type SampleKey = keyof typeof SAMPLE_URLS;

export type ShelfBookSurface = 'standing' | 'stacked' | 'showcase';

export interface ShelfSoundPrefs {
  enabled: boolean;
  volume: number;
}

export interface ShelfGlideAcousticParams {
  /** Normalized sweep intensity in [0, 1]; higher during brisk spine riffles */
  velocity: number;
  /** Playback rate multiplier derived from physical book thickness & surface */
  pitchRate: number;
  /** Friction envelope duration in seconds */
  durationSec: number;
  /** Bandpass center frequency in Hz for cloth/buckram graze */
  frictionHz: number;
  /** Resonant body frequency in Hz matched to cabinet wood / steel material */
  bodyHz: number;
  /** Master gain multiplier for this voice */
  voiceGain: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function normalizeShelfSoundPrefs(raw: unknown): ShelfSoundPrefs {
  if (raw && typeof raw === 'object') {
    const rec = raw as { enabled?: unknown; volume?: unknown };
    const enabled = typeof rec.enabled === 'boolean' ? rec.enabled : true;
    const volume =
      typeof rec.volume === 'number' ? clamp(rec.volume, 0, 1) : 0.62;
    return { enabled, volume };
  }
  return { enabled: true, volume: 0.62 };
}

export function readShelfSoundPrefs(): ShelfSoundPrefs {
  try {
    const raw = localStorage.getItem(SHELF_SOUND_STORAGE_KEY);
    if (!raw) return { enabled: true, volume: 0.62 };
    return normalizeShelfSoundPrefs(JSON.parse(raw));
  } catch {
    return { enabled: true, volume: 0.62 };
  }
}

export function saveShelfSoundPrefs(prefs: ShelfSoundPrefs): void {
  try {
    localStorage.setItem(
      SHELF_SOUND_STORAGE_KEY,
      JSON.stringify(normalizeShelfSoundPrefs(prefs)),
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Computes physically grounded foley parameters for gliding across a book on the 3D shelf:
 * - Thicker books resonate deeper; slim volumes sound crisper
 * - Rapid cursor sweeps shorten the decay into an organic spine-riffle cadence
 * - Cabinet materials subtly color the shelf wood/metal resonance
 */
export function computeShelfGlideAcousticParams(input: {
  thicknessPx: number;
  surface: ShelfBookSurface;
  material: BookshelfCabinetMaterial;
  intervalMs: number;
  sequenceStep: number;
}): ShelfGlideAcousticParams {
  const safeThick = clamp(input.thicknessPx || 40, 26, 60);
  // Normalize thickness [26..60] -> [0..1] (0 = slim/higher pitch, 1 = heavy/deeper)
  const weightNorm = (safeThick - 26) / 34;

  // Shorter interval between book hovers => faster riffle across spines
  const clampedInterval = clamp(input.intervalMs, 55, 650);
  const velocity = clamp(1 - (clampedInterval - 55) / 420, 0, 1);

  // Subtle deterministic micro-variation so adjacent books never sound robotic
  const jitter = ((input.sequenceStep % 7) - 3) * 0.016;

  const surfacePitch =
    input.surface === 'stacked'
      ? 0.86
      : input.surface === 'showcase'
        ? 1.07
        : 1;
  const pitchRate = clamp(
    (1.13 - weightNorm * 0.27) * surfacePitch * (1 + jitter + velocity * 0.07),
    0.72,
    1.34,
  );

  const materialBodyBase: Record<BookshelfCabinetMaterial, number> = {
    walnut: 205,
    oak: 245,
    bauhaus: 330,
    midnight: 175,
  };
  const bodyHz = Math.round(
    materialBodyBase[input.material] * (1.12 - weightNorm * 0.24),
  );

  const surfaceFrictionScale =
    input.surface === 'stacked'
      ? 0.82
      : input.surface === 'showcase'
        ? 1.18
        : 1;
  const frictionHz = Math.round(
    (820 + velocity * 420 - weightNorm * 160) * surfaceFrictionScale,
  );

  // Deliberate hover = richer 125ms cloth pull; brisk sweep = crisp 68ms spine tick-brush
  const durationSec = clamp(0.13 - velocity * 0.058, 0.064, 0.145);

  const surfaceGain =
    input.surface === 'stacked'
      ? 0.82
      : input.surface === 'showcase'
        ? 0.72
        : 1;
  // Soften rapid sweeps slightly so continuous gliding across 10 books stays lush, never loud
  const voiceGain = clamp(surfaceGain * (0.96 - velocity * 0.18), 0.45, 1.05);

  return {
    velocity,
    pitchRate,
    durationSec,
    frictionHz,
    bodyHz,
    voiceGain,
  };
}

/**
 * Polyphonic Web Audio physical foley engine for the 3D Bookshelf.
 * Blends real paper/cloth WAV samples with lightweight procedural cloth friction
 * & cabinet-wood impulse synthesis. Zero per-hover buffer allocations.
 */
export class BookshelfSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private sampleBuffers = new Map<SampleKey, AudioBuffer>();
  private loadingSamples = false;

  private enabled = true;
  private volume = 0.62;
  private lastGlideAt = -Infinity;
  private lastBookKey: string | null = null;
  private sequenceStep = 0;

  configure(prefs: ShelfSoundPrefs) {
    const clean = normalizeShelfSoundPrefs(prefs);
    this.enabled = clean.enabled;
    this.volume = clean.volume;
    if (this.masterGain && this.ctx) {
      const target = this.enabled ? this.volume : 0;
      try {
        this.masterGain.gain.setTargetAtTime(
          target,
          this.ctx.currentTime,
          0.015,
        );
      } catch {
        this.masterGain.gain.value = target;
      }
    }
  }

  /**
   * Call from any user gesture (pointerdown / keydown) to unlock Web Audio smoothly.
   */
  unlock() {
    if (!this.enabled || this.volume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.enabled ? this.volume : 0;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.buildTactileNoiseBuffer(ctx);
      void this.preloadSamples(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  /**
   * Builds a single 1.4s pink-brown hybrid noise buffer once per engine lifecycle,
   * modeling fibrous linen bookcloth & paper grain friction.
   */
  private buildTactileNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.4);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let prev = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      const pink = b0 + b1 + b2 + white * 0.14;
      // Gentle one-pole smoothing removes harsh digital hiss
      prev = prev * 0.32 + pink * 0.68;
      data[i] = clamp(prev * 1.45, -1, 1);
    }
    return buffer;
  }

  private async preloadSamples(ctx: AudioContext): Promise<void> {
    if (this.loadingSamples || typeof fetch === 'undefined') return;
    this.loadingSamples = true;
    const entries = Object.entries(SAMPLE_URLS) as [SampleKey, string][];
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const resp = await fetch(url);
          if (!resp.ok) return;
          const bytes = await resp.arrayBuffer();
          const decoded = await ctx.decodeAudioData(bytes.slice(0));
          this.sampleBuffers.set(key, decoded);
        } catch {
          // Procedural foley still works seamlessly if WAV decoding is unavailable
        }
      }),
    );
  }

  private readyContext(): AudioContext | null {
    if (!this.enabled || this.volume <= 0.001) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      return null;
    }
    return ctx;
  }

  /**
   * Plays a tactile cloth-and-wood sliding sound when gliding across a book
   * or pulling a book out of the shelf to inspect its cover.
   */
  playGlide(options: {
    bookKey: string;
    thicknessPx: number;
    surface: ShelfBookSurface;
    material: BookshelfCabinetMaterial;
    force?: boolean;
  }) {
    const nowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const intervalMs = nowMs - this.lastGlideAt;

    if (!options.force) {
      // Avoid double-firing on the exact same book within a short dwell
      if (options.bookKey === this.lastBookKey && intervalMs < 180) return;
      // Smooth minimum cadence (56ms) so rapid cursor sweeps ripple cleanly
      if (intervalMs < 56) return;
    }

    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;

    this.lastGlideAt = nowMs;
    this.lastBookKey = options.bookKey;
    this.sequenceStep += 1;

    const params = computeShelfGlideAcousticParams({
      thicknessPx: options.thicknessPx,
      surface: options.surface,
      material: options.material,
      intervalMs: options.force ? 380 : intervalMs,
      sequenceStep: this.sequenceStep,
    });

    const t0 = ctx.currentTime;

    // Layer 1: Fibrous cloth-on-cloth sliding whisper (bandpass-filtered noise)
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const maxOffset = Math.max(0.05, this.noiseBuffer.duration - 0.25);
      const offset = (this.sequenceStep * 0.23) % maxOffset;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(params.frictionHz * 0.84, t0);
      bp.frequency.exponentialRampToValueAtTime(
        params.frictionHz * 1.24,
        t0 + params.durationSec * 0.65,
      );
      bp.Q.value = 1.65;

      const hiCut = ctx.createBiquadFilter();
      hiCut.type = 'lowpass';
      hiCut.frequency.value = options.material === 'bauhaus' ? 3200 : 2350;

      const env = ctx.createGain();
      const peak = 0.24 * params.voiceGain;
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0008, t0 + params.durationSec);

      src.connect(bp);
      bp.connect(hiCut);
      hiCut.connect(env);
      env.connect(this.masterGain);
      src.start(t0, offset, params.durationSec + 0.03);
      src.stop(t0 + params.durationSec + 0.04);
    }

    // Layer 2: Soft damped wood/spine body knock (gives physical hardcover mass)
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(params.bodyHz * 1.18, t0);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(70, params.bodyHz * 0.62),
      t0 + 0.044,
    );

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.value = params.bodyHz * 2.2;

    const bodyEnv = ctx.createGain();
    const bodyPeak =
      (options.surface === 'showcase' ? 0.055 : 0.095) * params.voiceGain;
    bodyEnv.gain.setValueAtTime(0.0001, t0);
    bodyEnv.gain.linearRampToValueAtTime(bodyPeak, t0 + 0.004);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.048);

    osc.connect(bodyFilter);
    bodyFilter.connect(bodyEnv);
    bodyEnv.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + 0.055);

    // Layer 3: Subtle recorded paper-grain brush (blends acoustic realism on deliberate pulls)
    const sampleKey: SampleKey = params.velocity > 0.55 ? 'rub' : 'lift';
    const sample = this.sampleBuffers.get(sampleKey);
    if (sample) {
      const sSrc = ctx.createBufferSource();
      sSrc.buffer = sample;
      sSrc.playbackRate.value =
        params.pitchRate * (sampleKey === 'lift' ? 0.92 : 1.08);

      const sFilter = ctx.createBiquadFilter();
      sFilter.type = 'lowpass';
      sFilter.frequency.value = 2600;

      const sEnv = ctx.createGain();
      const sGain = (params.velocity > 0.55 ? 0.14 : 0.2) * params.voiceGain;
      const playLen = Math.min(sample.duration, params.durationSec + 0.055);
      sEnv.gain.setValueAtTime(0.0001, t0);
      sEnv.gain.linearRampToValueAtTime(sGain, t0 + 0.015);
      sEnv.gain.exponentialRampToValueAtTime(0.0008, t0 + playLen);

      sSrc.connect(sFilter);
      sFilter.connect(sEnv);
      sEnv.connect(this.masterGain);
      sSrc.start(t0, 0, playLen + 0.02);
      sSrc.stop(t0 + playLen + 0.03);
    }
  }

  /**
   * Warm hardcover pull + soft page lift when clicking a book to open it.
   */
  playOpen(material: BookshelfCabinetMaterial) {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const t0 = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const baseHz = material === 'bauhaus' ? 185 : 142;
    osc.frequency.setValueAtTime(baseHz, t0);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.54, t0 + 0.075);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.14, t0 + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0006, t0 + 0.085);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + 0.09);

    const lift = this.sampleBuffers.get('lift');
    if (lift) {
      const src = ctx.createBufferSource();
      src.buffer = lift;
      src.playbackRate.value = 0.94;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32, t0);
      g.gain.exponentialRampToValueAtTime(
        0.001,
        t0 + Math.min(lift.duration, 0.22),
      );
      src.connect(g);
      g.connect(this.masterGain);
      src.start(t0);
    }
  }

  /**
   * Satisfying wooden shelf placement thud when dropping a book into another category tier.
   */
  playSetDown(material: BookshelfCabinetMaterial) {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const t0 = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const baseHz =
      material === 'bauhaus' ? 168 : material === 'oak' ? 138 : 118;
    osc.frequency.setValueAtTime(baseHz, t0);
    osc.frequency.exponentialRampToValueAtTime(58, t0 + 0.095);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.24, t0 + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.11);

    osc.connect(lp);
    lp.connect(env);
    env.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + 0.12);

    const land = this.sampleBuffers.get('land');
    if (land) {
      const src = ctx.createBufferSource();
      src.buffer = land;
      src.playbackRate.value = 0.88;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28, t0);
      g.gain.exponentialRampToValueAtTime(
        0.001,
        t0 + Math.min(land.duration, 0.24),
      );
      src.connect(g);
      g.connect(this.masterGain);
      src.start(t0);
    }
  }

  resetLastBook() {
    this.lastBookKey = null;
  }

  dispose() {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.noiseBuffer = null;
    this.sampleBuffers.clear();
  }
}
