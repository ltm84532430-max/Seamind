import { frames } from '../../performance/scheduler/frame-scheduler';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildMapNodes,
  buildPacketClock,
  decodeLandRings,
  detectLongJump,
  fitProjectionToNodes,
  layoutMapGeometry,
  packetPointAt,
  projectGreatCircle,
  redactTraceForExport,
  type EqualEarthProjection,
  type ScreenPt,
} from './geo-projection';
import type { HomeLocation, TraceHopRow, TraceSnapshot } from './types';
import { formatMs, hopStatusLabel } from './types';

interface RouteMapProps {
  trace: TraceSnapshot;
  selectedTtl: number | null;
  onSelectTtl: (ttl: number) => void;
  onSetHome: (lat: number | null, lon: number | null) => void;
  onSaveRedactedPng: (dataUrl: string, host: string) => void;
  onExportPngReady?: (captureFn: () => string | null) => void;
}

interface MapPalette {
  ocean: string;
  land: string;
  landStroke: string;
  grid: string;
  ink: string;
  muted: string;
  accent: string;
  danger: string;
  warning: string;
  success: string;
  card: string;
  border: string;
}

function readMapPalette(el: HTMLElement | null, forceDark = false): MapPalette {
  if (forceDark || !el) {
    return {
      ocean: '#0d1117',
      land: '#1c2430',
      landStroke: '#2d3a4b',
      grid: 'rgba(148,163,184,0.12)',
      ink: '#f1f5f9',
      muted: '#94a3b8',
      accent: '#2dd4bf',
      danger: '#f87171',
      warning: '#fbbf24',
      success: '#4ade80',
      card: 'rgba(15,23,42,0.88)',
      border: '#334155',
    };
  }
  const cs = getComputedStyle(el);
  const pick = (k: string, fb: string) => cs.getPropertyValue(k).trim() || fb;
  return {
    ocean: pick('--ui-surface-app', '#0f1419'),
    land: pick('--ui-surface-elevated', '#1f2937'),
    landStroke: pick('--ui-border-default', '#334155'),
    grid: pick('--ui-border-subtle', 'rgba(148,163,184,0.14)'),
    ink: pick('--ui-ink-primary', '#e2e8f0'),
    muted: pick('--ui-ink-muted', '#94a3b8'),
    accent: pick('--ui-accent-solid', '#14b8a6'),
    danger: pick('--ui-danger', '#ef4444'),
    warning: pick('--ui-warning', '#f59e0b'),
    success: pick('--ui-success', '#22c55e'),
    card: pick('--ui-surface-card', '#161b22'),
    border: pick('--ui-border-default', '#334155'),
  };
}

function renderMapToCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pal: MapPalette,
  hops: TraceHopRow[],
  home: HomeLocation | null,
  originTtl: number | null,
  selectedTtl: number | null,
  proj: EqualEarthProjection,
  packetPt: ScreenPt | null,
  packetLost: boolean,
  exportHeader?: { title: string; subtitle: string; redacted: boolean },
) {
  const landRings = decodeLandRings();
  const nodes = buildMapNodes(hops, home);
  const { groups, segments } = layoutMapGeometry(nodes, proj, w, h, originTtl);

  // 1. Ocean background
  ctx.fillStyle = pal.ocean;
  ctx.fillRect(0, 0, w, h);

  // 2. Graticule (every 30° lon / 20° lat)
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  for (let lat = -60; lat <= 60; lat += 20) {
    ctx.beginPath();
    let started = false;
    let prevX = 0;
    for (let lon = -180; lon <= 180; lon += 6) {
      const [x, y] = proj.project([lon, lat]);
      if (!started || Math.abs(x - prevX) > w * 0.4) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      prevX = x;
    }
    ctx.stroke();
  }
  for (let lon = -180; lon < 180; lon += 30) {
    ctx.beginPath();
    let started = false;
    let prevX = 0;
    for (let lat = -80; lat <= 80; lat += 5) {
      const [x, y] = proj.project([lon, lat]);
      if (!started || Math.abs(x - prevX) > w * 0.4) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      prevX = x;
    }
    ctx.stroke();
  }

  // 3. Natural Earth 1:110m continents
  ctx.fillStyle = pal.land;
  ctx.strokeStyle = pal.landStroke;
  ctx.lineWidth = 0.85;
  for (const ring of landRings) {
    ctx.beginPath();
    let sub: ScreenPt[] = [];
    const flushSub = () => {
      if (sub.length >= 3) {
        ctx.moveTo(sub[0][0], sub[0][1]);
        for (let i = 1; i < sub.length; i++) ctx.lineTo(sub[i][0], sub[i][1]);
        ctx.closePath();
      }
      sub = [];
    };
    for (const ll of ring) {
      const pt = proj.project(ll);
      if (
        sub.length > 0 &&
        Math.abs(pt[0] - sub[sub.length - 1][0]) > w * 0.4
      ) {
        flushSub();
      }
      sub.push(pt);
    }
    flushSub();
    ctx.fill();
    ctx.stroke();
  }

  // 4. Dotted anycast pointer from anchored destination toward its DB coordinate
  for (const n of nodes) {
    if (n.kind === 'anchored' && n.ll && n.db) {
      const arcs = projectGreatCircle(proj, n.ll, n.db, w, 36);
      ctx.save();
      ctx.strokeStyle = pal.warning;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([2, 5]);
      for (const seg of arcs) {
        ctx.beginPath();
        ctx.moveTo(seg[0][0], seg[0][1]);
        for (let i = 1; i < seg.length; i++) ctx.lineTo(seg[i][0], seg[i][1]);
        ctx.stroke();
      }
      const dbPt = proj.project(n.db);
      ctx.setLineDash([]);
      ctx.strokeStyle = pal.warning;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(dbPt[0] - 5, dbPt[1] - 5, 10, 10);
      ctx.fillStyle = pal.warning;
      ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText('DB 宣称位置 (Anycast?)', dbPt[0] + 9, dbPt[1] + 3);
      ctx.restore();
    }
  }

  // 5. Great-circle route segments
  for (const seg of segments) {
    ctx.save();
    ctx.strokeStyle = seg.lossy ? pal.danger : pal.accent;
    ctx.lineWidth = seg.lossy ? 2.4 : 2;
    if (seg.dashed) ctx.setLineDash([5, 5]);
    for (const part of seg.parts) {
      ctx.beginPath();
      ctx.moveTo(part[0][0], part[0][1]);
      for (let i = 1; i < part.length; i++) ctx.lineTo(part[i][0], part[i][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Markers & clean callout pills
  const usedLabelBoxes: Array<{ x: number; y: number; w: number; h: number }> =
    [];
  for (const g of groups) {
    const [x, y] = g.p;
    const isSel = selectedTtl != null && g.ttls.includes(selectedTtl);
    const hasOrigin = g.nodes.some((n) => n.hop?.isLossOrigin);
    const hasDest = g.nodes.some((n) => n.hop?.dest);
    const isDoubtful = g.nodes.some((n) => n.doubtful);

    if (isSel) {
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    if (g.kind === 'home' || g.kind === 'own') {
      // House icon for Home / local network
      ctx.fillStyle = pal.accent;
      ctx.strokeStyle = pal.ocean;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x + 7, y - 1);
      ctx.lineTo(x + 5, y - 1);
      ctx.lineTo(x + 5, y + 6);
      ctx.lineTo(x - 5, y + 6);
      ctx.lineTo(x - 5, y - 1);
      ctx.lineTo(x - 7, y - 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (g.kind === 'country') {
      ctx.strokeStyle = hasOrigin ? pal.danger : pal.accent;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (g.kind === 'unknown' || g.kind === 'impossible') {
      ctx.fillStyle = pal.card;
      ctx.strokeStyle = g.kind === 'impossible' ? pal.warning : pal.muted;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = g.kind === 'impossible' ? pal.warning : pal.muted;
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('?', x, y + 3.5);
      ctx.textAlign = 'left';
    } else {
      // City or anchored destination
      ctx.fillStyle = hasOrigin
        ? pal.danger
        : isDoubtful
          ? pal.warning
          : hasDest
            ? pal.success
            : pal.accent;
      ctx.strokeStyle = pal.ocean;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (hasDest) {
        ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      } else {
        ctx.rect(x - 4.5, y - 4.5, 9, 9);
      }
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // Label callout (show for Home, City, Country, Dest, or Selected)
    const primary =
      g.nodes.find((n) => n.hop?.dest) ??
      g.nodes.find((n) => n.kind === 'city') ??
      g.nodes[0];
    const cityLabel =
      g.kind === 'home' || g.kind === 'own'
        ? home?.city
          ? `起点 · ${home.city}`
          : '本地起点'
        : primary.hop?.geo?.city
          ? `${primary.hop.geo.city}${primary.hop.geo.cc ? `, ${primary.hop.geo.cc}` : ''}`
          : (primary.hop?.geo?.country ?? primary.hop?.geo?.cc ?? null);

    if (cityLabel || isSel || hasOrigin) {
      const ttlTag =
        g.ttls.filter((t) => t > 0).length > 0
          ? `#${g.ttls.filter((t) => t > 0).join(',')}`
          : 'Home';
      const label = cityLabel ? `${ttlTag} ${cityLabel}` : `${ttlTag}`;
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 12;
      const th = 20;

      // Try 4 offsets around marker to avoid collisions
      const candidates: Array<[number, number]> = [
        [x + 12, y - 24],
        [x - tw - 12, y - 24],
        [x + 12, y + 8],
        [x - tw - 12, y + 8],
      ];
      let chosen = candidates[0];
      for (const [cx, cy] of candidates) {
        const clampedX = Math.max(6, Math.min(w - tw - 6, cx));
        const clampedY = Math.max(6, Math.min(h - th - 6, cy));
        const overlaps = usedLabelBoxes.some(
          (b) =>
            clampedX < b.x + b.w + 4 &&
            clampedX + tw + 4 > b.x &&
            clampedY < b.y + b.h + 4 &&
            clampedY + th + 4 > b.y,
        );
        if (!overlaps) {
          chosen = [clampedX, clampedY];
          break;
        }
      }
      const lx = Math.max(6, Math.min(w - tw - 6, chosen[0]));
      const ly = Math.max(6, Math.min(h - th - 6, chosen[1]));
      usedLabelBoxes.push({ x: lx, y: ly, w: tw, h: th });

      ctx.save();
      ctx.fillStyle = pal.card;
      ctx.strokeStyle = hasOrigin
        ? pal.danger
        : isSel
          ? pal.accent
          : pal.border;
      ctx.lineWidth = isSel || hasOrigin ? 1.4 : 1;
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, th, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.ink;
      ctx.fillText(label, lx + 6, ly + 13.5);
      ctx.restore();
    }
  }

  // 7. Live animated packet diamond
  if (packetPt) {
    const [px, py] = packetPt;
    ctx.save();
    if (packetLost) {
      ctx.strokeStyle = pal.danger;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(px - 6, py - 6);
      ctx.lineTo(px + 6, py + 6);
      ctx.moveTo(px + 6, py - 6);
      ctx.lineTo(px - 6, py + 6);
      ctx.stroke();
    } else {
      ctx.fillStyle = pal.accent;
      ctx.shadowColor = pal.accent;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(px, py - 6);
      ctx.lineTo(px + 6, py);
      ctx.lineTo(px, py + 6);
      ctx.lineTo(px - 6, py);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 8. Export header card (for privacy-redacted PNG downloads)
  if (exportHeader) {
    ctx.save();
    ctx.fillStyle = 'rgba(13,17,23,0.88)';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(28, 24, 520, 68, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 20px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(`Seamind 网络追踪 · ${exportHeader.title}`, 44, 53);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(exportHeader.subtitle, 44, 77);
    if (exportHeader.redacted) {
      ctx.fillStyle = '#2dd4bf';
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(
        '已启用隐私脱敏：本地/运营商首跳与所在城市已隐藏',
        28,
        h - 24,
      );
    }
    ctx.restore();
  }
}

export function NetTraceRouteMap({
  trace,
  selectedTtl,
  onSelectTtl,
  onSetHome,
  onSaveRedactedPng,
  onExportPngReady,
}: RouteMapProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<ScreenPt>([0, 0]);
  const [viewScope, setViewScope] = useState<'main' | 'all'>('all');
  const [animate, setAnimate] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    lat: number;
    lon: number;
  } | null>(null);

  const dragOrigin = useRef<{ x: number; y: number; pan: ScreenPt } | null>(
    null,
  );
  const projRef = useRef<EqualEarthProjection | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 680, h: 380 });

  const allNodes = useMemo(
    () => buildMapNodes(trace.hops, trace.home),
    [trace.hops, trace.home],
  );
  const longJump = useMemo(() => detectLongJump(allNodes), [allNodes]);
  const fitNodes = useMemo(() => {
    if (viewScope === 'main' && longJump) {
      return allNodes.filter((n) => n.ttl <= longJump.lastTtl);
    }
    return allNodes;
  }, [allNodes, viewScope, longJump]);

  const selectedHop = useMemo(
    () =>
      trace.hops.find((h) => h.ttl === selectedTtl) ??
      trace.hops.find((h) => h.isLossOrigin) ??
      trace.hops.find((h) => h.dest) ??
      trace.hops[0] ??
      null,
    [trace.hops, selectedTtl],
  );

  // Register PNG capture helper for HTML report embedding
  const capturePng = useCallback(
    (redacted: boolean): string | null => {
      const w = redacted ? 2400 : 1200;
      const h = redacted ? 1350 : 640;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      if (!ctx) return null;
      const src = redacted
        ? redactTraceForExport(trace)
        : { title: trace.host, home: trace.home, hops: trace.hops };
      const nodes = buildMapNodes(src.hops, src.home);
      const proj = fitProjectionToNodes(nodes, w, h, 1, [0, 0]);
      const pal = readMapPalette(stageRef.current, redacted);
      renderMapToCanvas(
        ctx,
        w,
        h,
        pal,
        src.hops,
        src.home,
        trace.verdict.originTtl,
        null,
        proj,
        null,
        false,
        redacted
          ? {
              title: src.title,
              subtitle: `平均延迟 ${formatMs(trace.verdict.destAvgMs)} ms · 丢包 ${trace.verdict.destLossPct != null ? `${trace.verdict.destLossPct.toFixed(1)}%` : '—'} · ${trace.hops.length} 跳`,
              redacted: true,
            }
          : undefined,
      );
      return off.toDataURL('image/png');
    },
    [trace],
  );

  useEffect(() => {
    onExportPngReady?.(() => capturePng(false));
  }, [onExportPngReady, capturePng]);

  // Animated render loop (30fps cap, pauses automatically when animation off or paused)
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    let rafId = 0;
    let startT = performance.now();
    let lastFrame = 0;

    const drawFrame = (now: number) => {
      if (animate && !trace.paused && now - lastFrame < 33) {
        rafId = frames.request('development', drawFrame);
        return;
      }
      lastFrame = now;

      const rect = stage.getBoundingClientRect();
      const w = Math.max(260, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));
      sizeRef.current = { w, h };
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
      const proj = fitProjectionToNodes(fitNodes, w, h, zoom, pan);
      projRef.current = proj;

      let packetPt: ScreenPt | null = null;
      let packetLost = false;
      if (animate && !trace.paused && trace.hops.length > 0) {
        const { placed } = layoutMapGeometry(
          allNodes,
          proj,
          w,
          h,
          trace.verdict.originTtl,
        );
        const steps = buildPacketClock(placed);
        if (steps.length >= 2) {
          const totalClock = steps[steps.length - 1].c;
          const cycleMs = 2800;
          const elapsed = (now - startT) % cycleMs;
          const travelMs = 2100;
          const frac = Math.min(1, elapsed / travelMs);
          const reached = trace.latestRoundReached ?? true;
          const stopClock =
            !reached && trace.verdict.originTtl != null
              ? (steps.find((s) => s.ttl === trace.verdict.originTtl)?.c ??
                totalClock)
              : totalClock;
          const curClock = frac * stopClock;
          const pos = packetPointAt(steps, curClock);
          if (pos) {
            packetPt = pos.p;
            packetLost = !reached && frac >= 0.96;
          }
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const pal = readMapPalette(stage, false);
      renderMapToCanvas(
        ctx,
        w,
        h,
        pal,
        trace.hops,
        trace.home,
        trace.verdict.originTtl,
        selectedTtl,
        proj,
        packetPt,
        packetLost,
      );
      ctx.restore();

      if (animate && !trace.paused) {
        rafId = frames.request('development', drawFrame);
      }
    };

    startT = performance.now();
    rafId = frames.request('development', drawFrame);
    const ro = new ResizeObserver(() => {
      frames.cancel(rafId);
      rafId = frames.request('development', drawFrame);
    });
    ro.observe(stage);
    return () => {
      frames.cancel(rafId);
      ro.disconnect();
    };
  }, [trace, allNodes, fitNodes, zoom, pan, selectedTtl, animate, fullscreen]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setCtxMenu(null);
    const proj = projRef.current;
    const canvas = canvasRef.current;
    if (!proj || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const { groups } = layoutMapGeometry(
      allNodes,
      proj,
      sizeRef.current.w,
      sizeRef.current.h,
      trace.verdict.originTtl,
    );
    let bestTtl: number | null = null;
    let bestDist = 20;
    for (const g of groups) {
      const d = Math.hypot(g.p[0] - cx, g.p[1] - cy);
      if (d < bestDist) {
        const hopTtl = g.ttls.find((t) => t > 0);
        if (hopTtl != null) {
          bestDist = d;
          bestTtl = hopTtl;
        }
      }
    }
    if (bestTtl != null) onSelectTtl(bestTtl);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const proj = projRef.current;
    const canvas = canvasRef.current;
    if (!proj || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const pt: ScreenPt = [e.clientX - rect.left, e.clientY - rect.top];
    const ll = proj.invert(pt);
    if (!ll) return;
    setCtxMenu({ x: pt[0], y: pt[1], lon: ll[0], lat: ll[1] });
  };

  const physicsText = (v: string | null | undefined) => {
    if (v === 'ok') return '物理合理（符合光纤传播速率）';
    if (v === 'doubtful') return '存疑（快于玻璃光纤极限，慢于真空光速）';
    if (v === 'impossible')
      return '物理不可能（快于真空光速，疑似 Anycast 或 GeoDB 漂移）';
    return '暂无速度校验（非城市级定位或本地内网）';
  };

  return (
    <div
      className={fullscreen ? 'nt-map-layout is-fullscreen' : 'nt-map-layout'}
    >
      <div className="nt-map-main">
        <div className="nt-map-toolbar">
          <div className="nt-map-toolbar-left">
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.min(8, +(z * 1.35).toFixed(2)))
              }
              title="放大"
            >
              +
            </button>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.max(0.6, +(z / 1.35).toFixed(2)))
              }
              title="缩小"
            >
              −
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan([0, 0]);
              }}
              title="重置视野适应路线"
            >
              适应路线
            </button>
            {longJump && (
              <div className="nt-seg-group" role="group" aria-label="洲际视图">
                <button
                  type="button"
                  className={viewScope === 'main' ? 'is-active' : undefined}
                  onClick={() => {
                    setViewScope('main');
                    setZoom(1);
                    setPan([0, 0]);
                  }}
                >
                  主段
                </button>
                <button
                  type="button"
                  className={viewScope === 'all' ? 'is-active' : undefined}
                  onClick={() => {
                    setViewScope('all');
                    setZoom(1);
                    setPan([0, 0]);
                  }}
                >
                  全程 ({Math.round(longJump.km)} km)
                </button>
              </div>
            )}
            <button
              type="button"
              aria-pressed={animate}
              onClick={() => setAnimate((v) => !v)}
            >
              {animate ? '暂停数据包动画' : '播放数据包动画'}
            </button>
          </div>
          <div className="nt-map-toolbar-right">
            {trace.home?.manual && (
              <button
                type="button"
                onClick={() => onSetHome(null, null)}
                title="清除手动标注的起点坐标"
              >
                重置起点
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const png = capturePng(true);
                if (png) onSaveRedactedPng(png, trace.host);
              }}
              title="导出 2400×1350 隐私脱敏路由卡片（隐藏本地/运营商首跳与所在城市）"
            >
              脱敏导出 PNG
            </button>
            <button type="button" onClick={() => setFullscreen((v) => !v)}>
              {fullscreen ? '退出全屏' : '全屏查看'}
            </button>
          </div>
        </div>

        <div ref={stageRef} className="nt-map-stage">
          <canvas
            ref={canvasRef}
            className="nt-map-canvas"
            onClick={handleCanvasClick}
            onContextMenu={handleContextMenu}
            onWheel={(e) => {
              if (!e.ctrlKey && !e.metaKey) return;
              e.preventDefault();
              setZoom((z) =>
                Math.max(
                  0.6,
                  Math.min(8, +(z * (e.deltaY < 0 ? 1.2 : 0.84)).toFixed(2)),
                ),
              );
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              dragOrigin.current = {
                x: e.clientX,
                y: e.clientY,
                pan: [...pan],
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragOrigin.current) return;
              const dx = e.clientX - dragOrigin.current.x;
              const dy = e.clientY - dragOrigin.current.y;
              setPan([
                dragOrigin.current.pan[0] + dx,
                dragOrigin.current.pan[1] + dy,
              ]);
            }}
            onPointerUp={(e) => {
              dragOrigin.current = null;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
          />
          {ctxMenu && (
            <div
              className="nt-map-ctx"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
            >
              <button
                type="button"
                onClick={() => {
                  onSetHome(
                    Math.round(ctxMenu.lat * 100) / 100,
                    Math.round(ctxMenu.lon * 100) / 100,
                  );
                  setCtxMenu(null);
                }}
              >
                设此处为探测起点 ({ctxMenu.lat.toFixed(2)}°,{' '}
                {ctxMenu.lon.toFixed(2)}°)
              </button>
              <button type="button" onClick={() => setCtxMenu(null)}>
                取消
              </button>
            </div>
          )}
          <div className="nt-map-legend">
            <span>
              <i className="nt-dot is-home" />
              起点/内网
            </span>
            <span>
              <i className="nt-dot is-city" />
              城市定位
            </span>
            <span>
              <i className="nt-dot is-country" />
              国家级环
            </span>
            <span>
              <i className="nt-dot is-loss" />
              丢包段
            </span>
            <span>
              <i className="nt-dot is-warn" />
              光速异常/Anycast
            </span>
            <span className="nt-map-tip">
              右键地图可设起点 · 拖拽平移 · Ctrl+滚轮缩放
            </span>
          </div>
        </div>

        {/* Clickable Hop Ribbon */}
        <div className="nt-hop-ribbon" role="list" aria-label="跳数快速切换">
          {trace.hops.map((h) => (
            <button
              key={h.ttl}
              type="button"
              className={`nt-ribbon-chip${selectedHop?.ttl === h.ttl ? ' is-selected' : ''}${h.isLossOrigin ? ' is-origin' : ''}${h.geo?.verdict === 'impossible' ? ' is-warn' : ''}`}
              onClick={() => onSelectTtl(h.ttl)}
            >
              <strong>#{h.ttl}</strong>
              <span>
                {h.geo?.city ??
                  h.geo?.cc ??
                  (h.geo?.level === 'own' ? '内网' : '*')}
              </span>
              <em>{formatMs(h.minMs)}ms</em>
            </button>
          ))}
        </div>
      </div>

      {/* Right-hand Selected Hop Physics & Geo Inspector */}
      <aside className="nt-map-inspector" aria-label="选中跳地理与光速物理校验">
        {selectedHop ? (
          <>
            <div className="nt-insp-head">
              <div>
                <span className="nt-insp-ttl">
                  第 {selectedHop.ttl} 跳{selectedHop.dest ? ' · 目标主机' : ''}
                </span>
                <h3>{selectedHop.addr ?? '无响应 (*)'}</h3>
                {selectedHop.name && (
                  <p className="nt-insp-rdns">{selectedHop.name}</p>
                )}
              </div>
              <span className={`nt-status-pill is-${selectedHop.status}`}>
                {hopStatusLabel(selectedHop.status)}
              </span>
            </div>

            <div className="nt-insp-place">
              <strong>地理归属：</strong>
              {selectedHop.geo?.level === 'own'
                ? '本地 / 运营商内网 (RFC1918 / CGNAT)'
                : selectedHop.geo?.city
                  ? `${selectedHop.geo.city}${selectedHop.geo.region ? `, ${selectedHop.geo.region}` : ''} (${selectedHop.geo.cc ?? ''})`
                  : (selectedHop.geo?.country ??
                    '暂无地理坐标（可在设置开启公网 Geo 解析或使用模拟演练）')}
            </div>

            <div className="nt-kpi-grid">
              <div className="nt-kpi-card">
                <span>距起点大圆距离</span>
                <strong>
                  {selectedHop.geo?.distKm != null
                    ? `${selectedHop.geo.distKm.toFixed(0)} km`
                    : '—'}
                </strong>
              </div>
              <div className="nt-kpi-card">
                <span>光纤理论最小 RTT</span>
                <strong>
                  {selectedHop.geo?.fiberMs != null
                    ? `${selectedHop.geo.fiberMs.toFixed(1)} ms`
                    : '—'}
                </strong>
              </div>
              <div className="nt-kpi-card">
                <span>真空光速极限 RTT</span>
                <strong>
                  {selectedHop.geo?.vacuumMs != null
                    ? `${selectedHop.geo.vacuumMs.toFixed(1)} ms`
                    : '—'}
                </strong>
              </div>
              <div className="nt-kpi-card">
                <span>实测最小 RTT</span>
                <strong>{formatMs(selectedHop.minMs)} ms</strong>
              </div>
              <div className="nt-kpi-card">
                <span>额外路由/排队延迟</span>
                <strong>
                  {selectedHop.geo?.extraMs != null
                    ? `+${selectedHop.geo.extraMs.toFixed(1)} ms`
                    : '—'}
                </strong>
              </div>
              <div className="nt-kpi-card">
                <span>AS 自治系统</span>
                <strong>
                  {selectedHop.geo?.asn != null
                    ? `AS${selectedHop.geo.asn}`
                    : '—'}
                </strong>
                {selectedHop.geo?.asOrg && (
                  <small>{selectedHop.geo.asOrg}</small>
                )}
              </div>
            </div>

            {/* Stacked Physics vs Measured RTT Bar */}
            {selectedHop.geo?.fiberMs != null && selectedHop.minMs != null && (
              <div className="nt-physics-bar-box">
                <div className="nt-physics-bar-head">
                  <span>光速物理下限 vs 实测最小 RTT</span>
                  <span>
                    {selectedHop.geo.fiberMs.toFixed(1)} /{' '}
                    {selectedHop.minMs.toFixed(1)} ms
                  </span>
                </div>
                <div className="nt-physics-track">
                  <div
                    className="nt-physics-fiber"
                    style={{
                      width: `${Math.min(100, (selectedHop.geo.fiberMs / Math.max(selectedHop.geo.fiberMs, selectedHop.minMs, 1)) * 100)}%`,
                    }}
                  />
                  <div
                    className={`nt-physics-rtt is-${selectedHop.geo.verdict ?? 'ok'}`}
                    style={{
                      width: `${Math.min(100, (selectedHop.minMs / Math.max(selectedHop.geo.fiberMs, selectedHop.minMs, 1)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div
              className={`nt-physics-verdict is-${selectedHop.geo?.verdict ?? 'none'}`}
            >
              <strong>光速物理校验：</strong>
              {physicsText(selectedHop.geo?.verdict)}
            </div>
          </>
        ) : (
          <div className="nt-empty-box">暂无选中跳数据</div>
        )}
      </aside>
    </div>
  );
}
