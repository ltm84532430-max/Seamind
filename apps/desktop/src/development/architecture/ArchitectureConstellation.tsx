import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { PixelMatrixSlider } from '../../components/PixelMatrixSlider';
import {
  architectureApi,
  type ArchitectureNode,
  type ConstellationEdge,
  type ConstellationSnapshot,
  type RuntimeOverlay,
} from './architecture-api';
import {
  buildConstellationAdjacency,
  buildSpatialPickGrid,
  constellationNodeToArchitectureNode,
  createSimBuffers,
  formatCompactLines,
  getConstellationNodeColor,
  LANGUAGE_LABELS,
  mapRuntimeOverlayToNodes,
  pickNodeInSpatialGrid,
  placeConstellationLabels,
  stepConstellationMotion,
  updateSimRadii,
  type ConstellationColorMode,
  type ConstellationPlacedLabel,
  type ConstellationRingMetric,
  type ConstellationScopeMode,
  type ConstellationSimBuffers,
  type ConstellationSizeMetric,
  type ConstellationVisualMode,
  type SpatialPickGrid,
} from './architecture-constellation-model';
import { ArchitectureAiExplainPanel } from './ArchitectureAiExplainPanel';
import {
  GraphInstanceBatch,
  parseCssColorToRgba,
  WebGL2GraphRenderer,
} from '../../performance/gpu/webgl2-graph-engine';
import './architecture-constellation.css';

export interface ArchitectureConstellationProps {
  root: string;
  active?: boolean;
  version?: number;
  embedded?: boolean;
  /** Relative path of the currently open file in the IDE editor (for beacon & blast-radius focus) */
  activeEditorPath?: string | null;
  overlay?: RuntimeOverlay | null;
  selectedId?: string | null;
  onSelectNode?: (node: ArchitectureNode | null) => void;
  onOpenFile?: (relativePath: string, line?: number | null) => void;
  onAiOpenChange?: (open: boolean) => void;
  onRequestIndex?: () => void;
  indexing?: boolean;
}

const AI_SIDEBAR_WIDTH_KEY = 'seamind:arch-ai-sidebar-width:v1';

