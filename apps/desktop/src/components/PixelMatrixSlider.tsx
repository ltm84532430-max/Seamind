import React, { useEffect, useRef, useState } from 'react';
import './pixel-matrix-slider.css';

export interface PixelMatrixSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  wheelStep?: number;
  width?: number;
  height?: number;
  active?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  tipPlacement?: 'top' | 'bottom';
  formatValue?: (value: number) => string;
  onChange: (nextValue: number) => void;
}

interface DissolvePixel {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  flickerPhase: number;
}

// 4x4 ordered Bayer matrix (values 0..15) for authentic dithered pixel dissolve
const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function sampleCssRgb(
  element: HTMLElement,
  varNames: readonly string[],
  fallback: [number, number, number],
): [number, number, number] {
  try {
    const computed = getComputedStyle(element);
    let raw = '';
    for (const v of varNames) {
      const candidate = computed.getPropertyValue(v).trim();
      if (candidate) {
        raw = candidate;
        break;
      }
    }
    if (!raw) return fallback;
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const ctx = probe.getContext('2d');
    if (!ctx) return fallback;
    ctx.fillStyle = raw;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    if (data[3] === 0) return fallback;
    return [data[0], data[1], data[2]];
  } catch {
    return fallback;
  }
}

/**
 * Reusable dot-matrix pixel-dissolve scrub slider matching Seamind's eBook reader
 * progress bar: 3-row ordered Bayer 4x4 pixel frontier, drifting micro-pixels,
 * razor-sharp terminal pixel cursor, pointer drag scrubbing, and wheel fine-tuning.
 */
