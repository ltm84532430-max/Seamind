import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ProcessSwarmWorkspace } from '../../development/swarm/ProcessSwarmWorkspace';
import type { SwarmScopeMode } from '../../development/swarm/process-swarm-model';
import {
  publishDevelopmentContext,
  type DevelopmentSwarmContext,
} from '../../development/development-context';
import {
  buildGpuProcessTree,
  classifyGpuLoadTier,
  detectGpuDiagnosticTip,
  formatGpuBytes,
  formatGpuVramCell,
  formatShortGpuName,
  isActiveGpuProcess,
  resolveCudaVisibleDevicesValue,
  type GpuHistorySample,
  type IdeCudaSelection,
} from './ide-gpu-model';
import type { IdeGpuSnapshot } from './ide-types';
import { IdeRefreshIcon } from './IdeFileIcons';

export interface HostHistorySample {
  timestampMs: number;
  cpuPct: number;
  ramPct: number;
}

export interface IdeGpuSidebarProps {
  active?: boolean;
  projectRoot?: string;
  snapshot: IdeGpuSnapshot | null;
  historyByGpu: Record<number, GpuHistorySample[]>;
  hostHistory: HostHistorySample[];
  refreshMs: number;
  paused: boolean;
  loading: boolean;
  error: string | null;
  cudaSelection: IdeCudaSelection;
  onChangeRefreshMs: (ms: number) => void;
  onTogglePaused: () => void;
  onRefresh: () => void;
  onSelectCuda: (next: IdeCudaSelection) => void;
  onInjectTerminalCuda: (selection: IdeCudaSelection) => void;
  onApplyKernelCuda: (selection: IdeCudaSelection) => void;
  onKillProcess: (pid: number) => Promise<void>;
  onTraceRemoteHost?: (host: string) => void;
  onClose: () => void;
}

type HardwareViewMode = 'linked' | 'telemetry' | 'swarm';
type ProcFilterMode = 'all' | 'active' | 'compute' | 'graphics';
type ProcSortKey = 'active' | 'vram' | 'sm' | 'hostRam' | 'pid';

interface ScopeCanvasProps {
  primaryValues: readonly number[];
  secondaryValues: readonly number[];
  primaryColor: string;
  secondaryColor: string;
  height: number;
  hoverIndex: number | null;
  onHoverIndexChange?: (idx: number | null) => void;
}

/**
 * Retina-sharp Canvas 2D oscilloscope chart with crisp 1px gridlines,
 * zero aspect-ratio distortion, subtle primary wash, and interactive hover crosshair.
 */