function loadAiSidebarWidth(): number {
  if (typeof localStorage === 'undefined') return 420;
  try {
    const raw = Number(localStorage.getItem(AI_SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= 320 && raw <= 680) return raw;
  } catch {
    // ignore storage errors
  }
  return 420;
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

type RankTab = 'lines' | 'hubs' | 'cycles' | 'churn' | 'runtime';

const SIZE_METRIC_LABEL: Record<ConstellationSizeMetric, string> = {
  lines: '行数',
  symbols: '符号',
  fanIn: '被依赖',
};

const RING_METRIC_LABEL: Record<ConstellationRingMetric, string> = {
  coupling: '耦合',
  churn: 'Git变更',
  runtime: '运行耗时',
};

function normalizePathKey(path: string | null | undefined): string {
  if (!path) return '';
  return path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

export function ArchitectureConstellation({
  root,
  active = true,
  version = 0,
  embedded = false,
  activeEditorPath = null,
  overlay = null,
  selectedId = null,
  onSelectNode,
  onOpenFile,
  onAiOpenChange,
  onRequestIndex,
  indexing = false,
}: ArchitectureConstellationProps) {
  // Navigation & Rust query state (default 280 smart LOD matching Process Swarm's 85%-100% zoom readability)
  const [focusFamily, setFocusFamily] = useState<string | null>(null);
  const [symbolFileId, setSymbolFileId] = useState<string | null>(null);
  const [maxNodesBudget, setMaxNodesBudget] = useState<number>(280);

  // Visual & filtering controls (clusterPct defaults to 0% matching Process Swarm)
  const [scope, setScope] = useState<ConstellationScopeMode>('all');
  const [visualMode, setVisualMode] =
    useState<ConstellationVisualMode>('structure');
  const [languageFilter, setLanguageFilter] = useState<string>('all');
  const [colorMode, setColorMode] = useState<ConstellationColorMode>('family');
  const [sizeMetric, setSizeMetric] =
    useState<ConstellationSizeMetric>('lines');
  const [ringMetric, setRingMetric] =
    useState<ConstellationRingMetric>('coupling');
  const [clusterPct, setClusterPct] = useState<number>(0);
  const [query, setQuery] = useState('');

  // Layer & chrome toggles
  const [showFamilies, setShowFamilies] = useState(true);
  const [showDirEdges, setShowDirEdges] = useState(true);
  const [showDepEdges, setShowDepEdges] = useState(true);
  const [showCycles, setShowCycles] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [controlsHidden, setControlsHidden] = useState(false);
  const [rankDrawerOpen, setRankDrawerOpen] = useState(false);
  const [rankTab, setRankTab] = useState<RankTab>('lines');
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiTriggerNonce, setAiTriggerNonce] = useState(0);
  const [aiSidebarWidth, setAiSidebarWidth] =
    useState<number>(loadAiSidebarWidth);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);

  useEffect(() => {
    onAiOpenChange?.(aiPanelOpen);
  }, [aiPanelOpen, onAiOpenChange]);

  const handleSidebarResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = aiSidebarWidth;
      let latestW = startW;
      setResizingSidebar(true);

      const onMove = (ev: PointerEvent) => {
        const delta = startX - ev.clientX;
        const maxW = Math.min(680, Math.max(360, window.innerWidth * 0.52));
        latestW = Math.round(Math.max(320, Math.min(maxW, startW + delta)));
        setAiSidebarWidth(latestW);
      };

      const onUp = () => {
        setResizingSidebar(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        try {
          localStorage.setItem(AI_SIDEBAR_WIDTH_KEY, String(latestW));
        } catch {
          // ignore storage errors
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [aiSidebarWidth],
  );

  // Rust engine snapshot state
  const [snapshot, setSnapshot] = useState<ConstellationSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Interactive selection & hover state
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [isolatedFamilyKey, setIsolatedFamilyKey] = useState<string | null>(
    null,
  );
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [cursorStyle, setCursorStyle] = useState<
    'grab' | 'grabbing' | 'pointer'
  >('grab');

  // Refs for Retina Canvas 2D + Sleep-on-Rest RAF + zero-rerender tooltip
  const stageRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRendererRef = useRef<WebGL2GraphRenderer | null>(null);
  const gpuBatchRef = useRef<GraphInstanceBatch>(new GraphInstanceBatch());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const simBufRef = useRef<ConstellationSimBuffers | null>(null);
  const pickGridRef = useRef<SpatialPickGrid | null>(null);
  const pickGridDirtyRef = useRef(true);
  const cameraRef = useRef<CameraState>({ tx: 0, ty: 0, scale: 1 });
  const canvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({
    w: 1180,
    h: 640,
    dpr: 1,
  });
  const themeColorsRef = useRef<CachedThemeColors>({
    surfaceCanvas: '#161616',
    inkPrimary: '#e8e6e1',
    inkSecondary: '#9c988e',
    accent: '#c8872b',
    borderStrong: 'rgba(200,190,175,0.28)',
  });

  const topBarHitsRef = useRef<TopBarHitBox[]>([]);
  const placedLabelsRef = useRef<ConstellationPlacedLabel[]>([]);
  const labelsDirtyRef = useRef(true);
  const frameCounterRef = useRef(0);

  // Sleep-on-rest RAF engine refs (0% CPU when settled!)
  const rafIdRef = useRef<number | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const simActiveRef = useRef(false);
  const calmFramesRef = useRef(0);
  const needsPaintRef = useRef(true);
  const lastParticlePaintRef = useRef(0);
  const scheduleTickRef = useRef<() => void>(() => {});

  const snapshotRef = useRef<ConstellationSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const selectedIdxRef = useRef<number | null>(null);
  selectedIdxRef.current = selectedIdx;
  const hoveredIdxRef = useRef<number | null>(null);
  const isolatedFamilyRef = useRef<string | null>(null);
  isolatedFamilyRef.current = isolatedFamilyKey;
  const clusterTRef = useRef(0);
  clusterTRef.current = clusterPct / 100;
  const visualModeRef = useRef<ConstellationVisualMode>(visualMode);
  visualModeRef.current = visualMode;
  const scopeRef = useRef<ConstellationScopeMode>(scope);
  scopeRef.current = scope;
  const colorModeRef = useRef<ConstellationColorMode>(colorMode);
  colorModeRef.current = colorMode;
  const ringMetricRef = useRef<ConstellationRingMetric>(ringMetric);
  ringMetricRef.current = ringMetric;
  const layersRef = useRef({
    families: true,
    dir: true,
    dep: true,
    cycles: true,
    labels: true,
  });
  layersRef.current = {
    families: showFamilies,
    dir: showDirEdges,
    dep: showDepEdges,
    cycles: showCycles,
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
        idx: number;
        startX: number;
        startY: number;
        moved: boolean;
      }
    | null
  >(null);
  const lastBarClickRef = useRef<{ key: string; ts: number }>({
    key: '',
    ts: 0,
  });

  const requestPaint = useCallback(() => {
    needsPaintRef.current = true;
    scheduleTickRef.current();
  }, []);

  const wakeMotion = useCallback(() => {
    simActiveRef.current = true;
    calmFramesRef.current = 0;
    needsPaintRef.current = true;
    scheduleTickRef.current();
  }, []);

  // Auto-switch ring metric to runtime when a RuntimeOverlay becomes active
  useEffect(() => {
    if (overlay && Object.keys(overlay.counts).length > 0) {
      setRingMetric('runtime');
    } else {
      setRingMetric((prev) => (prev === 'runtime' ? 'coupling' : prev));
    }
  }, [overlay]);

  // Reset drill state when project root changes
  useEffect(() => {
    setFocusFamily(null);
    setSymbolFileId(null);
    setSelectedIdx(null);
    setIsolatedFamilyKey(null);
    setLanguageFilter('all');
    setQuery('');
  }, [root]);

  // Fetch Rust-computed Constellation or Symbol Micro-Galaxy
  useEffect(() => {
    if (!root || !active) return;
    if (!isTauri()) {
      setError('代码星系引擎需要在桌面端（Rust 后端）运行。');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    const stage = stageRef.current;
    const w = stage ? Math.max(820, stage.clientWidth) : 1200;
    const h = stage ? Math.max(460, stage.clientHeight) : 660;

    const req = symbolFileId
      ? architectureApi.fileSymbols(root, symbolFileId, w, h)
      : architectureApi.constellation(root, {
          maxNodes: maxNodesBudget,
          width: w,
          height: h,
          focusFamily,
          includeGitChurn: true,
          activeFilePath: activeEditorPath,
        });

    void req.then(
      (data) => {
        if (cancelled) return;
        // Preserve smooth motion from previous snapshot positions when same mode
        const prevMap = new Map<string, { x: number; y: number }>();
        const prevSnap = snapshotRef.current;
        const prevBuf = simBufRef.current;
        if (
          prevSnap &&
          prevBuf &&
          prevSnap.mode === data.mode &&
          prevSnap.focusFamily === data.focusFamily &&
          prevSnap.focusFileId === data.focusFileId
        ) {
          for (
            let i = 0;
            i < prevSnap.nodes.length && i < prevBuf.count;
            i += 1
          ) {
            prevMap.set(prevSnap.nodes[i].id, {
              x: prevBuf.x[i],
              y: prevBuf.y[i],
            });
          }
        }
        const nextBuf = createSimBuffers(
          data.nodes,
          sizeMetric,
          clusterTRef.current,
          prevMap.size > 0 ? { byId: prevMap } : undefined,
        );
        simBufRef.current = nextBuf;
        pickGridDirtyRef.current = true;
        labelsDirtyRef.current = true;
        setSnapshot(data);
        setSelectedIdx(null);
        setHoveredIdx(null);
        setIsolatedFamilyKey(null);
        setLoading(false);

        // Auto-fit camera cleanly to bounds of Rust archipelago (including top header curtain!)
        if (data.nodes.length > 0) {
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (let i = 0; i < nextBuf.count; i += 1) {
            const r = nextBuf.radius[i] + 18;
            minX = Math.min(minX, nextBuf.x[i] - r);
            maxX = Math.max(maxX, nextBuf.x[i] + r);
            minY = Math.min(minY, nextBuf.y[i] - r);
            maxY = Math.max(maxY, nextBuf.y[i] + r);
          }
          // Reserve top curtain space for aligned proportional family bars
          const curtainH = Math.max(96, (maxY - minY) * 0.14);
          minY -= curtainH + 18;
          const curW = stageRef.current?.clientWidth || w;
          const curH = stageRef.current?.clientHeight || h;
          const spanX = Math.max(360, maxX - minX);
          const spanY = Math.max(260, maxY - minY);
          const fitScale = Math.max(
            0.25,
            Math.min(1.08, Math.min((curW - 44) / spanX, (curH - 36) / spanY)),
          );
          const midX = (minX + maxX) * 0.5;
          const midY = (minY + maxY) * 0.5;
          cameraRef.current = {
            scale: fitScale,
            tx: curW * 0.5 - midX * fitScale,
            ty: curH * 0.5 - midY * fitScale,
          };
          setZoomPct(Math.round(fitScale * 100));
        }

        if (prevMap.size > 0) {
          wakeMotion();
        } else {
          requestPaint();
        }
      },
      (err: unknown) => {
        if (cancelled) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );

    return () => {
      cancelled = true;
    };
  }, [root, active, version, focusFamily, symbolFileId, maxNodesBudget]);

  // Sync external selectedId from ArchitectureWorkspace search/breadcrumbs
  useEffect(() => {
    if (!selectedId || !snapshot) return;
    const found = snapshot.nodes.findIndex((n) => n.id === selectedId);
    if (found >= 0 && found !== selectedIdxRef.current) {
      setSelectedIdx(found);
      labelsDirtyRef.current = true;
      requestPaint();
    }
  }, [selectedId, snapshot, requestPaint]);

  // Adjacency & Runtime metrics lookup
  const adjacency = useMemo(
    () => buildConstellationAdjacency(snapshot?.edges ?? []),
    [snapshot],
  );
  const adjacencyRef = useRef(adjacency);
  adjacencyRef.current = adjacency;

  const runtimeMap = useMemo(
    () => mapRuntimeOverlayToNodes(snapshot?.nodes ?? [], overlay),
    [snapshot, overlay],
  );
  const runtimeMapRef = useRef(runtimeMap);
  runtimeMapRef.current = runtimeMap;

  // Locate currently open IDE editor file inside constellation
  const activeEditorIdx = useMemo(() => {
    const norm = normalizePathKey(activeEditorPath);
    if (!norm || !snapshot) return null;
    const idx = snapshot.nodes.findIndex(
      (n) => normalizePathKey(n.path) === norm,
    );
    return idx >= 0 ? idx : null;
  }, [activeEditorPath, snapshot]);
  const activeEditorIdxRef = useRef<number | null>(null);
  activeEditorIdxRef.current = activeEditorIdx;

  // Visible node bitmask from scope, language, and search query
  const visibleMask = useMemo(() => {
    if (!snapshot) return null;
    const n = snapshot.nodes.length;
    const mask = new Uint8Array(n);
    const q = query.trim().toLowerCase();
    for (let i = 0; i < n; i += 1) {
      const node = snapshot.nodes[i];
      if (scope === 'risk' && !node.inCycle && !node.isGodFile) continue;
      if (scope === 'hubs' && !node.isHub && node.fanIn < 4) continue;
      if (languageFilter !== 'all' && node.language !== languageFilter)
        continue;
      if (q) {
        const hit =
          node.name.toLowerCase().includes(q) ||
          node.path.toLowerCase().includes(q) ||
          node.familyKey.toLowerCase().includes(q) ||
          node.topSymbols.some(([sym]) => sym.toLowerCase().includes(q));
        if (!hit) continue;
      }
      mask[i] = 1;
    }
    return mask;
  }, [snapshot, scope, languageFilter, query]);
  const visibleMaskRef = useRef<Uint8Array | null>(null);
  visibleMaskRef.current = visibleMask;

  const visibleCount = useMemo(() => {
    if (!visibleMask) return 0;
    let c = 0;
    for (let i = 0; i < visibleMask.length; i += 1) c += visibleMask[i];
    return c;
  }, [visibleMask]);

  // Update radii when size metric changes
  useEffect(() => {
    if (!snapshot || !simBufRef.current) return;
    updateSimRadii(simBufRef.current, snapshot.nodes, sizeMetric);
    pickGridDirtyRef.current = true;
    labelsDirtyRef.current = true;
    requestPaint();
  }, [sizeMetric, snapshot, requestPaint]);

  // Wake smooth spring morph whenever PixelMatrixSlider clusterPct moves
  useEffect(() => {
    if (!simBufRef.current) return;
    wakeMotion();
  }, [clusterPct, wakeMotion]);

  // Repaint on visual/layer/filter/selection changes
  useEffect(() => {
    pickGridDirtyRef.current = true;
    labelsDirtyRef.current = true;
    requestPaint();
  }, [
    visualMode,
    colorMode,
    ringMetric,
    showFamilies,
    showDirEdges,
    showDepEdges,
    showCycles,
    showLabels,
    selectedIdx,
    isolatedFamilyKey,
    visibleMask,
    runtimeMap,
    activeEditorIdx,
    requestPaint,
  ]);

  const readThemeColors = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    themeColorsRef.current = {
      surfaceCanvas:
        cs.getPropertyValue('--ui-surface-canvas').trim() || '#161616',
      inkPrimary: cs.getPropertyValue('--ui-ink-primary').trim() || '#e8e6e1',
      inkSecondary:
        cs.getPropertyValue('--ui-ink-secondary').trim() || '#9c988e',
      accent: cs.getPropertyValue('--ui-accent-solid').trim() || '#c8872b',
      borderStrong:
        cs.getPropertyValue('--ui-border-strong').trim() ||
        'rgba(200,190,175,0.28)',
    };
  }, []);

  const flyToNode = useCallback(
    (idx: number, minScale = 1.05) => {
      const buf = simBufRef.current;
      const stage = stageRef.current;
      if (!buf || !stage || idx < 0 || idx >= buf.count) return;
      const w = stage.clientWidth || 1000;
      const h = stage.clientHeight || 600;
      const nextScale = Math.max(cameraRef.current.scale, minScale);
      cameraRef.current = {
        scale: nextScale,
        tx: w * 0.5 - buf.x[idx] * nextScale,
        ty: h * 0.5 - buf.y[idx] * nextScale,
      };
      setZoomPct(Math.round(nextScale * 100));
      setSelectedIdx(idx);
      const node = snapshotRef.current?.nodes[idx];
      if (node && onSelectNode) {
        onSelectNode(constellationNodeToArchitectureNode(node));
      }
      labelsDirtyRef.current = true;
      requestPaint();
    },
    [onSelectNode, requestPaint],
  );

  const recenterCamera = useCallback(() => {
    const buf = simBufRef.current;
    const stage = stageRef.current;
    if (!buf || !stage || buf.count === 0) {
      cameraRef.current = { tx: 0, ty: 0, scale: 1 };
      setZoomPct(100);
      requestPaint();
      return;
    }
    const mask = visibleMaskRef.current;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let count = 0;
    for (let i = 0; i < buf.count; i += 1) {
      if (mask && !mask[i]) continue;
      const r = buf.radius[i] + 12;
      minX = Math.min(minX, buf.x[i] - r);
      maxX = Math.max(maxX, buf.x[i] + r);
      minY = Math.min(minY, buf.y[i] - r);
      maxY = Math.max(maxY, buf.y[i] + r);
      count += 1;
    }
    if (count === 0) return;
    const curtainH = Math.max(96, (maxY - minY) * 0.14);
    minY -= curtainH + 18;
    const w = stage.clientWidth || 1000;
    const h = stage.clientHeight || 600;
    const fitScale = Math.max(
      0.25,
      Math.min(
        1.08,
        Math.min(
          (w - 44) / Math.max(360, maxX - minX),
          (h - 36) / Math.max(260, maxY - minY),
        ),
      ),
    );
    cameraRef.current = {
      scale: fitScale,
      tx: w * 0.5 - (minX + maxX) * 0.5 * fitScale,
      ty: h * 0.5 - (minY + maxY) * 0.5 * fitScale,
    };
    setZoomPct(Math.round(fitScale * 100));
    labelsDirtyRef.current = true;
    requestPaint();
  }, [requestPaint]);

  const zoomBy = useCallback(
    (factor: number) => {
      const stage = stageRef.current;
      const w = stage?.clientWidth || 1000;
      const h = stage?.clientHeight || 600;
      const cam = cameraRef.current;
      const nextScale = Math.max(0.25, Math.min(4.2, cam.scale * factor));
      const wx = (w * 0.5 - cam.tx) / cam.scale;
      const wy = (h * 0.5 - cam.ty) / cam.scale;
      cameraRef.current = {
        scale: nextScale,
        tx: w * 0.5 - wx * nextScale,
        ty: h * 0.5 - wy * nextScale,
      };
      setZoomPct(Math.round(nextScale * 100));
      labelsDirtyRef.current = true;
      requestPaint();
    },
    [requestPaint],
  );

  // Main Retina Canvas 2D Render Loop + Sleep-on-Rest RAF Engine
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    readThemeColors();

    const themeObserver = new MutationObserver(() => {
      readThemeColors();
      requestPaint();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    const shell = stageRef.current?.closest('.app-shell');
    if (shell) {
      themeObserver.observe(shell, {
        attributes: true,
        attributeFilter: ['data-theme', 'class', 'style'],
      });
    }

    const syncCanvasSize = () => {
      const stage = stageRef.current;
      const canvas = canvasRef.current;
      if (!stage || !canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(320, stage.clientWidth);
      const h = Math.max(240, stage.clientHeight);
      const prevW = canvasSizeRef.current.w;
      const prevH = canvasSizeRef.current.h;
      if (prevW !== w || prevH !== h || canvasSizeRef.current.dpr !== dpr) {
        if (snapshotRef.current && prevW > 0 && prevH > 0) {
          cameraRef.current.tx += (w - prevW) * 0.5;
          cameraRef.current.ty += (h - prevH) * 0.5;
        }
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvasSizeRef.current = { w, h, dpr };
        labelsDirtyRef.current = true;
        requestPaint();
      }
    };
    syncCanvasSize();

    const glEl = glCanvasRef.current;
    const glRenderer = glEl ? WebGL2GraphRenderer.tryCreate(glEl) : null;
    glRendererRef.current = glRenderer;

    const resizeObserver = new ResizeObserver(syncCanvasSize);
    if (stageRef.current) resizeObserver.observe(stageRef.current);

    const paintCanvas = (nowMs: number) => {
      const canvas = canvasRef.current;
      const snap = snapshotRef.current;
      const buf = simBufRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { w, h, dpr } = canvasSizeRef.current;
      const { surfaceCanvas, inkPrimary, inkSecondary, accent, borderStrong } =
        themeColorsRef.current;

      const useGpuEdges = Boolean(glRendererRef.current?.isAvailable());
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (useGpuEdges) {
        ctx.clearRect(0, 0, w, h);
      } else {
        ctx.fillStyle = surfaceCanvas;
        ctx.fillRect(0, 0, w, h);
      }

      if (!snap || !buf || buf.count === 0) {
        if (useGpuEdges && glRendererRef.current) {
          const emptyBatch = gpuBatchRef.current;
          emptyBatch.reset();
          glRendererRef.current.render(
            {
              width: w,
              height: h,
              dpr,
              offsetX: -w * 0.5,
              offsetY: -h * 0.5,
              zoom: 1,
            },
            emptyBatch,
          );
        }
        return;
      }

      const nodes = snap.nodes;
      const edges = snap.edges;
      const mask = visibleMaskRef.current;
      const cam = cameraRef.current;
      const vMode = visualModeRef.current;
      const cMode = colorModeRef.current;
      const rMetric = ringMetricRef.current;
      const layers = layersRef.current;
      const rtMap = runtimeMapRef.current;

      const focusIdx = selectedIdxRef.current ?? hoveredIdxRef.current;
      const focusFam = isolatedFamilyRef.current;
      const hasFocus = focusIdx !== null || focusFam !== null;

      // Build blast-radius sets when a node or family is focused
      const inboundSet = new Set<number>();
      const outboundSet = new Set<number>();
      const relatedSet = new Set<number>();

      if (focusIdx !== null && focusIdx < nodes.length) {
        relatedSet.add(focusIdx);
        for (const e of adjacencyRef.current.inbound.get(focusIdx) ?? []) {
          inboundSet.add(e.from);
          relatedSet.add(e.from);
        }
        for (const e of adjacencyRef.current.outbound.get(focusIdx) ?? []) {
          outboundSet.add(e.to);
          relatedSet.add(e.to);
        }
        for (const dn of adjacencyRef.current.dirNeighbors.get(focusIdx) ??
          []) {
          relatedSet.add(dn);
        }
      } else if (focusFam !== null) {
        for (let i = 0; i < nodes.length; i += 1) {
          if (nodes[i].familyKey === focusFam) relatedSet.add(i);
        }
      }

      ctx.save();
      ctx.translate(cam.tx, cam.ty);
      ctx.scale(cam.scale, cam.scale);

      // ── 1) Top Proportional Module Family Bars (Exact Archipelago Alignment & 0 Overlap!) ──
      const nextHits: TopBarHitBox[] = [];
      const showTopBars =
        layers.families &&
        (vMode === 'structure' || vMode === 'all' || vMode === 'imports') &&
        snap.families.length > 0;

      if (showTopBars) {
        // Measure live world bounds of visible nodes so header bars span the EXACT constellation width
        let nodesMinX = Infinity;
        let nodesMaxX = -Infinity;
        let nodesMinY = Infinity;
        let nodesMaxY = -Infinity;
        for (let i = 0; i < buf.count; i += 1) {
          if (mask && !mask[i]) continue;
          const r = buf.radius[i];
          if (buf.x[i] - r < nodesMinX) nodesMinX = buf.x[i] - r;
          if (buf.x[i] + r > nodesMaxX) nodesMaxX = buf.x[i] + r;
          if (buf.y[i] - r < nodesMinY) nodesMinY = buf.y[i] - r;
          if (buf.y[i] + r > nodesMaxY) nodesMaxY = buf.y[i] + r;
        }
        if (!Number.isFinite(nodesMinX)) {
          nodesMinX = 0;
          nodesMaxX = snap.worldWidth || w;
          nodesMinY = 160;
          nodesMaxY = snap.worldHeight || h;
        }

        const invScale = 1 / Math.max(0.28, cam.scale);
        const barH = 10.5 * invScale;
        const barFontSize = 11.5 * invScale;
        const barFont = `600 ${barFontSize}px system-ui, -apple-system, sans-serif`;
        const labelGap = 7 * invScale;
        const minSlotGap = 22 * invScale;
        const curtainDrop = Math.max(
          86 * Math.min(1.4, invScale),
          (nodesMaxY - nodesMinY) * 0.13,
        );
        const barY = nodesMinY - curtainDrop;

        ctx.font = barFont;

        // Prepare top families sorted left-to-right by their actual visible node centroid (zero ribbon criss-cross!)
        const prepared = snap.families
          .map((fam) => {
            const visibleMembers: number[] = [];
            let sumX = 0;
            for (let m = 0; m < fam.memberIndices.length; m += 1) {
              const ni = fam.memberIndices[m];
              if (ni < buf.count && (!mask || mask[ni])) {
                visibleMembers.push(ni);
                sumX += buf.x[ni];
              }
            }
            const avgX =
              visibleMembers.length > 0
                ? sumX / visibleMembers.length
                : fam.zoneX || fam.slotRatio * (snap.worldWidth || w);
            return { fam, visibleMembers, avgX };
          })
          .filter((item) => item.visibleMembers.length > 0)
          .sort((a, b) => a.avgX - b.avgX);

        const maxVisible = Math.max(
          1,
          ...prepared.map((p) => p.fam.totalCount),
        );
        // Clamp header bar span strictly within the live visible canvas viewport so bars NEVER clip off-edge!
        const visLeft = (18 - cam.tx) / cam.scale;
        const visRight = (w - 18 - cam.tx) / cam.scale;
        const desiredLeftEdge = Math.max(visLeft, nodesMinX);
        const desiredRightEdge = Math.min(visRight, nodesMaxX);
        const spanLeft =
          desiredRightEdge - desiredLeftEdge >= 220 * invScale
            ? desiredLeftEdge
            : visLeft;
        const spanRight =
          desiredRightEdge - desiredLeftEdge >= 220 * invScale
            ? desiredRightEdge
            : visRight;
        const totalSpanW = Math.max(200 * invScale, spanRight - spanLeft);
        const perSlotBudget =
          prepared.length > 0
            ? (totalSpanW - minSlotGap * Math.max(0, prepared.length - 1)) /
              prepared.length
            : totalSpanW;

        // Compute guaranteed non-overlapping [barLeft, barW, labelText, textW] for every header bar!
        const laidOut = prepared.map((item) => {
          const ratio = Math.sqrt(item.fam.totalCount / maxVisible);
          const maxBarW = Math.min(88 * invScale, perSlotBudget * 0.36);
          const minBarW = Math.min(22 * invScale, maxBarW);
          const barW = minBarW + ratio * Math.max(0, maxBarW - minBarW);
          const maxLabelW = Math.max(
            46 * invScale,
            perSlotBudget - barW - labelGap,
          );

          // Fit label cleanly inside maxLabelW without EVER colliding into the next bar
          let baseName = item.fam.label;
          let labelText = `${baseName} (${item.fam.totalCount})`;
          let textW = ctx.measureText(labelText).width;
          if (textW > maxLabelW && baseName.includes('/')) {
            // Strip redundant monorepo prefix (e.g. `desktop/terminal` -> `terminal`) before truncating
            baseName = baseName.split('/').slice(1).join('/');
            labelText = `${baseName} (${item.fam.totalCount})`;
            textW = ctx.measureText(labelText).width;
          }
          if (textW > maxLabelW) {
            const countSuffix = ` (${item.fam.totalCount})`;
            let trimLen = baseName.length;
            while (trimLen > 3 && textW > maxLabelW) {
              trimLen -= 1;
              labelText = `${baseName.slice(0, trimLen)}…${countSuffix}`;
              textW = ctx.measureText(labelText).width;
            }
          }

          const totalItemW = barW + labelGap + textW;
          const desiredLeft = Math.max(
            spanLeft,
            Math.min(spanRight - totalItemW, item.avgX - barW * 0.5),
          );
          return {
            ...item,
            barW,
            labelText,
            textW,
            totalItemW,
            barLeft: desiredLeft,
          };
        });

        // Strict left-to-right sweep + right-to-left clamp so zero bars can EVER touch or overlap
        for (let i = 1; i < laidOut.length; i += 1) {
          const prev = laidOut[i - 1];
          const minAllowed = prev.barLeft + prev.totalItemW + minSlotGap;
          if (laidOut[i].barLeft < minAllowed) {
            laidOut[i].barLeft = minAllowed;
          }
        }
        if (laidOut.length > 0) {
          const last = laidOut[laidOut.length - 1];
          const overflow = last.barLeft + last.totalItemW - spanRight;
          if (overflow > 0) {
            last.barLeft -= overflow;
            for (let i = laidOut.length - 2; i >= 0; i -= 1) {
              const next = laidOut[i + 1];
              const maxAllowed =
                next.barLeft - minSlotGap - laidOut[i].totalItemW;
              if (laidOut[i].barLeft > maxAllowed) {
                laidOut[i].barLeft = maxAllowed;
              }
            }
          }
        }

        for (let fi = 0; fi < laidOut.length; fi += 1) {
          const { fam, visibleMembers, barLeft, barW, labelText, textW } =
            laidOut[fi];
          const barRight = barLeft + barW;
          const isFamActive = focusFam === fam.key;

          const stride = Math.max(1, Math.ceil(visibleMembers.length / 72));
          ctx.strokeStyle = accent;
          ctx.lineWidth = (isFamActive ? 1.1 : 0.72) * invScale;
          ctx.globalAlpha = !hasFocus ? 0.18 : isFamActive ? 0.52 : 0.03;
          ctx.beginPath();
          for (let m = 0; m < visibleMembers.length; m += stride) {
            const ni = visibleMembers[m];
            const frac =
              visibleMembers.length === 1
                ? 0.5
                : m / (visibleMembers.length - 1);
            const sx = barLeft + frac * barW;
            const sy = barY + barH;
            const ny = buf.y[ni];
            const nx = buf.x[ni];
            const midY = sy + Math.min(180, Math.max(40, (ny - sy) * 0.44));
            ctx.moveTo(sx, sy);
            ctx.bezierCurveTo(sx, midY, nx, sy + 36 * invScale, nx, ny);
          }
          ctx.stroke();

          ctx.globalAlpha = !hasFocus || isFamActive ? 0.94 : 0.28;
          ctx.fillStyle = accent;
          ctx.fillRect(barLeft, barY, barW, barH);

          ctx.font = barFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = inkPrimary;
          ctx.fillText(labelText, barRight + labelGap, barY + barH * 0.5);

          nextHits.push({
            key: fam.key,
            x1: barLeft - 4 * invScale,
            y1: barY - 4 * invScale,
            x2: barRight + labelGap + textW + 4 * invScale,
            y2: barY + barH + 4 * invScale,
          });
        }
      }
      topBarHitsRef.current = nextHits;

      // ── 2 & 3) GPU Instanced WebGL2 Edge Pass (dir + dependency + cycle curves) ──
      const showImportLayer =
        layers.dep &&
        (vMode === 'imports' || vMode === 'all' || vMode === 'structure');
      const showCallLayer =
        layers.dep && (vMode === 'calls' || vMode === 'all');

      let edgesRenderedOnGpu = false;
      if (useGpuEdges && glRendererRef.current) {
        const batch = gpuBatchRef.current;
        batch.reset();

        if (layers.dir && (vMode === 'structure' || vMode === 'all')) {
          const dirRgba = parseCssColorToRgba(
            borderStrong,
            hasFocus ? 0.045 : 0.26,
          );
          const dirW = 0.8 / cam.scale;
          for (let i = 0; i < edges.length; i += 1) {
            const e = edges[i];
            if (e.kind !== 'dir') continue;
            if (mask && (!mask[e.from] || !mask[e.to])) continue;
            batch.pushStraightEdge(
              buf.x[e.from],
              buf.y[e.from],
              buf.x[e.to],
              buf.y[e.to],
              dirW,
              dirRgba,
            );
          }
          if (hasFocus) {
            const relRgba = parseCssColorToRgba(inkSecondary, 0.65);
            const relW = 1.25 / cam.scale;
            for (let i = 0; i < edges.length; i += 1) {
              const e = edges[i];
              if (e.kind !== 'dir') continue;
              if (mask && (!mask[e.from] || !mask[e.to])) continue;
              const isRel =
                focusIdx !== null
                  ? e.from === focusIdx || e.to === focusIdx
                  : focusFam !== null &&
                    nodes[e.from].familyKey === focusFam &&
                    nodes[e.to].familyKey === focusFam;
              if (!isRel) continue;
              batch.pushStraightEdge(
                buf.x[e.from],
                buf.y[e.from],
                buf.x[e.to],
                buf.y[e.to],
                relW,
                relRgba,
              );
            }
          }
        }

        if (showImportLayer || showCallLayer) {
          const bgBudget =
            vMode === 'structure' ? 320 : vMode === 'all' ? 1400 : 1800;
          let drawnBg = 0;
          const depRgba = parseCssColorToRgba(
            vMode === 'calls' ? '#2f8572' : inkSecondary,
            hasFocus ? 0.035 : vMode === 'structure' ? 0.08 : 0.22,
          );
          const depW = (vMode === 'structure' ? 0.6 : 0.8) / cam.scale;
          for (let i = 0; i < edges.length; i += 1) {
            const e = edges[i];
            if (e.kind === 'dir') continue;
            if (e.isCycle && layers.cycles) continue;
            if (vMode === 'structure' && e.isCrossFamily && e.count < 2)
              continue;
            if (vMode === 'calls' && e.kind !== 'call' && e.kind !== 'ipc')
              continue;
            if (vMode === 'imports' && e.kind !== 'import' && e.kind !== 'ipc')
              continue;
            if (mask && (!mask[e.from] || !mask[e.to])) continue;
            if (focusIdx !== null && (e.from === focusIdx || e.to === focusIdx))
              continue;
            if (drawnBg >= bgBudget && cam.scale < 1.35) break;
            drawnBg += 1;
            const ax = buf.x[e.from];
            const ay = buf.y[e.from];
            const bx = buf.x[e.to];
            const by = buf.y[e.to];
            const mx = (ax + bx) * 0.5 - (by - ay) * 0.08;
            const my = (ay + by) * 0.5 + (bx - ax) * 0.08;
            batch.pushCurvedEdge(ax, ay, mx, my, bx, by, depW, depRgba);
          }
        }

        if (layers.cycles && snap.stats.cycleCount > 0) {
          const showFullCycles =
            scopeRef.current === 'risk' ||
            vMode === 'imports' ||
            vMode === 'all';
          const cycleEdgeCap = showFullCycles ? 600 : 28;
          let drawnCycles = 0;
          const cycRgba = parseCssColorToRgba(
            '#e11d48',
            showFullCycles ? (hasFocus ? 0.16 : 0.62) : hasFocus ? 0.06 : 0.22,
          );
          const cycW = (showFullCycles ? 1.15 : 0.85) / cam.scale;
          for (let i = 0; i < edges.length; i += 1) {
            const e = edges[i];
            if (!e.isCycle || e.kind === 'dir') continue;
            if (mask && (!mask[e.from] || !mask[e.to])) continue;
            if (focusIdx !== null && (e.from === focusIdx || e.to === focusIdx))
              continue;
            if (!showFullCycles && e.isCrossFamily) continue;
            if (drawnCycles >= cycleEdgeCap) break;
            drawnCycles += 1;
            const ax = buf.x[e.from];
            const ay = buf.y[e.from];
            const bx = buf.x[e.to];
            const by = buf.y[e.to];
            const mx = (ax + bx) * 0.5 - (by - ay) * 0.12;
            const my = (ay + by) * 0.5 + (bx - ax) * 0.12;
            batch.pushCurvedEdge(ax, ay, mx, my, bx, by, cycW, cycRgba);
          }
        }

        edgesRenderedOnGpu = glRendererRef.current.render(
          {
            width: w,
            height: h,
            dpr,
            offsetX: cam.tx - w * 0.5,
            offsetY: cam.ty - h * 0.5,
            zoom: cam.scale,
          },
          batch,
        );
      }

      // Fallback Canvas2D edge passes when WebGL2 is unavailable
      if (
        !edgesRenderedOnGpu &&
        layers.dir &&
        (vMode === 'structure' || vMode === 'all')
      ) {
        ctx.strokeStyle = borderStrong;
        ctx.lineWidth = 0.8 / cam.scale;
        ctx.globalAlpha = hasFocus ? 0.045 : 0.26;
        ctx.beginPath();
        for (let i = 0; i < edges.length; i += 1) {
          const e = edges[i];
          if (e.kind !== 'dir') continue;
          if (mask && (!mask[e.from] || !mask[e.to])) continue;
          ctx.moveTo(buf.x[e.from], buf.y[e.from]);
          ctx.lineTo(buf.x[e.to], buf.y[e.to]);
        }
        ctx.stroke();

        if (hasFocus) {
          ctx.strokeStyle = inkSecondary;
          ctx.lineWidth = 1.25 / cam.scale;
          ctx.globalAlpha = 0.65;
          ctx.beginPath();
          for (let i = 0; i < edges.length; i += 1) {
            const e = edges[i];
            if (e.kind !== 'dir') continue;
            if (mask && (!mask[e.from] || !mask[e.to])) continue;
            const isRel =
              focusIdx !== null
                ? e.from === focusIdx || e.to === focusIdx
                : focusFam !== null &&
                  nodes[e.from].familyKey === focusFam &&
                  nodes[e.to].familyKey === focusFam;
            if (!isRel) continue;
            ctx.moveTo(buf.x[e.from], buf.y[e.from]);
            ctx.lineTo(buf.x[e.to], buf.y[e.to]);
          }
          ctx.stroke();
        }
      }

      // Pass A: Background dependency mesh (Canvas2D fallback)
      if (!edgesRenderedOnGpu && (showImportLayer || showCallLayer)) {
        const bgBudget =
          vMode === 'structure' ? 320 : vMode === 'all' ? 1400 : 1800;
        let drawnBg = 0;
        ctx.strokeStyle = vMode === 'calls' ? '#2f8572' : inkSecondary;
        ctx.lineWidth = (vMode === 'structure' ? 0.6 : 0.8) / cam.scale;
        ctx.globalAlpha = hasFocus
          ? 0.035
          : vMode === 'structure'
            ? 0.08
            : 0.22;
        ctx.beginPath();
        for (let i = 0; i < edges.length; i += 1) {
          const e = edges[i];
          if (e.kind === 'dir') continue;
          if (e.isCycle && layers.cycles) continue;
          if (vMode === 'structure' && e.isCrossFamily && e.count < 2) continue;
          if (vMode === 'calls' && e.kind !== 'call' && e.kind !== 'ipc')
            continue;
          if (vMode === 'imports' && e.kind !== 'import' && e.kind !== 'ipc')
            continue;
          if (mask && (!mask[e.from] || !mask[e.to])) continue;
          if (focusIdx !== null && (e.from === focusIdx || e.to === focusIdx)) {
            continue;
          }
          if (drawnBg >= bgBudget && cam.scale < 1.35) break;
          drawnBg += 1;
          const ax = buf.x[e.from];
          const ay = buf.y[e.from];
          const bx = buf.x[e.to];
          const by = buf.y[e.to];
          const dx = bx - ax;
          const dy = by - ay;
          const mx = (ax + bx) * 0.5 - dy * 0.08;
          const my = (ay + by) * 0.5 + dx * 0.08;
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(mx, my, bx, by);
        }
        ctx.stroke();
      }

      // Pass B: Tarjan Circular Dependency Loop Edges (Canvas2D fallback)
      if (!edgesRenderedOnGpu && layers.cycles && snap.stats.cycleCount > 0) {
        const showFullCycles =
          scopeRef.current === 'risk' || vMode === 'imports' || vMode === 'all';
        const cycleEdgeCap = showFullCycles ? 600 : 28;
        let drawnCycles = 0;
        ctx.strokeStyle = '#e11d48';
        ctx.lineWidth = (showFullCycles ? 1.15 : 0.85) / cam.scale;
        ctx.globalAlpha = showFullCycles
          ? hasFocus
            ? 0.16
            : 0.62
          : hasFocus
            ? 0.06
            : 0.22;
        ctx.beginPath();
        for (let i = 0; i < edges.length; i += 1) {
          const e = edges[i];
          if (!e.isCycle || e.kind === 'dir') continue;
          if (mask && (!mask[e.from] || !mask[e.to])) continue;
          if (focusIdx !== null && (e.from === focusIdx || e.to === focusIdx)) {
            continue;
          }
          if (!showFullCycles && e.isCrossFamily) continue;
          if (drawnCycles >= cycleEdgeCap) break;
          drawnCycles += 1;
          const ax = buf.x[e.from];
          const ay = buf.y[e.from];
          const bx = buf.x[e.to];
          const by = buf.y[e.to];
          const mx = (ax + bx) * 0.5 - (by - ay) * 0.12;
          const my = (ay + by) * 0.5 + (bx - ax) * 0.12;
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(mx, my, bx, by);
        }
        ctx.stroke();
      }

      // Pass C: Focused Node Dual-Color Upstream/Downstream Directed Curves + Arrowheads + Particles
      if (focusIdx !== null) {
        const focusedEdges: ConstellationEdge[] = [
          ...(adjacencyRef.current.inbound.get(focusIdx) ?? []),
          ...(adjacencyRef.current.outbound.get(focusIdx) ?? []),
        ];
        const headLen = 5.5 / cam.scale;

        for (let i = 0; i < focusedEdges.length; i += 1) {
          const e = focusedEdges[i];
          if (mask && (!mask[e.from] || !mask[e.to])) continue;
          const isInbound = e.to === focusIdx;
          const edgeColor = e.isCycle
            ? '#e11d48'
            : isInbound
              ? '#38bdf8' // Cyan = upstream callers (blast radius!)
              : '#f59e0b'; // Amber = downstream dependencies

          const ax = buf.x[e.from];
          const ay = buf.y[e.from];
          const bx = buf.x[e.to];
          const by = buf.y[e.to];
          const dx = bx - ax;
          const dy = by - ay;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const curveOff = Math.min(34, dist * 0.14);
          const mx = (ax + bx) * 0.5 - (dy / dist) * curveOff;
          const my = (ay + by) * 0.5 + (dx / dist) * curveOff;

          ctx.strokeStyle = edgeColor;
          ctx.globalAlpha = 0.88;
          ctx.lineWidth =
            Math.min(2.8, 1.15 + Math.log2(e.count + 1) * 0.45) / cam.scale;
          if (e.inferred) ctx.setLineDash([4 / cam.scale, 3 / cam.scale]);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(mx, my, bx, by);
          ctx.stroke();
          if (e.inferred) ctx.setLineDash([]);

          // Crisp arrowhead touching destination circle rim
          const endT = Math.max(0.55, 1 - (buf.radius[e.to] + 4.5) / dist);
          const inv = 1 - endT;
          const tipX = inv * inv * ax + 2 * inv * endT * mx + endT * endT * bx;
          const tipY = inv * inv * ay + 2 * inv * endT * my + endT * endT * by;
          const txSlope = 2 * inv * (mx - ax) + 2 * endT * (bx - mx);
          const tySlope = 2 * inv * (my - ay) + 2 * endT * (by - my);
          const ang = Math.atan2(tySlope, txSlope);
          ctx.fillStyle = edgeColor;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(
            tipX - headLen * Math.cos(ang - 0.44),
            tipY - headLen * Math.sin(ang - 0.44),
          );
          ctx.lineTo(
            tipX - headLen * Math.cos(ang + 0.44),
            tipY - headLen * Math.sin(ang + 0.44),
          );
          ctx.closePath();
          ctx.fill();

          // Flowing directional energy dot along focused edge
          const t = (((nowMs * 0.00055 + i * 0.17) % 1) + 1) % 1;
          const it = 1 - t;
          const px = it * it * ax + 2 * it * t * mx + t * t * bx;
          const py = it * it * ay + 2 * it * t * my + t * t * by;
          ctx.beginPath();
          ctx.arc(px, py, 2.3 / cam.scale, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (vMode === 'calls' || rMetric === 'runtime') {
        // Animated flow particles on top call/runtime edges in Call / Runtime mode
        let particleEdges = 0;
        ctx.fillStyle = rMetric === 'runtime' ? '#f59e0b' : '#38bdf8';
        ctx.globalAlpha = 0.85;
        for (let i = 0; i < edges.length && particleEdges < 75; i += 1) {
          const e = edges[i];
          if (e.kind === 'dir') continue;
          if (vMode === 'calls' && e.kind !== 'call' && e.kind !== 'ipc')
            continue;
          if (rMetric === 'runtime' && !rtMap.has(e.from) && !rtMap.has(e.to)) {
            continue;
          }
          if (mask && (!mask[e.from] || !mask[e.to])) continue;
          particleEdges += 1;
          const ax = buf.x[e.from];
          const ay = buf.y[e.from];
          const bx = buf.x[e.to];
          const by = buf.y[e.to];
          const mx = (ax + bx) * 0.5 - (by - ay) * 0.09;
          const my = (ay + by) * 0.5 + (bx - ax) * 0.09;
          const t = (((nowMs * 0.00048 + i * 0.13) % 1) + 1) % 1;
          const it = 1 - t;
          const px = it * it * ax + 2 * it * t * mx + t * t * bx;
          const py = it * it * ay + 2 * it * t * my + t * t * by;
          ctx.beginPath();
          ctx.arc(px, py, 2.2 / cam.scale, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ── 4) Crisp Solid Matte File Circles + Solid Sweep Ring + Dashed Risk/Hub Ring ──
      const drawIndices: number[] = [];
      for (let i = 0; i < buf.count; i += 1) {
        if (!mask || mask[i]) drawIndices.push(i);
      }
      drawIndices.sort((a, b) => buf.radius[a] - buf.radius[b]);

      const baseRimW = 1.25 / cam.scale;
      const focusRimW = 2.2 / cam.scale;
      const ringGuideW = 1.05 / cam.scale;
      const ringArcW = 1.85 / cam.scale;
      ctx.lineCap = 'round';

      for (let k = 0; k < drawIndices.length; k += 1) {
        const i = drawIndices[k];
        const node = nodes[i];
        const nx = buf.x[i];
        const ny = buf.y[i];
        const nr = buf.radius[i];
        const fillColor = getConstellationNodeColor(node, cMode);

        const isSelected = selectedIdxRef.current === i;
        const isHovered = hoveredIdxRef.current === i;
        const isEditorActive = activeEditorIdxRef.current === i;
        const dimmed = hasFocus && !relatedSet.has(i);
        const rt = rtMap.get(i);

        // Active Editor file beacon ring (Phase 3 IDE synergy)
        if (isEditorActive) {
          ctx.beginPath();
          ctx.arc(nx, ny, nr + 9.2, 0, Math.PI * 2);
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.82;
          ctx.lineWidth = 1.8 / cam.scale;
          ctx.stroke();
        }

        // Outer Dashed Ring: Tarjan Cycle (#e11d48) & God-File (#f59e0b);
        // show Hub emerald ring when focused/hovered or in Hubs scope to keep panoramas airy & clean
        const showHubHalo =
          node.isHub &&
          (scopeRef.current === 'hubs' || isSelected || isHovered);
        if (layers.cycles && (node.inCycle || node.isGodFile || showHubHalo)) {
          const dashColor = node.inCycle
            ? '#e11d48'
            : node.isGodFile
              ? '#f59e0b'
              : '#10b981';
          const dashR = nr + 5.2;
          ctx.beginPath();
          ctx.arc(nx, ny, dashR, 0, Math.PI * 2);
          ctx.strokeStyle = dashColor;
          ctx.globalAlpha = dimmed
            ? 0.1
            : isSelected || isHovered
              ? 0.96
              : node.isGodFile
                ? 0.72
                : 0.52;
          ctx.lineWidth = (isSelected || isHovered ? 1.65 : 1.15) / cam.scale;
          ctx.setLineDash([4.0 / cam.scale, 2.8 / cam.scale]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Inner Solid Sweep Ring (Coupling / Git Churn / Runtime Heat)
        const sweep =
          rMetric === 'churn'
            ? node.churnHeat
            : rMetric === 'runtime'
              ? (rt?.heat ?? 0)
              : node.couplingHeat;

        if (sweep > 0.12 || isSelected || isHovered) {
          const ringR = nr + 3.0;
          if (sweep > 0.2 || isSelected) {
            ctx.beginPath();
            ctx.arc(nx, ny, ringR, 0, Math.PI * 2);
            ctx.strokeStyle = isSelected ? accent : fillColor;
            ctx.globalAlpha = dimmed ? 0.07 : isSelected ? 0.48 : 0.22;
            ctx.lineWidth = ringGuideW;
            ctx.stroke();
          }
          if (sweep > 0.12) {
            const startA = -Math.PI / 2;
            const endA = startA + Math.max(0.28, sweep * Math.PI * 2);
            const ringColor =
              rMetric === 'runtime' && (rt?.errors ?? 0) > 0
                ? '#e11d48'
                : rMetric === 'churn'
                  ? '#f59e0b'
                  : sweep > 0.78
                    ? '#e11d48'
                    : fillColor;
            ctx.beginPath();
            ctx.arc(nx, ny, ringR, startA, endA);
            ctx.strokeStyle = ringColor;
            ctx.globalAlpha = dimmed ? 0.14 : 0.92;
            ctx.lineWidth = ringArcW;
            ctx.stroke();
          }
        }

        // Solid Matte Circle Fill
        ctx.beginPath();
        ctx.arc(nx, ny, nr, 0, Math.PI * 2);
        ctx.fillStyle = fillColor;
        ctx.globalAlpha = dimmed ? 0.24 : 0.94;
        ctx.fill();

        // Crisp Hairline Rim (or blast-radius color rim on upstream/downstream neighbors)
        ctx.lineWidth = isSelected || isHovered ? focusRimW : baseRimW;
        ctx.strokeStyle = isSelected
          ? inkPrimary
          : focusIdx !== null && inboundSet.has(i)
            ? '#38bdf8'
            : focusIdx !== null && outboundSet.has(i)
              ? '#f59e0b'
              : surfaceCanvas;
        ctx.globalAlpha = dimmed ? 0.28 : 0.96;
        ctx.stroke();

        // Subtle inner dot for expandable directory clusters (LOD)
        if (node.kind === 'cluster' && nr >= 6) {
          ctx.beginPath();
          ctx.arc(nx, ny, Math.max(1.8, nr * 0.22), 0, Math.PI * 2);
          ctx.fillStyle = surfaceCanvas;
          ctx.globalAlpha = dimmed ? 0.2 : 0.7;
          ctx.fill();
        }
      }

      // ── 5) Cached Zero-Overlap Editorial Labels ──
      if (layers.labels) {
        if (
          labelsDirtyRef.current ||
          (simActiveRef.current && frameCounterRef.current % 5 === 0)
        ) {
          placedLabelsRef.current = placeConstellationLabels(nodes, buf, {
            scale: cam.scale,
            selectedIdx: selectedIdxRef.current,
            hoveredIdx: hoveredIdxRef.current,
            activeEditorIdx: activeEditorIdxRef.current,
            visibleMask: mask,
            maxExternalLabels: 42,
          });
          labelsDirtyRef.current = false;
        }

        const haloW = 3.0 / cam.scale;
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = surfaceCanvas;

        const labels = placedLabelsRef.current;
        for (let i = 0; i < labels.length; i += 1) {
          const lbl = labels[i];
          if (lbl.idx >= buf.count) continue;
          const dimmed = hasFocus && !relatedSet.has(lbl.idx);
          const nx = buf.x[lbl.idx];
          const ny = buf.y[lbl.idx];
          const nr = buf.radius[lbl.idx];

          ctx.globalAlpha = dimmed ? 0.18 : 0.96;
          ctx.font = `${lbl.inside || lbl.idx === selectedIdxRef.current ? '600' : '500'} ${lbl.fontSize}px system-ui, -apple-system, sans-serif`;

          if (lbl.inside) {
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(lbl.text, nx, ny);
          } else {
            ctx.textBaseline = 'top';
            ctx.lineWidth = haloW;
            const ly = ny + nr + 4.5 / cam.scale;
            ctx.strokeText(lbl.text, nx, ly);
            ctx.fillStyle = inkPrimary;
            ctx.fillText(lbl.text, nx, ly);
          }
        }
      }

      ctx.restore();
    };

    const tick = (nowMs: number) => {
      rafIdRef.current = null;
      if (disposed || !activeRef.current) return;

      frameCounterRef.current += 1;
      const draggedIdx =
        dragRef.current?.kind === 'node' ? dragRef.current.idx : null;
      const draggingNode = draggedIdx !== null;
      let didStep = false;

      if ((simActiveRef.current || draggingNode) && simBufRef.current) {
        const neighbors =
          draggedIdx !== null
            ? adjacencyRef.current.dirNeighbors.get(draggedIdx)
            : null;
        const maxDelta = stepConstellationMotion(
          simBufRef.current,
          clusterTRef.current,
          draggedIdx,
          neighbors,
        );
        didStep = true;
        needsPaintRef.current = true;
        pickGridDirtyRef.current = true;

        if (!draggingNode && maxDelta < 0.06) {
          calmFramesRef.current += 1;
          if (calmFramesRef.current >= 5) {
            simActiveRef.current = false;
            labelsDirtyRef.current = true;
            pickGridDirtyRef.current = true;
          }
        } else {
          calmFramesRef.current = 0;
        }
      }

      const hasAnimatedParticles =
        (selectedIdxRef.current !== null ||
          hoveredIdxRef.current !== null ||
          visualModeRef.current === 'calls' ||
          (ringMetricRef.current === 'runtime' &&
            runtimeMapRef.current.size > 0)) &&
        (snapshotRef.current?.edges.length ?? 0) > 0;

      const particleDue =
        hasAnimatedParticles && nowMs - lastParticlePaintRef.current >= 32;

      if (needsPaintRef.current || particleDue) {
        try {
          paintCanvas(nowMs);
        } catch {
          // keep canvas loop resilient
        }
        needsPaintRef.current = false;
        if (particleDue) lastParticlePaintRef.current = nowMs;
      }

      // Sleep completely at 0% CPU when settled & no particles need animation!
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
      glRenderer?.dispose();
      glRendererRef.current = null;
      scheduleTickRef.current = () => {};
    };
  }, [active, readThemeColors, requestPaint]);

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

  const findNodeAt = (wx: number, wy: number): number | null => {
    const buf = simBufRef.current;
    if (!buf || buf.count === 0) return null;
    if (pickGridDirtyRef.current || !pickGridRef.current) {
      pickGridRef.current = buildSpatialPickGrid(buf, visibleMaskRef.current);
      pickGridDirtyRef.current = false;
    }
    return pickNodeInSpatialGrid(
      pickGridRef.current,
      buf,
      wx,
      wy,
      cameraRef.current.scale,
      visibleMaskRef.current,
    );
  };

  const positionTooltipDom = (sx: number, sy: number) => {
    const stage = stageRef.current;
    const tip = tooltipRef.current;
    if (!stage) return;
    const tipW = 272;
    const tipH = 152;
    const left =
      sx + 16 + tipW > stage.clientWidth
        ? Math.max(8, sx - tipW - 14)
        : sx + 16;
    const top =
      sy + 14 + tipH > stage.clientHeight
        ? Math.max(8, sy - tipH - 12)
        : sy + 14;
    tooltipPosRef.current = { x: left, y: top };
    if (tip) {
      tip.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);

    const hitBar = findTopBarAt(wx, wy);
    if (hitBar) {
      const now = Date.now();
      const isDouble =
        lastBarClickRef.current.key === hitBar &&
        now - lastBarClickRef.current.ts < 340;
      lastBarClickRef.current = { key: hitBar, ts: now };
      if (isDouble && !symbolFileId) {
        // Double-click top family bar -> Rust deep-drill into that module!
        setFocusFamily(hitBar);
      } else {
        setSelectedIdx(null);
        setIsolatedFamilyKey((prev) => (prev === hitBar ? null : hitBar));
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const hitIdx = findNodeAt(wx, wy);
    if (hitIdx !== null) {
      dragRef.current = {
        kind: 'node',
        idx: hitIdx,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
      setCursorStyle('grabbing');
      wakeMotion();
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
      setCursorStyle('grabbing');
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { wx, wy, sx, sy } = screenToWorld(e.clientX, e.clientY);
    const drag = dragRef.current;

    if (drag) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;

      if (drag.kind === 'pan') {
        cameraRef.current.tx = drag.origTx + dx;
        cameraRef.current.ty = drag.origTy + dy;
        requestPaint();
      } else if (drag.kind === 'node' && simBufRef.current) {
        simBufRef.current.x[drag.idx] = wx;
        simBufRef.current.y[drag.idx] = wy;
        simBufRef.current.pinned[drag.idx] = 1;
        pickGridDirtyRef.current = true;
        labelsDirtyRef.current = true;
        wakeMotion();
      }
      return;
    }

    const hitBar = findTopBarAt(wx, wy);
    if (hitBar) {
      if (hoveredIdxRef.current !== null) {
        hoveredIdxRef.current = null;
        setHoveredIdx(null);
        requestPaint();
      }
      setCursorStyle('pointer');
      return;
    }

    const hitIdx = findNodeAt(wx, wy);
    if (hitIdx !== null) {
      positionTooltipDom(sx, sy);
      setCursorStyle('pointer');
      if (hoveredIdxRef.current !== hitIdx) {
        hoveredIdxRef.current = hitIdx;
        setHoveredIdx(hitIdx);
        labelsDirtyRef.current = true;
        requestPaint();
      }
    } else {
      setCursorStyle('grab');
      if (hoveredIdxRef.current !== null) {
        hoveredIdxRef.current = null;
        setHoveredIdx(null);
        labelsDirtyRef.current = true;
        requestPaint();
      }
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setCursorStyle('grab');
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag) return;

    if (drag.kind === 'pan') {
      if (!drag.moved) {
        setSelectedIdx(null);
        setIsolatedFamilyKey(null);
        onSelectNode?.(null);
      } else {
        labelsDirtyRef.current = true;
        requestPaint();
      }
      return;
    }

    if (drag.kind === 'node') {
      if (!drag.moved) {
        const nextIdx = selectedIdxRef.current === drag.idx ? null : drag.idx;
        setSelectedIdx(nextIdx);
        setIsolatedFamilyKey(null);
        const node =
          nextIdx !== null
            ? (snapshotRef.current?.nodes[nextIdx] ?? null)
            : null;
        onSelectNode?.(node ? constellationNodeToArchitectureNode(node) : null);
      }
      labelsDirtyRef.current = true;
      requestPaint();
    }
  };

  const handlePointerLeave = () => {
    if (dragRef.current) return;
    if (hoveredIdxRef.current !== null) {
      hoveredIdxRef.current = null;
      setHoveredIdx(null);
      labelsDirtyRef.current = true;
      requestPaint();
    }
  };

  const handleDoubleClick = (
    e:
      | ReactPointerEvent<HTMLCanvasElement>
      | React.MouseEvent<HTMLCanvasElement>,
  ) => {
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    const hitIdx = findNodeAt(wx, wy);
    if (hitIdx === null || !snapshot) return;
    const node = snapshot.nodes[hitIdx];
    if (!node) return;
    if (node.kind === 'cluster') {
      setFocusFamily(node.path);
      return;
    }
    if (e.shiftKey && node.kind === 'file') {
      setSymbolFileId(node.id);
      return;
    }
    if (onOpenFile) {
      onOpenFile(node.path, node.line);
    } else if (node.kind === 'file') {
      setSymbolFileId(node.id);
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { sx, sy } = screenToWorld(e.clientX, e.clientY);
    const cam = cameraRef.current;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const nextScale = Math.max(0.24, Math.min(4.5, cam.scale * factor));
    const wx = (sx - cam.tx) / cam.scale;
    const wy = (sy - cam.ty) / cam.scale;
    cameraRef.current = {
      scale: nextScale,
      tx: sx - wx * nextScale,
      ty: sy - wy * nextScale,
    };
    setZoomPct(Math.round(nextScale * 100));
    labelsDirtyRef.current = true;
    requestPaint();
  };

  // Ranked hotspot items for the floating Hotspots Drawer
  const rankedNodes = useMemo(() => {
    if (!snapshot) return [];
    const list = [...snapshot.nodes];
    if (rankTab === 'cycles') {
      return list
        .filter((n) => n.inCycle)
        .sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut))
        .slice(0, 60);
    }
    if (rankTab === 'hubs') {
      return list
        .sort((a, b) => b.fanIn - a.fanIn || b.pagerank - a.pagerank)
        .slice(0, 60);
    }
    if (rankTab === 'churn') {
      return list
        .filter((n) => n.churnCount > 0)
        .sort((a, b) => b.churnCount - a.churnCount)
        .slice(0, 60);
    }
    if (rankTab === 'runtime') {
      return list
        .filter((n) => runtimeMap.has(n.idx))
        .sort(
          (a, b) =>
            (runtimeMap.get(b.idx)?.durationMs ?? 0) -
              (runtimeMap.get(a.idx)?.durationMs ?? 0) ||
            (runtimeMap.get(b.idx)?.count ?? 0) -
              (runtimeMap.get(a.idx)?.count ?? 0),
        )
        .slice(0, 60);
    }
    return list.sort((a, b) => b.lines - a.lines).slice(0, 60);
  }, [snapshot, rankTab, runtimeMap]);

  const selectedNode =
    selectedIdx !== null && snapshot
      ? (snapshot.nodes[selectedIdx] ?? null)
      : null;
  const hoveredNode =
    hoveredIdx !== null && snapshot
      ? (snapshot.nodes[hoveredIdx] ?? null)
      : null;
  const hoveredRt = hoveredNode ? runtimeMap.get(hoveredNode.idx) : undefined;

  const riskCount = snapshot
    ? snapshot.nodes.filter((n) => n.inCycle || n.isGodFile).length
    : 0;
  const hubCount = snapshot?.stats.hubCount ?? 0;

  return (
    <div
      className={`aconst-root${resizingSidebar ? ' is-resizing-sidebar' : ''}`}
    >
      <div className="aconst-main-shell">
        <div className="aconst-workspace-col">
          {/* Row 1: Editorial Scope, Search & Actions */}
          {!controlsHidden && (
            <div className="aconst-toprow">
              <div className="aconst-brand">
                <strong>
                  {symbolFileId
                    ? `符号星图 · ${snapshot?.focusFilePath?.split('/').at(-1) ?? ''}`
                    : focusFamily
                      ? `模块星系 · ${focusFamily}`
                      : '代码星系'}
                </strong>
                {snapshot && (
                  <span
                    className="aconst-engine-tag"
                    title="Rust 原生 Barnes-Hut 四叉树 + Tarjan SCC 引擎耗时"
                  >
                    ● Rust {snapshot.stats.computeMs}ms
                  </span>
                )}
                {(focusFamily || symbolFileId) && (
                  <button
                    type="button"
                    className="aconst-back-chip"
                    onClick={() => {
                      if (symbolFileId) setSymbolFileId(null);
                      else setFocusFamily(null);
                    }}
                  >
                    ← 返回{symbolFileId ? '代码星系' : '全仓'}
                  </button>
                )}
              </div>

              <div className="aconst-center-controls">
                <div className="aconst-underline-tabs" role="tablist">
                  <button
                    type="button"
                    className={`aconst-utab${scope === 'all' ? ' is-active' : ''}`}
                    onClick={() => setScope('all')}
                  >
                    全仓 ({snapshot?.stats.visibleNodes ?? 0})
                  </button>
                  <button
                    type="button"
                    className={`aconst-utab${scope === 'risk' ? ' is-active' : ''}${riskCount > 0 ? ' is-alert' : ''}`}
                    onClick={() => setScope('risk')}
                  >
                    风险/循环 ({riskCount})
                  </button>
                  <button
                    type="button"
                    className={`aconst-utab${scope === 'hubs' ? ' is-active' : ''}`}
                    onClick={() => setScope('hubs')}
                  >
                    核心枢纽 ({hubCount})
                  </button>
                </div>

                <span className="aconst-sep" />

                <label className="aconst-inline-select">
                  <span>语言</span>
                  <select
                    value={languageFilter}
                    onChange={(e) => setLanguageFilter(e.target.value)}
                  >
                    <option value="all">全部</option>
                    {(snapshot?.languages ?? []).map(([lang, count]) => (
                      <option key={lang} value={lang}>
                        {LANGUAGE_LABELS[lang] ?? lang} ({count})
                      </option>
                    ))}
                  </select>
                </label>

                {!symbolFileId && (
                  <label className="aconst-inline-select">
                    <span>粒度</span>
                    <select
                      value={maxNodesBudget}
                      onChange={(e) =>
                        setMaxNodesBudget(Number(e.target.value))
                      }
                    >
                      <option value={280}>智能 280</option>
                      <option value={520}>标准 520</option>
                      <option value={1000}>高密 1000</option>
                      <option value={3000}>全量 3000</option>
                    </select>
                  </label>
                )}
              </div>

              <div className="aconst-right-controls">
                <input
                  type="text"
                  className="aconst-minimal-search"
                  placeholder="搜索节点/路径…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {embedded && activeEditorIdx !== null && (
                  <button
                    type="button"
                    className="aconst-text-btn is-active"
                    title="居中并高亮当前编辑器打开文件的上游波及面"
                    onClick={() => flyToNode(activeEditorIdx, 1.2)}
                  >
                    定位当前文件
                  </button>
                )}
                <button
                  type="button"
                  className={`aconst-text-btn${aiPanelOpen ? ' is-active' : ''}`}
                  onClick={() => {
                    setRankDrawerOpen(false);
                    setAiPanelOpen((v) => !v);
                  }}
                >
                  ✦ AI 解读
                </button>
                <button
                  type="button"
                  className={`aconst-text-btn${rankDrawerOpen ? ' is-active' : ''}`}
                  onClick={() => {
                    setAiPanelOpen(false);
                    setRankDrawerOpen((v) => !v);
                  }}
                >
                  热点排行
                </button>
                <button
                  type="button"
                  className="aconst-text-btn"
                  onClick={recenterCamera}
                >
                  居中
                </button>
              </div>
            </div>
          )}

          {/* Row 2: Edge Mode Tabs, Layer Legend Toggles & Pixel-Matrix Clustering Slider */}
          {!controlsHidden && (
            <div className="aconst-subrow">
              <div className="aconst-subrow-left">
                <div className="aconst-underline-tabs">
                  {(
                    [
                      ['structure', '目录结构'],
                      ['imports', '导入依赖'],
                      ['calls', '调用链路'],
                      ['all', '全览'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`aconst-utab${visualMode === id ? ' is-active' : ''}`}
                      onClick={() => setVisualMode(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <span className="aconst-sep" />

                <div className="aconst-layer-toggles">
                  <button
                    type="button"
                    className={`aconst-layer-btn${showFamilies ? ' is-on' : ''}`}
                    onClick={() => setShowFamilies((v) => !v)}
                  >
                    <span className="aconst-swatch-bar" />
                    家族
                  </button>
                  <button
                    type="button"
                    className={`aconst-layer-btn${showDirEdges ? ' is-on' : ''}`}
                    onClick={() => setShowDirEdges((v) => !v)}
                  >
                    <span className="aconst-swatch-line" />
                    目录
                  </button>
                  <button
                    type="button"
                    className={`aconst-layer-btn${showDepEdges ? ' is-on' : ''}`}
                    onClick={() => setShowDepEdges((v) => !v)}
                  >
                    <span className="aconst-swatch-dep" />
                    依赖
                  </button>
                  <button
                    type="button"
                    className={`aconst-layer-btn${showCycles ? ' is-on' : ''}`}
                    onClick={() => setShowCycles((v) => !v)}
                  >
                    <span className="aconst-swatch-cycle" />
                    风险环
                  </button>

                  <span className="aconst-sep" />

                  <button
                    type="button"
                    className="aconst-layer-btn is-on"
                    title="切换节点着色维度：模块家族 / 编程语言"
                    onClick={() =>
                      setColorMode((m) =>
                        m === 'family' ? 'language' : 'family',
                      )
                    }
                  >
                    配色·{colorMode === 'family' ? '模块' : '语言'}
                  </button>
                </div>
              </div>

              <div className="aconst-cluster-ctl">
                <span>聚类</span>
                <PixelMatrixSlider
                  value={clusterPct}
                  min={0}
                  max={100}
                  step={1}
                  wheelStep={5}
                  width={136}
                  height={22}
                  active={active && !controlsHidden}
                  ariaLabel="代码模块聚类强度"
                  tipPlacement="bottom"
                  onChange={setClusterPct}
                />
                <span className="aconst-cluster-pct">{clusterPct}%</span>
              </div>
            </div>
          )}

          {/* Main WebGL2 GPU Underlay + Retina Canvas 2D Stage */}
          <div className="aconst-stage" ref={stageRef}>
            <canvas
              ref={glCanvasRef}
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                display: 'block',
                background: 'var(--ui-surface-canvas)',
              }}
            />
            <canvas
              ref={canvasRef}
              style={{ position: 'relative', zIndex: 1 }}
              className={`aconst-canvas${cursorStyle === 'grabbing' ? ' is-dragging' : cursorStyle === 'pointer' ? ' is-pointer' : ''}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
              onDoubleClick={handleDoubleClick}
              onWheel={handleWheel}
            />

            {/* Zero-Re-Render GPU Floating Hover Tooltip */}
            {hoveredNode && !dragRef.current && (
              <div
                ref={tooltipRef}
                className="aconst-tooltip"
                style={{
                  transform: `translate3d(${tooltipPosRef.current.x}px, ${tooltipPosRef.current.y}px, 0)`,
                }}
              >
                <div className="aconst-tooltip-head">
                  <strong>{hoveredNode.name}</strong>
                  <span
                    className={`aconst-tooltip-badge${hoveredNode.inCycle ? ' is-cycle' : ''}`}
                  >
                    {hoveredNode.inCycle
                      ? '循环依赖'
                      : hoveredNode.isGodFile
                        ? '巨石文件'
                        : hoveredNode.isHub
                          ? '核心枢纽'
                          : hoveredNode.kind === 'cluster'
                            ? `${hoveredNode.memberCount} 文件簇`
                            : (LANGUAGE_LABELS[hoveredNode.language] ??
                              hoveredNode.language)}
                  </span>
                </div>
                <div className="aconst-tooltip-path">{hoveredNode.path}</div>
                <div className="aconst-tooltip-grid">
                  <div className="aconst-tooltip-cell">
                    <span>代码规模</span>
                    <strong>{hoveredNode.lines.toLocaleString()} 行</strong>
                  </div>
                  <div className="aconst-tooltip-cell">
                    <span>上游 Fan-in</span>
                    <strong>{hoveredNode.fanIn}</strong>
                  </div>
                  <div className="aconst-tooltip-cell">
                    <span>下游 Fan-out</span>
                    <strong>{hoveredNode.fanOut}</strong>
                  </div>
                  <div className="aconst-tooltip-cell">
                    <span>符号数量</span>
                    <strong>{hoveredNode.symbolCount}</strong>
                  </div>
                  <div className="aconst-tooltip-cell">
                    <span>Git 变更</span>
                    <strong>
                      {hoveredNode.churnCount > 0
                        ? `${hoveredNode.churnCount} 次`
                        : '—'}
                    </strong>
                  </div>
                  <div className="aconst-tooltip-cell">
                    <span>{hoveredRt ? '运行耗时' : 'PageRank'}</span>
                    <strong>
                      {hoveredRt
                        ? `${hoveredRt.durationMs.toFixed(1)}ms`
                        : `${Math.round(hoveredNode.pagerank * 100)}%`}
                    </strong>
                  </div>
                </div>
                <div className="aconst-tooltip-foot">
                  {hoveredNode.kind === 'cluster'
                    ? '双击展开此目录簇 · 单击高亮关联依赖'
                    : onOpenFile
                      ? '单击溯源上下游 · 双击在编辑器打开 · Shift+双击展开符号星图'
                      : '单击溯源上下游 · 双击展开内部符号星图'}
                </div>
              </div>
            )}

            {/* Selected Node Contextual Action Pill */}
            {selectedNode && !rankDrawerOpen && (
              <div className="aconst-selection-pill">
                <span
                  className="aconst-selection-dot"
                  style={{
                    background: getConstellationNodeColor(
                      selectedNode,
                      colorMode,
                    ),
                  }}
                />
                <span
                  className="aconst-selection-name"
                  title={selectedNode.path}
                >
                  {selectedNode.name}
                </span>
                <span className="aconst-selection-meta">
                  {selectedNode.lines.toLocaleString()}行 · ↑
                  {selectedNode.fanIn} ↓{selectedNode.fanOut}
                </span>
                {selectedNode.kind === 'file' && !symbolFileId && (
                  <button
                    type="button"
                    className="aconst-pill-btn is-primary"
                    onClick={() => setSymbolFileId(selectedNode.id)}
                  >
                    展开符号星图
                  </button>
                )}
                {selectedNode.kind === 'cluster' && (
                  <button
                    type="button"
                    className="aconst-pill-btn is-primary"
                    onClick={() => setFocusFamily(selectedNode.path)}
                  >
                    下钻目录簇
                  </button>
                )}
                {onOpenFile && selectedNode.kind !== 'cluster' && (
                  <button
                    type="button"
                    className="aconst-pill-btn"
                    onClick={() =>
                      onOpenFile(selectedNode.path, selectedNode.line)
                    }
                  >
                    打开源码
                  </button>
                )}
                <button
                  type="button"
                  className="aconst-pill-btn"
                  onClick={() => {
                    setAiPanelOpen(true);
                    setAiTriggerNonce((n) => n + 1);
                  }}
                >
                  ✦ AI 解读
                </button>
                <button
                  type="button"
                  className="aconst-pill-btn"
                  onClick={() => {
                    setSelectedIdx(null);
                    onSelectNode?.(null);
                  }}
                >
                  ×
                </button>
              </div>
            )}

            {/* Floating Hotspots Ranking Drawer */}
            {rankDrawerOpen && snapshot && (
              <div
                className="aconst-float-drawer"
                role="region"
                aria-label="代码热点排行"
              >
                <div className="aconst-drawer-head">
                  <strong>代码架构热点排行</strong>
                  <button
                    type="button"
                    className="aconst-drawer-close"
                    onClick={() => setRankDrawerOpen(false)}
                  >
                    ×
                  </button>
                </div>
                <div className="aconst-rank-tabs">
                  {(
                    [
                      ['lines', '巨石文件'],
                      ['hubs', '核心枢纽'],
                      ['cycles', `循环 (${snapshot.stats.cycleNodeCount})`],
                      ['churn', 'Git 高频'],
                      ...(runtimeMap.size > 0
                        ? ([['runtime', '运行热点']] as const)
                        : []),
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`aconst-utab${rankTab === id ? ' is-active' : ''}`}
                      onClick={() => setRankTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="aconst-rank-list">
                  {rankedNodes.length === 0 ? (
                    <p className="aconst-tooltip-foot">
                      当前分类暂无命中节点。
                    </p>
                  ) : (
                    rankedNodes.map((n) => {
                      const rt = runtimeMap.get(n.idx);
                      const metricText =
                        rankTab === 'hubs'
                          ? `↑${n.fanIn} / ↓${n.fanOut}`
                          : rankTab === 'cycles'
                            ? `环#${(n.cycleId ?? 0) + 1}`
                            : rankTab === 'churn'
                              ? `${n.churnCount} 次提交`
                              : rankTab === 'runtime'
                                ? `${(rt?.durationMs ?? 0).toFixed(1)}ms`
                                : `${n.lines.toLocaleString()} 行`;
                      return (
                        <button
                          key={n.id}
                          type="button"
                          className={`aconst-rank-row${selectedIdx === n.idx ? ' is-selected' : ''}`}
                          onClick={() => flyToNode(n.idx, 1.2)}
                        >
                          <div className="aconst-rank-main">
                            <span className="aconst-rank-title">
                              <span
                                className="aconst-selection-dot"
                                style={{
                                  background: getConstellationNodeColor(
                                    n,
                                    colorMode,
                                  ),
                                }}
                              />
                              {n.name}
                            </span>
                            <span className="aconst-rank-path">{n.path}</span>
                          </div>
                          <span
                            className={`aconst-rank-metric${n.inCycle || n.isGodFile ? ' is-alert' : ''}`}
                          >
                            {metricText}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Loading / Unindexed Empty Overlay */}
            {(loading || error) && !snapshot && (
              <div className="aconst-stage-overlay">
                {loading ? (
                  <>
                    <h3>Rust 架构引擎正在计算星系拓扑…</h3>
                    <p>
                      正在执行全仓依赖图读取、Tarjan 循环检测与 Barnes-Hut
                      四叉树力学求解。
                    </p>
                  </>
                ) : (
                  <>
                    <h3>尚未生成此项目的架构索引</h3>
                    <p>{error}</p>
                    {onRequestIndex && (
                      <button
                        type="button"
                        className="aconst-primary-btn"
                        disabled={indexing}
                        onClick={onRequestIndex}
                      >
                        {indexing ? '正在构建 Rust 索引…' : '立即构建架构索引'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Bottom Legend, Telemetry & Zoom Status Bar (matches Process Swarm!) */}
          <div className="aconst-bottombar">
            <div className="aconst-legend-group">
              <button
                type="button"
                className="aconst-legend-btn"
                title="点击切换节点面积映射指标：代码行数 / 符号数 / 被依赖度"
                onClick={() =>
                  setSizeMetric((m) =>
                    m === 'lines'
                      ? 'symbols'
                      : m === 'symbols'
                        ? 'fanIn'
                        : 'lines',
                  )
                }
              >
                <span className="aconst-dot-solid" />
                面积·{SIZE_METRIC_LABEL[sizeMetric]}
              </button>
              <button
                type="button"
                className="aconst-legend-btn"
                title="点击切换实心外环映射指标：耦合热度 / Git 变更 / 运行耗时"
                onClick={() =>
                  setRingMetric((m) =>
                    m === 'coupling'
                      ? 'churn'
                      : m === 'churn' && runtimeMap.size > 0
                        ? 'runtime'
                        : 'coupling',
                  )
                }
              >
                <span className="aconst-dot-ring" />
                外环·{RING_METRIC_LABEL[ringMetric]}
              </button>
              <button
                type="button"
                className="aconst-legend-btn"
                title="虚线外环标记：红=循环依赖 · 琥珀=巨石文件 · 绿=核心枢纽"
                onClick={() => setScope((s) => (s === 'risk' ? 'all' : 'risk'))}
              >
                <span className="aconst-dot-dashed" />
                虚环·风险/枢纽 ({riskCount})
              </button>
            </div>

            <div className="aconst-stats-line">
              {snapshot
                ? `${visibleCount}/${snapshot.stats.totalFiles} 文件 · ${snapshot.stats.importEdges + snapshot.stats.callEdges + snapshot.stats.ipcEdges} 依赖边 · ${formatCompactLines(snapshot.stats.totalLines)} 行 · ${snapshot.stats.cycleCount} 循环`
                : '等待索引数据'}
            </div>

            <div className="aconst-zoom-group">
              <button
                type="button"
                className={`aconst-zoom-btn${showLabels ? ' is-active' : ''}`}
                onClick={() => setShowLabels((v) => !v)}
              >
                标签
              </button>
              <button
                type="button"
                className={`aconst-zoom-btn${controlsHidden ? ' is-active' : ''}`}
                onClick={() => setControlsHidden((v) => !v)}
              >
                {controlsHidden ? '显示控件' : '隐藏控件'}
              </button>
              <button
                type="button"
                className="aconst-zoom-btn"
                aria-label="缩小"
                onClick={() => zoomBy(1 / 1.2)}
              >
                −
              </button>
              <span className="aconst-zoom-readout">{zoomPct}%</span>
              <button
                type="button"
                className="aconst-zoom-btn"
                aria-label="放大"
                onClick={() => zoomBy(1.2)}
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Right Docked Resizable Agent Sidebar */}
        {aiPanelOpen && snapshot && (
          <>
            <div
              className="aconst-sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整 AI 架构解读侧边栏宽度"
              onPointerDown={handleSidebarResizeStart}
            />
            <aside
              className="aconst-ai-sidebar"
              style={{ width: `${aiSidebarWidth}px` }}
              aria-label="AI 架构解读侧边栏"
            >
              <ArchitectureAiExplainPanel
                root={root}
                snapshot={snapshot}
                selectedNode={selectedNode}
                adjacency={adjacency}
                runtimeMap={runtimeMap}
                autoTriggerNonce={aiTriggerNonce}
                onLocateNode={(idx) => flyToNode(idx, 1.15)}
                onOpenFile={
                  onOpenFile
                    ? (relPath, line) => onOpenFile(relPath, line ?? null)
                    : undefined
                }
                onClose={() => setAiPanelOpen(false)}
              />
            </aside>
          </>
        )}
      </div>
    </div>
  );
}
