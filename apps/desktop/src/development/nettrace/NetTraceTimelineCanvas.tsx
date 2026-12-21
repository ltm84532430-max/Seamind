import { useEffect, useRef } from 'react';
import type { Bucket } from './types';
import { formatClockTime, formatMs } from './types';

export interface TimelineChartProps {
  buckets: Bucket[];
  fromMs: number;
  toMs: number;
  warnMs: number;
  badMs: number;
  silent?: boolean;
  paused?: boolean;
  hideHint?: boolean;
  compact?: boolean;
  height?: number;
  title?: string;
  subtitle?: string;
  hoverIndex?: number | null;
  onHoverIndex?: (idx: number | null) => void;
  selectedRange?: [number, number] | null;
  onSelectRange?: (range: [number, number] | null) => void;
}

interface Palette {
  bg: string;
  grid: string;
  ink: string;
  muted: string;
  accent: string;
  danger: string;
  warning: string;
  success: string;
  selection: string;
}

function readThemePalette(el: HTMLElement): Palette {
  const cs = getComputedStyle(el);
  const pick = (name: string, fb: string) =>
    cs.getPropertyValue(name).trim() || fb;
  return {
    bg: pick('--ui-surface-canvas', '#14171a'),
    grid: pick('--ui-border-subtle', 'rgba(148,163,184,0.18)'),
    ink: pick('--ui-ink-primary', '#e2e8f0'),
    muted: pick('--ui-ink-muted', '#94a3b8'),
    accent: pick('--ui-accent-solid', '#14b8a6'),
    danger: pick('--ui-danger', '#ef4444'),
    warning: pick('--ui-warning', '#f59e0b'),
    success: pick('--ui-success', '#22c55e'),
    selection: pick('--ui-accent-soft', 'rgba(20,184,166,0.18)'),
  };
}

function niceCeil(raw: number): number {
  const v = Math.max(10, raw * 1.12);
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const norm = v / exp;
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const step = steps.find((s) => s >= norm) ?? 10;
  return step * exp;
}