const TelemetryScopeCanvas = memo(function TelemetryScopeCanvas({
  primaryValues,
  secondaryValues,
  primaryColor,
  secondaryColor,
  height,
  hoverIndex,
  onHoverIndexChange,
}: ScopeCanvasProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(520);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0]?.contentRect.width ?? 520);
      if (w > 40) setWidth(w);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const style = window.getComputedStyle(wrap);
    const borderSubtle =
      style.getPropertyValue('--ui-border-subtle').trim() ||
      'rgba(128,128,128,0.22)';
    const inkMuted =
      style.getPropertyValue('--ui-ink-muted').trim() || '#787774';
    const surfaceCanvas =
      style.getPropertyValue('--ui-surface-canvas').trim() || '#ffffff';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padLeft = 32;
    const padRight = 8;
    const padTop = 8;
    const padBottom = 8;
    const plotW = Math.max(20, width - padLeft - padRight);
    const plotH = Math.max(20, height - padTop - padBottom);

    // Subtle 1px horizontal gridlines + crisp tabular Y-axis labels
    ctx.font = '500 9.5px ui-monospace, Consolas, monospace';
    ctx.fillStyle = inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const ticks = [100, 50, 0];
    for (const val of ticks) {
      const y = Math.round(padTop + plotH * (1 - val / 100)) + 0.5;
      ctx.beginPath();
      ctx.strokeStyle = borderSubtle;
      ctx.lineWidth = 1;
      if (val === 50) ctx.setLineDash([2, 3]);
      else ctx.setLineDash([]);
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(`${val}%`, padLeft - 6, y);
    }

    const count = Math.max(primaryValues.length, secondaryValues.length);
    if (count < 2) return;

    const xAt = (i: number) =>
      padLeft + (count <= 1 ? plotW : (i / (count - 1)) * plotW);
    const yAt = (v: number) =>
      padTop + plotH * (1 - Math.max(0, Math.min(100, v)) / 100);

    // Subtle wash under primary curve only (keeps dual curves clean, never muddy gray!)
    if (primaryValues.length >= 2) {
      const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
      grad.addColorStop(0, `${primaryColor}22`);
      grad.addColorStop(1, `${primaryColor}02`);
      ctx.beginPath();
      ctx.moveTo(xAt(0), yAt(primaryValues[0]));
      for (let i = 1; i < primaryValues.length; i += 1) {
        ctx.lineTo(xAt(i), yAt(primaryValues[i]));
      }
      ctx.lineTo(xAt(primaryValues.length - 1), padTop + plotH);
      ctx.lineTo(xAt(0), padTop + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    const drawSeries = (vals: readonly number[], color: string, lw: number) => {
      if (vals.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(xAt(0), yAt(vals[0]));
      for (let i = 1; i < vals.length; i += 1) {
        ctx.lineTo(xAt(i), yAt(vals[i]));
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // Live terminal dot
      const lastI = vals.length - 1;
      ctx.beginPath();
      ctx.arc(xAt(lastI), yAt(vals[lastI]), 2.6, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };

    drawSeries(primaryValues, primaryColor, 1.55);
    drawSeries(secondaryValues, secondaryColor, 1.5);

    // Interactive Hover Crosshair
    if (hoverIndex !== null && hoverIndex >= 0 && hoverIndex < count) {
      const hx = Math.round(xAt(hoverIndex)) + 0.5;
      ctx.beginPath();
      ctx.strokeStyle = inkMuted;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.moveTo(hx, padTop);
      ctx.lineTo(hx, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      const drawDot = (val: number | undefined, color: string) => {
        if (val === undefined) return;
        ctx.beginPath();
        ctx.arc(hx, yAt(val), 3.4, 0, Math.PI * 2);
        ctx.fillStyle = surfaceCanvas;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = color;
        ctx.stroke();
      };
      drawDot(primaryValues[hoverIndex], primaryColor);
      drawDot(secondaryValues[hoverIndex], secondaryColor);
    }
  }, [
    height,
    hoverIndex,
    primaryColor,
    primaryValues,
    secondaryColor,
    secondaryValues,
    width,
  ]);

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!onHoverIndexChange) return;
    const count = Math.max(primaryValues.length, secondaryValues.length);
    if (count < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const padLeft = 32;
    const padRight = 8;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const rel = (e.clientX - rect.left - padLeft) / plotW;
    const idx = Math.max(0, Math.min(count - 1, Math.round(rel * (count - 1))));
    onHoverIndexChange(idx);
  };

  return (
    <div ref={wrapRef} className="igpu-scope-wrap" style={{ height }}>
      <canvas
        ref={canvasRef}
        className="igpu-scope-canvas"
        onPointerMove={handlePointerMove}
        onPointerLeave={() => onHoverIndexChange?.(null)}
      />
    </div>
  );
});

export const IdeGpuSidebar = memo(function IdeGpuSidebar({
  active = true,
  projectRoot,
  snapshot,
  historyByGpu,
  hostHistory,
  refreshMs,
  paused,
  loading,
  error,
  cudaSelection,
  onChangeRefreshMs,
  onTogglePaused,
  onRefresh,
  onSelectCuda,
  onInjectTerminalCuda,
  onApplyKernelCuda,
  onKillProcess,
  onTraceRemoteHost,
  onClose,
}: IdeGpuSidebarProps) {
  const [viewMode, setViewMode] = useState<HardwareViewMode>('linked');
  const [railOpen, setRailOpen] = useState(true);
  const [railWidth, setRailWidth] = useState(372);
  const railDragRef = useRef<{ startX: number; startW: number } | null>(null);

  const [procFilter, setProcFilter] = useState<ProcFilterMode>('all');
  const [sortBy, setSortBy] = useState<ProcSortKey>('active');
  const [treeView, setTreeView] = useState(false);
  const [procQuery, setProcQuery] = useState('');
  const [expandedPid, setExpandedPid] = useState<number | null>(null);
  const [confirmKillPid, setConfirmKillPid] = useState<number | null>(null);
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const [hoverIdxByGpu, setHoverIdxByGpu] = useState<
    Record<number, number | null>
  >({});

  // Bi-directional Hardware <-> Process Constellation synchronization
  const [hoveredTablePid, setHoveredTablePid] = useState<number | null>(null);
  const [hoveredSwarmPid, setHoveredSwarmPid] = useState<number | null>(null);
  const [selectedSwarmPid, setSelectedSwarmPid] = useState<number | null>(null);
  const [swarmFocusReq, setSwarmFocusReq] = useState<{
    pid: number;
    nonce: number;
    openDrawer?: boolean;
  } | null>(null);
  const [swarmScopeReq, setSwarmScopeReq] = useState<{
    scope: SwarmScopeMode;
    nonce: number;
  } | null>(null);
  const railRowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const handleSwarmContextChange = useCallback(
    (summary: DevelopmentSwarmContext) => {
      if (!active) return;
      publishDevelopmentContext({
        section: 'swarm',
        root: projectRoot || '',
        swarm: summary,
      });
    },
    [active, projectRoot],
  );

  // Scroll matching GPU row into view when user clicks a GPU node in the Constellation
  useEffect(() => {
    if (selectedSwarmPid === null || viewMode !== 'linked' || !railOpen) return;
    const rowEl = railRowRefs.current.get(selectedSwarmPid);
    if (rowEl) {
      rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [railOpen, selectedSwarmPid, viewMode]);

  const jumpToSwarmPid = useCallback(
    (pid: number, openDrawer = true) => {
      if (viewMode === 'telemetry') {
        setViewMode('linked');
      }
      setSwarmFocusReq({ pid, nonce: Date.now(), openDrawer });
    },
    [viewMode],
  );

  const jumpToSwarmScope = useCallback(
    (nextScope: SwarmScopeMode) => {
      if (viewMode === 'telemetry') {
        setViewMode('linked');
      }
      setSwarmScopeReq({ scope: nextScope, nonce: Date.now() });
    },
    [viewMode],
  );

  const startRailResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    railDragRef.current = { startX: e.clientX, startW: railWidth };
  };
  const moveRailResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = railDragRef.current;
    if (!drag) return;
    const nextW = Math.max(
      276,
      Math.min(560, drag.startW + (drag.startX - e.clientX)),
    );
    setRailWidth(nextW);
  };
  const endRailResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    railDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const devices = snapshot?.devices ?? [];
  const allProcs = snapshot?.processes ?? [];
  const tip = useMemo(() => detectGpuDiagnosticTip(snapshot), [snapshot]);

  const activeCount = useMemo(
    () => allProcs.filter(isActiveGpuProcess).length,
    [allProcs],
  );
  const computeCount = useMemo(
    () =>
      allProcs.filter((p) => p.contextType === 'C' || p.contextType === 'C+G')
        .length,
    [allProcs],
  );
  const graphicsCount = useMemo(
    () =>
      allProcs.filter((p) => p.contextType === 'G' || p.contextType === 'C+G')
        .length,
    [allProcs],
  );

  const filteredProcs = useMemo(() => {
    const q = procQuery.trim().toLowerCase();
    const matched = allProcs.filter((p) => {
      if (procFilter === 'active' && !isActiveGpuProcess(p)) {
        return false;
      }
      if (
        procFilter === 'compute' &&
        p.contextType !== 'C' &&
        p.contextType !== 'C+G'
      ) {
        return false;
      }
      if (
        procFilter === 'graphics' &&
        p.contextType !== 'G' &&
        p.contextType !== 'C+G'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        String(p.pid).includes(q) ||
        (p.parentName?.toLowerCase().includes(q) ?? false) ||
        (p.exePath?.toLowerCase().includes(q) ?? false)
      );
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'sm') {
        return (
          (b.gpuSmPercent ?? -1) - (a.gpuSmPercent ?? -1) ||
          (b.gpuMemoryBytes ?? 0) - (a.gpuMemoryBytes ?? 0)
        );
      }
      if (sortBy === 'hostRam') {
        return b.hostMemoryBytes - a.hostMemoryBytes;
      }
      if (sortBy === 'pid') {
        return a.pid - b.pid;
      }
      if (sortBy === 'vram') {
        return (
          (b.gpuMemoryBytes ?? -1) - (a.gpuMemoryBytes ?? -1) ||
          (b.gpuSmPercent ?? -1) - (a.gpuSmPercent ?? -1) ||
          b.hostMemoryBytes - a.hostMemoryBytes
        );
      }
      // Default 'active': real compute/active GPU processes first, then VRAM, SM%, host RAM
      const aAct = isActiveGpuProcess(a) ? 1 : 0;
      const bAct = isActiveGpuProcess(b) ? 1 : 0;
      return (
        bAct - aAct ||
        (b.gpuSmPercent ?? -1) - (a.gpuSmPercent ?? -1) ||
        (b.gpuMemoryBytes ?? -1) - (a.gpuMemoryBytes ?? -1) ||
        b.hostMemoryBytes - a.hostMemoryBytes
      );
    });
  }, [allProcs, procFilter, procQuery, sortBy]);

  const displayRows = useMemo(() => {
    if (treeView) return buildGpuProcessTree(filteredProcs);
    return filteredProcs.map((process) => ({
      process,
      depth: 0,
      hasChildren: false,
    }));
  }, [filteredProcs, treeView]);

  const effectiveCudaVal = resolveCudaVisibleDevicesValue(
    cudaSelection,
    devices,
  );

  const primaryGpuTotalMem = devices[0]?.memoryTotalBytes ?? 0;

  const handleConfirmKill = async (pid: number) => {
    setKillingPid(pid);
    setConfirmKillPid(null);
    try {
      await onKillProcess(pid);
      if (expandedPid === pid) setExpandedPid(null);
    } finally {
      setKillingPid(null);
    }
  };

  const hostCpuSeries = useMemo(
    () => hostHistory.map((s) => s.cpuPct),
    [hostHistory],
  );
  const hostRamSeries = useMemo(
    () => hostHistory.map((s) => s.ramPct),
    [hostHistory],
  );

  const primaryDev = devices[0] ?? null;
  const primaryHistory = primaryDev
    ? (historyByGpu[primaryDev.index] ?? [])
    : [];

  return (
    <section
      className="igpu-stage"
      aria-label="CPU / GPU 硬件与进程星图全屏监测台"
    >
      {/* Row 1: Unified Hairline Masthead with 3 Precision Modes */}
      <header className="igpu-topbar">
        <div className="igpu-topbar-left">
          <strong className="igpu-title">硬件与进程</strong>
          <span
            className={`igpu-live-dot${paused ? ' is-paused' : ''}`}
            title={paused ? '采样已暂停' : 'NVML + 系统进程实时采集'}
          >
            ● {paused ? '已暂停' : '实时'}
          </span>
          <span className="igpu-sep" aria-hidden="true" />
          <div
            className="igpu-mode-tabs"
            role="tablist"
            aria-label="硬件监测视图切换"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'linked'}
              className={`igpu-mode-tab${viewMode === 'linked' ? ' is-active' : ''}`}
              onClick={() => setViewMode('linked')}
            >
              联结分栏
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'telemetry'}
              className={`igpu-mode-tab${viewMode === 'telemetry' ? ' is-active' : ''}`}
              onClick={() => setViewMode('telemetry')}
            >
              硬件示波器
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'swarm'}
              className={`igpu-mode-tab${viewMode === 'swarm' ? ' is-active' : ''}`}
              onClick={() => setViewMode('swarm')}
            >
              全屏星图
            </button>
          </div>
          {snapshot && (
            <>
              <span className="igpu-sep" aria-hidden="true" />
              <span className="igpu-meta-line">
                {viewMode === 'swarm'
                  ? [
                      primaryDev
                        ? `GPU ${primaryDev.gpuUtilPercent ?? 0}% · ${formatGpuBytes(primaryDev.memoryUsedBytes)}/${formatGpuBytes(primaryDev.memoryTotalBytes)}`
                        : null,
                      primaryDev?.temperatureC !== null &&
                      primaryDev?.temperatureC !== undefined
                        ? `${primaryDev.temperatureC}°C`
                        : null,
                      `CPU ${snapshot.host.cpuPercent.toFixed(0)}%`,
                      `RAM ${Math.round(snapshot.host.memoryPercent)}%`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : [
                      snapshot.driverVersion
                        ? `DRV ${snapshot.driverVersion}`
                        : '仅主机模式',
                      snapshot.cudaVersion
                        ? `CUDA ${snapshot.cudaVersion}`
                        : null,
                      `${snapshot.host.logicalCores}C`,
                      devices.length > 0 ? `${devices.length} GPU` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </span>
            </>
          )}
          {tip && viewMode !== 'swarm' && (
            <>
              <span className="igpu-sep" aria-hidden="true" />
              <span className={`igpu-inline-tip is-${tip.severity}`}>
                {tip.text}
              </span>
            </>
          )}
        </div>

        <div className="igpu-topbar-right">
          {viewMode === 'linked' && devices.length > 0 && (
            <>
              <button
                type="button"
                className={`igpu-text-btn${railOpen ? ' is-active' : ''}`}
                title="显示或收起右侧 GPU 进程联结列表"
                onClick={() => setRailOpen((v) => !v)}
              >
                {railOpen ? '收起进程栏' : `GPU 进程 (${allProcs.length})`}
              </button>
              <span className="igpu-sep" aria-hidden="true" />
            </>
          )}
          <label className="igpu-rate-select">
            <span>采样</span>
            <select
              value={refreshMs}
              onChange={(e) => onChangeRefreshMs(Number(e.target.value))}
            >
              <option value={1000}>1.0s</option>
              <option value={1500}>1.5s</option>
              <option value={3000}>3.0s</option>
            </select>
          </label>
          <span className="igpu-sep" aria-hidden="true" />
          <button
            type="button"
            className="igpu-text-btn"
            onClick={onTogglePaused}
          >
            {paused ? '继续' : '暂停'}
          </button>
          <button
            type="button"
            className="igpu-text-btn is-icon"
            title="立即刷新"
            disabled={loading}
            onClick={onRefresh}
          >
            <IdeRefreshIcon />
          </button>
          <span className="igpu-sep" aria-hidden="true" />
          <button
            type="button"
            className="igpu-text-btn is-return"
            onClick={onClose}
          >
            返回代码
          </button>
        </div>
      </header>

      {error && <div className="igpu-error-strip">{error}</div>}

      {/* MODE 1 & 3: LINKED SPLIT OBSERVATORY / FULL-BLEED PROCESS CONSTELLATION */}
      {viewMode !== 'telemetry' && (
        <div className="igpu-linked-shell">
          {viewMode === 'linked' && snapshot && (
            <div className="igpu-compact-strip">
              {primaryDev && (
                <button
                  type="button"
                  className="igpu-compact-cell is-clickable"
                  title="点击在下方进程星图中筛选全部 GPU 占卡进程"
                  onClick={() => jumpToSwarmScope('gpu')}
                >
                  <div className="igpu-compact-info">
                    <div className="igpu-compact-head">
                      <span className="igpu-gpu-idx">
                        GPU {primaryDev.index}
                      </span>
                      <strong>{formatShortGpuName(primaryDev.name)}</strong>
                      <span className="igpu-compact-hint">筛 GPU 星图</span>
                    </div>
                    <div className="igpu-compact-metrics">
                      <span
                        className={`is-${classifyGpuLoadTier(primaryDev.memoryPercent, 'vram')}`}
                      >
                        VRAM {formatGpuBytes(primaryDev.memoryUsedBytes)}/
                        {formatGpuBytes(primaryDev.memoryTotalBytes)} (
                        {primaryDev.memoryPercent.toFixed(0)}%)
                      </span>
                      <span
                        className={`is-${classifyGpuLoadTier(primaryDev.gpuUtilPercent, 'gpu')}`}
                      >
                        SM {primaryDev.gpuUtilPercent ?? 0}%
                      </span>
                      {primaryDev.temperatureC !== null && (
                        <span>{primaryDev.temperatureC}°C</span>
                      )}
                      {primaryDev.powerDrawW !== null && (
                        <span>{primaryDev.powerDrawW.toFixed(1)}W</span>
                      )}
                    </div>
                    <div className="igpu-ruler-track">
                      <div
                        className={`igpu-ruler-fill is-${classifyGpuLoadTier(primaryDev.memoryPercent, 'vram')}`}
                        style={{
                          width: `${Math.min(100, Math.max(0, primaryDev.memoryPercent))}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="igpu-compact-spark">
                    <TelemetryScopeCanvas
                      primaryValues={primaryHistory.map((s) => s.vramPct)}
                      secondaryValues={primaryHistory.map((s) => s.gpuUtilPct)}
                      primaryColor="#3e6fb0"
                      secondaryColor="#cf5b43"
                      height={44}
                      hoverIndex={null}
                    />
                  </div>
                </button>
              )}

              <button
                type="button"
                className="igpu-compact-cell is-clickable"
                title="点击在下方进程星图中查看全系统 CPU / 内存拓扑"
                onClick={() => jumpToSwarmScope('all')}
              >
                <div className="igpu-compact-info">
                  <div className="igpu-compact-head">
                    <span className="igpu-gpu-idx">HOST</span>
                    <strong>主机 CPU & 内存</strong>
                    <span className="igpu-compact-hint">全系统星图</span>
                  </div>
                  <div className="igpu-compact-metrics">
                    <span
                      className={`is-${classifyGpuLoadTier(snapshot.host.cpuPercent, 'gpu')}`}
                    >
                      CPU {snapshot.host.cpuPercent.toFixed(1)}%
                    </span>
                    <span
                      className={`is-${classifyGpuLoadTier(snapshot.host.memoryPercent, 'vram')}`}
                    >
                      内存 {formatGpuBytes(snapshot.host.memoryUsedBytes)}/
                      {formatGpuBytes(snapshot.host.memoryTotalBytes)} (
                      {Math.round(snapshot.host.memoryPercent)}%)
                    </span>
                  </div>
                  <div className="igpu-ruler-track">
                    <div
                      className={`igpu-ruler-fill is-${classifyGpuLoadTier(snapshot.host.memoryPercent, 'vram')}`}
                      style={{
                        width: `${Math.min(100, Math.max(0, snapshot.host.memoryPercent))}%`,
                      }}
                    />
                  </div>
                </div>
                <div className="igpu-compact-spark">
                  <TelemetryScopeCanvas
                    primaryValues={hostRamSeries}
                    secondaryValues={hostCpuSeries}
                    primaryColor="#3e6fb0"
                    secondaryColor="#cf5b43"
                    height={44}
                    hoverIndex={null}
                  />
                </div>
              </button>

              {devices.length > 0 && (
                <div className="igpu-compact-cuda">
                  <div className="igpu-compact-head">
                    <span>CUDA 绑定</span>
                    <code className="igpu-cuda-val">
                      =
                      {cudaSelection === 'cpu'
                        ? '""'
                        : (effectiveCudaVal ?? 'auto')}
                    </code>
                  </div>
                  <div className="igpu-compact-cuda-row">
                    <div className="igpu-seg-bar" role="group">
                      <button
                        type="button"
                        className={`igpu-seg-btn${cudaSelection === 'auto' ? ' is-active' : ''}`}
                        onClick={() => onSelectCuda('auto')}
                      >
                        自动
                      </button>
                      {devices.map((dev) => {
                        const idxStr = String(dev.index);
                        return (
                          <button
                            key={dev.index}
                            type="button"
                            className={`igpu-seg-btn${cudaSelection === idxStr ? ' is-active' : ''}`}
                            onClick={() => onSelectCuda(idxStr)}
                          >
                            GPU {dev.index}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className={`igpu-seg-btn${cudaSelection === 'cpu' ? ' is-active' : ''}`}
                        onClick={() => onSelectCuda('cpu')}
                      >
                        CPU
                      </button>
                    </div>
                    <div className="igpu-compact-cuda-links">
                      <button
                        type="button"
                        className="igpu-action-link"
                        onClick={() => onInjectTerminalCuda(cudaSelection)}
                      >
                        终端
                      </button>
                      <button
                        type="button"
                        className="igpu-action-link is-primary"
                        onClick={() => onApplyKernelCuda(cudaSelection)}
                      >
                        内核
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="igpu-linked-body">
            <div className="igpu-linked-canvas">
              <ProcessSwarmWorkspace
                active={active}
                embedded
                projectRoot={projectRoot}
                gpuSnapshot={snapshot}
                focusPidRequest={swarmFocusReq}
                externalHoverPid={hoveredTablePid}
                scopeRequest={swarmScopeReq}
                onSelectedPidChange={setSelectedSwarmPid}
                onHoveredPidChange={setHoveredSwarmPid}
                onProcessKilled={() => onRefresh()}
                onTraceRemoteHost={onTraceRemoteHost}
                onContextChange={handleSwarmContextChange}
              />
            </div>

            {viewMode === 'linked' && railOpen && devices.length > 0 && (
              <>
                <div
                  className="igpu-linked-resizer"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="拖动调整右侧 GPU 进程联结栏宽度"
                  onPointerDown={startRailResize}
                  onPointerMove={moveRailResize}
                  onPointerUp={endRailResize}
                />
                <aside
                  className="igpu-linked-rail"
                  style={{ width: railWidth }}
                  aria-label="GPU 占卡进程联结列表"
                >
                  <div className="igpu-rail-bar">
                    <div className="igpu-rail-bar-top">
                      <span className="igpu-table-label">
                        GPU 进程 ({filteredProcs.length})
                      </span>
                      <div className="igpu-rail-bar-tools">
                        <button
                          type="button"
                          className="igpu-text-btn"
                          title="在星图中仅显示全部 GPU 占卡进程"
                          onClick={() => jumpToSwarmScope('gpu')}
                        >
                          仅看 GPU
                        </button>
                        <select
                          className="igpu-minimal-select"
                          aria-label="进程排序"
                          value={sortBy}
                          onChange={(e) =>
                            setSortBy(e.target.value as ProcSortKey)
                          }
                        >
                          <option value="active">活跃优先</option>
                          <option value="vram">GPU 显存</option>
                          <option value="sm">SM %</option>
                          <option value="hostRam">主机内存</option>
                        </select>
                      </div>
                    </div>
                    <div className="igpu-rail-bar-sub">
                      <div className="igpu-utabs" role="tablist">
                        <button
                          type="button"
                          className={`igpu-utab${procFilter === 'all' ? ' is-active' : ''}`}
                          onClick={() => setProcFilter('all')}
                        >
                          全部 {allProcs.length}
                        </button>
                        <button
                          type="button"
                          className={`igpu-utab${procFilter === 'active' ? ' is-active' : ''}`}
                          onClick={() => setProcFilter('active')}
                        >
                          活跃 {activeCount}
                        </button>
                        <button
                          type="button"
                          className={`igpu-utab${procFilter === 'compute' ? ' is-active' : ''}`}
                          onClick={() => setProcFilter('compute')}
                        >
                          计算 {computeCount}
                        </button>
                      </div>
                      <input
                        type="text"
                        className="igpu-minimal-search is-compact"
                        placeholder="筛选进程 / PID…"
                        value={procQuery}
                        onChange={(e) => setProcQuery(e.target.value)}
                      />
                    </div>
                  </div>

                  {selectedSwarmPid !== null && (
                    <div className="igpu-link-banner">
                      <span>已联结星图 · PID {selectedSwarmPid}</span>
                      <button
                        type="button"
                        className="igpu-row-link"
                        onClick={() => jumpToSwarmPid(selectedSwarmPid, true)}
                      >
                        星图居中
                      </button>
                    </div>
                  )}

                  <div className="igpu-rail-list">
                    {displayRows.length === 0 ? (
                      <div className="igpu-empty-note">
                        当前筛选下无 GPU 进程。
                      </div>
                    ) : (
                      displayRows.map(({ process: p }) => {
                        const isLive = isActiveGpuProcess(p);
                        const isSwarmSelected = selectedSwarmPid === p.pid;
                        const isSwarmHovered = hoveredSwarmPid === p.pid;
                        const isExpanded = expandedPid === p.pid;
                        const canKill =
                          snapshot !== null &&
                          p.pid > 4 &&
                          p.pid !== snapshot.seamindPid;
                        return (
                          <div
                            key={`${p.gpuIndex}-${p.pid}`}
                            ref={(el) => {
                              if (el) railRowRefs.current.set(p.pid, el);
                              else railRowRefs.current.delete(p.pid);
                            }}
                            className={`igpu-rail-row${isLive ? ' is-live' : ''}${isSwarmSelected ? ' is-linked-selected' : ''}${isSwarmHovered ? ' is-linked-hover' : ''}`}
                            onMouseEnter={() => setHoveredTablePid(p.pid)}
                            onMouseLeave={() =>
                              setHoveredTablePid((cur) =>
                                cur === p.pid ? null : cur,
                              )
                            }
                          >
                            <div
                              className="igpu-rail-row-main"
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                setExpandedPid((cur) =>
                                  cur === p.pid ? null : p.pid,
                                );
                                jumpToSwarmPid(p.pid, true);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setExpandedPid((cur) =>
                                    cur === p.pid ? null : p.pid,
                                  );
                                  jumpToSwarmPid(p.pid, true);
                                }
                              }}
                            >
                              <div className="igpu-rail-row-line1">
                                <span
                                  className={`igpu-ctx-plain${p.contextType === 'C' ? ' is-compute' : ''}`}
                                >
                                  {p.contextType}
                                </span>
                                <strong title={p.exePath || p.name}>
                                  {p.name.replace(/\.exe$/i, '')}
                                </strong>
                                {p.isSeamindTree && (
                                  <span className="igpu-seamind-tag">
                                    Seamind
                                  </span>
                                )}
                                <span className="igpu-rail-pid">#{p.pid}</span>
                              </div>
                              <div className="igpu-rail-row-line2">
                                <span
                                  className={
                                    p.gpuMemoryBytes !== null
                                      ? 'is-strong'
                                      : 'is-muted'
                                  }
                                >
                                  显存 {formatGpuVramCell(p.gpuMemoryBytes)}
                                </span>
                                <span
                                  className={
                                    (p.gpuSmPercent ?? 0) > 0
                                      ? 'is-sm-hot'
                                      : 'is-muted'
                                  }
                                >
                                  SM{' '}
                                  {p.gpuSmPercent !== null && p.gpuSmPercent > 0
                                    ? `${p.gpuSmPercent}%`
                                    : '—'}
                                </span>
                                <span>
                                  内存 {formatGpuBytes(p.hostMemoryBytes)}
                                </span>
                              </div>
                            </div>

                            {isExpanded && (
                              <div className="igpu-rail-row-extra">
                                <code title={p.exePath || undefined}>
                                  {p.exePath || '系统受保护进程'}
                                </code>
                                <div className="igpu-rail-row-btns">
                                  <button
                                    type="button"
                                    className="igpu-row-link"
                                    onClick={() => jumpToSwarmPid(p.pid, true)}
                                  >
                                    星图详情
                                  </button>
                                  {canKill &&
                                    (confirmKillPid === p.pid ? (
                                      <>
                                        <button
                                          type="button"
                                          className="igpu-row-link is-danger"
                                          disabled={killingPid === p.pid}
                                          onClick={() =>
                                            void handleConfirmKill(p.pid)
                                          }
                                        >
                                          {killingPid === p.pid
                                            ? '…'
                                            : '确认释放'}
                                        </button>
                                        <button
                                          type="button"
                                          className="igpu-row-link"
                                          onClick={() =>
                                            setConfirmKillPid(null)
                                          }
                                        >
                                          取消
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        className="igpu-row-link is-danger-hover"
                                        onClick={() => setConfirmKillPid(p.pid)}
                                      >
                                        释放
                                      </button>
                                    ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </aside>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODE 2: FULL HIGH-PRECISION HARDWARE OSCILLOSCOPE + GPU PROCESS TABLE */}
      {viewMode === 'telemetry' && (
        <>
          {/* Upper Seamless Instrument Band: Left GPU Oscilloscope | 1px Hairline | Right Host & CUDA */}
          <div className="igpu-instrument-band">
            <div className="igpu-gpu-zone">
              {snapshot && !snapshot.nvmlAvailable && (
                <div className="igpu-empty-note">
                  {snapshot.nvmlError ||
                    '未检测到 NVIDIA NVML 驱动，当前仅展示主机 CPU / 内存遥测。'}
                </div>
              )}

              {devices.map((dev) => {
                const vramTier = classifyGpuLoadTier(dev.memoryPercent, 'vram');
                const smTier = classifyGpuLoadTier(dev.gpuUtilPercent, 'gpu');
                const tempTier = classifyGpuLoadTier(dev.temperatureC, 'temp');
                const history = historyByGpu[dev.index] ?? [];
                const hoverIdx = hoverIdxByGpu[dev.index] ?? null;
                const hoveredSample =
                  hoverIdx !== null ? (history[hoverIdx] ?? null) : null;

                return (
                  <div key={dev.index} className="igpu-gpu-block">
                    <div className="igpu-gpu-identity">
                      <div className="igpu-gpu-name-row">
                        <span className="igpu-gpu-idx">GPU {dev.index}</span>
                        <strong title={dev.name}>
                          {formatShortGpuName(dev.name)}
                        </strong>
                        {dev.pciBusId && (
                          <span className="igpu-mono-muted">
                            {dev.pciBusId}
                          </span>
                        )}
                      </div>
                      <div className="igpu-gpu-specs">
                        {dev.pstate && (
                          <span className="igpu-spec-pstate">{dev.pstate}</span>
                        )}
                        {dev.graphicsClockMhz !== null && (
                          <span>{dev.graphicsClockMhz} MHz</span>
                        )}
                        {dev.memClockMhz !== null && (
                          <span>MEM {dev.memClockMhz} MHz</span>
                        )}
                        {dev.fanSpeedPercent !== null && (
                          <span>FAN {dev.fanSpeedPercent}%</span>
                        )}
                      </div>
                    </div>

                    {/* 4 High-Contrast Tabular KPI Anchors */}
                    <div className="igpu-kpi-grid">
                      <div className="igpu-kpi-cell">
                        <span className="igpu-kpi-label">显存 VRAM</span>
                        <div className="igpu-kpi-value-row">
                          <strong className={`igpu-kpi-num is-${vramTier}`}>
                            {formatGpuBytes(dev.memoryUsedBytes)}
                          </strong>
                          <span className="igpu-kpi-unit">
                            / {formatGpuBytes(dev.memoryTotalBytes)}
                          </span>
                        </div>
                        <div className="igpu-ruler-track">
                          <div
                            className={`igpu-ruler-fill is-${vramTier}`}
                            style={{
                              width: `${Math.min(100, Math.max(0, dev.memoryPercent))}%`,
                            }}
                          />
                        </div>
                        <span className="igpu-kpi-sub">
                          {dev.memoryPercent.toFixed(1)}% · 剩余{' '}
                          {formatGpuBytes(dev.memoryFreeBytes)}
                        </span>
                      </div>

                      <div className="igpu-kpi-cell">
                        <span className="igpu-kpi-label">算力 GPU SM</span>
                        <div className="igpu-kpi-value-row">
                          <strong className={`igpu-kpi-num is-${smTier}`}>
                            {dev.gpuUtilPercent !== null
                              ? `${dev.gpuUtilPercent}%`
                              : '—'}
                          </strong>
                          {dev.memUtilPercent !== null && (
                            <span className="igpu-kpi-unit">
                              带宽 {dev.memUtilPercent}%
                            </span>
                          )}
                        </div>
                        <div className="igpu-ruler-track">
                          <div
                            className={`igpu-ruler-fill is-${smTier}`}
                            style={{
                              width: `${Math.min(100, Math.max(0, dev.gpuUtilPercent ?? 0))}%`,
                            }}
                          />
                        </div>
                        <span className="igpu-kpi-sub">
                          计算 {dev.computeProcessCount} · 图形{' '}
                          {dev.graphicsProcessCount}
                        </span>
                      </div>

                      <div className="igpu-kpi-cell">
                        <span className="igpu-kpi-label">核心温度</span>
                        <div className="igpu-kpi-value-row">
                          <strong className={`igpu-kpi-num is-${tempTier}`}>
                            {dev.temperatureC !== null
                              ? `${dev.temperatureC}°C`
                              : '—'}
                          </strong>
                        </div>
                        <span className="igpu-kpi-sub">
                          {tempTier === 'heavy'
                            ? '偏高 · 注意降频'
                            : tempTier === 'moderate'
                              ? '负载温升正常'
                              : '散热良好'}
                        </span>
                      </div>

                      <div className="igpu-kpi-cell">
                        <span className="igpu-kpi-label">实时功耗</span>
                        <div className="igpu-kpi-value-row">
                          <strong className="igpu-kpi-num">
                            {dev.powerDrawW !== null
                              ? `${dev.powerDrawW.toFixed(1)}W`
                              : '—'}
                          </strong>
                          {dev.powerLimitW !== null && (
                            <span className="igpu-kpi-unit">
                              / {Math.round(dev.powerLimitW)}W
                            </span>
                          )}
                        </div>
                        <span className="igpu-kpi-sub">
                          {dev.powerDrawW !== null && dev.powerLimitW
                            ? `上限占比 ${Math.round((dev.powerDrawW / dev.powerLimitW) * 100)}%`
                            : 'NVML 实时功率'}
                        </span>
                      </div>
                    </div>

                    {/* Precision Retina Oscilloscope Chart */}
                    <div className="igpu-scope-section">
                      <div className="igpu-scope-head">
                        <span className="igpu-scope-title">
                          {hoveredSample
                            ? `历史切片 · VRAM ${hoveredSample.vramPct.toFixed(1)}% · SM ${hoveredSample.gpuUtilPct}%${hoveredSample.tempC !== null ? ` · ${hoveredSample.tempC}°C` : ''}${hoveredSample.powerW !== null ? ` · ${hoveredSample.powerW.toFixed(1)}W` : ''}`
                            : `实时遥测轨迹（${history.length} 帧 · 悬停查看单帧数值）`}
                        </span>
                        <div className="igpu-scope-legend">
                          <span>
                            <i className="igpu-dot-vram" />
                            VRAM {dev.memoryPercent.toFixed(0)}%
                          </span>
                          <span>
                            <i className="igpu-dot-sm" />
                            SM {dev.gpuUtilPercent ?? 0}%
                          </span>
                        </div>
                      </div>
                      <TelemetryScopeCanvas
                        primaryValues={history.map((s) => s.vramPct)}
                        secondaryValues={history.map((s) => s.gpuUtilPct)}
                        primaryColor="#3e6fb0"
                        secondaryColor="#cf5b43"
                        height={92}
                        hoverIndex={hoverIdx}
                        onHoverIndexChange={(idx) =>
                          setHoverIdxByGpu((prev) => ({
                            ...prev,
                            [dev.index]: idx,
                          }))
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Compact Precision Column: Host Metrics + Inline CUDA Binding */}
            <aside className="igpu-side-rail" aria-label="主机负载与 CUDA 绑定">
              {snapshot && (
                <div className="igpu-rail-section">
                  <div className="igpu-rail-head">
                    <span>主机负载</span>
                    <span className="igpu-mono-muted">
                      {snapshot.host.logicalCores} Cores
                    </span>
                  </div>

                  <div className="igpu-host-metrics">
                    <div className="igpu-host-row">
                      <div className="igpu-host-labels">
                        <span>CPU</span>
                        <strong
                          className={`is-${classifyGpuLoadTier(snapshot.host.cpuPercent, 'gpu')}`}
                        >
                          {snapshot.host.cpuPercent.toFixed(1)}%
                        </strong>
                      </div>
                      <div className="igpu-ruler-track">
                        <div
                          className={`igpu-ruler-fill is-${classifyGpuLoadTier(snapshot.host.cpuPercent, 'gpu')}`}
                          style={{
                            width: `${Math.min(100, Math.max(0, snapshot.host.cpuPercent))}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="igpu-host-row">
                      <div className="igpu-host-labels">
                        <span>内存</span>
                        <strong
                          className={`is-${classifyGpuLoadTier(snapshot.host.memoryPercent, 'vram')}`}
                        >
                          {formatGpuBytes(snapshot.host.memoryUsedBytes)} /{' '}
                          {formatGpuBytes(snapshot.host.memoryTotalBytes)} (
                          {Math.round(snapshot.host.memoryPercent)}%)
                        </strong>
                      </div>
                      <div className="igpu-ruler-track">
                        <div
                          className={`igpu-ruler-fill is-${classifyGpuLoadTier(snapshot.host.memoryPercent, 'vram')}`}
                          style={{
                            width: `${Math.min(100, Math.max(0, snapshot.host.memoryPercent))}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <TelemetryScopeCanvas
                    primaryValues={hostRamSeries}
                    secondaryValues={hostCpuSeries}
                    primaryColor="#3e6fb0"
                    secondaryColor="#cf5b43"
                    height={56}
                    hoverIndex={null}
                  />
                </div>
              )}

              {devices.length > 0 && (
                <div className="igpu-rail-section is-cuda">
                  <div className="igpu-rail-head">
                    <span>CUDA 设备绑定</span>
                    <code className="igpu-cuda-val">
                      CUDA_VISIBLE_DEVICES=
                      {cudaSelection === 'cpu'
                        ? '""'
                        : (effectiveCudaVal ?? 'auto')}
                    </code>
                  </div>

                  <div
                    className="igpu-seg-bar"
                    role="group"
                    aria-label="选择 CUDA 设备"
                  >
                    <button
                      type="button"
                      className={`igpu-seg-btn${cudaSelection === 'auto' ? ' is-active' : ''}`}
                      title="按 nvisel 策略自动选择最大空闲显存设备"
                      onClick={() => onSelectCuda('auto')}
                    >
                      自动最优
                    </button>
                    {devices.map((dev) => {
                      const idxStr = String(dev.index);
                      return (
                        <button
                          key={dev.index}
                          type="button"
                          className={`igpu-seg-btn${cudaSelection === idxStr ? ' is-active' : ''}`}
                          onClick={() => onSelectCuda(idxStr)}
                        >
                          GPU {dev.index}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className={`igpu-seg-btn${cudaSelection === 'cpu' ? ' is-active' : ''}`}
                      title="强制纯 CPU，不占用显存"
                      onClick={() => onSelectCuda('cpu')}
                    >
                      仅 CPU
                    </button>
                  </div>

                  <div className="igpu-cuda-link-row">
                    <button
                      type="button"
                      className="igpu-action-link"
                      title="向底部终端写入环境变量"
                      onClick={() => onInjectTerminalCuda(cudaSelection)}
                    >
                      注入终端
                    </button>
                    <span className="igpu-sep" aria-hidden="true" />
                    <button
                      type="button"
                      className="igpu-action-link is-primary"
                      title="立即应用到交互台 Python 内核"
                      onClick={() => onApplyKernelCuda(cudaSelection)}
                    >
                      应用到内核
                    </button>
                  </div>
                </div>
              )}
            </aside>
          </div>

          {/* Lower Full-Height Quiet Process Table (sticky header, hover-only actions) */}
          {devices.length > 0 && (
            <div className="igpu-table-zone">
              <div className="igpu-table-toolbar">
                <div className="igpu-table-toolbar-left">
                  <span className="igpu-table-label">
                    GPU 进程 ({filteredProcs.length})
                  </span>
                  <div className="igpu-utabs" role="tablist">
                    <button
                      type="button"
                      className={`igpu-utab${procFilter === 'all' ? ' is-active' : ''}`}
                      onClick={() => setProcFilter('all')}
                    >
                      全部 {allProcs.length}
                    </button>
                    <button
                      type="button"
                      className={`igpu-utab${procFilter === 'active' ? ' is-active' : ''}`}
                      title="仅显示当前活跃算力或上报独立显存的进程"
                      onClick={() => setProcFilter('active')}
                    >
                      活跃 {activeCount}
                    </button>
                    <button
                      type="button"
                      className={`igpu-utab${procFilter === 'compute' ? ' is-active' : ''}`}
                      onClick={() => setProcFilter('compute')}
                    >
                      计算 {computeCount}
                    </button>
                    <button
                      type="button"
                      className={`igpu-utab${procFilter === 'graphics' ? ' is-active' : ''}`}
                      onClick={() => setProcFilter('graphics')}
                    >
                      图形 {graphicsCount}
                    </button>
                  </div>
                </div>

                <div className="igpu-table-toolbar-right">
                  <input
                    type="text"
                    className="igpu-minimal-search"
                    placeholder="查找进程名、PID 或路径…"
                    value={procQuery}
                    onChange={(e) => setProcQuery(e.target.value)}
                  />
                  <select
                    className="igpu-minimal-select"
                    aria-label="进程排序"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as ProcSortKey)}
                  >
                    <option value="active">活跃优先</option>
                    <option value="vram">GPU 显存</option>
                    <option value="sm">SM 利用率</option>
                    <option value="hostRam">主机内存</option>
                    <option value="pid">PID</option>
                  </select>
                  <button
                    type="button"
                    className={`igpu-text-btn${treeView ? ' is-active' : ''}`}
                    title="切换平铺列表与父子进程树"
                    onClick={() => setTreeView((v) => !v)}
                  >
                    {treeView ? '进程树' : '列表'}
                  </button>
                  <span className="igpu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="igpu-text-btn is-active"
                    title="在进程星图中查看所有 GPU 占卡进程与 IPC 拓扑"
                    onClick={() => jumpToSwarmScope('gpu')}
                  >
                    星图查看 GPU
                  </button>
                </div>
              </div>

              <div className="igpu-table-scroll">
                <div className="igpu-table-head">
                  <span>GPU</span>
                  <span>PID</span>
                  <span>上下文</span>
                  <span>进程名</span>
                  <span
                    className="is-num"
                    title="Windows WDDM 下桌面图形进程由系统统一托管显存，显示为 —；独立 CUDA 进程会显示精确 MiB/GiB"
                  >
                    独立显存
                  </span>
                  <span className="is-num">SM %</span>
                  <span className="is-num">主机内存</span>
                  <span>父进程</span>
                  <span className="is-right">操作</span>
                </div>

                {displayRows.length === 0 ? (
                  <div className="igpu-empty-note">
                    当前筛选条件下无 GPU 进程。
                  </div>
                ) : (
                  displayRows.map(({ process: p, depth }) => {
                    const isExpanded = expandedPid === p.pid;
                    const isActive = isActiveGpuProcess(p);
                    const canKill =
                      snapshot !== null &&
                      p.pid > 4 &&
                      p.pid !== snapshot.seamindPid;
                    const vramRatio =
                      p.gpuMemoryBytes !== null && primaryGpuTotalMem > 0
                        ? Math.min(
                            100,
                            (p.gpuMemoryBytes / primaryGpuTotalMem) * 100,
                          )
                        : 0;

                    return (
                      <div
                        key={`${p.gpuIndex}-${p.pid}`}
                        className={`igpu-trow-wrap${isExpanded ? ' is-expanded' : ''}${isActive ? ' is-live' : ''}`}
                      >
                        <div
                          className="igpu-trow"
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setExpandedPid((cur) =>
                              cur === p.pid ? null : p.pid,
                            );
                            setConfirmKillPid(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setExpandedPid((cur) =>
                                cur === p.pid ? null : p.pid,
                              );
                              setConfirmKillPid(null);
                            }
                          }}
                        >
                          <span className="igpu-cell-mono">{p.gpuIndex}</span>
                          <span className="igpu-cell-mono">{p.pid}</span>
                          <span
                            className={`igpu-ctx-plain${p.contextType === 'C' ? ' is-compute' : ''}`}
                          >
                            {p.contextType}
                          </span>
                          <span
                            className="igpu-proc-name"
                            style={
                              depth > 0
                                ? { paddingLeft: `${depth * 14}px` }
                                : undefined
                            }
                            title={p.exePath || p.name}
                          >
                            {depth > 0 && (
                              <span
                                className="igpu-tree-branch"
                                aria-hidden="true"
                              >
                                └{' '}
                              </span>
                            )}
                            {p.name.replace(/\.exe$/i, '')}
                            {p.isSeamindTree && (
                              <span className="igpu-seamind-tag">Seamind</span>
                            )}
                          </span>
                          <span
                            className={`igpu-cell-mono is-num${p.gpuMemoryBytes === null ? ' is-muted' : ' is-strong'}`}
                            title={
                              p.gpuMemoryBytes === null
                                ? 'Windows WDDM 由系统统一托管该进程显存'
                                : formatGpuBytes(p.gpuMemoryBytes)
                            }
                          >
                            {formatGpuVramCell(p.gpuMemoryBytes)}
                            {vramRatio > 0 && (
                              <span className="igpu-inline-bar">
                                <i
                                  style={{
                                    width: `${Math.max(4, vramRatio)}%`,
                                  }}
                                />
                              </span>
                            )}
                          </span>
                          <span
                            className={`igpu-cell-mono is-num${(p.gpuSmPercent ?? 0) > 0 ? ' is-sm-hot' : ' is-muted'}`}
                          >
                            {p.gpuSmPercent !== null && p.gpuSmPercent > 0
                              ? `${p.gpuSmPercent}%`
                              : '—'}
                          </span>
                          <span className="igpu-cell-mono is-num">
                            {formatGpuBytes(p.hostMemoryBytes)}
                          </span>
                          <span
                            className="igpu-parent-cell"
                            title={p.parentName ?? undefined}
                          >
                            {p.parentName
                              ? `${p.parentName.replace(/\.exe$/i, '')} (${p.ppid})`
                              : p.ppid > 0
                                ? `PID ${p.ppid}`
                                : '—'}
                          </span>
                          <span
                            className={`igpu-action-cell${confirmKillPid === p.pid ? ' is-visible' : ''}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="igpu-row-link"
                              title="在进程星图中居中高亮此进程及通信链路"
                              onClick={() => jumpToSwarmPid(p.pid, true)}
                            >
                              星图
                            </button>
                            {canKill ? (
                              confirmKillPid === p.pid ? (
                                <span className="igpu-inline-confirm">
                                  <button
                                    type="button"
                                    className="igpu-row-link is-danger"
                                    disabled={killingPid === p.pid}
                                    onClick={() =>
                                      void handleConfirmKill(p.pid)
                                    }
                                  >
                                    {killingPid === p.pid ? '…' : '确认'}
                                  </button>
                                  <button
                                    type="button"
                                    className="igpu-row-link"
                                    onClick={() => setConfirmKillPid(null)}
                                  >
                                    取消
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="igpu-row-link is-danger-hover"
                                  onClick={() => setConfirmKillPid(p.pid)}
                                >
                                  释放
                                </button>
                              )
                            ) : null}
                          </span>
                        </div>

                        {isExpanded && (
                          <div className="igpu-proc-detail">
                            <span>路径</span>
                            <code>
                              {p.exePath || '系统受保护进程，无法读取完整路径'}
                            </code>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
});
