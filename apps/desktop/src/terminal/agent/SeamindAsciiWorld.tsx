import { memo, useEffect, useRef } from 'react';
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import {
  buildPrebakedBookOverlay,
  buildSceneFrameContext,
  DEFAULT_DARK_WORLD_PALETTE,
  DEFAULT_LIGHT_WORLD_PALETTE,
  mixRgb,
  sampleAsciiWorldCell,
  SCENE_LAYER_NONE,
  type AsciiScenePreset,
  type AsciiWorldPalette,
  type PrebakedBookOverlay,
  type RgbColor,
} from './seamind-ascii-scene';

export interface SeamindAsciiWorldProps {
  preset: AsciiScenePreset;
  active: boolean;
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
    ink,
    accent,
    beamGlow,
    whaleBody: isDark
      ? mixRgb(base.whaleBody, accent, 0.28)
      : mixRgb(base.whaleBody, ink, 0.22),
    oceanFoam: mixRgb(base.oceanFoam, accent, 0.35),
  };
}

function rgba(c: RgbColor, alpha: number): string {
  return `rgba(${c.r},${c.g},${c.b},${alpha.toFixed(3)})`;
}

export const SeamindAsciiWorld = memo(function SeamindAsciiWorld({
  preset,
  active,
  className = '',
}: SeamindAsciiWorldProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active || preset === 'minimal') return undefined;

    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let cellW = 6.1;
    let cellH = 7.9;
    let fontSize = 7.1;
    let cellAspect = cellW / cellH;
    const baseFrameMs = 35; // Smooth ~28fps oceanic motion
    const MAX_GRID_CELLS = 22_000; // Caps total cells on ultra-wide / 4K displays for guaranteed UI responsiveness

    // Quantized RGBA fillStyle cache eliminates ~20k string allocations per frame
    const rgbaCache = new Map<number, string>();
    const getCachedRgba = (
      c: RgbColor,
      alpha: number,
    ): { key: number; value: string } => {
      const rq = (c.r + 4) >> 3;
      const gq = (c.g + 4) >> 3;
      const bq = (c.b + 4) >> 3;
      const aq = Math.max(0, Math.min(20, Math.round(alpha * 20)));
      const key = (rq << 15) | (gq << 10) | (bq << 5) | aq;
      let value = rgbaCache.get(key);
      if (value === undefined) {
        value = `rgba(${Math.min(255, rq << 3)},${Math.min(255, gq << 3)},${Math.min(255, bq << 3)},${(aq / 20).toFixed(2)})`;
        if (rgbaCache.size > 2048) rgbaCache.clear();
        rgbaCache.set(key, value);
      }
      return { key, value };
    };

    let palette = readWorldPalette(host);
    let prebakedBook: PrebakedBookOverlay | null = null;
    let cssW = 0;
    let cssH = 0;
    let cols = 0;
    let rows = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let visible = true;
    let rafId = 0;
    let lastDrawMs = 0;
    let adaptiveFrameMs = baseFrameMs;
    let lastTypingMs = 0;
    let startTime = performance.now() - 1600;

    const pointer = {
      active: false,
      targetX: 0,
      targetY: 0,
      x: 0,
      y: 0,
      strength: 0,
    };
    const ripples: Array<{ x: number; y: number; bornAt: number }> = [];

    const reducedMotion =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const rebuildSize = () => {
      const rect = host.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 24) return;
      cssW = Math.round(rect.width);
      cssH = Math.round(rect.height);
      // High-resolution micro-ASCII grid (~1.9x finer detail) with automatic 4K cell-budget cap
      const pitchScale = Math.max(0.76, Math.min(1, cssW / 680));
      let nextW = 6.1 * pitchScale;
      let nextH = 7.9 * pitchScale;
      let nextFont = Math.max(5.6, 7.1 * pitchScale);
      const rawCells = (cssW / nextW) * (cssH / nextH);
      if (rawCells > MAX_GRID_CELLS) {
        const up = Math.sqrt(rawCells / MAX_GRID_CELLS);
        nextW *= up;
        nextH *= up;
        nextFont *= up;
      }
      cellW = nextW;
      cellH = nextH;
      fontSize = nextFont;
      cellAspect = cellW / cellH;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
      cols = Math.max(32, Math.floor(cssW / cellW));
      rows = Math.max(20, Math.floor(cssH / cellH));
      const aspect = (cols * cellAspect) / rows;
      prebakedBook = buildPrebakedBookOverlay(cols, rows, aspect, preset);
    };

    const drawFrame = (nowMs: number) => {
      if (cssW <= 0 || cssH <= 0 || cols <= 0 || rows <= 0) return;
      const frameStartMs = performance.now();
      const t = reducedMotion ? 1.4 : (nowMs - startTime) * 0.001;

      // Damped interactive cursor tracking
      pointer.x += (pointer.targetX - pointer.x) * 0.14;
      pointer.y += (pointer.targetY - pointer.y) * 0.14;
      const targetStrength = pointer.active ? 1 : 0;
      pointer.strength += (targetStrength - pointer.strength) * 0.1;

      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        if (nowMs - ripples[i].bornAt > 2000) ripples.splice(i, 1);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const aspect = (cols * cellAspect) / rows;
      const frameCtx = {
        ...buildSceneFrameContext(t, aspect, preset, palette),
        cols,
        rows,
        prebakedBook,
      };

      const gridOffsetX = (cssW - cols * cellW) * 0.5;
      const gridOffsetY = (cssH - rows * cellH) * 0.5;
      const gridPixelW = cols * cellW;
      const gridPixelH = rows * cellH;
      const sunPx = gridOffsetX + (frameCtx.sunX / aspect) * gridPixelW;
      const sunPy = gridOffsetY + frameCtx.sunY * gridPixelH;
      const horizonPy = gridOffsetY + frameCtx.horizonY * gridPixelH;
      const lh = frameCtx.lighthouse;
      const lanternPx = gridOffsetX + (lh.lanternX / aspect) * gridPixelW;
      const lanternPy = gridOffsetY + lh.lanternY * gridPixelH;

      // 1. Atmospheric Sunset Sky Wash & Horizon Twilight Glow
      ctx.save();
      const skyGrad = ctx.createLinearGradient(0, 0, 0, cssH);
      if (palette.isDark) {
        skyGrad.addColorStop(0, rgba(palette.duskViolet, 0.075));
        skyGrad.addColorStop(0.38, rgba(palette.duskRose, 0.095));
        skyGrad.addColorStop(0.66, rgba(palette.sunCoral, 0.13));
        skyGrad.addColorStop(0.7, rgba(palette.oceanDeep, 0.12));
        skyGrad.addColorStop(1, rgba(palette.oceanDeep, 0.04));
      } else {
        skyGrad.addColorStop(0, rgba(palette.duskViolet, 0.035));
        skyGrad.addColorStop(0.36, rgba(palette.duskRose, 0.055));
        skyGrad.addColorStop(0.66, rgba(palette.sunCore, 0.095));
        skyGrad.addColorStop(0.7, rgba(palette.oceanDeep, 0.06));
        skyGrad.addColorStop(1, rgba(palette.oceanFoam, 0.03));
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      // Radiant Sunset Sun Aura (scales proportionally in narrow split panes)
      const sunAuraR = Math.min(cssW * 0.78, Math.max(cssW, cssH) * 0.42);
      const sunAura = ctx.createRadialGradient(
        sunPx,
        sunPy,
        6,
        sunPx,
        sunPy,
        sunAuraR,
      );
      const sunPulse = 0.88 + 0.12 * Math.sin(t * 1.15);
      sunAura.addColorStop(
        0,
        rgba(palette.sunCore, (palette.isDark ? 0.24 : 0.2) * sunPulse),
      );
      sunAura.addColorStop(
        0.28,
        rgba(palette.sunCoral, (palette.isDark ? 0.15 : 0.115) * sunPulse),
      );
      sunAura.addColorStop(
        0.58,
        rgba(palette.duskRose, (palette.isDark ? 0.07 : 0.045) * sunPulse),
      );
      sunAura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sunAura;
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle Sunset Reflection Band Glowing Down the Water Surface
      const reflectGrad = ctx.createRadialGradient(
        sunPx,
        horizonPy + cssH * 0.08,
        4,
        sunPx,
        horizonPy + cssH * 0.16,
        cssW * 0.3,
      );
      reflectGrad.addColorStop(
        0,
        rgba(palette.sunCore, palette.isDark ? 0.14 : 0.1),
      );
      reflectGrad.addColorStop(
        0.5,
        rgba(palette.sunCoral, palette.isDark ? 0.06 : 0.045),
      );
      reflectGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = reflectGrad;
      ctx.fillRect(0, horizonPy - 12, cssW, cssH - horizonPy + 12);

      // Feathered Multi-Layer Optical Lighthouse Pencil Beam (no hard geometric triangle edges)
      const beamLenPx = Math.min(cssW * 0.56, Math.max(cssW, cssH) * 0.52);
      const beamLayers: ReadonlyArray<{
        readonly spread: number;
        readonly lenScale: number;
        readonly darkA: number;
        readonly lightA: number;
      }> = [
        { spread: 0.095, lenScale: 0.86, darkA: 0.032, lightA: 0.022 },
        { spread: 0.056, lenScale: 0.96, darkA: 0.055, lightA: 0.038 },
        { spread: 0.026, lenScale: 1.0, darkA: 0.085, lightA: 0.055 },
      ];
      for (const layer of beamLayers) {
        const len = beamLenPx * layer.lenScale;
        const grad = ctx.createLinearGradient(
          lanternPx,
          lanternPy,
          lanternPx + Math.cos(lh.beamAngle) * len,
          lanternPy + Math.sin(lh.beamAngle) * len,
        );
        const peakA = (palette.isDark ? layer.darkA : layer.lightA) * lh.pulse;
        grad.addColorStop(0, rgba(palette.beamGlow, peakA));
        grad.addColorStop(0.42, rgba(palette.beamGlow, peakA * 0.48));
        grad.addColorStop(0.78, rgba(palette.beamGlow, peakA * 0.12));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(lanternPx, lanternPy);
        ctx.lineTo(
          lanternPx + Math.cos(lh.beamAngle - layer.spread) * len,
          lanternPy + Math.sin(lh.beamAngle - layer.spread) * len,
        );
        ctx.lineTo(
          lanternPx + Math.cos(lh.beamAngle + layer.spread) * len,
          lanternPy + Math.sin(lh.beamAngle + layer.spread) * len,
        );
        ctx.closePath();
        ctx.fill();
      }

      // Soft opposite Fresnel lens whisper
      const counterAngle = lh.beamAngle + Math.PI;
      const counterLenPx = beamLenPx * 0.24;
      const counterGrad = ctx.createLinearGradient(
        lanternPx,
        lanternPy,
        lanternPx + Math.cos(counterAngle) * counterLenPx,
        lanternPy + Math.sin(counterAngle) * counterLenPx,
      );
      counterGrad.addColorStop(
        0,
        rgba(palette.beamGlow, (palette.isDark ? 0.075 : 0.045) * lh.pulse),
      );
      counterGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = counterGrad;
      ctx.beginPath();
      ctx.moveTo(lanternPx, lanternPy);
      ctx.lineTo(
        lanternPx + Math.cos(counterAngle - 0.048) * counterLenPx,
        lanternPy + Math.sin(counterAngle - 0.048) * counterLenPx,
      );
      ctx.lineTo(
        lanternPx + Math.cos(counterAngle + 0.048) * counterLenPx,
        lanternPy + Math.sin(counterAngle + 0.048) * counterLenPx,
      );
      ctx.closePath();
      ctx.fill();

      // Focused radial lantern bloom anchored right at the glass lantern room
      const lanternAuraR = Math.max(24, Math.min(cssW, cssH) * 0.085);
      const lanternAura = ctx.createRadialGradient(
        lanternPx,
        lanternPy,
        1.5,
        lanternPx,
        lanternPy,
        lanternAuraR,
      );
      lanternAura.addColorStop(
        0,
        rgba(palette.beamGlow, (palette.isDark ? 0.36 : 0.24) * lh.pulse),
      );
      lanternAura.addColorStop(
        0.38,
        rgba(palette.beamGlow, (palette.isDark ? 0.12 : 0.08) * lh.pulse),
      );
      lanternAura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = lanternAura;
      ctx.fillRect(
        lanternPx - lanternAuraR,
        lanternPy - lanternAuraR,
        lanternAuraR * 2,
        lanternAuraR * 2,
      );

      // Ultra-fine Haj-inspired architectural coordinate grid
      const gridStep = 24;
      ctx.strokeStyle = rgba(palette.ink, palette.isDark ? 0.032 : 0.028);
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      for (let x = (cssW * 0.5) % gridStep; x < cssW; x += gridStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, cssH);
      }
      for (let y = (cssH * 0.5) % gridStep; y < cssH; y += gridStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(cssW, y);
      }
      ctx.stroke();
      ctx.restore();

      // 2. Unified Full-Viewport Monospace ASCII + Halftone Micro-Tile Pass
      ctx.font = `600 ${fontSize}px ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const tileInset = 0.45;
      const hasPointer = pointer.strength > 0.015;
      const hasRipples = ripples.length > 0;
      let lastFillKey = -1;

      const setFillCached = (c: RgbColor, alpha: number) => {
        const entry = getCachedRgba(c, alpha);
        if (entry.key !== lastFillKey) {
          ctx.fillStyle = entry.value;
          lastFillKey = entry.key;
        }
      };

      for (let r = 0; r < rows; r += 1) {
        const ay = (r + 0.5) / rows;
        const cellY = gridOffsetY + r * cellH + cellH * 0.5;
        for (let c = 0; c < cols; c += 1) {
          const ax = ((c + 0.5) / cols) * aspect;
          const cellX = gridOffsetX + c * cellW + cellW * 0.5;

          let interactiveBoost = 0;
          if (hasPointer) {
            const dx = cellX - pointer.x;
            const dy = cellY - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < 130 * 130) {
              const pNorm = 1 - Math.sqrt(distSq) / 130;
              interactiveBoost = pNorm * pNorm * 0.34 * pointer.strength;
            }
          }
          if (hasRipples) {
            for (let ri = 0; ri < ripples.length; ri += 1) {
              const age = (nowMs - ripples[ri].bornAt) * 0.001;
              const waveR = age * 280;
              const d = Math.hypot(
                cellX - ripples[ri].x,
                cellY - ripples[ri].y,
              );
              const band = Math.exp(-Math.pow((d - waveR) / 28, 2));
              interactiveBoost += band * Math.max(0, 1 - age / 2.0) * 0.44;
            }
          }

          const sample = sampleAsciiWorldCell(
            ax,
            ay,
            c,
            r,
            frameCtx,
            interactiveBoost,
          );
          if (sample.layer === SCENE_LAYER_NONE || sample.glyph === ' ') {
            continue;
          }

          if (sample.glow && sample.glow > 0.52) {
            setFillCached(
              sample.color,
              sample.glow * (palette.isDark ? 0.13 : 0.075),
            );
            ctx.beginPath();
            ctx.arc(cellX, cellY, cellW * 0.76, 0, Math.PI * 2);
            ctx.fill();
          }

          if (sample.tileAlpha > 0.015) {
            setFillCached(sample.color, sample.tileAlpha);
            ctx.fillRect(
              cellX - cellW * 0.5 + tileInset,
              cellY - cellH * 0.5 + tileInset,
              cellW - tileInset * 2,
              cellH - tileInset * 2,
            );
          }

          setFillCached(sample.color, sample.alpha);
          ctx.fillText(sample.glyph, cellX, cellY);
        }
      }

      // Adaptive frame-budget guard: always keep >70% main-thread headroom for instant UI response
      const elapsedMs = performance.now() - frameStartMs;
      if (elapsedMs > 11) {
        adaptiveFrameMs = Math.min(84, Math.max(baseFrameMs, elapsedMs * 3.5));
      } else {
        adaptiveFrameMs = adaptiveFrameMs * 0.88 + baseFrameMs * 0.12;
      }
    };

    const tick = (nowMs: number) => {
      if (!visible || document.hidden) {
        rafId = 0;
        return;
      }
      const typingGuard = nowMs - lastTypingMs < 380 ? 24 : 0;
      if (nowMs - lastDrawMs >= adaptiveFrameMs + typingGuard) {
        lastDrawMs = nowMs;
        drawFrame(nowMs);
      }
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (rafId !== 0 || !visible || document.hidden) return;
      if (reducedMotion) {
        drawFrame(performance.now());
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    rebuildSize();
    drawFrame(performance.now());
    startLoop();

    const resizeObserver = new ResizeObserver(() => {
      rebuildSize();
      drawFrame(performance.now());
    });
    resizeObserver.observe(host);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
        if (visible) startLoop();
        else stopLoop();
      },
      { threshold: 0.02 },
    );
    intersectionObserver.observe(host);

    const shellEl = host.closest<HTMLElement>('.app-shell[data-theme]');
    const themeObserver = new MutationObserver(() => {
      palette = readWorldPalette(host);
      drawFrame(performance.now());
    });
    const onPaletteChanged = () => {
      palette = readWorldPalette(host);
      drawFrame(performance.now());
    };
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, onPaletteChanged);

    if (shellEl) {
      themeObserver.observe(shellEl, {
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

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else {
        startTime = performance.now() - 1600;
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Listen on parent stream column so hovering/clicking open areas around the frosted composer interacts smoothly
    const interactiveEl = host.parentElement ?? host;
    const onPointerMove = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      pointer.targetX = event.clientX - rect.left;
      pointer.targetY = event.clientY - rect.top;
      if (!pointer.active) {
        pointer.x = pointer.targetX;
        pointer.y = pointer.targetY;
      }
      pointer.active = true;
    };
    const onPointerLeave = () => {
      pointer.active = false;
    };
    const onClick = (event: MouseEvent) => {
      if (reducedMotion) return;
      const target = event.target as HTMLElement | null;
      // Ignore clicks inside interactive controls, buttons, menus, or the composer card
      if (
        target?.closest(
          '.ag-composer-shell, .ag-more-menu, .ag-context-picker, .t-agent-model-popover, .ag-autocomplete, button, input, textarea, a',
        )
      ) {
        return;
      }
      const rect = host.getBoundingClientRect();
      ripples.push({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        bornAt: performance.now(),
      });
      if (ripples.length > 4) ripples.shift();
    };

    const onUserInput = () => {
      lastTypingMs = performance.now();
    };

    interactiveEl.addEventListener('pointermove', onPointerMove);
    interactiveEl.addEventListener('pointerleave', onPointerLeave);
    interactiveEl.addEventListener('click', onClick);
    interactiveEl.addEventListener('input', onUserInput, { passive: true });

    return () => {
      stopLoop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      themeObserver.disconnect();
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, onPaletteChanged);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      interactiveEl.removeEventListener('pointermove', onPointerMove);
      interactiveEl.removeEventListener('pointerleave', onPointerLeave);
      interactiveEl.removeEventListener('click', onClick);
      interactiveEl.removeEventListener('input', onUserInput);
    };
  }, [preset, active]);

  if (preset === 'minimal') return null;

  return (
    <div
      ref={hostRef}
      className={`ag-ascii-world-backdrop${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="ag-ascii-world-canvas" />
    </div>
  );
});