export function NetTraceTimelineCanvas({
  buckets,
  fromMs,
  toMs,
  warnMs,
  badMs,
  silent = false,
  paused = false,
  hideHint = false,
  compact = false,
  height = compact ? 30 : 126,
  title,
  subtitle,
  hoverIndex = null,
  onHoverIndex,
  selectedRange = null,
  onSelectRange,
}: TimelineChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartIdx = useRef<number | null>(null);
  const dragCurIdx = useRef<number | null>(null);

  const padL = compact ? 2 : 48;
  const padR = compact ? 2 : 12;
  const padT = compact ? 3 : 8;
  const padB = compact ? 3 : 22;
  const jitterH = compact ? 0 : 14;
  const laneGap = compact ? 0 : 10;

  const indexFromClientX = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas || buckets.length === 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const plotW = Math.max(1, rect.width - padL - padR);
    const x = clientX - rect.left - padL;
    const f = Math.max(0, Math.min(0.9999, x / plotW));
    return Math.floor(f * buckets.length);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(60, Math.floor(rect.width));
      const h = height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (
        canvas.width !== Math.round(w * dpr) ||
        canvas.height !== Math.round(h * dpr)
      ) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      const pal = readThemePalette(wrap);
      ctx.clearRect(0, 0, w, h);

      const plotL = padL;
      const plotR = w - padR;
      const plotW = Math.max(1, plotR - plotL);
      const mainT = padT + (compact ? 0 : jitterH + laneGap);
      const mainB = h - padB;
      const mainH = Math.max(12, mainB - mainT);

      // Silent hop diagonal hatch pattern
      if (silent) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(plotL, mainT, plotW, mainH);
        ctx.clip();
        ctx.strokeStyle = pal.grid;
        ctx.lineWidth = 1;
        for (let x = plotL - mainH; x < plotR + mainH; x += 8) {
          ctx.beginPath();
          ctx.moveTo(x, mainB);
          ctx.lineTo(x + mainH, mainT);
          ctx.stroke();
        }
        ctx.restore();
        if (!compact) {
          ctx.fillStyle = pal.muted;
          ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
          ctx.fillText(
            '静默跳（不回复 ICMP，无独立延迟曲线）',
            plotL + 10,
            mainT + mainH / 2 + 4,
          );
        }
        ctx.restore();
        return;
      }

      const n = buckets.length;
      if (n === 0) {
        ctx.restore();
        return;
      }
      const bw = plotW / n;

      // Compute scale ceiling
      let peak = 0;
      for (const b of buckets) {
        const top = b.maxMs ?? b.avgMs ?? 0;
        if (top > peak) peak = top;
      }
      const yMax = niceCeil(Math.max(peak, compact ? 20 : 30));
      const yOf = (ms: number) =>
        mainB - Math.max(0, Math.min(1, ms / yMax)) * mainH;

      // Subtle warn/bad threshold bands on full charts
      if (!compact) {
        if (warnMs < yMax) {
          const yWarn = yOf(warnMs);
          const yBad = badMs < yMax ? yOf(badMs) : mainT;
          ctx.fillStyle = pal.warning;
          ctx.globalAlpha = 0.06;
          ctx.fillRect(plotL, yBad, plotW, Math.max(0, yWarn - yBad));
          if (badMs < yMax) {
            ctx.fillStyle = pal.danger;
            ctx.globalAlpha = 0.07;
            ctx.fillRect(plotL, mainT, plotW, Math.max(0, yBad - mainT));
          }
          ctx.globalAlpha = 1;
        }

        // Horizontal Y ticks (aligned inside plot bounds so top tick never collides with jitter label)
        ctx.strokeStyle = pal.grid;
        ctx.lineWidth = 1;
        ctx.fillStyle = pal.muted;
        ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'right';
        for (const frac of [0, 0.5, 1]) {
          const y = mainT + frac * mainH;
          const val = yMax * (1 - frac);
          ctx.beginPath();
          ctx.moveTo(plotL, y + 0.5);
          ctx.lineTo(plotR, y + 0.5);
          ctx.stroke();
          const labelY = frac === 0 ? y + 7 : frac === 1 ? y - 2 : y + 3;
          ctx.fillText(`${Math.round(val)}`, plotL - 6, labelY);
        }
        ctx.textAlign = 'left';

        // Jitter strip baseline
        ctx.strokeStyle = pal.grid;
        ctx.beginPath();
        ctx.moveTo(plotL, padT + jitterH + 0.5);
        ctx.lineTo(plotR, padT + jitterH + 0.5);
        ctx.stroke();
      }

      // Selected time range highlight
      if (!compact && selectedRange && toMs > fromMs) {
        const [rA, rB] = selectedRange;
        const x1 =
          plotL + ((Math.max(fromMs, rA) - fromMs) / (toMs - fromMs)) * plotW;
        const x2 =
          plotL + ((Math.min(toMs, rB) - fromMs) / (toMs - fromMs)) * plotW;
        if (x2 > x1) {
          ctx.fillStyle = pal.selection;
          ctx.fillRect(x1, padT, x2 - x1, mainB - padT);
          ctx.strokeStyle = pal.accent;
          ctx.lineWidth = 1;
          ctx.strokeRect(x1 + 0.5, padT + 0.5, x2 - x1 - 1, mainB - padT - 1);
        }
      }

      // 1. Loss columns (red full-height) & partial rate-limit marks (amber bottom ticks)
      for (let i = 0; i < n; i++) {
        const b = buckets[i];
        const x = plotL + i * bw;
        if (b.lostPath > 0) {
          const ratio = b.lostPath / Math.max(1, b.sent);
          ctx.fillStyle = pal.danger;
          ctx.globalAlpha = compact ? 0.65 : 0.26 + 0.62 * ratio;
          ctx.fillRect(x, mainT, Math.max(bw, 1.4), mainH);
          ctx.globalAlpha = 1;
        } else if (b.lostPartial > 0) {
          ctx.fillStyle = pal.warning;
          ctx.globalAlpha = 0.85;
          const th = compact ? 5 : 7;
          ctx.fillRect(x, mainB - th, Math.max(bw * 0.72, 1.4), th);
          ctx.globalAlpha = 1;
        }
      }

      // 2. Min-max latency envelope on full charts
      if (!compact) {
        ctx.fillStyle = pal.accent;
        ctx.globalAlpha = 0.14;
        let run: Array<{ x: number; yLo: number; yHi: number }> = [];
        const flushBand = () => {
          if (run.length >= 2) {
            ctx.beginPath();
            ctx.moveTo(run[0].x, run[0].yHi);
            for (let k = 1; k < run.length; k++)
              ctx.lineTo(run[k].x, run[k].yHi);
            for (let k = run.length - 1; k >= 0; k--)
              ctx.lineTo(run[k].x, run[k].yLo);
            ctx.closePath();
            ctx.fill();
          }
          run = [];
        };
        for (let i = 0; i < n; i++) {
          const b = buckets[i];
          if (b.minMs != null && b.maxMs != null && b.lostPath === 0) {
            run.push({
              x: plotL + (i + 0.5) * bw,
              yLo: yOf(b.minMs),
              yHi: yOf(b.maxMs),
            });
          } else {
            flushBand();
          }
        }
        flushBand();
        ctx.globalAlpha = 1;
      }

      // 3. Top jitter strip on full charts
      if (!compact) {
        let maxJit = 2;
        for (const b of buckets) {
          if (b.jitterMs != null && b.jitterMs > maxJit) maxJit = b.jitterMs;
        }
        ctx.fillStyle = pal.warning;
        ctx.globalAlpha = 0.7;
        for (let i = 0; i < n; i++) {
          const j = buckets[i].jitterMs;
          if (j != null && j > 0) {
            const jh = Math.max(1.5, (j / maxJit) * (jitterH - 2));
            ctx.fillRect(
              plotL + i * bw,
              padT + jitterH - jh,
              Math.max(bw * 0.75, 1.2),
              jh,
            );
          }
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.muted;
        ctx.font = '9.5px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('抖动', plotL - 6, padT + jitterH - 3);
        ctx.textAlign = 'left';
      }

      const hasSamples = buckets.some(
        (b) => b.avgMs != null || b.lostPath > 0 || b.lostPartial > 0,
      );
      if (!compact && !hasSamples) {
        ctx.fillStyle = pal.muted;
        ctx.font = '11.5px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          paused
            ? '当前目标已暂停探测，点击表格中的“恢复”继续采样'
            : '正在等待首批探测样本…',
          plotL + plotW / 2,
          mainT + mainH / 2 + 4,
        );
        ctx.textAlign = 'left';
      }

      // 4. Average latency line (breaks on unmeasured gaps or full-loss buckets)
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = compact ? 1.4 : 1.8;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let penDown = false;
      let gapRun = 0;
      for (let i = 0; i < n; i++) {
        const b = buckets[i];
        if (b.avgMs != null) {
          const x = plotL + (i + 0.5) * bw;
          const y = yOf(b.avgMs);
          if (!penDown || gapRun > 2) {
            ctx.moveTo(x, y);
            penDown = true;
          } else {
            ctx.lineTo(x, y);
          }
          gapRun = 0;
        } else {
          if (b.lostPath > 0) {
            penDown = false;
          }
          gapRun++;
        }
      }
      ctx.stroke();

      // 5. X-axis time ticks on full charts
      if (!compact) {
        const withDate = toMs - fromMs >= 12 * 3600 * 1000;
        ctx.fillStyle = pal.muted;
        ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
        const ticks = Math.min(6, Math.max(3, Math.floor(plotW / 120)));
        for (let t = 0; t <= ticks; t++) {
          const frac = t / ticks;
          const x = plotL + frac * plotW;
          const ts = fromMs + frac * (toMs - fromMs);
          ctx.textAlign = t === 0 ? 'left' : t === ticks ? 'right' : 'center';
          ctx.fillText(formatClockTime(ts, withDate), x, h - 5);
        }
        ctx.textAlign = 'left';
      }

      // 6. Synchronized hover crosshair & dot
      if (!compact && hoverIndex != null && hoverIndex >= 0 && hoverIndex < n) {
        const x = plotL + (hoverIndex + 0.5) * bw;
        ctx.strokeStyle = pal.muted;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, mainB);
        ctx.stroke();
        ctx.setLineDash([]);

        const b = buckets[hoverIndex];
        if (b.avgMs != null) {
          const y = yOf(b.avgMs);
          ctx.fillStyle = pal.accent;
          ctx.beginPath();
          ctx.arc(x, y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [
    buckets,
    fromMs,
    toMs,
    warnMs,
    badMs,
    silent,
    paused,
    compact,
    height,
    hoverIndex,
    selectedRange,
    padL,
    padR,
    padT,
    padB,
    jitterH,
    laneGap,
  ]);

  const hoveredBucket =
    !compact &&
    hoverIndex != null &&
    hoverIndex >= 0 &&
    hoverIndex < buckets.length
      ? buckets[hoverIndex]
      : null;

  return (
    <div ref={wrapRef} className={compact ? 'nt-spark-wrap' : 'nt-chart-card'}>
      {!compact && (title || hoveredBucket) && (
        <div className="nt-chart-head">
          <div className="nt-chart-title-group">
            {title && <span className="nt-chart-title">{title}</span>}
            {subtitle && <span className="nt-chart-sub">{subtitle}</span>}
          </div>
          {hoveredBucket ? (
            <div className="nt-chart-readout">
              <span>
                {formatClockTime(
                  hoveredBucket.tsMs,
                  toMs - fromMs >= 12 * 3600 * 1000,
                )}
              </span>
              <span>均 {formatMs(hoveredBucket.avgMs)} ms</span>
              <span>
                范围 {formatMs(hoveredBucket.minMs)}–
                {formatMs(hoveredBucket.maxMs)}
              </span>
              {hoveredBucket.jitterMs != null && (
                <span>抖动 {formatMs(hoveredBucket.jitterMs)}</span>
              )}
              {hoveredBucket.lostPath > 0 && (
                <span className="nt-text-danger">
                  丢包 {hoveredBucket.lostPath}/{hoveredBucket.sent}
                </span>
              )}
              {hoveredBucket.lostPath === 0 &&
                hoveredBucket.lostPartial > 0 && (
                  <span className="nt-text-warn">
                    限速未回 {hoveredBucket.lostPartial}/{hoveredBucket.sent}
                  </span>
                )}
            </div>
          ) : !hideHint ? (
            <div className="nt-chart-hint">拖拽框选时段以联动过滤统计</div>
          ) : null}
        </div>
      )}
      <canvas
        ref={canvasRef}
        className={compact ? 'nt-spark-canvas' : 'nt-chart-canvas'}
        onPointerMove={
          compact
            ? undefined
            : (e) => {
                const idx = indexFromClientX(e.clientX);
                onHoverIndex?.(idx);
                if (
                  dragStartIdx.current != null &&
                  onSelectRange &&
                  buckets.length > 0
                ) {
                  dragCurIdx.current = idx;
                  const a = Math.min(dragStartIdx.current, idx);
                  const b = Math.max(dragStartIdx.current, idx);
                  if (b > a) {
                    const step = (toMs - fromMs) / buckets.length;
                    onSelectRange([
                      Math.round(fromMs + a * step),
                      Math.round(fromMs + (b + 1) * step),
                    ]);
                  }
                }
              }
        }
        onPointerLeave={
          compact
            ? undefined
            : () => {
                onHoverIndex?.(null);
                dragStartIdx.current = null;
                dragCurIdx.current = null;
              }
        }
        onPointerDown={
          compact || !onSelectRange
            ? undefined
            : (e) => {
                if (e.button !== 0) return;
                dragStartIdx.current = indexFromClientX(e.clientX);
                dragCurIdx.current = dragStartIdx.current;
                e.currentTarget.setPointerCapture(e.pointerId);
              }
        }
        onPointerUp={
          compact || !onSelectRange
            ? undefined
            : (e) => {
                if (
                  dragStartIdx.current != null &&
                  dragCurIdx.current === dragStartIdx.current &&
                  selectedRange
                ) {
                  onSelectRange(null);
                }
                dragStartIdx.current = null;
                dragCurIdx.current = null;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }
        }
      />
    </div>
  );
}
