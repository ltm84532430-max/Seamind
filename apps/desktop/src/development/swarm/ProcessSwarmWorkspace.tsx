import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  processSwarmApi,
  type ProcessSwarmSnapshot,
  type SwarmProcessNode,
} from './process-swarm-api';
import {
  buildSparklinePath,
  filterSwarmScope,
  formatBps,
  formatBytes,
  placeSwarmLabels,
  stepSwarmSimulation,
  syncSwarmSimNodes,
  type SwarmFamilyAnchor,
  type SwarmHistorySample,
  type SwarmPlacedLabel,
  type SwarmScopeMode,
  type SwarmSiblingEdge,
  type SwarmSimNode,
  type SwarmTreeEdge,
  type SwarmVisualMode,
} from './process-swarm-model';
import type { DevelopmentSwarmContext } from '../development-context';
import {
  formatGpuVramCell,
  isActiveGpuProcess,
} from '../../terminal/ide/ide-gpu-model';
import type {
  IdeGpuProcessItem,
  IdeGpuSnapshot,
} from '../../terminal/ide/ide-types';
import { PixelMatrixSlider } from '../../components/PixelMatrixSlider';
import { SwarmAiExplainPanel } from './SwarmAiExplainPanel';
import './process-swarm.css';

export interface ProcessSwarmWorkspaceProps {
  active: boolean;
  projectRoot?: string;
  /** Compact embedded mode when mounted inside IDE Hardware & Process Observatory */
  embedded?: boolean;
  /** Live NVML GPU telemetry snapshot for canvas GPU halos, GPU scope & inspector */
  gpuSnapshot?: IdeGpuSnapshot | null;
  /** External request to center & select a specific PID (e.g. clicked from GPU table) */
  focusPidRequest?: {
    pid: number;
    nonce: number;
    openDrawer?: boolean;
  } | null;
  /** External hover highlight (e.g. hovering a row in the GPU process table) */
  externalHoverPid?: number | null;
  /** External scope sync (e.g. clicking GPU VRAM KPI jumps to 'gpu' scope) */
  scopeRequest?: { scope: SwarmScopeMode; nonce: number } | null;
  onSelectedPidChange?: (pid: number | null) => void;
  onHoveredPidChange?: (pid: number | null) => void;
  onProcessKilled?: (pid: number) => void;
  onTraceRemoteHost?: (host: string) => void;
  onContextChange?: (summary: DevelopmentSwarmContext) => void;
}

interface CameraState {
  tx: number;
  ty: number;
  scale: number;
}

interface TopBarHitBox {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface CachedThemeColors {
  surfaceCanvas: string;
  inkPrimary: string;
  inkSecondary: string;
  accent: string;
  borderStrong: string;
}

export function ProcessSwarmWorkspace({
  active,
  projectRoot,
  embedded = false,
  gpuSnapshot = null,
  focusPidRequest = null,
  externalHoverPid = null,
  scopeRequest = null,
  onSelectedPidChange,
  onHoveredPidChange,
  onProcessKilled,
  onTraceRemoteHost,
  onContextChange,
}: ProcessSwarmWorkspaceProps) {
  const [scope, setScope] = useState<SwarmScopeMode>('all');
  const [visualMode, setVisualMode] = useState<SwarmVisualMode>('tree');
  const [clusterPct, setClusterPct] = useState(0);
  const [refreshMs, setRefreshMs] = useState(3000);
  const [query, setQuery] = useState('');
  const [paused, setPaused] = useState(false);
  const [includeNoise, setIncludeNoise] = useState(true);

  // Daemon-Swarm interactive layer & chrome toggles
  const [showFamilies, setShowFamilies] = useState(true);
  const [showParents, setShowParents] = useState(true);
  const [showSiblings, setShowSiblings] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [controlsHidden, setControlsHidden] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiTriggerNonce, setAiTriggerNonce] = useState(0);
  const [zoomPct, setZoomPct] = useState(100);

