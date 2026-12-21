import { useEffect, useRef } from 'react';
import type { HistoryStripSnapshot } from './types';
import { formatClockTime } from './types';

interface HistoryStripProps {
  strip: HistoryStripSnapshot | null;
  days: number;
  onChangeDays: (days: number) => void;
  windowSecs: number;
  endMs: number | null;
  nowMs: number;
  onSeekEndMs: (endMs: number | null) => void;
}

export function NetTraceHistoryStrip({
  strip,
  days,
  onChangeDays,
  windowSecs,
  endMs,
  nowMs,
  onSeekEndMs,
}: HistoryStripProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isLive = endMs == null;
  const activeEnd = endMs ?? nowMs;
  const winMs = windowSecs * 1000;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap || !strip) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width));
      const h = 22;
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
      const cs = getComputedStyle(wrap);
      const danger = cs.getPropertyValue('--ui-danger').trim() || '#ef4444';
      const accent =
        cs.getPropertyValue('--ui-accent-solid').trim() || '#14b8a6';
      const border =
        cs.getPropertyValue('--ui-border-default').trim() || '#334155';

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cells = strip.cells;
      const n = Math.max(1, cells.length);
      const cw = w / n;

      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const x = i * cw;
        if (c.rounds === 0) continue;
        // Base activity bar
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.24;
        ctx.fillRect(x, 6, Math.max(cw - 0.5, 1), h - 8);
        // Loss overlay proportional to lossPct
        if (c.lostRounds > 0) {
          const barH = Math.max(4, (Math.min(100, c.lossPct) / 100) * (h - 4));
          ctx.fillStyle = danger;
          ctx.globalAlpha = 0.45 + 0.5 * Math.min(1, c.lossPct / 40);
          ctx.fillRect(x, h - 1 - barH, Math.max(cw, 1.5), barH);
        }
        ctx.globalAlpha = 1;
      }

      // Highlight currently viewed window frame on the strip
      const span = Math.max(1, strip.toMs - strip.fromMs);
      const winStart = activeEnd - winMs;
      const fx1 = Math.max(0, ((winStart - strip.fromMs) / span) * w);
      const fx2 = Math.min(w, ((activeEnd - strip.fromMs) / span) * w);
      const fw = Math.max(8, fx2 - fx1);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.14;
      ctx.fillRect(Math.min(fx1, w - fw), 1, fw, h - 2);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(fx1, w - fw) + 0.75, 1.25, fw - 1.5, h - 2.5);

      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [strip, activeEnd, winMs]);

  const seekByClick = (clientX: number) => {
    if (!strip || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const f = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)),
    );
    const clickedCenter = strip.fromMs + f * (strip.toMs - strip.fromMs);
    const nextEnd = Math.round(clickedCenter + winMs / 2);
    if (nextEnd >= nowMs - 10_000) {
      onSeekEndMs(null);
    } else {
      onSeekEndMs(Math.max(strip.fromMs + winMs, nextEnd));
    }
  };

  const stepWindow = (dir: -1 | 1) => {
    const step = Math.round(winMs * 0.75);
    const nextEnd = activeEnd + dir * step;
    if (nextEnd >= nowMs - 5_000) {
      onSeekEndMs(null);
    } else {
      onSeekEndMs(nextEnd);
    }
  };

  return (
    <section className="nt-history-bar" aria-label="历史回放时间条">
      <div className="nt-history-controls">
        <span className="nt-history-label">历史</span>
        <div className="nt-seg-group" role="group" aria-label="历史跨度">
          {[
            { d: 1, label: '24h' },
            { d: 7, label: '7d' },
            { d: 30, label: '30d' },
          ].map((opt) => (
            <button
              key={opt.d}
              type="button"
              className={days === opt.d ? 'is-active' : undefined}
              onClick={() => onChangeDays(opt.d)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="nt-history-nav">
          <button
            type="button"
            className="nt-btn-ghost"
            title="向前平移一个窗口"
            onClick={() => stepWindow(-1)}
          >
            ◀
          </button>
          <button
            type="button"
            className="nt-btn-ghost"
            title="向后平移一个窗口"
            disabled={isLive}
            onClick={() => stepWindow(1)}
          >
            ▶
          </button>
          <button
            type="button"
            className={isLive ? 'nt-live-pill is-live' : 'nt-live-pill'}
            onClick={() => onSeekEndMs(null)}
          >
            {isLive ? '● 实时' : '回到实时'}
          </button>
        </div>
      </div>
      <div ref={wrapRef} className="nt-history-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="nt-history-canvas"
          onClick={(e) => seekByClick(e.clientX)}
          title="点击任意时段立即回放该窗口内的路由与丢包快照"
        />
      </div>
      {!isLive && (
        <span className="nt-history-range">
          {formatClockTime(activeEnd - winMs, true)} ~{' '}
          {formatClockTime(activeEnd, true)}
        </span>
      )}
    </section>
  );
}
