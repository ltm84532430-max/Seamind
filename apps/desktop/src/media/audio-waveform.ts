export const MINI_WAVEFORM_BAR_COUNT = 44;

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a deterministic, natural-looking normalized acoustic amplitude
 * envelope (0.16..1.0) seeded by track identity so every video or podcast
 * episode presents a distinct waveform silhouette.
 */
export function buildTrackWaveform(
  seed: string,
  barCount = MINI_WAVEFORM_BAR_COUNT,
): number[] {
  const count = Math.max(4, Math.floor(barCount));
  const rng = createRng(hashString(seed || 'seamind-media'));
  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;
  const phaseC = rng() * Math.PI * 2;
  const freqA = 2.1 + rng() * 1.6;
  const freqB = 5.4 + rng() * 3.1;
  const freqC = 9.5 + rng() * 4.5;

  const raw: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    // Gentle intro/outro taper like real speech or musical tracks.
    const edgeEnvelope = Math.pow(Math.sin(t * Math.PI), 0.32);
    const phrase =
      0.55 +
      0.24 * Math.sin(t * Math.PI * freqA + phaseA) +
      0.16 * Math.sin(t * Math.PI * freqB + phaseB) +
      0.1 * Math.cos(t * Math.PI * freqC + phaseC);
    const transient = 0.62 + rng() * 0.58;
    const breathDip = rng() < 0.14 ? 0.42 + rng() * 0.25 : 1;
    raw.push(Math.max(0.08, edgeEnvelope * phrase * transient * breathDip));
  }

  const peak = Math.max(...raw, 0.001);
  return raw.map((value) => {
    const normalized = value / peak;
    const curved = Math.pow(normalized, 0.85);
    return Number(Math.max(0.16, Math.min(1, curved)).toFixed(3));
  });
}

/**
 * Computes the live vertical scale (0.12..1.0) of a single waveform bar,
 * flattening gracefully when muted and breathing dynamically around the
 * playhead while playing.
 */
export function computeLiveBarScale(
  base: number,
  index: number,
  total: number,
  progressRatio: number,
  phase: number,
  isPlaying: boolean,
  isMuted: boolean,
): number {
  const safeBase = Math.max(0.14, Math.min(1, base));
  if (isMuted) {
    return Number(
      Math.max(0.12, Math.min(0.32, 0.12 + safeBase * 0.16)).toFixed(3),
    );
  }
  if (!isPlaying) {
    return Number(Math.max(0.16, Math.min(0.95, safeBase * 0.88)).toFixed(3));
  }

  const pos = total <= 1 ? 0.5 : index / (total - 1);
  const clampedProgress = Math.max(0, Math.min(1, progressRatio));
  const dist = Math.abs(pos - clampedProgress);
  const playheadFocus = Math.exp(-dist * dist * 26);

  const waveFast =
    0.55 * Math.sin(phase * 3.1 + index * 0.72) +
    0.45 * Math.cos(phase * 4.7 - index * 0.46);
  const waveAmbient = 0.07 * Math.sin(phase * 1.45 + index * 0.55);
  const pulse = waveAmbient + playheadFocus * 0.28 * waveFast;

  return Number(
    Math.max(0.16, Math.min(1, safeBase * (0.94 + pulse))).toFixed(3),
  );
}

export function resolveWaveformBarState(
  index: number,
  total: number,
  playedRatio: number,
  bufferedRatio: number,
  hoverRatio: number | null,
): 'played' | 'preview' | 'buffered' | 'idle' {
  const count = Math.max(1, total);
  const barPos = (index + 0.5) / count;
  const clampedPlayed = Math.max(0, Math.min(1, playedRatio));
  const clampedBuffered = Math.max(clampedPlayed, Math.min(1, bufferedRatio));

  if (barPos <= clampedPlayed) return 'played';
  if (hoverRatio !== null) {
    const clampedHover = Math.max(0, Math.min(1, hoverRatio));
    if (clampedHover > clampedPlayed && barPos <= clampedHover) {
      return 'preview';
    }
  }
  if (barPos <= clampedBuffered) return 'buffered';
  return 'idle';
}