export const PixelMatrixSlider: React.FC<PixelMatrixSliderProps> = ({
  value,
  min = 0,
  max = 100,
  step = 1,
  wheelStep = 5,
  width: fixedWidth = 148,
  height = 24,
  active = true,
  disabled = false,
  ariaLabel,
  tipPlacement = 'top',
  formatValue = (v) => `${Math.round(v)}%`,
  onChange,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wheelCooldownRef = useRef(0);
  const particlesRef = useRef<DissolvePixel[]>([]);
  const visualRatioRef = useRef<number>(0);
  const targetRatioRef = useRef<number>(0);
  const prevValueRef = useRef<number>(value);
  const hoveredRef = useRef<boolean>(false);
  const scrubbingRef = useRef<boolean>(false);
  const redrawRef = useRef<(() => void) | null>(null);
  const colorsRef = useRef<{
    accent: [number, number, number];
    muted: [number, number, number];
    ink: [number, number, number];
  }>({
    accent: [212, 157, 53],
    muted: [148, 163, 184],
    ink: [241, 245, 249],
  });

  const [hovered, setHovered] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);

  const span = Math.max(1e-6, max - min);
  const clampedValue = Math.max(min, Math.min(max, value));
  const targetRatio = (clampedValue - min) / span;
  targetRatioRef.current = targetRatio;

  // Emit crisp pixel-dissolve burst on value change
  useEffect(() => {
    const prev = prevValueRef.current;
    prevValueRef.current = clampedValue;
    if (prev === clampedValue) return;
    const host = wrapRef.current;
    if (!host) return;
    const w = host.clientWidth;
    if (w <= 8) return;
    const padX = 4;
    const headX = Math.max(
      padX,
      Math.min(w - padX, padX + targetRatio * (w - padX * 2)),
    );
    const direction = clampedValue >= prev ? 1 : -1;
    const burst = particlesRef.current;
    const midY = Math.round(height / 2);
    for (let i = 0; i < 8; i += 1) {
      if (burst.length >= 34) break;
      burst.push({
        x: headX + (Math.random() - 0.35) * 6,
        y: midY + (Math.random() - 0.5) * 8,
        vx: direction * (14 + Math.random() * 26) + (Math.random() - 0.4) * 8,
        vy: (Math.random() - 0.5) * 18,
        life: 0,
        maxLife: 0.36 + Math.random() * 0.44,
        size: 2,
        flickerPhase: Math.random() * Math.PI * 2,
      });
    }
    redrawRef.current?.();
  }, [clampedValue, height, targetRatio]);

  useEffect(() => {
    redrawRef.current?.();
  }, [clampedValue, hovered, scrubbing]);

  useEffect(() => {
    if (!active) return;
    const host = wrapRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    const refreshThemeColors = () => {
      colorsRef.current = {
        accent: sampleCssRgb(
          host,
          ['--ui-accent-solid', '--accent'],
          [212, 157, 53],
        ),
        muted: sampleCssRgb(
          host,
          ['--ui-ink-muted', '--muted'],
          [148, 163, 184],
        ),
        ink: sampleCssRgb(host, ['--ui-ink-primary', '--ink'], [241, 245, 249]),
      };
    };
    refreshThemeColors();

    const appShell =
      host.closest('[data-theme]') ??
      host.closest('.app-shell') ??
      document.documentElement;
    const themeObserver = new MutationObserver(refreshThemeColors);
    themeObserver.observe(appShell, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-theme-base', 'style', 'class'],
    });

    let width = Math.max(1, Math.floor(host.clientWidth || fixedWidth));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncCanvasSize = () => {
      width = Math.max(1, Math.floor(host.clientWidth || fixedWidth));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    syncCanvasSize();
    const resizeObserver = new ResizeObserver(syncCanvasSize);
    resizeObserver.observe(host);

    visualRatioRef.current = targetRatioRef.current;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTime = performance.now();
    let lastPaint = 0;
    let spawnAccumulator = 0;
    const STEP = 4; // 2px dot + 2px pixel gap
    const PX = 2;
    const midY = Math.round(height / 2) - 1;
    const ROWS_Y = [midY - 4, midY, midY + 4];
    const OUTER_ROWS_Y = [midY - 8, midY + 8];

    const renderFrame = (now: number) => {
      const isInteractive =
        hoveredRef.current ||
        scrubbingRef.current ||
        particlesRef.current.length > 0 ||
        Math.abs(targetRatioRef.current - visualRatioRef.current) > 0.001;

      // Throttle idle ambient shimmer to ~20fps for ultra-low CPU; 60fps when interacting
      if (!isInteractive && !reducedMotion && now - lastPaint < 48) {
        if (!document.hidden) {
          rafId = window.requestAnimationFrame(renderFrame);
        }
        return;
      }
      lastPaint = now;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const target = targetRatioRef.current;
      if (scrubbingRef.current || reducedMotion) {
        visualRatioRef.current = target;
      } else {
        visualRatioRef.current +=
          (target - visualRatioRef.current) * Math.min(1, dt * 18);
        if (Math.abs(target - visualRatioRef.current) < 0.0005) {
          visualRatioRef.current = target;
        }
      }

      const ratio = visualRatioRef.current;
      const padX = 4;
      const usableW = Math.max(8, width - padX * 2);
      const headX = padX + ratio * usableW;
      const { accent, muted, ink } = colorsRef.current;
      const [ar, ag, ab] = accent;
      const [mr, mg, mb] = muted;
      const [ir, ig, ib] = ink;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // 1. Structured 3-row dot-matrix + Bayer 4x4 ordered-dither frontier + quiet dotted rail
      const dissolveStart = -6;
      const dissolveLead = Math.min(34, Math.max(20, width * 0.24));
      const timeStep = reducedMotion ? 0 : Math.floor(now / 150);

      for (
        let gx = padX, col = 0;
        gx <= width - padX - PX;
        gx += STEP, col += 1
      ) {
        const distFromHead = gx - headX;

        for (let r = 0; r < ROWS_Y.length; r += 1) {
          const gy = ROWS_Y[r];

          if (distFromHead <= dissolveStart) {
            const baseAlpha = r === 1 ? 0.94 : 0.64;
            const subtlePulse =
              !reducedMotion && (col + timeStep) % 28 === 0 ? 0.14 : 0;
            const alpha = Math.min(1, baseAlpha + subtlePulse);
            ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${alpha.toFixed(2)})`;
            ctx.fillRect(gx, gy, PX, PX);
          } else if (distFromHead <= dissolveLead) {
            const t =
              (distFromHead - dissolveStart) / (dissolveLead - dissolveStart);
            const rowBias = r === 1 ? 1.0 : 0.76;
            const density = Math.pow(1 - t, 1.45) * rowBias;
            const bayerThreshold =
              (BAYER_4X4[(r + (timeStep & 1)) & 3][(col + timeStep) & 3] +
                0.5) /
              16;
            if (density > bayerThreshold) {
              const rawAlpha = Math.max(0.25, density * 0.96);
              const qAlpha = Math.max(0.25, Math.round(rawAlpha * 4) / 4);
              ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${qAlpha.toFixed(2)})`;
              ctx.fillRect(gx, gy, PX, PX);
            } else if (r === 1) {
              ctx.fillStyle = `rgba(${mr}, ${mg}, ${mb}, 0.24)`;
              ctx.fillRect(gx, gy, PX, PX);
            }
          } else if (r === 1) {
            ctx.fillStyle = `rgba(${mr}, ${mg}, ${mb}, 0.26)`;
            ctx.fillRect(gx, gy, PX, PX);
          }
        }

        // Subtle outer vertical pixel-erosion dust near frontier
        if (distFromHead >= -4 && distFromHead <= 20) {
          const edgeFade = 1 - Math.abs(distFromHead - 6) / 18;
          for (let oi = 0; oi < OUTER_ROWS_Y.length; oi += 1) {
            const oy = OUTER_ROWS_Y[oi];
            if (oy < 1 || oy > height - PX - 1) continue;
            const bayerOuter =
              (BAYER_4X4[(oi + 2 + (timeStep & 1)) & 3][
                (col * 3 + timeStep) & 3
              ] +
                0.5) /
              16;
            if (edgeFade * 0.34 > bayerOuter) {
              ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.48)`;
              ctx.fillRect(gx, oy, PX, PX);
            }
          }
        }
      }

      // 2. Ambient drifting dissolve micro-pixels peeling off the frontier
      if (!reducedMotion && ratio > 0.01) {
        const spawnRate = hoveredRef.current || scrubbingRef.current ? 14 : 6;
        spawnAccumulator += dt * spawnRate;
        const particles = particlesRef.current;
        while (spawnAccumulator >= 1) {
          spawnAccumulator -= 1;
          if (particles.length < 24) {
            particles.push({
              x: headX + (Math.random() - 0.15) * 5,
              y: ROWS_Y[Math.floor(Math.random() * ROWS_Y.length)],
              vx: 10 + Math.random() * 20,
              vy: (Math.random() - 0.5) * 12,
              life: 0,
              maxLife: 0.45 + Math.random() * 0.55,
              size: PX,
              flickerPhase: Math.random() * Math.PI * 2,
            });
          }
        }

        for (let i = particles.length - 1; i >= 0; i -= 1) {
          const p = particles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            particles.splice(i, 1);
            continue;
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= 0.984;

          const t = p.life / p.maxLife;
          const flicker =
            Math.sin(now * 0.02 + p.flickerPhase) > -0.45 ? 1 : 0.45;
          const rawAlpha = Math.pow(1 - t, 1.35) * 0.9 * flicker;
          const qAlpha = Math.round(rawAlpha * 4) / 4;
          if (qAlpha <= 0) continue;
          const snapX = Math.round(p.x / 2) * 2;
          const snapY = Math.round(p.y / 2) * 2;
          if (
            snapX >= 0 &&
            snapX <= width - PX &&
            snapY >= 1 &&
            snapY <= height - PX - 1
          ) {
            ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${qAlpha.toFixed(2)})`;
            ctx.fillRect(snapX, snapY, p.size, p.size);
          }
        }
      }

      // 3. Razor-sharp terminal pixel cursor at headX
      const cursorX = Math.round(headX / 2) * 2;
      const activeCursor = hoveredRef.current || scrubbingRef.current;
      const cursorH = activeCursor ? 14 : 10;
      const cursorY = Math.round((height - cursorH) / 2);
      ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 1)`;
      ctx.fillRect(cursorX, cursorY, 2, cursorH);
      if (activeCursor) {
        ctx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, 0.78)`;
        if (cursorY - 2 >= 0) ctx.fillRect(cursorX, cursorY - 2, 2, 2);
        if (cursorY + cursorH <= height - 2) {
          ctx.fillRect(cursorX, cursorY + cursorH, 2, 2);
        }
      }

      ctx.restore();

      if (!reducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const startLoop = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(renderFrame);
    };
    redrawRef.current = () => {
      if (reducedMotion) startLoop();
    };

    const onVisibility = () => {
      if (!document.hidden) startLoop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    startLoop();

    return () => {
      redrawRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      resizeObserver.disconnect();
      themeObserver.disconnect();
    };
  }, [active, fixedWidth, height]);

  const thumbPct = targetRatio * 100;

  return (
    <div
      ref={wrapRef}
      className={`pixel-slider-wrap${scrubbing ? ' is-scrubbing' : ''}${hovered ? ' is-hovered' : ''}${disabled ? ' is-disabled' : ''}`}
      style={{ width: fixedWidth, height }}
      onPointerEnter={() => {
        hoveredRef.current = true;
        setHovered(true);
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
        setHovered(false);
      }}
      onWheel={(event) => {
        if (disabled || event.deltaY === 0) return;
        event.preventDefault();
        const now = performance.now();
        if (now < wheelCooldownRef.current) return;
        wheelCooldownRef.current = now + 70;
        const delta = event.deltaY < 0 ? wheelStep : -wheelStep;
        const next = Math.max(min, Math.min(max, clampedValue + delta));
        if (next !== clampedValue) onChange(next);
      }}
    >
      <canvas
        ref={canvasRef}
        className="pixel-slider-canvas"
        aria-hidden="true"
      />
      <span
        className={`pixel-slider-tip${tipPlacement === 'bottom' ? ' is-bottom' : ''}`}
        style={{ left: `${Math.max(10, Math.min(90, thumbPct))}%` }}
        aria-hidden="true"
      >
        {formatValue(clampedValue)}
      </span>
      <input
        type="range"
        className="pixel-slider-range"
        min={min}
        max={max}
        step={step}
        value={clampedValue}
        aria-label={ariaLabel}
        disabled={disabled}
        onPointerDown={() => {
          scrubbingRef.current = true;
          setScrubbing(true);
        }}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={() => {
          scrubbingRef.current = false;
          setScrubbing(false);
        }}
        onBlur={() => {
          scrubbingRef.current = false;
          setScrubbing(false);
        }}
        onKeyUp={() => {
          scrubbingRef.current = false;
          setScrubbing(false);
        }}
      />
    </div>
  );
};
