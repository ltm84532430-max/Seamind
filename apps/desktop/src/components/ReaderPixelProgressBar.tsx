import React, { useEffect, useRef, useState } from 'react';
import './reader-pixel-progress.css';

interface ReaderPixelProgressBarProps {
  pageNumber: number;
  pageCount: number;
  progress?: number;
  bookmarkPages?: readonly number[];
  disabled?: boolean;
  onSeekPage?: (pageNumber: number) => void;
  onStepPage?: (delta: -1 | 1) => void;
  onScrubPageChange?: (pageNumber: number | null) => void;
}

const EMPTY_BOOKMARK_PAGES: readonly number[] = [];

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
  varName: string,
  fallback: [number, number, number],
): [number, number, number] {
  try {
    const raw = getComputedStyle(element).getPropertyValue(varName).trim();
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
 * Geek dot-matrix progress bar with Bayer-dithered pixel frontier & dissolving micro-pixels.
 * Bound strictly to the active theme's monochrome --accent & --muted tokens (zero plastic RGB).
 */
export const ReaderPixelProgressBar: React.FC<ReaderPixelProgressBarProps> = ({
  pageNumber,
  pageCount,
  progress,
  bookmarkPages = EMPTY_BOOKMARK_PAGES,
  disabled = false,
  onSeekPage,
  onStepPage,
  onScrubPageChange,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const wheelCooldownRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particlesRef = useRef<DissolvePixel[]>([]);
  const visualRatioRef = useRef<number>(0);
  const targetRatioRef = useRef<number>(0);
  const prevPageRef = useRef<number>(pageNumber);
  const hoveredRef = useRef<boolean>(false);
  const scrubbingRef = useRef<boolean>(false);
  const redrawRef = useRef<(() => void) | null>(null);
  const colorsRef = useRef<{
    accent: [number, number, number];
    muted: [number, number, number];
    ink: [number, number, number];
  }>({
    accent: [94, 234, 212],
    muted: [148, 163, 184],
    ink: [241, 245, 249],
  });
  const bookmarksRef = useRef<readonly number[]>(bookmarkPages);
  bookmarksRef.current = bookmarkPages;
  const pageCountRef = useRef<number>(pageCount);
  pageCountRef.current = pageCount;

  const [scrubPage, setScrubPage] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);

  const activePage = scrubPage ?? pageNumber;
  const targetRatio =
    progress ??
    (pageCount > 1
      ? Math.max(0, Math.min(1, (activePage - 1) / (pageCount - 1)))
      : pageCount === 1
        ? 1
        : 0);
  targetRatioRef.current = targetRatio;

  const displayPct = Math.round(
    (progress ?? (pageCount ? activePage / pageCount : 0)) * 100,
  );

  // Emit a clean pixel-dissolve shed burst whenever page changes
  useEffect(() => {
    const prev = prevPageRef.current;
    prevPageRef.current = activePage;
    if (prev === activePage || pageCount <= 1) return;
    const host = wrapRef.current;
    if (!host) return;
    const width = host.clientWidth;
    if (width <= 8) return;
    const headX = Math.max(4, Math.min(width - 4, targetRatio * width));
    const direction = activePage >= prev ? 1 : -1;
    const burst = particlesRef.current;
    for (let i = 0; i < 14; i += 1) {
      if (burst.length >= 44) break;
      burst.push({
        x: headX + (Math.random() - 0.3) * 8,
        y: 13 + (Math.random() - 0.5) * 10,
        vx: direction * (16 + Math.random() * 34) + (Math.random() - 0.3) * 10,
        vy: (Math.random() - 0.5) * 22,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.52,
        size: 2,
        flickerPhase: Math.random() * Math.PI * 2,
      });
    }
    redrawRef.current?.();
  }, [activePage, pageCount, targetRatio]);

  // Ensure static redraws happen under prefers-reduced-motion when props change
  useEffect(() => {
    redrawRef.current?.();
  }, [activePage, pageCount, bookmarkPages, hovered]);

  // Main pixel-matrix & dissolve animation loop
  useEffect(() => {
    const host = wrapRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    const refreshThemeColors = () => {
      colorsRef.current = {
        accent: sampleCssRgb(host, '--accent', [94, 234, 212]),
        muted: sampleCssRgb(host, '--muted', [148, 163, 184]),
        ink: sampleCssRgb(host, '--ink', [241, 245, 249]),
      };
    };
    refreshThemeColors();

    // Observe theme attribute changes on .app-shell so palette updates live
    const appShell = host.closest('.app-shell') ?? document.documentElement;
    const themeObserver = new MutationObserver(refreshThemeColors);
    themeObserver.observe(appShell, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-theme-base', 'style', 'class'],
    });

    let width = Math.max(1, host.clientWidth);
    const height = 28;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncCanvasSize = () => {
      width = Math.max(1, Math.floor(host.clientWidth));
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
    let spawnAccumulator = 0;
    const STEP = 4; // 2px square dot + 2px pixel gap
    const PX = 2;
    const ROWS_Y = [9, 13, 17]; // 3-row centered dot matrix inside 28px height

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Smoothly chase target ratio (instant when scrubbing)
      const target = targetRatioRef.current;
      if (scrubbingRef.current || reducedMotion) {
        visualRatioRef.current = target;
      } else {
        visualRatioRef.current +=
          (target - visualRatioRef.current) * Math.min(1, dt * 16);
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

      // 1. Draw crisp 3-row dot-matrix + Bayer 4x4 ordered-dither pixel-dissolve frontier
      const dissolveStart = -8;
      const dissolveLead = 44;
      const timeStep = reducedMotion ? 0 : Math.floor(now / 150);
      const OUTER_ROWS_Y = [5, 21]; // Sparse vertical dissolve dust rows near the frontier

      for (
        let gx = padX, col = 0;
        gx <= width - padX - PX;
        gx += STEP, col += 1
      ) {
        const distFromHead = gx - headX;

        for (let r = 0; r < ROWS_Y.length; r += 1) {
          const gy = ROWS_Y[r];

          if (distFromHead <= dissolveStart) {
            // Structured 3-row monochrome pixel matrix
            const baseAlpha = r === 1 ? 0.94 : 0.66;
            const subtlePulse =
              !reducedMotion && (col + timeStep) % 34 === 0 ? 0.14 : 0;
            const alpha = Math.min(1, baseAlpha + subtlePulse);
            ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${alpha.toFixed(2)})`;
            ctx.fillRect(gx, gy, PX, PX);
          } else if (distFromHead <= dissolveLead) {
            // Ordered Bayer 4x4 pixel-dissolve zone: dense beam erodes cleanly into empty space
            const t =
              (distFromHead - dissolveStart) / (dissolveLead - dissolveStart);
            const rowBias = r === 1 ? 1.0 : 0.78;
            const density = Math.pow(1 - t, 1.45) * rowBias;
            const bayerThreshold =
              (BAYER_4X4[(r + (timeStep & 1)) & 3][(col + timeStep) & 3] +
                0.5) /
              16;
            if (density > bayerThreshold) {
              // Quantized 4-step pixel brightness for authentic retro raster feel
              const rawAlpha = Math.max(0.25, density * 0.96);
              const qAlpha = Math.max(0.25, Math.round(rawAlpha * 4) / 4);
              ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${qAlpha.toFixed(2)})`;
              ctx.fillRect(gx, gy, PX, PX);
            } else if (r === 1) {
              // Quiet center guide pixel where the bar has already dissolved away
              ctx.fillStyle = `rgba(${mr}, ${mg}, ${mb}, 0.22)`;
              ctx.fillRect(gx, gy, PX, PX);
            }
          } else if (r === 1) {
            // Unread quiet single-row pixel track
            ctx.fillStyle = `rgba(${mr}, ${mg}, ${mb}, 0.24)`;
            ctx.fillRect(gx, gy, PX, PX);
          }
        }

        // Subtle outer vertical pixel-erosion specks hugging the dissolve frontier
        if (distFromHead >= -4 && distFromHead <= 26) {
          const edgeFade = 1 - Math.abs(distFromHead - 8) / 22;
          for (let oi = 0; oi < OUTER_ROWS_Y.length; oi += 1) {
            const bayerOuter =
              (BAYER_4X4[(oi + 2 + (timeStep & 1)) & 3][
                (col * 3 + timeStep) & 3
              ] +
                0.5) /
              16;
            if (edgeFade * 0.34 > bayerOuter) {
              ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.5)`;
              ctx.fillRect(gx, OUTER_ROWS_Y[oi], PX, PX);
            }
          }
        }
      }

      // 2. Spawn & step ambient drifting dissolve pixels peeling off the frontier
      if (!reducedMotion && pageCountRef.current > 0) {
        const spawnRate = hoveredRef.current || scrubbingRef.current ? 16 : 8;
        spawnAccumulator += dt * spawnRate;
        const particles = particlesRef.current;
        while (spawnAccumulator >= 1) {
          spawnAccumulator -= 1;
          if (particles.length < 32) {
            particles.push({
              x: headX + (Math.random() - 0.15) * 6,
              y: ROWS_Y[Math.floor(Math.random() * ROWS_Y.length)],
              vx: 12 + Math.random() * 24,
              vy: (Math.random() - 0.5) * 14,
              life: 0,
              maxLife: 0.5 + Math.random() * 0.65,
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
          const rawAlpha = Math.pow(1 - t, 1.35) * 0.92 * flicker;
          // 4-step quantized pixel alpha (no smooth anti-aliased fade)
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

      // 3. Bookmark pixel pips along the top edge of the matrix
      const total = pageCountRef.current;
      if (total > 1) {
        const bms = bookmarksRef.current;
        for (let i = 0; i < bms.length; i += 1) {
          const bmRatio = Math.max(0, Math.min(1, (bms[i] - 1) / (total - 1)));
          const bx = Math.round((padX + bmRatio * usableW) / 2) * 2;
          ctx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, 0.85)`;
          ctx.fillRect(bx, 2, 2, 2);
          ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.55)`;
          ctx.fillRect(bx, 4, 2, 2);
        }
      }

      // 4. Razor-sharp terminal pixel cursor at headX (zero blurry glow, zero plastic orb)
      const cursorX = Math.round(headX / 2) * 2;
      const activeCursor = hoveredRef.current || scrubbingRef.current;
      const cursorH = activeCursor ? 14 : 10;
      const cursorY = Math.round((height - cursorH) / 2);
      ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 1)`;
      ctx.fillRect(cursorX, cursorY, 2, cursorH);
      if (activeCursor) {
        // Subtle 1-pixel stepped crosshair cap when hovering/scrubbing
        ctx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, 0.78)`;
        ctx.fillRect(cursorX, cursorY - 2, 2, 2);
        ctx.fillRect(cursorX, cursorY + cursorH, 2, 2);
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
      if (reducedMotion) {
        startLoop();
      }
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
  }, []);

  const thumbPct = targetRatio * 100;

  return (
    <div
      ref={wrapRef}
      className={`reader-pixel-progress-wrap${scrubPage !== null ? ' is-scrubbing' : ''}${hovered ? ' is-hovered' : ''}${disabled ? ' is-disabled' : ''}`}
      role={onSeekPage ? undefined : 'progressbar'}
      aria-label={onSeekPage ? undefined : '阅读进度'}
      aria-valuenow={onSeekPage || disabled ? undefined : displayPct}
      onPointerEnter={() => {
        hoveredRef.current = true;
        setHovered(true);
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
        setHovered(false);
      }}
      onWheel={(event) => {
        if (disabled || event.deltaY === 0 || (onSeekPage && pageCount < 2)) {
          return;
        }
        if (
          !onSeekPage &&
          (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY))
        ) {
          return;
        }
        const now = performance.now();
        if (now < wheelCooldownRef.current) return;
        wheelCooldownRef.current = now + 140;
        const delta: -1 | 1 = event.deltaY > 0 ? 1 : -1;
        if (onStepPage) {
          onStepPage(delta);
        } else if (onSeekPage) {
          const next = Math.max(1, Math.min(pageCount, pageNumber + delta));
          if (next !== pageNumber) onSeekPage(next);
        }
      }}
    >
      <canvas
        ref={canvasRef}
        className="reader-pixel-canvas"
        aria-hidden="true"
      />
      <span
        className="reader-pixel-scrub-tip"
        style={{ left: `${Math.max(6, Math.min(94, thumbPct))}%` }}
        aria-hidden="true"
      >
        {pageCount > 0 &&
          `${String(activePage).padStart(2, '0')}/${String(pageCount).padStart(2, '0')} · `}
        {displayPct}%
      </span>
      {onSeekPage && (
        <input
          type="range"
          className="reader-pixel-range"
          min={1}
          max={Math.max(1, pageCount)}
          step={1}
          value={activePage}
          aria-label="阅读进度"
          disabled={disabled}
          onPointerDown={() => {
            scrubbingRef.current = true;
            setScrubPage(pageNumber);
            onScrubPageChange?.(pageNumber);
          }}
          onChange={(event) => {
            const next = Number(event.target.value);
            setScrubPage(next);
            onScrubPageChange?.(next);
            onSeekPage(next);
          }}
          onPointerUp={() => {
            scrubbingRef.current = false;
            setScrubPage(null);
            onScrubPageChange?.(null);
          }}
          onBlur={() => {
            scrubbingRef.current = false;
            setScrubPage(null);
            onScrubPageChange?.(null);
          }}
          onKeyUp={() => {
            scrubbingRef.current = false;
            setScrubPage(null);
            onScrubPageChange?.(null);
          }}
        />
      )}
    </div>
  );
};
