import { memo, useEffect, useRef } from 'react';
import {
  buildSeamindBookField,
  FOCAL_ORB,
  PART_BOOK_STROKE,
  PART_BRANCH,
  PART_FOCAL_ORB,
  PART_FOCAL_STEM,
  PART_NODE,
  PART_NONE,
  PART_PAPER,
  PART_PARTICLE,
  pickAsciiGlyph,
  type BookFieldGrid,
} from './seamind-ascii-book-model';

export interface SeamindAsciiBookProps {
  variant?: 'hero' | 'thinking';
  compact?: boolean;
  className?: string;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface ResolvedAsciiPalette {
  isDark: boolean;
  ink: RgbColor;
  accent: RgbColor;
  coral: RgbColor;
  secondary: RgbColor;
  violet: RgbColor;
}

const DEFAULT_LIGHT_PALETTE: ResolvedAsciiPalette = {
  isDark: false,
  ink: { r: 28, g: 40, b: 51 },
  accent: { r: 15, g: 118, b: 110 },
  coral: { r: 217, g: 84, b: 54 },
  secondary: { r: 37, g: 110, b: 181 },
  violet: { r: 107, g: 74, b: 217 },
};

const DEFAULT_DARK_PALETTE: ResolvedAsciiPalette = {
  isDark: true,
  ink: { r: 235, g: 232, b: 224 },
  accent: { r: 88, g: 213, b: 194 },
  coral: { r: 240, g: 122, b: 92 },
  secondary: { r: 109, g: 184, b: 242 },
  violet: { r: 180, g: 156, b: 255 },
};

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

function readPaletteFromElement(el: HTMLElement): ResolvedAsciiPalette {
  const shell = el.closest<HTMLElement>('.app-shell[data-theme]');
  const theme = shell?.getAttribute('data-theme') ?? 'light';
  const isDark = theme === 'dark' || theme === 'navy' || theme === 'purple';
  const base = isDark ? DEFAULT_DARK_PALETTE : DEFAULT_LIGHT_PALETTE;
  const styles = window.getComputedStyle(shell ?? el);

  return {
    isDark,
    ink: parseCssColor(styles.getPropertyValue('--ui-ink-primary'), base.ink),
    accent: parseCssColor(
      styles.getPropertyValue(
        isDark ? '--ui-accent-primary' : '--ui-accent-solid',
      ),
      base.accent,
    ),
    coral: base.coral,
    secondary: parseCssColor(
      styles.getPropertyValue('--ui-viz-2'),
      base.secondary,
    ),
    violet: parseCssColor(styles.getPropertyValue('--ui-viz-5'), base.violet),
  };
}

function mixRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  };
}

function rgba(c: RgbColor, alpha: number): string {
  return `rgba(${c.r},${c.g},${c.b},${alpha.toFixed(3)})`;
}