  const [snapshot, setSnapshot] = useState<ProcessSwarmSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedPid, setSelectedPid] = useState<number | null>(null);
  const [focusedFamilyKey, setFocusedFamilyKey] = useState<string | null>(null);
  // Only re-render tooltip DOM when hovered PID changes; x/y moves directly on DOM ref (0 React re-renders!)
  const [hoveredPid, setHoveredPid] = useState<number | null>(null);
  const [confirmKillPid, setConfirmKillPid] = useState<number | null>(null);
  const [killingPid, setKillingPid] = useState<number | null>(null);

  const historyMapRef = useRef<Map<number, SwarmHistorySample[]>>(new Map());
  const [historyTick, setHistoryTick] = useState(0);

  // DOM, Canvas, Theme Cache, and Sleep-on-Rest RAF engine refs
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const simNodesRef = useRef<Map<number, SwarmSimNode>>(new Map());
  const cameraRef = useRef<CameraState>({ tx: 0, ty: 0, scale: 1 });
  const canvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({
    w: 1120,
    h: 580,
    dpr: 1,
  });
  const themeColorsRef = useRef<CachedThemeColors>({
    surfaceCanvas: '#0e1d20',
    inkPrimary: '#e2e8f0',
    inkSecondary: '#94a3b8',
    accent: '#2b6f5e',
    borderStrong: 'rgba(148,163,184,0.35)',
  });

  const topBarHitsRef = useRef<TopBarHitBox[]>([]);
  const barTextWidthCacheRef = useRef<Map<string, number>>(new Map());
  const placedLabelsRef = useRef<SwarmPlacedLabel[]>([]);
  const labelsDirtyRef = useRef(true);
  const frameCounterRef = useRef(0);

  // On-demand sleep-on-rest engine flags (0% CPU when graph settles!)
  const rafIdRef = useRef<number | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const simActiveRef = useRef(true);
  const calmFramesRef = useRef(0);
  const needsPaintRef = useRef(true);
  const lastParticlePaintRef = useRef(0);
  const scheduleTickRef = useRef<() => void>(() => {});

  const hoveredPidRef = useRef<number | null>(null);
  const externalHoverPidRef = useRef<number | null>(null);
  externalHoverPidRef.current = externalHoverPid;
  const hoveredFamilyRef = useRef<string | null>(null);
  const selectedPidRef = useRef<number | null>(null);
  selectedPidRef.current = selectedPid;
  const pendingFocusPidRef = useRef<{
    pid: number;
    openDrawer: boolean;
  } | null>(null);
  const lastFocusNonceRef = useRef<number | null>(null);
  const lastScopeNonceRef = useRef<number | null>(null);

  const gpuByPid = useMemo(() => {
    const map = new Map<number, IdeGpuProcessItem>();
    for (const p of gpuSnapshot?.processes ?? []) {
      const existing = map.get(p.pid);
      if (
        !existing ||
        (p.gpuSmPercent ?? -1) > (existing.gpuSmPercent ?? -1) ||
        (p.gpuMemoryBytes ?? -1) > (existing.gpuMemoryBytes ?? -1)
      ) {
        map.set(p.pid, p);
      }
    }
    return map;
  }, [gpuSnapshot]);

  const gpuPids = useMemo(() => new Set<number>(gpuByPid.keys()), [gpuByPid]);
  const gpuByPidRef = useRef<Map<number, IdeGpuProcessItem>>(gpuByPid);
  gpuByPidRef.current = gpuByPid;
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;
  const focusedFamilyRef = useRef<string | null>(null);
  focusedFamilyRef.current = focusedFamilyKey;

  const clusterRef = useRef(0);
  clusterRef.current = clusterPct / 100;
  const visualModeRef = useRef<SwarmVisualMode>(visualMode);
  visualModeRef.current = visualMode;
  const layersRef = useRef({
    families: true,
    parents: true,
    siblings: true,
    labels: true,
  });
  layersRef.current = {
    families: showFamilies,
    parents: showParents,
    siblings: showSiblings,
    labels: showLabels,
  };

  const dragRef = useRef<
    | {
        kind: 'pan';
        startX: number;
        startY: number;
        origTx: number;
        origTy: number;
        moved: boolean;
      }
    | {
        kind: 'node';
        pid: number;
        startX: number;
        startY: number;
        moved: boolean;
      }
    | null
  >(null);

  const wakeSimulation = useCallback(() => {
    simActiveRef.current = true;
    calmFramesRef.current = 0;
    needsPaintRef.current = true;
    labelsDirtyRef.current = true;
    scheduleTickRef.current();
  }, []);

  const requestPaint = useCallback((recomputeLabels = false) => {
    needsPaintRef.current = true;
    if (recomputeLabels) labelsDirtyRef.current = true;
    scheduleTickRef.current();
  }, []);

  const readThemeColors = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const style = window.getComputedStyle(stage);
    themeColorsRef.current = {
      surfaceCanvas:
        style.getPropertyValue('--ui-surface-canvas').trim() || '#0e1d20',
      inkPrimary:
        style.getPropertyValue('--ui-ink-primary').trim() || '#e2e8f0',
      inkSecondary:
        style.getPropertyValue('--ui-ink-secondary').trim() || '#94a3b8',
      accent: style.getPropertyValue('--ui-accent-solid').trim() || '#2b6f5e',
      borderStrong:
        style.getPropertyValue('--ui-border-strong').trim() ||
        'rgba(148,163,184,0.35)',
    };
    barTextWidthCacheRef.current.clear();
  }, []);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const next = await processSwarmApi.snapshot(projectRoot || null);
      setSnapshot(next);
      setError(null);

      const hist = historyMapRef.current;
      const alive = new Set<number>();
      for (const p of next.processes) {
        alive.add(p.pid);
        let arr = hist.get(p.pid);
        if (!arr) {
          arr = [];
          hist.set(p.pid, arr);
        }
        arr.push({
          memoryMb: p.memoryBytes / (1024 * 1024),
          cpuPercent: p.cpuPercent,
          ioKbps: (p.ioReadBps + p.ioWriteBps) / 1024,
        });
        if (arr.length > 30) arr.shift();
      }
      for (const pid of Array.from(hist.keys())) {
        if (!alive.has(pid)) hist.delete(pid);
      }
      if (drawerOpenRef.current && selectedPidRef.current !== null) {
        setHistoryTick((t) => t + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '采集进程星图失败');
    } finally {
      setLoading(false);
    }
  }, [projectRoot]);

  useEffect(() => {
    if (!active) return;
    if (!snapshot) setLoading(true);
    void fetchSnapshot();
    if (paused) return;
    const timer = window.setInterval(() => {
      void fetchSnapshot();
    }, refreshMs);
    return () => window.clearInterval(timer);
  }, [active, fetchSnapshot, paused, refreshMs]);

  const scoped = useMemo(() => {
    if (!snapshot) {
      return {
        processes: [] as SwarmProcessNode[],
        channels: [],
        treeEdges: [] as SwarmTreeEdge[],
        siblingEdges: [] as SwarmSiblingEdge[],
        familyAnchors: [] as SwarmFamilyAnchor[],
      };
    }
    return filterSwarmScope(snapshot, {
      scope,
      query,
      includeSystemNoise: includeNoise,
      maxNodes: 260,
      gpuPids,
    });
  }, [gpuPids, includeNoise, query, scope, snapshot]);

  const channelsRef = useRef(scoped.channels);
  channelsRef.current = scoped.channels;
  const treeEdgesRef = useRef(scoped.treeEdges);
  treeEdgesRef.current = scoped.treeEdges;
  const siblingEdgesRef = useRef(scoped.siblingEdges);
  siblingEdgesRef.current = scoped.siblingEdges;
  const familyAnchorsRef = useRef(scoped.familyAnchors);
  familyAnchorsRef.current = scoped.familyAnchors;

  useEffect(() => {
    const { w, h } = canvasSizeRef.current;
    simNodesRef.current = syncSwarmSimNodes(
      simNodesRef.current,
      scoped.processes,
      snapshot?.logicalCores ?? 4,
      w,
      h,
      scoped.familyAnchors,
    );
    wakeSimulation();
  }, [
    scoped.familyAnchors,
    scoped.processes,
    snapshot?.logicalCores,
    wakeSimulation,
  ]);

  // Wake simulation / repaint cleanly when controls change
  useEffect(() => {
    wakeSimulation();
  }, [clusterPct, visualMode, wakeSimulation]);

  useEffect(() => {
    requestPaint(true);
  }, [
    showFamilies,
    showParents,
    showSiblings,
    showLabels,
    selectedPid,
    focusedFamilyKey,
    controlsHidden,
    externalHoverPid,
    gpuByPid,
    requestPaint,
  ]);

  useEffect(() => {
    onSelectedPidChange?.(selectedPid);
  }, [onSelectedPidChange, selectedPid]);

  useEffect(() => {
    onHoveredPidChange?.(hoveredPid);
  }, [hoveredPid, onHoveredPidChange]);

  // Keep tooltip position synced immediately when hoveredPid mounts
  useEffect(() => {
    const el = tooltipRef.current;
    if (!el || hoveredPid === null) return;
    const { x, y } = tooltipPosRef.current;
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }, [hoveredPid]);

  const applyZoom = useCallback(
    (nextScale: number, anchorX?: number, anchorY?: number) => {
      const clamped = Math.max(0.4, Math.min(2.6, nextScale));
      const cam = cameraRef.current;
      const { w, h } = canvasSizeRef.current;
      const sx = anchorX ?? w / 2;
      const sy = anchorY ?? h / 2;
      const ratio = clamped / cam.scale;
      cameraRef.current = {
        scale: clamped,
        tx: sx - (sx - cam.tx) * ratio,
        ty: sy - (sy - cam.ty) * ratio,
      };
      setZoomPct(Math.round(clamped * 100));
      requestPaint(true);
    },
    [requestPaint],
  );

  const resetCamera = useCallback(() => {
    cameraRef.current = { tx: 0, ty: 0, scale: 1 };
    setZoomPct(100);
    setFocusedFamilyKey(null);
    requestPaint(true);
  }, [requestPaint]);

  const focusNodeByPid = useCallback(
    (pid: number, openDrawer = true) => {
      setSelectedPid(pid);
      if (openDrawer) setDrawerOpen(true);
      setConfirmKillPid(null);
      const node = simNodesRef.current.get(pid);
      if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) return;
      const { w, h } = canvasSizeRef.current;
      const baseScale = Number.isFinite(cameraRef.current.scale)
        ? cameraRef.current.scale
        : 1;
      const scale = Math.max(1.15, baseScale);
      cameraRef.current = {
        scale,
        tx: w * (openDrawer ? 0.42 : 0.5) - node.x * scale,
        ty: h * 0.52 - node.y * scale,
      };
      setZoomPct(Math.round(scale * 100));
      requestPaint(true);
    },
    [requestPaint],
  );

  // Sync external scope switch requests (e.g. clicking GPU VRAM KPI in top strip)
  useEffect(() => {
    if (!scopeRequest || scopeRequest.nonce === lastScopeNonceRef.current) {
      return;
    }
    lastScopeNonceRef.current = scopeRequest.nonce;
    setScope(scopeRequest.scope);
    setFocusedFamilyKey(null);
    resetCamera();
  }, [resetCamera, scopeRequest]);

  // Sync external PID focus requests (e.g. clicking a row in the linked GPU process table)
  useEffect(() => {
    if (
      !focusPidRequest ||
      focusPidRequest.nonce === lastFocusNonceRef.current
    ) {
      return;
    }
    lastFocusNonceRef.current = focusPidRequest.nonce;
    const { pid, openDrawer = true } = focusPidRequest;
    const existing = simNodesRef.current.get(pid);
    if (existing) {
      pendingFocusPidRef.current = null;
      focusNodeByPid(pid, openDrawer);
    } else {
      pendingFocusPidRef.current = { pid, openDrawer };
      if (scope !== 'all') setScope('all');
      if (query) setQuery('');
      setSelectedPid(pid);
      if (openDrawer) setDrawerOpen(true);
    }
  }, [focusNodeByPid, focusPidRequest, query, scope]);

  useEffect(() => {
    const pending = pendingFocusPidRef.current;
    if (!pending) return;
    if (simNodesRef.current.has(pending.pid)) {
      pendingFocusPidRef.current = null;
      focusNodeByPid(pending.pid, pending.openDrawer);
    }
  }, [focusNodeByPid, scoped.processes]);

  // Main On-Demand Sleep-on-Rest Canvas 2D Engine (0% CPU when settled, 60fps during interaction!)
  useEffect(() => {
    if (!active) return;
    let disposed = false;

    readThemeColors();

    // Observe theme attribute changes once instead of calling getComputedStyle 60x/sec!
    const themeObserver = new MutationObserver(() => {
      readThemeColors();
      requestPaint(false);
    });
    const appShell = stageRef.current?.closest('[data-theme]');
    if (appShell) {
      themeObserver.observe(appShell, {
        attributes: true,
        attributeFilter: ['data-theme', 'style'],
      });
    }
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style'],
    });

    const resizeObserver = new ResizeObserver(() => {
      readThemeColors();
      wakeSimulation();
    });
    if (stageRef.current) {
      resizeObserver.observe(stageRef.current);
    }

    const paintCanvas = (nowMs: number) => {
      const stage = stageRef.current;
      const canvas = canvasRef.current;
      if (!stage || !canvas) return;

      const w = Math.max(320, stage.clientWidth);
      const h = Math.max(260, stage.clientHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        labelsDirtyRef.current = true;
      }
      canvasSizeRef.current = { w, h, dpr };

      const rawCam = cameraRef.current;
      if (
        !Number.isFinite(rawCam.tx) ||
        !Number.isFinite(rawCam.ty) ||
        !Number.isFinite(rawCam.scale) ||
        rawCam.scale <= 0
      ) {
        cameraRef.current = { tx: 0, ty: 0, scale: 1 };
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { surfaceCanvas, inkPrimary, inkSecondary, accent, borderStrong } =
        themeColorsRef.current;
      const cam = cameraRef.current;
      const vMode = visualModeRef.current;
      const layers = layersRef.current;
      const nodeMap = simNodesRef.current;
      const anchors = familyAnchorsRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const focusPid =
        selectedPidRef.current ??
        hoveredPidRef.current ??
        externalHoverPidRef.current;
      const focusFam = focusedFamilyRef.current ?? hoveredFamilyRef.current;
      const relatedPids = new Set<number>();

      if (focusPid !== null) {
        relatedPids.add(focusPid);
        for (const ch of channelsRef.current) {
          if (ch.sourcePid === focusPid) relatedPids.add(ch.targetPid);
          if (ch.targetPid === focusPid) relatedPids.add(ch.sourcePid);
        }
        for (const te of treeEdgesRef.current) {
          if (te.parentPid === focusPid) relatedPids.add(te.childPid);
          if (te.childPid === focusPid) relatedPids.add(te.parentPid);
        }
      } else if (focusFam !== null) {
        for (const n of nodeMap.values()) {
          if (n.familyKey === focusFam) relatedPids.add(n.pid);
        }
      }
      const hasFocus = focusPid !== null || focusFam !== null;

      ctx.save();
      ctx.translate(cam.tx, cam.ty);
      ctx.scale(cam.scale, cam.scale);

      // ── 1) Top Family Header Bars + Batched Sweeping Bezier Ribbons ──
      const nextHits: TopBarHitBox[] = [];
      const showTopBars =
        layers.families &&
        (vMode === 'tree' || vMode === 'all') &&
        anchors.length > 0;

      if (showTopBars) {
        const barY = 22;
        const barH = 12;
        const barFontSize = Math.max(10, 11.5 / cam.scale);
        const barFont = `600 ${barFontSize}px system-ui, -apple-system, sans-serif`;

        for (const fam of anchors) {
          const barLeft = fam.slotRatio * w - fam.barWidth * 0.5;
          const barRight = barLeft + fam.barWidth;
          const isFamActive = focusFam === fam.key;

          const members = fam.memberPids
            .map((pid) => nodeMap.get(pid))
            .filter((n): n is SwarmSimNode => Boolean(n));

          // Batch all ribbons for this family into ONE single Canvas path stroke!
          if (members.length > 0) {
            ctx.strokeStyle = accent;
            ctx.lineWidth = (isFamActive ? 1.15 : 0.72) / cam.scale;
            ctx.globalAlpha = !hasFocus ? 0.22 : isFamActive ? 0.52 : 0.04;
            ctx.beginPath();
            for (let idx = 0; idx < members.length; idx += 1) {
              const m = members[idx];
              const frac =
                members.length === 1 ? 0.5 : idx / (members.length - 1);
              const sx = barLeft + frac * fam.barWidth;
              const sy = barY + barH;
              const midY = sy + Math.min(95, (m.y - sy) * 0.42);
              ctx.moveTo(sx, sy);
              ctx.bezierCurveTo(sx, midY, m.x, sy + 28, m.x, m.y);
            }
            ctx.stroke();
          }

          ctx.globalAlpha = !hasFocus || isFamActive ? 0.94 : 0.3;
          ctx.fillStyle = accent;
          ctx.fillRect(barLeft, barY, fam.barWidth, barH);

          const labelText = `${fam.label} (${fam.totalCount})`;
          ctx.font = barFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = inkPrimary;
          ctx.fillText(labelText, barRight + 7, barY + barH / 2);

          const cacheKey = `${labelText}@${barFontSize.toFixed(1)}`;
          let textW = barTextWidthCacheRef.current.get(cacheKey);
          if (textW === undefined) {
            textW = ctx.measureText(labelText).width;
            barTextWidthCacheRef.current.set(cacheKey, textW);
          }
          nextHits.push({
            key: fam.key,
            x1: barLeft - 4,
            y1: barY - 4,
            x2: barRight + 10 + textW,
            y2: barY + barH + 4,
          });
        }
      }
      topBarHitsRef.current = nextHits;

      // ── 2) Batched Fine Sibling Hairline Mesh (1 single stroke call!) ──
      if (layers.siblings && (vMode === 'tree' || vMode === 'all')) {
        ctx.strokeStyle = borderStrong;
        ctx.lineWidth = 0.7 / cam.scale;
        ctx.globalAlpha = hasFocus ? 0.06 : 0.22;
        ctx.beginPath();
        for (const se of siblingEdgesRef.current) {
          const a = nodeMap.get(se.aPid);
          const b = nodeMap.get(se.bPid);
          if (!a || !b) continue;
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();
      }

      // ── 3) Batched Parent → Child Process Tree Edges (max 2 stroke calls!) ──
      if (layers.parents && (vMode === 'tree' || vMode === 'all')) {
        // Pass A: background/normal parent edges in 1 batched stroke
        ctx.strokeStyle = inkSecondary;
        ctx.lineWidth = 0.85 / cam.scale;
        ctx.globalAlpha = hasFocus ? 0.05 : 0.34;
        ctx.beginPath();
        for (const te of treeEdgesRef.current) {
          const a = nodeMap.get(te.parentPid);
          const b = nodeMap.get(te.childPid);
          if (!a || !b) continue;
          if (hasFocus) {
            const isRel =
              focusPid !== null
                ? te.parentPid === focusPid || te.childPid === focusPid
                : focusFam !== null &&
                  a.familyKey === focusFam &&
                  b.familyKey === focusFam;
            if (isRel) continue;
          }
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();

        // Pass B: highlighted parent edges when focused
        if (hasFocus) {
          ctx.strokeStyle = inkPrimary;
          ctx.lineWidth = 1.45 / cam.scale;
          ctx.globalAlpha = 0.78;
          ctx.beginPath();
          for (const te of treeEdgesRef.current) {
            const a = nodeMap.get(te.parentPid);
            const b = nodeMap.get(te.childPid);
            if (!a || !b) continue;
            const isRel =
              focusPid !== null
                ? te.parentPid === focusPid || te.childPid === focusPid
                : focusFam !== null &&
                  a.familyKey === focusFam &&
                  b.familyKey === focusFam;
            if (!isRel) continue;
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }
          ctx.stroke();
        }
      }

      // ── 4) Local Loopback IPC Channels + Optional Traffic Particles ──
      const showChannels =
        vMode === 'channels' || vMode === 'traffic' || vMode === 'all';
      if (showChannels || focusPid !== null) {
        const dashArr =
          vMode === 'channels' ? [4.5 / cam.scale, 3 / cam.scale] : [];
        const portFont = `600 ${Math.max(8, 9.5 / cam.scale)}px ui-monospace, Consolas, monospace`;

        for (const ch of channelsRef.current) {
          const a = nodeMap.get(ch.sourcePid);
          const b = nodeMap.get(ch.targetPid);
          if (!a || !b) continue;
          const isRel =
            focusPid !== null &&
            (ch.sourcePid === focusPid || ch.targetPid === focusPid);
          if (!showChannels && !isRel) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const nx = -dy / dist;
          const ny = dx / dist;
          const curveOff = Math.min(26, dist * 0.14);
          const mx = (a.x + b.x) / 2 + nx * curveOff;
          const my = (a.y + b.y) / 2 + ny * curveOff;

          ctx.strokeStyle = isRel ? accent : a.color;
          ctx.globalAlpha = !hasFocus
            ? vMode === 'all'
              ? 0.55
              : 0.78
            : isRel
              ? 0.95
              : 0.08;
          ctx.lineWidth =
            Math.min(3.2, 1.2 + Math.log2(ch.count + 1) * 0.65) / cam.scale;
          ctx.setLineDash(dashArr);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(mx, my, b.x, b.y);
          ctx.stroke();
          if (dashArr.length) ctx.setLineDash([]);

          const endT = Math.max(0.55, 1 - (b.radius + 5) / dist);
          const inv = 1 - endT;
          const ax = inv * inv * a.x + 2 * inv * endT * mx + endT * endT * b.x;
          const ay = inv * inv * a.y + 2 * inv * endT * my + endT * endT * b.y;
          const txSlope = 2 * inv * (mx - a.x) + 2 * endT * (b.x - mx);
          const tySlope = 2 * inv * (my - a.y) + 2 * endT * (b.y - my);
          const ang = Math.atan2(tySlope, txSlope);
          const headLen = 5.5 / cam.scale;
          ctx.fillStyle = isRel ? accent : a.color;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(
            ax - headLen * Math.cos(ang - 0.45),
            ay - headLen * Math.sin(ang - 0.45),
          );
          ctx.lineTo(
            ax - headLen * Math.cos(ang + 0.45),
            ay - headLen * Math.sin(ang + 0.45),
          );
          ctx.closePath();
          ctx.fill();

          if ((vMode === 'channels' || isRel) && dist > 68) {
            const px = 0.25 * a.x + 0.5 * mx + 0.25 * b.x;
            const py = 0.25 * a.y + 0.5 * my + 0.25 * b.y;
            ctx.font = portFont;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = inkSecondary;
            ctx.fillText(`:${ch.port}`, px, py - 5 / cam.scale);
          }

          if (vMode === 'traffic' || isRel) {
            const combinedIo =
              a.data.ioReadBps +
              a.data.ioWriteBps +
              b.data.ioReadBps +
              b.data.ioWriteBps;
            const speed =
              0.00045 + Math.min(0.0014, Math.log10(combinedIo + 10) * 0.00022);
            const pCount = vMode === 'traffic' ? Math.min(3, ch.count + 1) : 1;
            ctx.fillStyle = accent;
            ctx.globalAlpha = 0.95;
            for (let k = 0; k < pCount; k += 1) {
              const t = (((nowMs * speed + k / pCount) % 1) + 1) % 1;
              const it = 1 - t;
              const qx = it * it * a.x + 2 * it * t * mx + t * t * b.x;
              const qy = it * it * a.y + 2 * it * t * my + t * t * b.y;
              ctx.beginPath();
              ctx.arc(qx, qy, 2.5 / cam.scale, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // ── 5) Crisp Solid Matte Process Circles + Detached Hairline CPU Ring (Zero save/restore churn!) ──
      const drawOrder = Array.from(nodeMap.values()).sort(
        (a, b) => a.radius - b.radius,
      );
      const pulse =
        vMode === 'traffic' ? (Math.sin(nowMs * 0.004) + 1) * 0.5 : 0;
      const baseRimW = 1.35 / cam.scale;
      const focusRimW = 2.2 / cam.scale;
      const ringGuideW = 1.1 / cam.scale;
      const ringArcW = 1.85 / cam.scale;
      ctx.lineCap = 'round';

      for (let i = 0; i < drawOrder.length; i += 1) {
        const node = drawOrder[i];
        const isSelected = selectedPidRef.current === node.pid;
        const isHovered =
          hoveredPidRef.current === node.pid ||
          externalHoverPidRef.current === node.pid;
        const dimmed = hasFocus && !relatedPids.has(node.pid);
        const gpuProc = gpuByPidRef.current.get(node.pid);

        if (gpuProc) {
          const isGpuHot = isActiveGpuProcess(gpuProc);
          const gpuR = node.radius + 6.2;
          ctx.beginPath();
          ctx.arc(node.x, node.y, gpuR, 0, Math.PI * 2);
          ctx.strokeStyle = isGpuHot ? '#f59e0b' : '#10b981';
          ctx.globalAlpha = dimmed
            ? 0.14
            : isSelected || isHovered
              ? 0.96
              : isGpuHot
                ? 0.85
                : 0.52;
          ctx.lineWidth = (isGpuHot ? 1.85 : 1.25) / cam.scale;
          ctx.setLineDash([4.2 / cam.scale, 2.6 / cam.scale]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (externalHoverPidRef.current === node.pid) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, node.radius + 10.5, 0, Math.PI * 2);
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.72;
          ctx.lineWidth = 1.6 / cam.scale;
          ctx.stroke();
        }

        if (node.cpuSweep > 0.004 || isSelected || node.data.isForeground) {
          const ringR = node.radius + 3.2;
          if (node.cpuSweep > 0.02 || isSelected) {
            ctx.beginPath();
            ctx.arc(node.x, node.y, ringR, 0, Math.PI * 2);
            ctx.strokeStyle = isSelected ? accent : node.color;
            ctx.globalAlpha = dimmed ? 0.08 : isSelected ? 0.45 : 0.25;
            ctx.lineWidth = ringGuideW;
            ctx.stroke();
          }
          if (node.cpuSweep > 0.004) {
            const startA = -Math.PI / 2;
            const endA = startA + Math.max(0.25, node.cpuSweep * Math.PI * 2);
            ctx.beginPath();
            ctx.arc(node.x, node.y, ringR, startA, endA);
            ctx.strokeStyle = node.cpuSweep > 0.45 ? '#e11d48' : node.color;
            ctx.globalAlpha = dimmed ? 0.16 : 0.95;
            ctx.lineWidth = ringArcW;
            ctx.stroke();
          }
        }

        if (vMode === 'traffic' && node.activityScore > 5 && !dimmed) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, node.radius + 5 + pulse * 5, 0, Math.PI * 2);
          ctx.strokeStyle = node.color;
          ctx.globalAlpha = 0.28 * (1 - pulse * 0.5);
          ctx.lineWidth = 1.4 / cam.scale;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.fillStyle = node.color;
        ctx.globalAlpha = dimmed ? 0.2 : 0.94;
        ctx.fill();

        ctx.lineWidth = isSelected || isHovered ? focusRimW : baseRimW;
        ctx.strokeStyle = isSelected ? inkPrimary : surfaceCanvas;
        ctx.globalAlpha = dimmed ? 0.25 : 0.96;
        ctx.stroke();
      }

      // ── 6) Throttled/Cached Zero-Overlap Editorial Labels ──
      if (layers.labels) {
        if (
          labelsDirtyRef.current ||
          (simActiveRef.current && frameCounterRef.current % 4 === 0)
        ) {
          placedLabelsRef.current = placeSwarmLabels(drawOrder, {
            scale: cam.scale,
            selectedPid: selectedPidRef.current,
            hoveredPid: hoveredPidRef.current ?? externalHoverPidRef.current,
            maxExternalLabels: 44,
          });
          labelsDirtyRef.current = false;
        }

        const haloW = 3 / cam.scale;
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = surfaceCanvas;

        const labels = placedLabelsRef.current;
        for (let i = 0; i < labels.length; i += 1) {
          const lbl = labels[i];
          const node = nodeMap.get(lbl.pid);
          if (!node) continue;
          const dimmed = hasFocus && !relatedPids.has(lbl.pid);
          ctx.globalAlpha = dimmed ? 0.16 : 0.96;
          ctx.font = `${lbl.inside || lbl.pid === selectedPidRef.current ? '600' : '500'} ${lbl.fontSize}px system-ui, -apple-system, sans-serif`;

          if (lbl.inside) {
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(lbl.text, node.x, node.y);
          } else {
            ctx.textBaseline = 'top';
            ctx.lineWidth = haloW;
            const ly = node.y + node.radius + 5 / cam.scale;
            ctx.strokeText(lbl.text, node.x, ly);
            ctx.fillStyle = inkPrimary;
            ctx.fillText(lbl.text, node.x, ly);
          }
        }
      }

      ctx.restore();
    };

    const tick = (nowMs: number) => {
      rafIdRef.current = null;
      if (disposed || !activeRef.current) return;

      frameCounterRef.current += 1;
      const draggedPid =
        dragRef.current?.kind === 'node' ? dragRef.current.pid : null;
      const draggingNode = draggedPid !== null;
      let didStep = false;

      if (simActiveRef.current || draggingNode) {
        const stage = stageRef.current;
        const w = stage
          ? Math.max(320, stage.clientWidth)
          : canvasSizeRef.current.w;
        const h = stage
          ? Math.max(260, stage.clientHeight)
          : canvasSizeRef.current.h;
        const avgSpeed = stepSwarmSimulation(
          simNodesRef.current,
          channelsRef.current,
          treeEdgesRef.current,
          {
            width: w,
            height: h,
            clusterStrength: clusterRef.current,
            visualMode: visualModeRef.current,
            familyAnchors: familyAnchorsRef.current,
            draggedPid,
          },
        );
        didStep = true;
        needsPaintRef.current = true;
        if (!draggingNode && avgSpeed < 0.08) {
          calmFramesRef.current += 1;
          if (calmFramesRef.current >= 6) {
            simActiveRef.current = false;
            labelsDirtyRef.current = true; // one final crisp label pass at rest
          }
        } else {
          calmFramesRef.current = 0;
        }
      }

      const hasAnimatedParticles =
        (visualModeRef.current === 'traffic' &&
          channelsRef.current.length > 0) ||
        (selectedPidRef.current !== null &&
          channelsRef.current.some(
            (c) =>
              c.sourcePid === selectedPidRef.current ||
              c.targetPid === selectedPidRef.current,
          ));

      // Throttle pure particle animation to 30fps when physics has already settled!
      const particleDue =
        hasAnimatedParticles && nowMs - lastParticlePaintRef.current >= 32;

      if (needsPaintRef.current || particleDue) {
        try {
          paintCanvas(nowMs);
        } catch {
          // keep loop resilient
        }
        needsPaintRef.current = false;
        if (particleDue) lastParticlePaintRef.current = nowMs;
      }

      // Sleep completely at 0% CPU when physics is calm & no particles need animation!
      if (
        didStep ||
        simActiveRef.current ||
        draggingNode ||
        hasAnimatedParticles
      ) {
        scheduleTick();
      }
    };

    const scheduleTick = () => {
      if (disposed || !activeRef.current || rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    scheduleTickRef.current = scheduleTick;
    needsPaintRef.current = true;
    scheduleTick();

    return () => {
      disposed = true;
      themeObserver.disconnect();
      resizeObserver.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      scheduleTickRef.current = () => {};
    };
  }, [active, readThemeColors, requestPaint, wakeSimulation]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { wx: 0, wy: 0, sx: 0, sy: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    return {
      wx: (sx - cam.tx) / cam.scale,
      wy: (sy - cam.ty) / cam.scale,
      sx,
      sy,
    };
  };

  const findTopBarAt = (wx: number, wy: number): string | null => {
    for (const box of topBarHitsRef.current) {
      if (wx >= box.x1 && wx <= box.x2 && wy >= box.y1 && wy <= box.y2) {
        return box.key;
      }
    }
    return null;
  };

  const findNodeAt = (wx: number, wy: number): SwarmSimNode | null => {
    let best: SwarmSimNode | null = null;
    let bestDist = Infinity;
    for (const node of simNodesRef.current.values()) {
      const hitR = Math.max(9, node.radius + 4);
      const d = Math.hypot(wx - node.x, wy - node.y);
      if (d <= hitR && d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);

    const hitBar = findTopBarAt(wx, wy);
    if (hitBar) {
      setSelectedPid(null);
      setFocusedFamilyKey((prev) => (prev === hitBar ? null : hitBar));
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const hit = findNodeAt(wx, wy);
    if (hit) {
      dragRef.current = {
        kind: 'node',
        pid: hit.pid,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
      wakeSimulation();
    } else {
      const cam = cameraRef.current;
      dragRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origTx: cam.tx,
        origTy: cam.ty,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const { wx, wy, sx, sy } = screenToWorld(e.clientX, e.clientY);

    if (drag) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3) {
        drag.moved = true;
      }
      if (drag.kind === 'pan') {
        cameraRef.current = {
          ...cameraRef.current,
          tx: drag.origTx + (e.clientX - drag.startX),
          ty: drag.origTy + (e.clientY - drag.startY),
        };
        requestPaint(false);
      } else {
        const node = simNodesRef.current.get(drag.pid);
        if (node) {
          node.x = wx;
          node.y = wy;
          node.pinned = true;
        }
        wakeSimulation();
      }
      if (hoveredPidRef.current !== null) {
        hoveredPidRef.current = null;
        setHoveredPid(null);
      }
      return;
    }

    const hitBar = findTopBarAt(wx, wy);
    if (hitBar) {
      if (hoveredFamilyRef.current !== hitBar) {
        hoveredFamilyRef.current = hitBar;
        requestPaint(false);
      }
      if (hoveredPidRef.current !== null) {
        hoveredPidRef.current = null;
        setHoveredPid(null);
      }
      return;
    }
    if (hoveredFamilyRef.current !== null) {
      hoveredFamilyRef.current = null;
      requestPaint(false);
    }

    const hit = findNodeAt(wx, wy);
    if (hit) {
      const tx = Math.min(sx + 14, Math.max(12, canvasSizeRef.current.w - 236));
      const ty = Math.max(12, sy - 12);
      tooltipPosRef.current = { x: tx, y: ty };
      if (tooltipRef.current) {
        tooltipRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      }
      if (hoveredPidRef.current !== hit.pid) {
        hoveredPidRef.current = hit.pid;
        setHoveredPid(hit.pid);
        requestPaint(true);
      }
    } else if (hoveredPidRef.current !== null) {
      hoveredPidRef.current = null;
      setHoveredPid(null);
      requestPaint(true);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag || drag.moved) return;

    if (drag.kind === 'node') {
      setSelectedPid(drag.pid);
      setFocusedFamilyKey(null);
      setDrawerOpen(true);
      setConfirmKillPid(null);
    } else {
      setSelectedPid(null);
      setFocusedFamilyKey(null);
      setConfirmKillPid(null);
    }
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(wx, wy);
    if (hit) {
      hit.pinned = false;
      wakeSimulation();
    } else {
      resetCamera();
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { sx, sy } = screenToWorld(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    applyZoom(cameraRef.current.scale * factor, sx, sy);
  };

  const processByPid = useMemo(() => {
    const m = new Map<number, SwarmProcessNode>();
    for (const p of snapshot?.processes ?? []) m.set(p.pid, p);
    return m;
  }, [snapshot]);

  const selectedProc =
    selectedPid !== null ? (processByPid.get(selectedPid) ?? null) : null;
  const selectedGpuProc =
    selectedPid !== null ? (gpuByPid.get(selectedPid) ?? null) : null;
  const hoveredProc =
    hoveredPid !== null ? (processByPid.get(hoveredPid) ?? null) : null;
  const hoveredGpuProc =
    hoveredPid !== null ? (gpuByPid.get(hoveredPid) ?? null) : null;

  const selectedRemotes = useMemo(
    () =>
      selectedPid === null || !snapshot
        ? []
        : snapshot.remotes.filter((r) => r.pid === selectedPid),
    [selectedPid, snapshot],
  );

  const selectedPeers = useMemo(() => {
    if (selectedPid === null || !snapshot) return [];
    return snapshot.channels
      .filter((c) => c.sourcePid === selectedPid || c.targetPid === selectedPid)
      .map((c) => {
        const outbound = c.sourcePid === selectedPid;
        const peerPid = outbound ? c.targetPid : c.sourcePid;
        return {
          peerPid,
          peerName: processByPid.get(peerPid)?.name ?? `PID ${peerPid}`,
          direction: outbound ? '→' : '←',
          port: c.port,
          count: c.count,
        };
      });
  }, [processByPid, selectedPid, snapshot]);

  const selectedChildren = useMemo(() => {
    if (selectedPid === null || !snapshot) return [];
    return snapshot.processes
      .filter((p) => p.ppid === selectedPid && p.pid !== selectedPid)
      .sort((a, b) => b.memoryBytes - a.memoryBytes);
  }, [selectedPid, snapshot]);

  const selectedHistory = useMemo(() => {
    void historyTick;
    if (selectedPid === null) return [];
    return historyMapRef.current.get(selectedPid) ?? [];
  }, [historyTick, selectedPid]);

  const topHotspots = useMemo(() => {
    return [...scoped.processes]
      .sort(
        (a, b) =>
          b.cpuPercent * 10 +
          b.memoryBytes / (1024 * 1024) -
          (a.cpuPercent * 10 + a.memoryBytes / (1024 * 1024)),
      )
      .slice(0, 16);
  }, [scoped.processes]);

  const totalMemAll = useMemo(
    () =>
      (snapshot?.processes ?? []).reduce((sum, p) => sum + p.memoryBytes, 0),
    [snapshot],
  );

  // Publish live Process Swarm focus state to DevelopmentContext (for Agent / MCP / 本地 AI)
  useEffect(() => {
    if (!onContextChange) return;
    onContextChange({
      scope,
      visualMode,
      selectedPid,
      selectedName: selectedProc?.name ?? null,
      processCount: snapshot?.processes.length ?? 0,
      channelCount: scoped.channels.length,
      totalMemoryBytes: totalMemAll,
    });
  }, [
    onContextChange,
    scope,
    scoped.channels.length,
    selectedPid,
    selectedProc?.name,
    snapshot?.processes.length,
    totalMemAll,
    visualMode,
  ]);

  const handleConfirmKill = async (pid: number) => {
    setKillingPid(pid);
    setConfirmKillPid(null);
    try {
      const msg = await processSwarmApi.killProcess(pid);
      flashNotice(msg);
      if (selectedPid === pid) setSelectedPid(null);
      onProcessKilled?.(pid);
      window.setTimeout(() => void fetchSnapshot(), 250);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : `终止 PID ${pid} 失败`);
    } finally {
      setKillingPid(null);
    }
  };

  const scopeOptions: Array<{ id: SwarmScopeMode; label: string }> =
    useMemo(() => {
      const base: Array<{ id: SwarmScopeMode; label: string }> = [
        { id: 'all', label: '全系统' },
      ];
      if (gpuPids.size > 0) {
        base.push({ id: 'gpu', label: `GPU 占卡 (${gpuPids.size})` });
      }
      base.push(
        { id: 'project', label: '当前工程' },
        { id: 'seamind', label: 'Seamind' },
      );
      return base;
    }, [gpuPids.size]);

  return (
    <section
      className={`pswarm-root${embedded ? ' is-embedded' : ''}`}
      aria-label="实时进程与本地通信星图"
    >
      {!controlsHidden && (
        <>
          <header className="pswarm-toprow">
            {!embedded && (
              <div className="pswarm-brand">
                <strong>进程星图</strong>
                <span
                  className={`pswarm-live-dot${paused ? ' is-paused' : ''}`}
                >
                  ● {paused ? '已暂停' : '实时'}
                </span>
              </div>
            )}

            <div className="pswarm-center-controls">
              <div
                className="pswarm-underline-tabs"
                role="group"
                aria-label="监控范围"
              >
                {scopeOptions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`pswarm-utab${scope === item.id ? ' is-active' : ''}`}
                    onClick={() => {
                      setScope(item.id);
                      resetCamera();
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="pswarm-sep" aria-hidden="true" />
              <label className="pswarm-refresh-select">
                <span>刷新</span>
                <select
                  value={refreshMs}
                  onChange={(e) => setRefreshMs(Number(e.target.value))}
                >
                  <option value={1500}>1.5s</option>
                  <option value={3000}>3s</option>
                  <option value={5000}>5s</option>
                </select>
              </label>
            </div>

            <div className="pswarm-right-controls">
              <input
                type="text"
                className="pswarm-minimal-search"
                placeholder="查找进程名、PID 或端口…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                type="button"
                className="pswarm-text-btn"
                onClick={() => setPaused((v) => !v)}
              >
                {paused ? '继续' : '暂停'}
              </button>
              <button
                type="button"
                className={`pswarm-text-btn${drawerOpen && aiPanelOpen ? ' is-active' : ''}`}
                title="使用 AGY / CLI AI 或内置 Agent 解释进程与通道"
                onClick={() => {
                  setDrawerOpen(true);
                  setAiPanelOpen(true);
                  setAiTriggerNonce((n) => n + 1);
                }}
              >
                ✦ AI 解释
              </button>
              <button
                type="button"
                className={`pswarm-text-btn${drawerOpen ? ' is-active' : ''}`}
                onClick={() => setDrawerOpen((v) => !v)}
              >
                {drawerOpen ? '收起面板' : '热点排行'}
              </button>
              <button
                type="button"
                className="pswarm-text-btn"
                title="重置缩放并居中"
                onClick={resetCamera}
              >
                居中
              </button>
            </div>
          </header>

          <div className="pswarm-subrow">
            <div className="pswarm-subrow-left">
              <div
                className="pswarm-underline-tabs"
                role="group"
                aria-label="视图模式"
              >
                {(
                  [
                    { id: 'tree', label: '进程树' },
                    { id: 'channels', label: '通信通道' },
                    { id: 'traffic', label: '实时流量' },
                    { id: 'all', label: '全部' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`pswarm-utab${visualMode === item.id ? ' is-active' : ''}`}
                    onClick={() => setVisualMode(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <span className="pswarm-sep" aria-hidden="true" />

              <div className="pswarm-layer-toggles">
                <button
                  type="button"
                  className={`pswarm-layer-btn${showFamilies ? ' is-on' : ''}`}
                  onClick={() => setShowFamilies((v) => !v)}
                >
                  <i className="pswarm-swatch-rect" />
                  <span>家族</span>
                </button>
                <button
                  type="button"
                  className={`pswarm-layer-btn${showParents ? ' is-on' : ''}`}
                  onClick={() => setShowParents((v) => !v)}
                >
                  <i className="pswarm-line-solid" />
                  <span>父子</span>
                </button>
                <button
                  type="button"
                  className={`pswarm-layer-btn${showSiblings ? ' is-on' : ''}`}
                  onClick={() => setShowSiblings((v) => !v)}
                >
                  <i className="pswarm-line-faint" />
                  <span>兄弟</span>
                </button>
                {scope === 'all' && (
                  <button
                    type="button"
                    className={`pswarm-layer-btn${includeNoise ? ' is-on' : ''}`}
                    title="包含系统后台服务（如 svchost）"
                    onClick={() => setIncludeNoise((v) => !v)}
                  >
                    <span>系统服务</span>
                  </button>
                )}
              </div>
            </div>

            <div
              className="pswarm-slider-wrap"
              title="调节聚类力度（拖拽或滚轮微调）：拉近进程家族与本地通信对端"
            >
              <span>聚类</span>
              <PixelMatrixSlider
                value={clusterPct}
                min={0}
                max={100}
                step={1}
                wheelStep={5}
                width={156}
                height={24}
                active={active && !controlsHidden}
                tipPlacement="bottom"
                ariaLabel="调节进程星图聚类力度"
                onChange={setClusterPct}
              />
              <em>{clusterPct}%</em>
            </div>
          </div>
        </>
      )}

      {/* Full-Bleed Canvas Stage + Zero-Blur Slide-Over Inspector */}
      <div ref={stageRef} className="pswarm-stage">
        <canvas
          ref={canvasRef}
          className="pswarm-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            if (hoveredPidRef.current !== null) {
              hoveredPidRef.current = null;
              setHoveredPid(null);
              requestPaint(true);
            }
            if (hoveredFamilyRef.current !== null) {
              hoveredFamilyRef.current = null;
              requestPaint(false);
            }
          }}
          onDoubleClick={handleDoubleClick}
          onWheel={handleWheel}
        />
        {!isTauri() ? (
          <div className="pswarm-empty is-overlay">
            进程星图需要运行在 Tauri 桌面环境中以调用原生系统进程与 Socket
            接口。
          </div>
        ) : error ? (
          <div className="pswarm-empty is-overlay is-error">{error}</div>
        ) : loading && !snapshot ? (
          <div className="pswarm-empty is-overlay">
            正在采集本机进程树与通信通道…
          </div>
        ) : null}

        {/* Zero-Re-render GPU-Positioned Hover Tooltip */}
        {hoveredProc && (
          <div ref={tooltipRef} className="pswarm-tooltip">
            <div className="pswarm-tip-title">
              <strong>{hoveredProc.name}</strong>
              <span>PID {hoveredProc.pid}</span>
            </div>
            <div className="pswarm-tip-grid">
              <span>内存 {formatBytes(hoveredProc.memoryBytes)}</span>
              <span>CPU {hoveredProc.cpuPercent.toFixed(1)}%</span>
              <span>读 {formatBps(hoveredProc.ioReadBps)}</span>
              <span>写 {formatBps(hoveredProc.ioWriteBps)}</span>
            </div>
            {hoveredGpuProc && (
              <div className="pswarm-tip-gpu">
                <span>
                  GPU {hoveredGpuProc.gpuIndex} · {hoveredGpuProc.contextType}
                </span>
                <span>
                  显存 {formatGpuVramCell(hoveredGpuProc.gpuMemoryBytes)}
                  {hoveredGpuProc.gpuSmPercent !== null &&
                  hoveredGpuProc.gpuSmPercent > 0
                    ? ` · SM ${hoveredGpuProc.gpuSmPercent}%`
                    : ''}
                </span>
              </div>
            )}
            {(hoveredProc.listenPorts.length > 0 ||
              hoveredProc.localPeerCount > 0 ||
              hoveredProc.remoteCount > 0) && (
              <div className="pswarm-tip-foot">
                {hoveredProc.listenPorts.length > 0 && (
                  <span>
                    监听 :{hoveredProc.listenPorts.slice(0, 4).join(', :')}
                  </span>
                )}
                {hoveredProc.localPeerCount > 0 && (
                  <span>IPC {hoveredProc.localPeerCount}</span>
                )}
                {hoveredProc.remoteCount > 0 && (
                  <span>外连 {hoveredProc.remoteCount}</span>
                )}
              </div>
            )}
          </div>
        )}

        {drawerOpen && (
          <aside className="pswarm-drawer" aria-label="进程检查器">
            {selectedProc ? (
              <div className="pswarm-inspector-inner">
                <div className="pswarm-insp-head">
                  <div className="pswarm-insp-title-wrap">
                    <span
                      className="pswarm-swatch"
                      style={{
                        background:
                          simNodesRef.current.get(selectedProc.pid)?.color ??
                          'var(--ui-accent-solid)',
                      }}
                    />
                    <div className="pswarm-insp-title-col">
                      <strong title={selectedProc.name}>
                        {selectedProc.name}
                      </strong>
                      <span className="pswarm-insp-pid">
                        PID {selectedProc.pid}
                        {selectedProc.ppid > 0 &&
                          processByPid.has(selectedProc.ppid) && (
                            <>
                              {' · 父 '}
                              <button
                                type="button"
                                className="pswarm-link-btn"
                                onClick={() =>
                                  focusNodeByPid(selectedProc.ppid)
                                }
                              >
                                {processByPid.get(selectedProc.ppid)?.name} (
                                {selectedProc.ppid})
                              </button>
                            </>
                          )}
                      </span>
                    </div>
                  </div>
                  <div className="pswarm-insp-head-btns">
                    <button
                      type="button"
                      className="pswarm-text-btn"
                      onClick={() => {
                        setSelectedPid(null);
                        setConfirmKillPid(null);
                      }}
                    >
                      排行
                    </button>
                    <button
                      type="button"
                      className="pswarm-text-btn"
                      aria-label="关闭面板"
                      onClick={() => setDrawerOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                <div className="pswarm-tags">
                  {selectedGpuProc && (
                    <span className="pswarm-tag is-gpu">
                      GPU #{selectedGpuProc.gpuIndex} ·{' '}
                      {selectedGpuProc.contextType}
                    </span>
                  )}
                  {selectedProc.isForeground && (
                    <span className="pswarm-tag is-accent">当前输入焦点</span>
                  )}
                  {selectedProc.isSeamindTree && (
                    <span className="pswarm-tag is-info">Seamind 进程树</span>
                  )}
                  {selectedProc.isProjectMatch && (
                    <span className="pswarm-tag is-ok">工程相关</span>
                  )}
                </div>

                {selectedGpuProc && (
                  <div className="pswarm-gpu-strip">
                    <div className="pswarm-metric">
                      <span>独立显存</span>
                      <strong>
                        {formatGpuVramCell(selectedGpuProc.gpuMemoryBytes)}
                      </strong>
                    </div>
                    <div className="pswarm-metric">
                      <span>GPU SM</span>
                      <strong>
                        {selectedGpuProc.gpuSmPercent !== null &&
                        selectedGpuProc.gpuSmPercent > 0
                          ? `${selectedGpuProc.gpuSmPercent}%`
                          : '空闲'}
                      </strong>
                    </div>
                  </div>
                )}

                <div className="pswarm-ai-trigger-bar">
                  <button
                    type="button"
                    className={`pswarm-ai-cta${aiPanelOpen ? ' is-open' : ''}`}
                    onClick={() => {
                      if (aiPanelOpen) {
                        setAiPanelOpen(false);
                      } else {
                        setAiPanelOpen(true);
                        setAiTriggerNonce((n) => n + 1);
                      }
                    }}
                  >
                    {aiPanelOpen ? '✦ 收起 AI 解释' : '✦ AI 解释此进程'}
                  </button>
                </div>

                {aiPanelOpen && (
                  <SwarmAiExplainPanel
                    mode="process"
                    snapshot={snapshot}
                    selectedProc={selectedProc}
                    gpuSnapshot={gpuSnapshot}
                    gpuProcess={selectedGpuProc}
                    projectRoot={projectRoot}
                    scope={scope}
                    visualMode={visualMode}
                    autoTriggerNonce={aiTriggerNonce}
                    onClose={() => setAiPanelOpen(false)}
                  />
                )}

                <div className="pswarm-metrics">
                  <div className="pswarm-metric">
                    <span>驻留内存</span>
                    <strong>{formatBytes(selectedProc.memoryBytes)}</strong>
                  </div>
                  <div className="pswarm-metric">
                    <span>CPU 占用</span>
                    <strong>{selectedProc.cpuPercent.toFixed(1)}%</strong>
                  </div>
                  <div className="pswarm-metric">
                    <span>读取速率</span>
                    <strong>{formatBps(selectedProc.ioReadBps)}</strong>
                  </div>
                  <div className="pswarm-metric">
                    <span>写入速率</span>
                    <strong>{formatBps(selectedProc.ioWriteBps)}</strong>
                  </div>
                </div>

                {selectedHistory.length >= 2 && (
                  <div className="pswarm-sparklines">
                    <div className="pswarm-spark-card">
                      <span>内存趋势 (MB)</span>
                      <svg viewBox="0 0 130 28" width="130" height="28">
                        <path
                          d={buildSparklinePath(
                            selectedHistory.map((s) => s.memoryMb),
                            130,
                            28,
                          )}
                          fill="none"
                          stroke="#3e6fb0"
                          strokeWidth="1.6"
                        />
                      </svg>
                    </div>
                    <div className="pswarm-spark-card">
                      <span>CPU 趋势 (%)</span>
                      <svg viewBox="0 0 130 28" width="130" height="28">
                        <path
                          d={buildSparklinePath(
                            selectedHistory.map((s) => s.cpuPercent),
                            130,
                            28,
                          )}
                          fill="none"
                          stroke="#cf5b43"
                          strokeWidth="1.6"
                        />
                      </svg>
                    </div>
                  </div>
                )}

                {selectedProc.exePath && (
                  <div className="pswarm-path-box" title={selectedProc.exePath}>
                    <code>{selectedProc.exePath}</code>
                  </div>
                )}

                {selectedProc.listenPorts.length > 0 && (
                  <div className="pswarm-section">
                    <div className="pswarm-section-title">
                      监听端口 ({selectedProc.listenPorts.length})
                    </div>
                    <div className="pswarm-port-list">
                      {selectedProc.listenPorts.map((pt) => (
                        <span key={pt} className="pswarm-port-pill">
                          :{pt}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pswarm-section">
                  <div className="pswarm-section-title">
                    本地 IPC 通信对端 ({selectedPeers.length})
                  </div>
                  {selectedPeers.length === 0 ? (
                    <div className="pswarm-section-empty">
                      暂无活跃本地回环通道
                    </div>
                  ) : (
                    selectedPeers.map((peer, i) => (
                      <button
                        key={`${peer.peerPid}-${peer.port}-${i}`}
                        type="button"
                        className="pswarm-list-row"
                        onClick={() => focusNodeByPid(peer.peerPid)}
                      >
                        <span className="pswarm-dir">{peer.direction}</span>
                        <span className="pswarm-row-name">{peer.peerName}</span>
                        <span className="pswarm-row-meta">
                          :{peer.port} ({peer.count})
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <div className="pswarm-section">
                  <div className="pswarm-section-title">
                    外部网络连接 ({selectedRemotes.length})
                  </div>
                  {selectedRemotes.length === 0 ? (
                    <div className="pswarm-section-empty">
                      暂无外部 TCP/UDP 连接
                    </div>
                  ) : (
                    selectedRemotes.slice(0, 18).map((rem, i) => (
                      <div
                        key={`${rem.remoteIp}:${rem.remotePort}-${i}`}
                        className="pswarm-remote-row"
                      >
                        <div className="pswarm-remote-info">
                          <code title={`${rem.remoteIp}:${rem.remotePort}`}>
                            {rem.remoteIp}:{rem.remotePort}
                          </code>
                          <span>
                            {rem.protocol.toUpperCase()} · {rem.state}
                            {rem.count > 1 ? ` ×${rem.count}` : ''}
                          </span>
                        </div>
                        {onTraceRemoteHost && (
                          <button
                            type="button"
                            className="pswarm-trace-btn"
                            title={`在 NetTrace 中追踪 ${rem.remoteIp}`}
                            onClick={() => onTraceRemoteHost(rem.remoteIp)}
                          >
                            追踪
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {selectedChildren.length > 0 && (
                  <div className="pswarm-section">
                    <div className="pswarm-section-title">
                      子进程 ({selectedChildren.length})
                    </div>
                    {selectedChildren.slice(0, 14).map((child) => (
                      <button
                        key={child.pid}
                        type="button"
                        className="pswarm-list-row"
                        onClick={() => focusNodeByPid(child.pid)}
                      >
                        <span className="pswarm-row-name">{child.name}</span>
                        <span className="pswarm-row-meta">
                          PID {child.pid} · {formatBytes(child.memoryBytes)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {snapshot &&
                  selectedProc.pid !== snapshot.seamindPid &&
                  selectedProc.pid > 4 && (
                    <div className="pswarm-danger-zone">
                      {confirmKillPid === selectedProc.pid ? (
                        <div className="pswarm-confirm-box" role="alert">
                          <span>
                            确认终止 <strong>{selectedProc.name}</strong> (PID{' '}
                            {selectedProc.pid})？
                          </span>
                          <div className="pswarm-confirm-btns">
                            <button
                              type="button"
                              className="pswarm-btn is-danger"
                              disabled={killingPid === selectedProc.pid}
                              onClick={() =>
                                void handleConfirmKill(selectedProc.pid)
                              }
                            >
                              {killingPid === selectedProc.pid
                                ? '终止中…'
                                : '确认终止'}
                            </button>
                            <button
                              type="button"
                              className="pswarm-btn"
                              onClick={() => setConfirmKillPid(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="pswarm-btn is-danger-outline"
                          onClick={() => setConfirmKillPid(selectedProc.pid)}
                        >
                          终止进程 (PID {selectedProc.pid})
                        </button>
                      )}
                    </div>
                  )}
              </div>
            ) : (
              <div className="pswarm-inspector-inner">
                <div className="pswarm-insp-head">
                  <strong>活跃进程与通道概览</strong>
                  <div className="pswarm-insp-head-btns">
                    <button
                      type="button"
                      className={`pswarm-text-btn${aiPanelOpen ? ' is-active' : ''}`}
                      onClick={() => {
                        if (aiPanelOpen) {
                          setAiPanelOpen(false);
                        } else {
                          setAiPanelOpen(true);
                          setAiTriggerNonce((n) => n + 1);
                        }
                      }}
                    >
                      ✦ AI 解读
                    </button>
                    <button
                      type="button"
                      className="pswarm-text-btn"
                      aria-label="关闭面板"
                      onClick={() => setDrawerOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                {aiPanelOpen && (
                  <SwarmAiExplainPanel
                    mode="overview"
                    snapshot={snapshot}
                    selectedProc={null}
                    gpuSnapshot={gpuSnapshot}
                    gpuProcess={null}
                    projectRoot={projectRoot}
                    scope={scope}
                    visualMode={visualMode}
                    autoTriggerNonce={aiTriggerNonce}
                    onClose={() => setAiPanelOpen(false)}
                  />
                )}

                {scoped.channels.length > 0 && (
                  <div className="pswarm-section">
                    <div className="pswarm-section-title">
                      本地 IPC 活跃通道 ({scoped.channels.length})
                    </div>
                    {scoped.channels.slice(0, 8).map((ch, idx) => (
                      <button
                        key={`${ch.sourcePid}-${ch.targetPid}-${ch.port}-${idx}`}
                        type="button"
                        className="pswarm-list-row"
                        onClick={() => focusNodeByPid(ch.targetPid)}
                      >
                        <span className="pswarm-row-name">
                          {(
                            processByPid.get(ch.sourcePid)?.name ?? ch.sourcePid
                          )
                            .toString()
                            .replace(/\.exe$/i, '')}{' '}
                          →{' '}
                          {(
                            processByPid.get(ch.targetPid)?.name ?? ch.targetPid
                          )
                            .toString()
                            .replace(/\.exe$/i, '')}
                        </span>
                        <span className="pswarm-row-meta">
                          :{ch.port} ({ch.count})
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="pswarm-section">
                  <div className="pswarm-section-title">
                    资源热点 Top ({topHotspots.length})
                  </div>
                  {topHotspots.map((p) => (
                    <button
                      key={p.pid}
                      type="button"
                      className="pswarm-list-row"
                      onClick={() => focusNodeByPid(p.pid)}
                    >
                      <span
                        className="pswarm-dot"
                        style={{
                          background:
                            simNodesRef.current.get(p.pid)?.color ??
                            'var(--ui-accent-solid)',
                        }}
                      />
                      <span className="pswarm-row-name" title={p.name}>
                        {p.name.replace(/\.exe$/i, '')}
                      </span>
                      <span className="pswarm-row-meta">
                        {formatBytes(p.memoryBytes)}
                        {p.cpuPercent >= 0.5
                          ? ` · ${p.cpuPercent.toFixed(0)}%`
                          : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {notice && (
          <div className="pswarm-toast" role="status">
            {notice}
          </div>
        )}
      </div>

      <footer className="pswarm-footer">
        <div className="pswarm-footer-left">
          <span className="pswarm-legend-item">
            <i className="pswarm-legend-dot" />
            面积 · 内存
          </span>
          <span className="pswarm-legend-item">
            <i className="pswarm-legend-ring" />
            外环 · CPU
          </span>
          {gpuPids.size > 0 && (
            <span className="pswarm-legend-item">
              <i className="pswarm-legend-gpu" />
              虚环 · GPU 占卡 ({gpuPids.size})
            </span>
          )}
        </div>

        <div className="pswarm-footer-center">
          {snapshot ? (
            <>
              <span>{snapshot.processes.length} 进程</span>
              <span>·</span>
              <span>{scoped.channels.length} 本地通道</span>
              <span>·</span>
              <span>驻留 {formatBytes(totalMemAll)}</span>
            </>
          ) : (
            <span>等待采样…</span>
          )}
        </div>

        <div className="pswarm-footer-right">
          <button
            type="button"
            className={`pswarm-foot-btn${showLabels ? ' is-active' : ''}`}
            onClick={() => setShowLabels((v) => !v)}
          >
            标签
          </button>
          <button
            type="button"
            className="pswarm-foot-btn"
            onClick={() => setControlsHidden((v) => !v)}
          >
            {controlsHidden ? '显示控件' : '隐藏控件'}
          </button>
          <div className="pswarm-zoom-group">
            <button
              type="button"
              className="pswarm-zoom-btn"
              aria-label="缩小"
              onClick={() => applyZoom(cameraRef.current.scale / 1.18)}
            >
              −
            </button>
            <button
              type="button"
              className="pswarm-zoom-pct"
              title="点击重置为 100%"
              onClick={resetCamera}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              className="pswarm-zoom-btn"
              aria-label="放大"
              onClick={() => applyZoom(cameraRef.current.scale * 1.18)}
            >
              +
            </button>
          </div>
        </div>
      </footer>
    </section>
  );
}
