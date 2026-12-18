import { memo, useEffect, useRef } from 'react';
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import type { AsciiWorldRipple, GpuAsciiWorld } from './seamind-ascii-gpu';
import {
  ASCII_WORLD_LOOP_SECONDS,
  DEFAULT_DARK_WORLD_PALETTE,
  DEFAULT_LIGHT_WORLD_PALETTE,
  mixRgb,
  type AsciiScenePreset,
  type AsciiWorldPalette,
  type RgbColor,
} from './seamind-ascii-scene';
import { drawStaticAsciiWorld } from './seamind-ascii-static';
import {
  DEFAULT_DITHER_CONFIG,
  type DitherSceneConfig,
} from './seamind-dither-engine';
import { SeamindDitherWorld } from './SeamindDitherWorld';
import { isWorld, worlds } from './scenes/core/registry';
import { Scene3DWorld } from './scenes/core/Scene3DWorld';

export interface SeamindAsciiWorldProps {
  preset: AsciiScenePreset;
  active: boolean;
  ditherConfig?: DitherSceneConfig;
  className?: string;
}

function parseCssColor(raw: string, fallback: RgbColor): RgbColor {
  const value = raw.trim();
  if (!value) return fallback;
  if (value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
      };
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r, g, b };
      }
    }
  }
  const rgbMatch = value.match(
    /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/,
  );
  if (rgbMatch) {
    return {
      r: Math.round(Number(rgbMatch[1])),
      g: Math.round(Number(rgbMatch[2])),
      b: Math.round(Number(rgbMatch[3])),
    };
  }
  return fallback;
}

function readWorldPalette(el: HTMLElement): AsciiWorldPalette {
  const shell = el.closest<HTMLElement>('.app-shell[data-theme]');
  const theme = shell?.getAttribute('data-theme') ?? 'light';
  const isDark = theme === 'dark' || theme === 'navy' || theme === 'purple';
  const base = isDark
    ? DEFAULT_DARK_WORLD_PALETTE
    : DEFAULT_LIGHT_WORLD_PALETTE;
  const styles = window.getComputedStyle(shell ?? el);
  const workbench = el.closest('.ag-workbench');

  const ink = parseCssColor(
    styles.getPropertyValue('--ui-ink-primary'),
    base.ink,
  );
  const accent = parseCssColor(
    styles.getPropertyValue(
      isDark ? '--ui-accent-primary' : '--ui-accent-solid',
    ),
    base.accent,
  );
  const beamGlow = parseCssColor(
    styles.getPropertyValue(isDark ? '--ui-accent-ink' : '--ui-accent-solid') ||
      styles.getPropertyValue('--ui-accent-primary'),
    accent,
  );

  // Harmonize whale, ocean & lighthouse beam directly with the active Theme Studio palette
  return {
    ...base,
    background: parseCssColor(
      workbench ? window.getComputedStyle(workbench).backgroundColor : '',
      base.background,
    ),
    ink,
    accent,
    beamGlow,
    whaleBody: isDark
      ? mixRgb(base.whaleBody, accent, 0.28)
      : mixRgb(base.whaleBody, ink, 0.22),
    oceanFoam: mixRgb(base.oceanFoam, accent, 0.35),
  };
}

const TYPING_IDLE_MS = 380;
const RIPPLE_LIFETIME_MS = 2000;
const INTERACTIVE = [
  '.ag-composer-shell',
  '.ag-more-menu',
  '.ag-context-picker',
  '.t-agent-model-popover',
  '.ag-autocomplete',
  'button',
  'input',
  'textarea',
  'a',
  '[contenteditable]',
  '[role="button"]',
].join(', ');