export const SeamindAsciiBook = memo(function SeamindAsciiBook({
  variant = 'hero',
  compact = false,
  className = '',
}: SeamindAsciiBookProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isThinking = variant === 'thinking';
    const cellW = isThinking ? 4.2 : compact ? 6.2 : 7.0;
    const cellH = isThinking ? 5.0 : compact ? 7.6 : 8.8;
    const fontSize = isThinking ? 5.2 : compact ? 7.4 : 8.5;
    const cellAspect = cellW / cellH;

    let palette = readPaletteFromElement(host);
    let field: BookFieldGrid | null = null;
    let cssW = 0;
    let cssH = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let visible = true;
    let rafId = 0;
    let startTime = performance.now();

    // Smooth interactive pointer & click ripple state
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
      if (rect.width < 12 || rect.height < 12) return;
      cssW = Math.round(rect.width);
      cssH = Math.round(rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
      const cols = Math.max(8, Math.floor(cssW / cellW));
      const rows = Math.max(6, Math.floor(cssH / cellH));
      field = buildSeamindBookField(cols, rows, cellAspect, {
        compactMode: isThinking || compact,
        scale: isThinking ? 0.94 : compact ? 0.92 : 0.95,
        offsetY: isThinking ? 0 : 0,
      });
    };

    const drawFrame = (nowMs: number) => {
      if (!field || cssW <= 0 || cssH <= 0) return;
      const t = reducedMotion ? 0.8 : (nowMs - startTime) * 0.001;

      // Damped pointer tracking
      pointer.x += (pointer.targetX - pointer.x) * 0.14;
      pointer.y += (pointer.targetY - pointer.y) * 0.14;
      const targetStrength = pointer.active ? 1 : 0;
      pointer.strength += (targetStrength - pointer.strength) * 0.1;

      // Prune expired ripples
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        if (nowMs - ripples[i].bornAt > 1800) ripples.splice(i, 1);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const {
        cols,
        rows,
        baseIntensity,
        partId,
        flowParam,
        iconX,
        iconY,
        cellSeed,
      } = field;
      const gridOffsetX = (cssW - cols * cellW) * 0.5;
      const gridOffsetY = (cssH - rows * cellH) * 0.5;

      // 1. Subtle studio blueprint coordinate grid (hero mode only, radial soft mask)
      if (!isThinking) {
        const cx = cssW * 0.5;
        const cy = cssH * 0.5;
        const gridStep = compact ? 18 : 22;
        ctx.save();
        ctx.strokeStyle = rgba(palette.ink, palette.isDark ? 0.042 : 0.036);
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        for (let x = cx % gridStep; x < cssW; x += gridStep) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, cssH);
        }
        for (let y = cy % gridStep; y < cssH; y += gridStep) {
          ctx.moveTo(0, y);
          ctx.lineTo(cssW, y);
        }
        ctx.stroke();

        // Soft ambient orb aura centered accurately behind the coral focal orb
        const orbPx = cx;
        const orbPy = cy - Math.min(cssW / 1.24, cssH) * 0.37;
        const auraR = Math.min(cssW, cssH) * 0.32;
        const orbGlow = ctx.createRadialGradient(
          orbPx,
          orbPy,
          2,
          orbPx,
          orbPy,
          auraR,
        );
        const pulseGlow = 0.5 + 0.5 * Math.sin(t * 1.9);
        orbGlow.addColorStop(
          0,
          rgba(
            palette.coral,
            (palette.isDark ? 0.14 : 0.095) * (0.82 + 0.18 * pulseGlow),
          ),
        );
        orbGlow.addColorStop(
          0.52,
          rgba(palette.accent, palette.isDark ? 0.06 : 0.04),
        );
        orbGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = orbGlow;
        ctx.fillRect(0, 0, cssW, cssH);
        ctx.restore();
      }

      // 2. Render ASCII cells + signature Image-2 halftone micro-tiles
      ctx.font = `600 ${fontSize}px ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const breathSpeed = isThinking ? 3.2 : 1.35;
      const pulsePhase = (t * (isThinking ? 0.95 : 0.38)) % 1.35;
      const floatY =
        Math.sin(t * (isThinking ? 2.6 : 1.25)) * (isThinking ? 0.7 : 2.2);
      const tileInset = isThinking ? 0.35 : 0.65;

      for (let r = 0; r < rows; r += 1) {
        const baseY = gridOffsetY + r * cellH + cellH * 0.5;
        for (let c = 0; c < cols; c += 1) {
          const idx = r * cols + c;
          const part = partId[idx];
          const base = baseIntensity[idx];
          const seed = cellSeed[idx];
          const ix = iconX[idx];
          const iy = iconY[idx];
          const cellX = gridOffsetX + c * cellW + cellW * 0.5;

          // Wing-breathing subtle lift (edges of the open book gently flex)
          const wingFactor = Math.abs(ix - 512) / 360;
          const cellY =
            baseY +
            floatY +
            Math.sin(t * breathSpeed - wingFactor * 2.1) *
              (isThinking ? 0.45 : 1.65) *
              wingFactor;

          // Pointer proximity & click ripple energy
          let interactiveBoost = 0;
          if (!isThinking && pointer.strength > 0.01) {
            const pd = Math.hypot(cellX - pointer.x, cellY - pointer.y);
            if (pd < 118) {
              const pNorm = 1 - pd / 118;
              interactiveBoost = pNorm * pNorm * 0.34 * pointer.strength;
            }
          }
          for (let ri = 0; ri < ripples.length; ri += 1) {
            const age = (nowMs - ripples[ri].bornAt) * 0.001;
            const waveRadius = age * 260;
            const d = Math.hypot(cellX - ripples[ri].x, cellY - ripples[ri].y);
            const band = Math.exp(-Math.pow((d - waveRadius) / 28, 2));
            interactiveBoost += band * Math.max(0, 1 - age / 1.8) * 0.42;
          }

          // Sparse floating ambient micro-particles in empty outer space (Image 2 & 3 aura)
          if (part === PART_NONE || part === PART_PARTICLE) {
            if (isThinking) continue;
            const driftRow = (r + t * (1.2 + seed * 1.4)) * 0.22;
            const twinkle =
              Math.sin(driftRow * 4.2 + seed * 31.4 + c * 0.4) *
              Math.cos(t * 0.9 + seed * 19.7);
            const nearBoost = part === PART_PARTICLE ? base * 1.9 : 0;
            const spark = twinkle * 0.5 + 0.5 + nearBoost + interactiveBoost;
            if (seed > 0.968 && spark > 0.95) {
              const glyph = spark > 1.18 ? 'o' : spark > 1.07 ? ':' : '.';
              const alpha = Math.min(0.45, (spark - 0.92) * 0.85);
              ctx.fillStyle = rgba(
                interactiveBoost > 0.08 ? palette.accent : palette.ink,
                alpha,
              );
              ctx.fillText(glyph, cellX, cellY);
            } else if (interactiveBoost > 0.14 && seed > 0.65) {
              ctx.fillStyle = rgba(palette.accent, interactiveBoost * 0.72);
              ctx.fillText(seed > 0.85 ? ':' : '.', cellX, cellY);
            }
            continue;
          }

          const flow = flowParam[idx];
          let intensity = base;
          let color = palette.ink;
          let tileAlpha = 0;
          let glyphAlpha = 0.86;

          // Organic living micro-shimmer wave
          const wave =
            Math.sin(
              t * (isThinking ? 3.8 : 1.7) +
                ix * 0.011 +
                iy * 0.009 +
                seed * 6.28,
            ) * 0.095;

          if (part === PART_FOCAL_ORB || part === PART_FOCAL_STEM) {
            // Signature Seamind Coral Focal Orb & Stem (breathing beacon!)
            const orbDist = Math.hypot(ix - FOCAL_ORB.x, iy - FOCAL_ORB.y);
            const orbWave = Math.sin(
              t * (isThinking ? 4.4 : 2.3) - orbDist * 0.032,
            );
            intensity = Math.min(
              1,
              base + orbWave * 0.12 + interactiveBoost * 0.7,
            );
            color = isThinking
              ? mixRgb(palette.coral, palette.violet, 0.35 + 0.3 * orbWave)
              : mixRgb(
                  palette.coral,
                  palette.accent,
                  Math.max(0, interactiveBoost * 0.7),
                );
            tileAlpha =
              intensity > 0.34 ? (palette.isDark ? 0.22 : 0.18) * intensity : 0;
            glyphAlpha = Math.min(1, 0.65 + intensity * 0.35);
          } else if (part === PART_BRANCH || part === PART_NODE) {
            // Traveling knowledge pulse radiating outward from spine -> branches -> 5 nodes
            const pulseHit = Math.exp(-Math.pow((flow - pulsePhase) / 0.22, 2));
            const nodeGlow = part === PART_NODE ? 0.12 : 0;
            intensity = Math.min(
              1,
              base + wave * 0.7 + pulseHit * 0.28 + nodeGlow + interactiveBoost,
            );
            const accentMix = Math.min(
              1,
              pulseHit * 0.85 +
                (isThinking ? 0.45 : 0.16) +
                interactiveBoost * 1.4,
            );
            const pulseTarget =
              seed > 0.72
                ? palette.secondary
                : seed > 0.56
                  ? palette.violet
                  : palette.accent;
            color = mixRgb(palette.ink, pulseTarget, accentMix);
            tileAlpha =
              intensity > 0.36
                ? (palette.isDark ? 0.2 : 0.15) * (0.65 + pulseHit * 0.65)
                : 0;
            glyphAlpha = Math.min(0.98, 0.58 + intensity * 0.4);
          } else if (part === PART_BOOK_STROKE) {
            // Open Book Hardcover, Layered Page Edges, Arched Pages & Spine
            const pageWave = Math.sin(
              t * (isThinking ? 3.2 : 1.55) - flow * 3.1 + iy * 0.008,
            );
            intensity = Math.min(
              1,
              base + wave * 0.72 + pageWave * 0.065 + interactiveBoost,
            );
            // Subtle Image-2 iridescent micro-flecks on select high-density contour cells
            if (interactiveBoost > 0.1) {
              color = mixRgb(
                palette.ink,
                palette.accent,
                interactiveBoost * 1.6,
              );
            } else if (seed > 0.9 && intensity > 0.66) {
              color = mixRgb(
                palette.ink,
                seed > 0.95 ? palette.violet : palette.accent,
                0.42,
              );
            } else if (isThinking) {
              color = mixRgb(palette.ink, palette.accent, 0.28);
            }
            tileAlpha =
              intensity > 0.48
                ? (palette.isDark ? 0.16 : 0.115) * intensity
                : 0;
            glyphAlpha = Math.min(0.96, 0.52 + intensity * 0.44);
          } else if (part === PART_PAPER) {
            // Crisp Airy Printed-Text Lines & Spine Gutter Shadow (No Opaque Tiles)
            const shimmer = Math.sin(t * 1.3 + ix * 0.015 + seed * 9.1) * 0.045;
            intensity = Math.max(0, base + shimmer + interactiveBoost * 0.65);
            color =
              interactiveBoost > 0.08
                ? mixRgb(palette.ink, palette.accent, interactiveBoost * 1.8)
                : palette.ink;
            tileAlpha = 0;
            glyphAlpha = Math.min(0.46, 0.22 + intensity * 0.65);
          }

          const glyph = pickAsciiGlyph(
            intensity,
            Math.sin(t * 2.4 + seed * 42.1) * 0.045,
          );
          if (glyph === ' ') continue;

          // Signature Image-2 halftone micro-tile behind dense ASCII cells
          if (tileAlpha > 0.012) {
            ctx.fillStyle = rgba(color, tileAlpha);
            ctx.fillRect(
              cellX - cellW * 0.5 + tileInset,
              cellY - cellH * 0.5 + tileInset,
              cellW - tileInset * 2,
              cellH - tileInset * 2,
            );
          }

          ctx.fillStyle = rgba(color, glyphAlpha);
          ctx.fillText(glyph, cellX, cellY);
        }
      }
    };

    const tick = (nowMs: number) => {
      if (!visible || document.hidden) {
        rafId = 0;
        return;
      }
      drawFrame(nowMs);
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
      palette = readPaletteFromElement(host);
      drawFrame(performance.now());
    });
    if (shellEl) {
      themeObserver.observe(shellEl, {
        attributes: true,
        attributeFilter: [
          'data-theme',
          'data-theme-preset',
          'data-theme-base',
          'data-theme-accent',
          'style',
        ],
      });
    }

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else {
        startTime = performance.now() - 1000;
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Interactive pointer listeners (hero variant only)
    const onPointerMove = (event: PointerEvent) => {
      if (isThinking) return;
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
      if (isThinking || reducedMotion) return;
      const rect = host.getBoundingClientRect();
      ripples.push({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        bornAt: performance.now(),
      });
      if (ripples.length > 4) ripples.shift();
    };

    if (!isThinking) {
      host.addEventListener('pointermove', onPointerMove);
      host.addEventListener('pointerleave', onPointerLeave);
      host.addEventListener('click', onClick);
    }

    return () => {
      stopLoop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      themeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (!isThinking) {
        host.removeEventListener('pointermove', onPointerMove);
        host.removeEventListener('pointerleave', onPointerLeave);
        host.removeEventListener('click', onClick);
      }
    };
  }, [variant, compact]);

  return (
    <div
      ref={hostRef}
      className={`ag-ascii-book-stage is-${variant}${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="ag-ascii-book-canvas" />
    </div>
  );
});
