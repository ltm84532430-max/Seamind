import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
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
  onClose: () => void;
}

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
  onClose,
}: IdeGpuSidebarProps) {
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

  return (
    <section className="igpu-stage" aria-label="GPU 显存与硬件进程全屏监测台">
      {/* Row 1: Ultra-Clean Hairline Header (zero bordered pill noise) */}
      <header className="igpu-topbar">
        <div className="igpu-topbar-left">
          <strong className="igpu-title">GPU 监测</strong>
          <span
            className={`igpu-live-dot${paused ? ' is-paused' : ''}`}
            title={paused ? '采样已暂停' : 'NVML 原生实时采集'}
          >
            ● {paused ? '已暂停' : '实时'}
          </span>
          {snapshot && (
            <span className="igpu-meta-line">
              {[
                snapshot.driverVersion
                  ? `DRV ${snapshot.driverVersion}`
                  : '仅主机模式',
                snapshot.cudaVersion ? `CUDA ${snapshot.cudaVersion}` : null,
                `${snapshot.host.logicalCores}C`,
                devices.length > 0 ? `${devices.length} GPU` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
          {tip && (
            <>
              <span className="igpu-sep" aria-hidden="true" />
              <span className={`igpu-inline-tip is-${tip.severity}`}>
                {tip.text}
              </span>
            </>
          )}
        </div>

        <div className="igpu-topbar-right">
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
                      <span className="igpu-mono-muted">{dev.pciBusId}</span>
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
              <div className="igpu-empty-note">当前筛选条件下无 GPU 进程。</div>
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
                        setExpandedPid((cur) => (cur === p.pid ? null : p.pid));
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
                          <span className="igpu-tree-branch" aria-hidden="true">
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
                              style={{ width: `${Math.max(4, vramRatio)}%` }}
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
                        {canKill ? (
                          confirmKillPid === p.pid ? (
                            <span className="igpu-inline-confirm">
                              <button
                                type="button"
                                className="igpu-row-link is-danger"
                                disabled={killingPid === p.pid}
                                onClick={() => void handleConfirmKill(p.pid)}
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
                        ) : (
                          <span className="igpu-cell-muted">—</span>
                        )}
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
    </section>
  );
});