export const SeamindAsciiWorld = memo(function SeamindAsciiWorld({
  preset,
  active,
  ditherConfig,
  className = '',
}: SeamindAsciiWorldProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const gpuRef = useRef<HTMLCanvasElement>(null);
  const fallbackRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = gpuRef.current;
    const fallback = fallbackRef.current;
    if (
      !active ||
      preset === 'minimal' ||
      preset === 'dither-etching' ||
      isWorld(preset) ||
      !host ||
      !canvas ||
      !fallback
    )
      return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stage = host.parentElement ?? host;
    canvas.style.display = 'none';
    fallback.style.display = 'none';
    let palette = readWorldPalette(host);
    let gpu: GpuAsciiWorld | null = null;
    let disposed = false;
    let loading = false;
    let failed = false;
    let contextLost = false;
    let visible = true;
    let raf = 0;
    let typingTimer = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let phaseMs = 1600;
    let previousTime: number | null = null;
    let nextDraw = 0;
    let dirty = true;
    let resizeNeeded = true;
    let reducedQuality = false;
    let sampleTime = 0;
    let sampleFrames = 0;
    const pointer = { x: 0, y: 0, strength: 0 };
    const target = { x: 0, y: 0, strength: 0 };
    const ripples: Array<{ x: number; y: number; at: number }> = [];

    const show = (kind: 'webgl' | 'static') => {
      if (host.dataset.asciiRenderer === kind) return;
      host.dataset.asciiRenderer = kind;
      canvas.style.display = kind === 'webgl' ? 'block' : 'none';
      fallback.style.display = kind === 'static' ? 'block' : 'none';
    };

    function stop() {
      if (raf) window.cancelAnimationFrame(raf);
      raf = 0;
      previousTime = null;
      nextDraw = 0;
      sampleTime = 0;
      sampleFrames = 0;
    }

    function schedule() {
      if (!disposed && !raf && !typingTimer && visible && !document.hidden) {
        raf = window.requestAnimationFrame(tick);
      }
    }

    function fallbackToStatic(error: unknown) {
      if (import.meta.env.DEV)
        console.warn('Agent ASCII switched to its static scene', error);
      failed = true;
      gpu?.dispose();
      gpu = null;
      dirty = true;
      schedule();
    }

    async function initialize() {
      loading = true;
      try {
        const { createGpuAsciiWorld } = await import('./seamind-ascii-gpu');
        if (
          !disposed &&
          !motion.matches &&
          !contextLost &&
          visible &&
          !document.hidden
        ) {
          gpu = createGpuAsciiWorld(canvas!, preset);
          resizeNeeded = true;
        }
      } catch (error) {
        if (!disposed) fallbackToStatic(error);
      } finally {
        loading = false;
        schedule();
      }
    }

    function tick(now: number) {
      raf = 0;
      if (!width || !height || !visible || document.hidden) return;
      if (failed || contextLost || motion.matches) {
        if (dirty) {
          drawStaticAsciiWorld(fallback!, preset, palette, width, height, dpr);
          show('static');
          delete host!.dataset.asciiQuality;
          dirty = false;
        }
        return;
      }
      if (!gpu) {
        if (!loading) void initialize();
        return;
      }

      if (previousTime !== null)
        phaseMs =
          (phaseMs + now - previousTime) % (ASCII_WORLD_LOOP_SECONDS * 1000);
      previousTime = now;
      const frameMs = 1000 / (reducedQuality ? 24 : 30);
      if (dirty || now >= nextDraw - 1.5) {
        try {
          if (resizeNeeded) {
            gpu.resize(width, height, dpr, reducedQuality);
            resizeNeeded = false;
          }
          pointer.x += (target.x - pointer.x) * 0.18;
          pointer.y += (target.y - pointer.y) * 0.18;
          pointer.strength += (target.strength - pointer.strength) * 0.15;
          while (ripples.length && now - ripples[0].at >= RIPPLE_LIFETIME_MS)
            ripples.shift();
          const waves: AsciiWorldRipple[] = ripples.map(({ x, y, at }) => ({
            x,
            y,
            age: (now - at) / 1000,
          }));
          gpu.render(phaseMs / 1000, palette, pointer, waves);
          show('webgl');
          host!.dataset.asciiQuality = reducedQuality ? 'reduced' : 'standard';
          nextDraw = (now - nextDraw >= frameMs ? now : nextDraw) + frameMs;
          dirty = false;
          if (!reducedQuality) {
            if (!sampleTime) sampleTime = now;
            else sampleFrames += 1;
            const elapsed = now - sampleTime;
            if (elapsed >= 2000) {
              if ((1000 * sampleFrames) / elapsed < 26) {
                reducedQuality = true;
                resizeNeeded = true;
              }
              sampleTime = now;
              sampleFrames = 0;
            }
          }
        } catch (error) {
          if (canvas!.getContext('webgl2')?.isContextLost()) {
            contextLost = true;
            stop();
            dirty = true;
            schedule();
          } else {
            fallbackToStatic(error);
          }
          return;
        }
      }
      schedule();
    }

    const updateSize = () => {
      const rect = host.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      if (width === w && height === h && dpr === ratio) return;
      width = w;
      height = h;
      dpr = ratio;
      resizeNeeded = true;
      dirty = true;
      schedule();
    };
    const updatePalette = () => {
      palette = readWorldPalette(host);
      dirty = true;
      schedule();
    };
    const syncVisibility = () => {
      if (!visible || document.hidden) stop();
      else schedule();
    };
    const syncMotion = () => {
      stop();
      ripples.length = 0;
      pointer.strength = 0;
      target.strength = 0;
      dirty = true;
      schedule();
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      stop();
      dirty = true;
      schedule();
    };
    const onContextRestored = () => {
      contextLost = false;
      resizeNeeded = true;
      dirty = true;
      schedule();
    };
    const pointAt = (event: MouseEvent) => {
      const rect = host.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / rect.width,
        y: (event.clientY - rect.top) / rect.height,
      };
    };
    const isInteractive = (event: Event) =>
      event.target instanceof Element &&
      Boolean(event.target.closest(INTERACTIVE));
    const onPointerLeave = () => {
      target.strength = 0;
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!gpu || motion.matches || isInteractive(event) || !width || !height) {
        onPointerLeave();
        return;
      }
      const { x, y } = pointAt(event);
      if (!target.strength && pointer.strength < 0.01)
        Object.assign(pointer, { x, y });
      Object.assign(target, { x, y, strength: 0.34 });
    };
    const onClick = (event: MouseEvent) => {
      if (!gpu || motion.matches || isInteractive(event) || !width || !height)
        return;
      ripples.push({ ...pointAt(event), at: performance.now() });
      if (ripples.length > 4) ripples.shift();
    };
    const onInput = () => {
      stop();
      window.clearTimeout(typingTimer);
      typingTimer = window.setTimeout(() => {
        typingTimer = 0;
        schedule();
      }, TYPING_IDLE_MS);
    };

    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(host);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      syncVisibility();
    });
    intersection.observe(host);
    const theme = new MutationObserver(updatePalette);
    const shell = host.closest('.app-shell[data-theme]');
    if (shell) {
      theme.observe(shell, {
        attributes: true,
        attributeFilter: [
          'data-theme',
          'data-theme-preset',
          'data-theme-base',
          'data-theme-accent',
          'data-theme-pairing',
          'style',
        ],
      });
    }
    window.addEventListener('resize', updateSize);
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, updatePalette);
    document.addEventListener('visibilitychange', syncVisibility);
    motion.addEventListener('change', syncMotion);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    stage.addEventListener('pointerleave', onPointerLeave);
    stage.addEventListener('click', onClick);
    stage.addEventListener('input', onInput);
    updateSize();

    return () => {
      disposed = true;
      stop();
      window.clearTimeout(typingTimer);
      resizeObserver.disconnect();
      intersection.disconnect();
      theme.disconnect();
      window.removeEventListener('resize', updateSize);
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, updatePalette);
      document.removeEventListener('visibilitychange', syncVisibility);
      motion.removeEventListener('change', syncMotion);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerleave', onPointerLeave);
      stage.removeEventListener('click', onClick);
      stage.removeEventListener('input', onInput);
      gpu?.dispose();
      delete host.dataset.asciiRenderer;
      delete host.dataset.asciiQuality;
    };
  }, [preset, active]);

  if (preset === 'minimal') return null;
  if (isWorld(preset)) {
    return (
      <Scene3DWorld
        key={preset}
        world={worlds[preset]}
        active={active}
        config={ditherConfig ?? DEFAULT_DITHER_CONFIG}
        readPalette={readWorldPalette}
        className={className}
      />
    );
  }
  if (preset === 'dither-etching') {
    return (
      <SeamindDitherWorld
        active={active}
        config={ditherConfig ?? DEFAULT_DITHER_CONFIG}
        readPalette={readWorldPalette}
        className={className}
      />
    );
  }
  return (
    <div
      ref={hostRef}
      className={`ag-ascii-world-backdrop${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      {active && (
        <>
          <canvas
            key={preset}
            ref={gpuRef}
            className="ag-ascii-world-canvas"
            style={{ display: 'none' }}
          />
          <canvas
            ref={fallbackRef}
            className="ag-ascii-world-canvas"
            style={{ display: 'none' }}
          />
        </>
      )}
    </div>
  );
});
