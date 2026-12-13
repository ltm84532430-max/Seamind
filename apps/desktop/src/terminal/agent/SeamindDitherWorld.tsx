import { memo, useEffect, useRef } from 'react';
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import type { AsciiWorldPalette } from './seamind-ascii-scene';
import {
  loadDitherSource,
  type DecodedDitherSource,
} from './seamind-dither-assets';
import {
  applyLiveDitherMotion,
  paintBinaryMaskToRgba,
  resolveDitherPalette,
  runDitherAlgorithm,
  sampleInkField,
  type DitherSceneConfig,
} from './seamind-dither-engine';

export interface SeamindDitherWorldProps {
  active: boolean;
  config: DitherSceneConfig;
  readPalette: (el: HTMLElement) => AsciiWorldPalette;
  className?: string;
}

const INTERACTIVE_SELECTOR = [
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

const FRAME_INTERVAL_MS = 1000 / 15;
const RIPPLE_LIFETIME_MS = 1400;

export const SeamindDitherWorld = memo(function SeamindDitherWorld({
  active,
  config,
  readPalette,
  className = '',
}: SeamindDitherWorldProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readPaletteRef = useRef(readPalette);
  readPaletteRef.current = readPalette;

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!active || !host || !canvas) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stage = host.parentElement ?? host;
    let disposed = false;
    let source: DecodedDitherSource | null = null;
    let palette = readPaletteRef.current(host);
    let cssW = 0;
    let cssH = 0;
    let gridW = 0;
    let gridH = 0;
    let baseMask: Uint8Array | null = null;
    let frameMask: Uint8Array | null = null;
    let imageData: ImageData | null = null;
    let raf = 0;
    let lastDrawMs = 0;
    let startMs = performance.now();
    let dirtyBase = true;
    let dirtyPaint = true;
    let typingTimer = 0;

    const pointer = { u: 0.5, v: 0.5, strength: 0 };
    const targetPointer = { u: 0.5, v: 0.5, strength: 0 };
    const ripples: Array<{ u: number; v: number; at: number }> = [];

    const rebuildBaseMask = () => {
      if (!source || cssW <= 0 || cssH <= 0) return;
      const grain = config.grainSize;
      // Target crisp integer grid: cap longest axis to keep real-time shimmer ultra-light
      const maxAxis = grain === 1 ? 1024 : grain === 2 ? 640 : 440;
      const rawW = Math.max(64, Math.round(cssW / grain));
      const rawH = Math.max(48, Math.round(cssH / grain));
      const capScale = Math.min(1, maxAxis / Math.max(rawW, rawH));
      const nextW = Math.max(64, Math.round(rawW * capScale));
      const nextH = Math.max(48, Math.round(rawH * capScale));

      gridW = nextW;
      gridH = nextH;
      canvas.width = gridW;
      canvas.height = gridH;
      ctx.imageSmoothingEnabled = false;

      const inkField = sampleInkField(
        source.rgba,
        source.width,
        source.height,
        gridW,
        gridH,
        source.isPreDithered,
      );
      baseMask = runDitherAlgorithm(
        inkField,
        gridW,
        gridH,
        config.algorithm,
        source.isPreDithered,
      );
      frameMask = new Uint8Array(gridW * gridH);
      imageData = ctx.createImageData(gridW, gridH);
      dirtyBase = false;
      dirtyPaint = true;
    };

    const stopLoop = () => {
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const needsContinuousFrames = () => {
      if (document.hidden || typingTimer) return false;
      if (!motionQuery.matches && config.animated) return true;
      if (pointer.strength > 0.015 || targetPointer.strength > 0.015)
        return true;
      if (ripples.length > 0) return true;
      return false;
    };

    const schedule = () => {
      if (!disposed && !raf && !document.hidden) {
        raf = window.requestAnimationFrame(tick);
      }
    };

    const tick = (now: number) => {
      raf = 0;
      if (disposed || document.hidden) return;
      if (!source || cssW <= 0 || cssH <= 0) return;
      if (dirtyBase) rebuildBaseMask();
      if (!baseMask || !frameMask || !imageData) return;

      const elapsedSinceDraw = now - lastDrawMs;
      if (!dirtyPaint && elapsedSinceDraw < FRAME_INTERVAL_MS) {
        if (needsContinuousFrames()) schedule();
        return;
      }

      // Smooth pointer decay
      pointer.u += (targetPointer.u - pointer.u) * 0.32;
      pointer.v += (targetPointer.v - pointer.v) * 0.32;
      pointer.strength += (targetPointer.strength - pointer.strength) * 0.22;
      if (pointer.strength < 0.008 && targetPointer.strength === 0) {
        pointer.strength = 0;
      }

      // Advance & expire ripples
      const activeRipples: Array<{ u: number; v: number; age: number }> = [];
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const age = (now - ripples[i].at) / RIPPLE_LIFETIME_MS;
        if (age >= 1) {
          ripples.splice(i, 1);
        } else {
          activeRipples.push({ u: ripples[i].u, v: ripples[i].v, age });
        }
      }

      const allowAnim = !motionQuery.matches && config.animated;
      const timeSec = (now - startMs) * 0.001;
      applyLiveDitherMotion(
        baseMask,
        gridW,
        gridH,
        timeSec,
        allowAnim,
        pointer,
        activeRipples,
        frameMask,
      );

      const { paper, ink } = resolveDitherPalette(palette, config.colorMode);
      paintBinaryMaskToRgba(frameMask, paper, ink, imageData.data);
      ctx.putImageData(imageData, 0, 0);
      lastDrawMs = now;
      dirtyPaint = false;

      if (needsContinuousFrames()) {
        schedule();
      }
    };

    const syncSize = () => {
      const rect = host.getBoundingClientRect();
      const nextW = Math.max(0, Math.round(rect.width));
      const nextH = Math.max(0, Math.round(rect.height));
      if (nextW === cssW && nextH === cssH) return;
      cssW = nextW;
      cssH = nextH;
      dirtyBase = true;
      dirtyPaint = true;
      schedule();
    };

    const syncPalette = () => {
      palette = readPaletteRef.current(host);
      dirtyPaint = true;
      schedule();
    };

    const onPointerMove = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      targetPointer.u = (event.clientX - rect.left) / rect.width;
      targetPointer.v = (event.clientY - rect.top) / rect.height;
      targetPointer.strength = 1;
      schedule();
    };

    const onPointerLeave = () => {
      targetPointer.strength = 0;
      schedule();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const el = event.target as HTMLElement | null;
      if (el?.closest(INTERACTIVE_SELECTOR)) return;
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ripples.push({
        u: (event.clientX - rect.left) / rect.width,
        v: (event.clientY - rect.top) / rect.height,
        at: performance.now(),
      });
      if (ripples.length > 4) ripples.shift();
      schedule();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (!el?.closest('textarea, input, [contenteditable]')) return;
      if (typingTimer) window.clearTimeout(typingTimer);
      stopLoop();
      typingTimer = window.setTimeout(() => {
        typingTimer = 0;
        if (needsContinuousFrames()) schedule();
      }, 360);
    };

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startMs = performance.now();
        dirtyPaint = true;
        schedule();
      }
    };

    const ro = new ResizeObserver(syncSize);
    ro.observe(host);
    syncSize();

    const shell = host.closest<HTMLElement>('.app-shell[data-theme]');
    const themeObserver = new MutationObserver(syncPalette);
    if (shell) {
      themeObserver.observe(shell, {
        attributes: true,
        attributeFilter: ['data-theme', 'class', 'style'],
      });
    }
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, syncPalette);
    document.addEventListener('visibilitychange', onVisibility);
    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    stage.addEventListener('pointerleave', onPointerLeave);
    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('keydown', onKeyDown, true);

    void loadDitherSource(config.artwork, config.customImageDataUrl).then(
      (decoded) => {
        if (disposed) return;
        source = decoded;
        dirtyBase = true;
        dirtyPaint = true;
        schedule();
      },
    );

    return () => {
      disposed = true;
      stopLoop();
      if (typingTimer) window.clearTimeout(typingTimer);
      ro.disconnect();
      themeObserver.disconnect();
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, syncPalette);
      document.removeEventListener('visibilitychange', onVisibility);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerleave', onPointerLeave);
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('keydown', onKeyDown, true);
    };
  }, [
    active,
    config.algorithm,
    config.animated,
    config.artwork,
    config.colorMode,
    config.customImageDataUrl,
    config.grainSize,
  ]);

  if (!active) return null;

  return (
    <div
      ref={hostRef}
      className={`ag-ascii-world-backdrop ag-dither-world is-active${className ? ` ${className}` : ''}`}
      data-ascii-renderer="dither"
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className="ag-ascii-world-canvas ag-dither-world-canvas"
      />
    </div>
  );
});
