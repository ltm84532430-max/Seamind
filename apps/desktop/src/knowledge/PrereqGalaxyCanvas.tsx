import {
  useLayoutEffect,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  canNodeExpandPrerequisite,
  collectPrereqLineage,
  computePrereqNodeDepths,
  getPrereqNodeVisualRadius,
} from './prerequisite-galaxy-store';
import {
  PREREQ_EDGE_LABEL,
  PREREQ_NODE_META,
  type PrereqEdgeRelation,
  type PrereqGalaxyDoc,
  type PrereqGalaxyEdge,
  type PrereqGalaxyNode,
  type PrereqNodeKind,
} from './prerequisite-galaxy-types';
import { GalaxyToolbar, GalaxyIcon } from './PrereqGalaxyTools';
import {
  paintGalaxyMarks,
  type GalaxyMark,
  type LabelTarget,
} from './prereq-canvas-marks';
import {
  GraphInstanceBatch,
  parseCssColorToRgba,
  SpatialHash2D,
  WebGL2GraphRenderer,
} from '../performance/gpu/webgl2-graph-engine';
export interface PrereqGalaxyCanvasProps {
  galaxy: PrereqGalaxyDoc;
  selectedNodeId: string | null;
  focusNodeNonce?: { nodeId: string; nonce: number } | null;
  onSelectNode: (nodeId: string | null) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onExpandChild: (
    parentId: string,
    kind: Exclude<PrereqNodeKind, 'root'>,
  ) => void;
  onAddUpperTheory: (supportNodeId: string) => void;
  onAddFreeNode: (
    kind: Exclude<PrereqNodeKind, 'root'>,
    x: number,
    y: number,
  ) => void;
  onConnectEdge: (
    sourceId: string,
    targetId: string,
    relation: PrereqEdgeRelation,
  ) => void;
  onLinkSupportUpper: (supportNodeId: string, upperNodeId: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onAutoLayout: () => void;
}

interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

function edgeCurveControlPoint(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  relation: PrereqEdgeRelation,
): { cpx: number; cpy: number } {
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy) || 1;
  // Subtle outward astronomical curvature (gentle enough for readability, crisp enough to avoid straight-line overlap)
  const curvature =
    relation === 'prerequisite'
      ? 0.1
      : relation === 'application'
        ? -0.09
        : 0.06;
  const offset = Math.min(34, dist * curvature);
  return {
    cpx: mx - (dy / dist) * offset,
    cpy: my + (dx / dist) * offset,
  };
}

function distToQuadCurveSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  cpx: number,
  cpy: number,
  bx: number,
  by: number,
): number {
  let minSq = Infinity;
  let prevX = ax;
  let prevY = ay;
  const steps = 12;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const inv = 1 - t;
    const x = inv * inv * ax + 2 * inv * t * cpx + t * t * bx;
    const y = inv * inv * ay + 2 * inv * t * cpy + t * t * by;
    const d = distToSegmentSq(px, py, prevX, prevY, x, y);
    if (d < minSq) minSq = d;
    prevX = x;
    prevY = y;
  }
  return minSq;
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function stripSummaryExcerpt(md: string): string {
  const clean = md
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    .replace(/\$([^$\n]+)\$/g, ' $1 ')
    .replace(/[#>*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 92 ? `${clean.slice(0, 92)}…` : clean;
}

export function PrereqGalaxyCanvas({
  galaxy,
  selectedNodeId,
  focusNodeNonce,
  onSelectNode,
  onMoveNode,
  onExpandChild,
  onAddUpperTheory,
  onAddFreeNode,
  onConnectEdge,
  onLinkSupportUpper,
  onRemoveEdge,
  onDeleteNode,
  onAutoLayout,
}: PrereqGalaxyCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRendererRef = useRef<WebGL2GraphRenderer | null>(null);
  const gpuBatchRef = useRef<GraphInstanceBatch>(new GraphInstanceBatch());
  const [renderBackend, setRenderBackend] = useState<'webgl2' | 'canvas2d'>(
    'canvas2d',
  );
  const boundsRef = useRef({ w: 800, h: 600 });
  const viewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [viewportTick, setViewportTick] = useState(0);
  const [zoomPct, setZoomPct] = useState(100);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<
    Exclude<PrereqNodeKind, 'root'> | 'all'
  >('all');
  const [guides, setGuides] = useState(true);
  const labelTargets = useRef<LabelTarget[]>([]);
  const fitRequested = useRef(false);
  const autoFit = useRef(true);
  const lastFocus = useRef<typeof focusNodeNonce>(null);
  const [linkingFrom, setLinkingFrom] = useState<{
    sourceId: string;
    mode: 'prerequisite' | 'support';
  } | null>(null);
  const [pointerWorld, setPointerWorld] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [liveDragPos, setLiveDragPos] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    node: PrereqGalaxyNode;
    x: number;
    y: number;
  } | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    kind: 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    baseX: number;
    baseY: number;
    moved: boolean;
  } | null>(null);

  const lastGalaxyIdRef = useRef<string>('');

  const nodeMap = useMemo(() => {
    const map = new Map<string, PrereqGalaxyNode>();
    for (const node of galaxy.nodes) {
      if (liveDragPos && liveDragPos.nodeId === node.id) {
        map.set(node.id, { ...node, x: liveDragPos.x, y: liveDragPos.y });
      } else {
        map.set(node.id, node);
      }
    }
    return map;
  }, [galaxy.nodes, liveDragPos]);

  const nodeDepths = useMemo(() => computePrereqNodeDepths(galaxy), [galaxy]);

  const getRadius = useCallback(
    (node: Pick<PrereqGalaxyNode, 'id' | 'kind'>): number =>
      getPrereqNodeVisualRadius(node.kind, nodeDepths.get(node.id) ?? 1),
    [nodeDepths],
  );

  const { counts, docCount, isolated } = useMemo(() => {
    const counts = {
      all: galaxy.nodes.length,
      theory: 0,
      foundation: 0,
      application: 0,
    };
    const docs = new Set<string>();
    const linked = new Set<string>();
    for (const edge of galaxy.edges) {
      linked.add(edge.sourceId);
      linked.add(edge.targetId);
    }
    const isolated: PrereqGalaxyNode[] = [];
    for (const n of galaxy.nodes) {
      if (n.kind !== 'root') {
        counts[n.kind]++;
        if (!linked.has(n.id)) isolated.push(n);
      }
      for (const path of n.boundDocPaths) docs.add(path);
    }
    return { counts, docCount: docs.size, isolated };
  }, [galaxy.nodes, galaxy.edges]);

  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const lineage = useMemo(
    () => (activeFocusId ? collectPrereqLineage(galaxy, activeFocusId) : null),
    [galaxy, activeFocusId],
  );

  const fitView = useCallback(() => {
    autoFit.current = true;
    const { w, h } = boundsRef.current;
    if (w <= 0 || h <= 0 || galaxy.nodes.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of galaxy.nodes) {
      const r = getRadius(n) + 46;
      minX = Math.min(minX, n.x - r);
      maxX = Math.max(maxX, n.x + r);
      minY = Math.min(minY, n.y - r);
      maxY = Math.max(maxY, n.y + r);
    }
    const spanX = Math.max(240, maxX - minX);
    const spanY = Math.max(200, maxY - minY);
    const zoom = Math.max(
      0.18,
      Math.min(1.55, (w - 48) / spanX, (h - 52) / spanY),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    viewportRef.current = { x: -cx * zoom, y: -cy * zoom, zoom };
    setZoomPct(Math.round(zoom * 100));
    setViewportTick((t) => t + 1);
  }, [galaxy.nodes, getRadius]);

  const centerNode = useCallback((target: PrereqGalaxyNode) => {
    autoFit.current = false;
    const zoom = Math.max(0.92, Math.min(1.5, viewportRef.current.zoom));
    viewportRef.current = { x: -target.x * zoom, y: -target.y * zoom, zoom };
    setZoomPct(Math.round(zoom * 100));
    setViewportTick((t) => t + 1);
    setHoveredNodeId(null);
    setSelectedEdgeId(null);
    setLinkingFrom(null);
    setKindFilter('all');
  }, []);

  useLayoutEffect(() => {
    const switched = lastGalaxyIdRef.current !== galaxy.id;
    if (switched) {
      lastGalaxyIdRef.current = galaxy.id;
      setLinkingFrom(null);
      setSelectedEdgeId(null);
      setHoveredNodeId(null);
      setContextMenu(null);
      setKindFilter('all');
    }
    // A navigation request is consumed once, even when editing or moving its node.
    if (focusNodeNonce !== lastFocus.current) {
      lastFocus.current = focusNodeNonce;
      const target = galaxy.nodes.find((n) => n.id === focusNodeNonce?.nodeId);
      if (target) {
        centerNode(target);
        return;
      }
    }
    if (switched || fitRequested.current) {
      fitRequested.current = false;
      const host = hostRef.current;
      if (host?.clientWidth && host.clientHeight)
        boundsRef.current = { w: host.clientWidth, h: host.clientHeight };
      fitView();
    }
  }, [galaxy.id, galaxy.nodes, fitView, centerNode, focusNodeNonce]);

  // Escape cancels linking or context menu
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLinkingFrom(null);
        setContextMenu(null);
        setPointerWorld(null);
        setSelectedEdgeId(null);
      }
    };
    const onDown = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, []);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const sx = rect ? clientX - rect.left : 0;
    const sy = rect ? clientY - rect.top : 0;
    const { w, h } = boundsRef.current;
    const { x, y, zoom } = viewportRef.current;
    return {
      wx: (sx - w / 2 - x) / zoom,
      wy: (sy - h / 2 - y) / zoom,
      sx,
      sy,
    };
  }, []);

  const worldToScreen = useCallback((wx: number, wy: number) => {
    const { w, h } = boundsRef.current;
    const { x, y, zoom } = viewportRef.current;
    return {
      sx: wx * zoom + w / 2 + x,
      sy: wy * zoom + h / 2 + y,
    };
  }, []);

  const nodeSpatialIndex = useMemo(() => {
    const index = new SpatialHash2D<{ node: PrereqGalaxyNode; order: number }>(
      72,
    );
    for (let i = 0; i < galaxy.nodes.length; i += 1) {
      const raw = galaxy.nodes[i]!;
      const n = nodeMap.get(raw.id) ?? raw;
      index.insert(n.x, n.y, Math.max(8, getRadius(n)), { node: n, order: i });
    }
    return index;
  }, [galaxy.nodes, nodeMap, getRadius]);

  const hitTestNode = useCallback(
    (wx: number, wy: number): PrereqGalaxyNode | null => {
      const hitPad = 8 / viewportRef.current.zoom;
      const candidates = nodeSpatialIndex.queryPointAll(wx, wy, hitPad);
      if (candidates.length > 0) {
        let top = candidates[0]!;
        for (let i = 1; i < candidates.length; i += 1) {
          if (candidates[i]!.order > top.order) top = candidates[i]!;
        }
        return top.node;
      }
      const { sx, sy } = worldToScreen(wx, wy);
      const label = labelTargets.current.find(
        (b) => sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h,
      );
      return label ? (nodeMap.get(label.id) ?? null) : null;
    },
    [nodeSpatialIndex, nodeMap, worldToScreen],
  );

  const hitTestEdge = useCallback(
    (wx: number, wy: number): PrereqGalaxyEdge | null => {
      const threshSq = (10 / viewportRef.current.zoom) ** 2;
      let best: PrereqGalaxyEdge | null = null;
      let bestDist = threshSq;
      for (const edge of galaxy.edges) {
        const a = nodeMap.get(edge.sourceId);
        const b = nodeMap.get(edge.targetId);
        if (!a || !b) continue;
        const { cpx, cpy } = edgeCurveControlPoint(
          a.x,
          a.y,
          b.x,
          b.y,
          edge.relation,
        );
        const d = distToQuadCurveSq(wx, wy, a.x, a.y, cpx, cpy, b.x, b.y);
        if (d < bestDist) {
          bestDist = d;
          best = edge;
        }
      }
      return best;
    },
    [galaxy.edges, nodeMap],
  );

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w, h } = boundsRef.current;
    const dpr = window.devicePixelRatio || 1;
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const styles = getComputedStyle(host);
    const accent =
      styles.getPropertyValue('--ui-accent-solid').trim() || '#3b82f6';
    const ink = styles.getPropertyValue('--ui-ink-primary').trim() || '#1f2937';
    const muted = styles.getPropertyValue('--ui-ink-muted').trim() || '#64748b';
    const cardBg =
      styles.getPropertyValue('--ui-surface-card').trim() || '#ffffff';
    const canvasBg =
      styles.getPropertyValue('--ui-prose-bg').trim() ||
      styles.getPropertyValue('--ui-surface-canvas').trim() ||
      cardBg;

    const colors = {
      root: accent,
      theory: PREREQ_NODE_META.theory.color,
      foundation: PREREQ_NODE_META.foundation.color,
      application: PREREQ_NODE_META.application.color,
    };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { x, y, zoom } = viewportRef.current;
    const px = 1 / zoom;
    const rootNode = nodeMap.get(galaxy.rootNodeId);
    const renderer = glRendererRef.current;
    let renderedOnGpu = false;

    const marks: GalaxyMark[] = [];
    for (const node of nodeMap.values()) {
      const sx = w / 2 + x + node.x * zoom,
        sy = h / 2 + y + node.y * zoom;
      const r = getRadius(node) * zoom;
      if (sx < -r - 8 || sy < -r - 8 || sx > w + r + 8 || sy > h + r + 8)
        continue;
      const focused =
        node.id === selectedNodeId ||
        node.id === hoveredNodeId ||
        node.id === linkingFrom?.sourceId;
      const related = !!(
        lineage?.prerequisiteNodeIds.has(node.id) ||
        lineage?.dependentNodeIds.has(node.id)
      );
      const filtered =
        kindFilter !== 'all' &&
        node.kind !== 'root' &&
        node.kind !== kindFilter;
      marks.push({
        node,
        x: sx,
        y: sy,
        r,
        focused,
        related,
        color: colors[node.kind],
        muted:
          !focused &&
          (filtered || !!(activeFocusId && !related && !linkingFrom)),
      });
    }

    if (renderer?.isAvailable()) {
      const batch = gpuBatchRef.current;
      batch.reset();

      // GPU instanced curved Bézier edges + engineering arrowheads
      for (const edge of galaxy.edges) {
        const a = nodeMap.get(edge.sourceId);
        const b = nodeMap.get(edge.targetId);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1) continue;

        const isSelectedEdge = selectedEdgeId === edge.id;
        const isInLineage = lineage?.highlightedEdgeIds.has(edge.id) ?? false;
        const isDimmed =
          !isSelectedEdge &&
          !isInLineage &&
          ((!!activeFocusId && !linkingFrom) ||
            (kindFilter !== 'all' &&
              a.kind !== kindFilter &&
              b.kind !== kindFilter));

        const edgeColor =
          edge.relation === 'prerequisite'
            ? b.kind === 'foundation'
              ? colors.foundation
              : colors.theory
            : edge.relation === 'application'
              ? colors.application
              : muted;

        const { cpx, cpy } = edgeCurveControlPoint(
          a.x,
          a.y,
          b.x,
          b.y,
          edge.relation,
        );

        const ra = getRadius(a);
        const rb = getRadius(b);
        const sdx = cpx - a.x;
        const sdy = cpy - a.y;
        const sLen = Math.hypot(sdx, sdy) || 1;
        const startX = a.x + (sdx / sLen) * (ra + 4);
        const startY = a.y + (sdy / sLen) * (ra + 4);

        const edx = b.x - cpx;
        const edy = b.y - cpy;
        const eLen = Math.hypot(edx, edy) || 1;
        const tux = edx / eLen;
        const tuy = edy / eLen;
        const endX = b.x - tux * (rb + 5);
        const endY = b.y - tuy * (rb + 5);

        const alpha = isSelectedEdge
          ? 1
          : isInLineage
            ? 0.92
            : isDimmed
              ? 0.14
              : 0.76;
        const rgba = parseCssColorToRgba(
          isSelectedEdge ? accent : edgeColor,
          alpha,
        );
        const lineW = (isSelectedEdge ? 1.75 : isInLineage ? 1.8 : 1.3) * px;

        batch.pushCurvedEdge(
          startX,
          startY,
          cpx,
          cpy,
          endX,
          endY,
          lineW,
          rgba,
          edge.relation === 'prerequisite' ? 7 * px : 0,
        );

        const arrowLen = (isInLineage || isSelectedEdge ? 8 : 6.8) * px;
        const arrowW = arrowLen * 0.42;
        batch.pushArrow(endX, endY, tux, tuy, arrowLen, arrowW, rgba);
      }

      // Interactive linking rubber-band preview
      if (linkingFrom && pointerWorld) {
        const src = nodeMap.get(linkingFrom.sourceId);
        if (src) {
          const isSupport = linkingFrom.mode === 'support';
          const lineRgba = parseCssColorToRgba(
            isSupport ? colors.foundation : colors.theory,
            1,
          );
          batch.pushStraightEdge(
            src.x,
            src.y,
            pointerWorld.x,
            pointerWorld.y,
            1.25 * px,
            lineRgba,
            7 * px,
          );
          const pdx = pointerWorld.x - src.x;
          const pdy = pointerWorld.y - src.y;
          const pLen = Math.hypot(pdx, pdy);
          if (pLen > 18) {
            const ux = pdx / pLen;
            const uy = pdy / pLen;
            const midX = (src.x + pointerWorld.x) * 0.5;
            const midY = (src.y + pointerWorld.y) * 0.5;
            const dirX = isSupport ? -ux : ux;
            const dirY = isSupport ? -uy : uy;
            const aLen = 6.5 * px;
            batch.pushArrow(
              midX + dirX * aLen * 0.5,
              midY + dirY * aLen * 0.5,
              dirX,
              dirY,
              aLen,
              3 * px,
              lineRgba,
            );
          }
        }
      }

      // Delicate GPU node aura glow under focused & root badges
      for (const m of marks) {
        if (!m.focused && m.node.kind !== 'root') continue;
        batch.pushNode(
          m.node.x,
          m.node.y,
          getRadius(m.node) * (m.focused ? 2.15 : 1.85),
          'glow',
          parseCssColorToRgba(m.color, m.focused ? 0.16 : 0.09),
        );
      }

      const step = Math.max(20, Math.min(36, Math.round(24 * zoom)));
      renderedOnGpu = renderer.render(
        { width: w, height: h, dpr, offsetX: x, offsetY: y, zoom },
        batch,
        {
          showGrid: guides,
          gridStepPx: step,
          gridColor: parseCssColorToRgba(muted, 0.18),
          showOrbits: Boolean(guides && rootNode),
          orbitCenterX: rootNode?.x ?? 0,
          orbitCenterY: rootNode?.y ?? 0,
          orbitRadii: [175, 320, 465],
          orbitAlphas: [0.18, 0.135, 0.09],
          orbitColor: parseCssColorToRgba(muted, 1),
        },
      );
    }

    if (!renderedOnGpu) {
      if (guides) {
        const step = Math.max(20, Math.min(36, Math.round(24 * zoom)));
        ctx.save();
        ctx.fillStyle = muted;
        ctx.globalAlpha = 0.18;
        ctx.beginPath();
        for (let gx = (w / 2 + x) % step; gx < w; gx += step)
          for (let gy = (h / 2 + y) % step; gy < h; gy += step)
            ctx.rect(Math.round(gx), Math.round(gy), 1.25, 1.25);
        ctx.fill();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(w / 2 + x, h / 2 + y);
      ctx.scale(zoom, zoom);

      if (guides && rootNode) {
        ctx.save();
        ctx.lineWidth = px;
        ctx.strokeStyle = muted;
        ctx.setLineDash([3 * px, 6 * px]);
        for (let i = 0; i < 3; i++) {
          ctx.globalAlpha = 0.18 - i * 0.045;
          ctx.beginPath();
          ctx.arc(rootNode.x, rootNode.y, 175 + i * 145, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      // 2. Draw crisp 1px vector edges with precision technical arrowheads
      for (const edge of galaxy.edges) {
        const a = nodeMap.get(edge.sourceId);
        const b = nodeMap.get(edge.targetId);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1) continue;

        const isSelectedEdge = selectedEdgeId === edge.id;
        const isInLineage = lineage?.highlightedEdgeIds.has(edge.id) ?? false;
        const isDimmed =
          !isSelectedEdge &&
          !isInLineage &&
          ((!!activeFocusId && !linkingFrom) ||
            (kindFilter !== 'all' &&
              a.kind !== kindFilter &&
              b.kind !== kindFilter));

        const edgeColor =
          edge.relation === 'prerequisite'
            ? b.kind === 'foundation'
              ? colors.foundation
              : colors.theory
            : edge.relation === 'application'
              ? colors.application
              : muted;

        const { cpx, cpy } = edgeCurveControlPoint(
          a.x,
          a.y,
          b.x,
          b.y,
          edge.relation,
        );

        const ra = getRadius(a);
        const rb = getRadius(b);
        const sdx = cpx - a.x;
        const sdy = cpy - a.y;
        const sLen = Math.hypot(sdx, sdy) || 1;
        const startX = a.x + (sdx / sLen) * (ra + 4);
        const startY = a.y + (sdy / sLen) * (ra + 4);

        const edx = b.x - cpx;
        const edy = b.y - cpy;
        const eLen = Math.hypot(edx, edy) || 1;
        const tux = edx / eLen;
        const tuy = edy / eLen;
        const endX = b.x - tux * (rb + 5);
        const endY = b.y - tuy * (rb + 5);

        ctx.save();
        ctx.globalAlpha = isSelectedEdge
          ? 1
          : isInLineage
            ? 0.92
            : isDimmed
              ? 0.14
              : 0.76;
        ctx.strokeStyle = isSelectedEdge ? accent : edgeColor;
        ctx.fillStyle = isSelectedEdge ? accent : edgeColor;
        ctx.lineWidth = (isSelectedEdge ? 1.75 : isInLineage ? 1.8 : 1.3) * px;
        ctx.lineCap = 'butt';
        if (edge.relation === 'prerequisite') {
          ctx.setLineDash([4 * px, 3 * px]);
        } else {
          ctx.setLineDash([]);
        }

        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(cpx, cpy, endX, endY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Razor-sharp 1px engineering arrowhead
        const arrowLen = (isInLineage || isSelectedEdge ? 8 : 6.8) * px;
        const arrowW = arrowLen * 0.42;
        ctx.beginPath();
        ctx.moveTo(endX, endY);
        ctx.lineTo(
          endX - tux * arrowLen - tuy * arrowW,
          endY - tuy * arrowLen + tux * arrowW,
        );
        ctx.lineTo(
          endX - tux * arrowLen + tuy * arrowW,
          endY - tuy * arrowLen - tux * arrowW,
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 3. Interactive linking rubber-band preview
      if (linkingFrom && pointerWorld) {
        const src = nodeMap.get(linkingFrom.sourceId);
        if (src) {
          const isSupport = linkingFrom.mode === 'support';
          const lineColor = isSupport ? colors.foundation : colors.theory;
          ctx.save();
          ctx.strokeStyle = lineColor;
          ctx.fillStyle = lineColor;
          ctx.lineWidth = 1.25 * px;
          ctx.setLineDash([4 * px, 3 * px]);
          ctx.beginPath();
          ctx.moveTo(src.x, src.y);
          ctx.lineTo(pointerWorld.x, pointerWorld.y);
          ctx.stroke();
          ctx.setLineDash([]);

          const pdx = pointerWorld.x - src.x;
          const pdy = pointerWorld.y - src.y;
          const pLen = Math.hypot(pdx, pdy);
          if (pLen > 18) {
            const ux = pdx / pLen;
            const uy = pdy / pLen;
            const midX = (src.x + pointerWorld.x) * 0.5;
            const midY = (src.y + pointerWorld.y) * 0.5;
            const dirX = isSupport ? -ux : ux;
            const dirY = isSupport ? -uy : uy;
            const aLen = 6.5 * px;
            const aW = 3 * px;
            ctx.beginPath();
            ctx.moveTo(midX + dirX * aLen * 0.5, midY + dirY * aLen * 0.5);
            ctx.lineTo(
              midX - dirX * aLen * 0.5 - dirY * aW,
              midY - dirY * aLen * 0.5 + dirX * aW,
            );
            ctx.lineTo(
              midX - dirX * aLen * 0.5 + dirY * aW,
              midY - dirY * aLen * 0.5 - dirX * aW,
            );
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }
      }

      ctx.restore();
    }

    labelTargets.current = paintGalaxyMarks(ctx, marks, w, h, {
      paper: canvasBg,
      ink,
      muted,
      onAccent:
        styles.getPropertyValue('--ui-accent-solid-on').trim() || '#fff',
      font: styles.fontFamily || 'system-ui,sans-serif',
    });
  }, [
    galaxy,
    nodeMap,
    guides,
    getRadius,
    selectedNodeId,
    hoveredNodeId,
    selectedEdgeId,
    activeFocusId,
    lineage,
    kindFilter,
    linkingFrom,
    pointerWorld,
  ]);

  // Subscribe once. Pan, hover and pointer events share a single draw per frame.
  const drawRef = useRef(paint);
  const resizeView = useRef({ fitView, selectedNodeId, nodeMap, getRadius });
  useLayoutEffect(() => {
    resizeView.current = { fitView, selectedNodeId, nodeMap, getRadius };
  }, [fitView, selectedNodeId, nodeMap, getRadius]);
  const frameRef = useRef<number | null>(null);
  const schedulePaint = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      drawRef.current();
    });
  }, []);
  useLayoutEffect(() => {
    drawRef.current = paint;
    schedulePaint();
  }, [paint, viewportTick, schedulePaint]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const glEl = glCanvasRef.current;
    const renderer = glEl ? WebGL2GraphRenderer.tryCreate(glEl) : null;
    glRendererRef.current = renderer;
    setRenderBackend(renderer ? 'webgl2' : 'canvas2d');

    const resize = () => {
      const w = host.clientWidth,
        h = host.clientHeight;
      if (!w || !h || (w === boundsRef.current.w && h === boundsRef.current.h))
        return;
      boundsRef.current = { w, h };
      const view = resizeView.current;
      if (autoFit.current) {
        view.fitView();
        return;
      }
      // Keep a custom zoom when opening the inspector. Pan only as far as
      // necessary to keep the chosen node inside the resized canvas.
      const selected =
        view.selectedNodeId && view.nodeMap.get(view.selectedNodeId);
      if (selected && !dragRef.current) {
        const vp = viewportRef.current;
        const radius = view.getRadius(selected) * vp.zoom;
        const shift = (offset: number, limit: number) =>
          Math.max(-limit, Math.min(limit, offset)) - offset;
        vp.x += shift(
          selected.x * vp.zoom + vp.x,
          Math.max(0, w / 2 - radius - 10),
        );
        vp.y += shift(
          selected.y * vp.zoom + vp.y,
          Math.max(0, h / 2 - radius - 10),
        );
      }
      setViewportTick((t) => t + 1);
      schedulePaint();
    };
    resize();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(host);
    const themes = new MutationObserver(schedulePaint);
    for (let el: HTMLElement | null = host; el; el = el.parentElement)
      themes.observe(el, {
        attributes: true,
        attributeFilter: ['data-theme', 'style', 'class'],
      });
    return () => {
      renderer?.dispose();
      glRendererRef.current = null;
      observer?.disconnect();
      themes.disconnect();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [schedulePaint]);

  const zoomAt = useCallback(
    (factor: number, screenX?: number, screenY?: number) => {
      const { w, h } = boundsRef.current;
      const vp = viewportRef.current;
      autoFit.current = false;
      const nextZoom = Math.max(0.18, Math.min(2.6, vp.zoom * factor));
      const sx = screenX ?? w / 2;
      const sy = screenY ?? h / 2;
      const wx = (sx - w / 2 - vp.x) / vp.zoom;
      const wy = (sy - h / 2 - vp.y) / vp.zoom;
      viewportRef.current = {
        x: sx - w / 2 - wx * nextZoom,
        y: sy - h / 2 - wy * nextZoom,
        zoom: nextZoom,
      };
      setZoomPct(Math.round(nextZoom * 100));
      setViewportTick((t) => t + 1);
    },
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY || dragRef.current) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
      const delta = Math.max(-160, Math.min(160, e.deltaY * unit));
      zoomAt(
        Math.exp(-delta * 0.00125),
        e.clientX - rect.left,
        e.clientY - rect.top,
      );
      setHoveredNodeId(null);
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || dragRef.current) return;
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(wx, wy);

    // If currently in linking mode, clicking a node completes the DAG edge.
    // In `support` mode, stay armed across clicks so one foundation node can
    // quickly reverse-link upward to multiple upper theory/application nodes.
    if (linkingFrom) {
      if (hit && hit.id !== linkingFrom.sourceId) {
        if (linkingFrom.mode === 'support') {
          onLinkSupportUpper(linkingFrom.sourceId, hit.id);
          return;
        }
        onConnectEdge(linkingFrom.sourceId, hit.id, 'prerequisite');
      }
      setLinkingFrom(null);
      setPointerWorld(null);
      return;
    }

    if (hit) {
      dragRef.current = {
        pointerId: e.pointerId,
        kind: 'node',
        nodeId: hit.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        baseX: hit.x,
        baseY: hit.y,
        moved: false,
      };
    } else {
      dragRef.current = {
        pointerId: e.pointerId,
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        baseX: viewportRef.current.x,
        baseY: viewportRef.current.y,
        moved: false,
      };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    if (linkingFrom) {
      setPointerWorld({ x: wx, y: wy });
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      const hit = hitTestNode(wx, wy);
      setHoveredNodeId((prev) =>
        prev === (hit?.id ?? null) ? prev : (hit?.id ?? null),
      );
      return;
    }

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    if (drag.kind === 'node' && drag.nodeId) {
      const nextX = drag.baseX + dx / viewportRef.current.zoom;
      const nextY = drag.baseY + dy / viewportRef.current.zoom;
      setLiveDragPos({ nodeId: drag.nodeId, x: nextX, y: nextY });
    } else if (drag.kind === 'pan') {
      autoFit.current = false;
      viewportRef.current = {
        ...viewportRef.current,
        x: drag.baseX + dx,
        y: drag.baseY + dy,
      };
      setViewportTick((t) => t + 1);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (drag.kind === 'node' && drag.nodeId) {
      if (drag.moved) {
        autoFit.current = false;
        const { zoom } = viewportRef.current;
        onMoveNode(
          drag.nodeId,
          drag.baseX + (e.clientX - drag.startClientX) / zoom,
          drag.baseY + (e.clientY - drag.startClientY) / zoom,
        );
      } else if (!drag.moved) {
        onSelectNode(drag.nodeId);
        setSelectedEdgeId(null);
      }
      setLiveDragPos(null);
      return;
    }

    if (!drag.moved) {
      const { wx, wy } = screenToWorld(e.clientX, e.clientY);
      const hitEdge = hitTestEdge(wx, wy);
      if (hitEdge) {
        setSelectedEdgeId(hitEdge.id);
        onSelectNode(null);
      } else {
        setSelectedEdgeId(null);
        onSelectNode(null);
      }
    }
  };

  const selectedNode = selectedNodeId
    ? (nodeMap.get(selectedNodeId) ?? null)
    : null;

  const hoveredNode = hoveredNodeId
    ? (nodeMap.get(hoveredNodeId) ?? null)
    : null;
  const hoveredScreen = hoveredNode
    ? worldToScreen(hoveredNode.x, hoveredNode.y)
    : null;
  const selectedEdge = selectedEdgeId
    ? (galaxy.edges.find((e) => e.id === selectedEdgeId) ?? null)
    : null;

  const source = selectedNode ?? nodeMap.get(galaxy.rootNodeId);
  const stopLink = () => {
    setLinkingFrom(null);
    setPointerWorld(null);
  };
  return (
    <div className="pg-graph">
      {source && (
        <GalaxyToolbar
          key={galaxy.id}
          title={galaxy.title}
          counts={counts}
          filter={kindFilter}
          choose={setKindFilter}
          source={source}
          linking={!!linkingFrom}
          link={(mode) => {
            if (linkingFrom) {
              stopLink();
              return;
            }
            setSelectedEdgeId(null);
            setPointerWorld(null);
            setKindFilter('all');
            setLinkingFrom({ sourceId: source.id, mode });
          }}
          add={(kind) => {
            stopLink();
            setKindFilter('all');
            if (source.kind === 'foundation' && kind === 'theory')
              onAddUpperTheory(source.id);
            else onExpandChild(source.id, kind);
          }}
          arrange={() => {
            stopLink();
            fitRequested.current = true;
            onAutoLayout();
          }}
        />
      )}
      <div
        className="pg-canvas-host"
        ref={hostRef}
        data-render-backend={renderBackend}
      >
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
          }}
        />
        <canvas
          ref={canvasRef}
          style={{ position: 'relative', zIndex: 1 }}
          className={`pg-canvas${linkingFrom ? ' is-linking' : hoveredNodeId ? ' is-hovered' : ''}`}
          aria-label={`知识前置星系画布：${galaxy.title}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragRef.current = null;
            setLiveDragPos(null);
            setHoveredNodeId(null);
          }}
          onPointerLeave={() => {
            if (!dragRef.current) setHoveredNodeId(null);
            setPointerWorld(null);
          }}
          onDoubleClick={(e) => {
            const { wx, wy } = screenToWorld(e.clientX, e.clientY);
            const hit = hitTestNode(wx, wy);
            if (!linkingFrom && !hit && !hitTestEdge(wx, wy)) {
              onAddFreeNode('theory', wx, wy);
            }
          }}
          onContextMenu={(e) => {
            const { wx, wy } = screenToWorld(e.clientX, e.clientY);
            const hit = hitTestNode(wx, wy);
            if (!hit) return;
            e.preventDefault();
            stopLink();
            setHoveredNodeId(null);
            setSelectedEdgeId(null);
            setContextMenu({ node: hit, x: e.clientX, y: e.clientY });
          }}
        />

        {linkingFrom && (
          <div className="pg-linking-banner" role="status">
            <GalaxyIcon name="link" />
            <span>
              {linkingFrom.mode === 'support'
                ? '依次选择需要此支撑的上层节点'
                : '点击一个节点，设为「' +
                  (nodeMap.get(linkingFrom.sourceId)?.title ?? '当前节点') +
                  '」的前置'}
            </span>
            <button type="button" className="pg-ghost-btn" onClick={stopLink}>
              结束 · Esc
            </button>
          </div>
        )}
        {/* Selected Edge Quick Action Pill */}
        {selectedEdge && (
          <div className="pg-edge-pill">
            <span>
              {nodeMap.get(selectedEdge.sourceId)?.title ?? '?'} →{' '}
              {nodeMap.get(selectedEdge.targetId)?.title ?? '?'} ·{' '}
              {PREREQ_EDGE_LABEL[selectedEdge.relation]}
            </span>
            <button
              type="button"
              className="pg-ghost-btn is-danger"
              onClick={() => {
                onRemoveEdge(selectedEdge.id);
                setSelectedEdgeId(null);
              }}
            >
              断开连线
            </button>
            <button
              type="button"
              className="pg-ghost-btn"
              aria-label="取消选中连线"
              onClick={() => setSelectedEdgeId(null)}
            >
              <GalaxyIcon name="close" />
            </button>
          </div>
        )}

        {/* Hover Tooltip */}
        {!contextMenu &&
          hoveredNode &&
          hoveredScreen &&
          !liveDragPos &&
          !linkingFrom &&
          hoveredNode.id !== selectedNodeId && (
            <div
              className="pg-tooltip"
              style={{
                left: Math.min(
                  Math.max(
                    8,
                    hoveredScreen.sx +
                      12 +
                      getRadius(hoveredNode) * viewportRef.current.zoom,
                  ),
                  Math.max(12, boundsRef.current.w - 250),
                ),
                top: Math.min(
                  Math.max(8, hoveredScreen.sy + 16),
                  Math.max(12, boundsRef.current.h - 132),
                ),
              }}
            >
              <div className="pg-tooltip-head">
                <span className={`pg-kind-badge is-${hoveredNode.kind}`}>
                  {PREREQ_NODE_META[hoveredNode.kind].shortLabel}
                </span>
                <strong>{hoveredNode.title}</strong>
              </div>
              <span className="pg-tooltip-meta">
                {hoveredNode.kind === 'root'
                  ? '中心主题星 · L0'
                  : `第 ${nodeDepths.get(hoveredNode.id) ?? 1} 级 · ${
                      hoveredNode.kind === 'foundation'
                        ? '底层常识（可反向支撑上层理论）'
                        : PREREQ_NODE_META[hoveredNode.kind].label
                    }`}
                {hoveredNode.boundDocPaths.length > 0
                  ? ` · 已绑 ${hoveredNode.boundDocPaths.length} 篇文档`
                  : ' · 点击查看知识面板'}
              </span>
              {hoveredNode.summaryMarkdown.trim() && (
                <p className="pg-tooltip-excerpt">
                  {stripSummaryExcerpt(hoveredNode.summaryMarkdown)}
                </p>
              )}
            </div>
          )}

        {/* Right-Click Node Context Menu */}
        {contextMenu && (
          <div
            className="pg-sb-ctx-menu"
            style={{
              left: Math.max(
                6,
                Math.min(contextMenu.x, window.innerWidth - 182),
              ),
              top: Math.max(
                6,
                Math.min(contextMenu.y, window.innerHeight - 201),
              ),
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {canNodeExpandPrerequisite(contextMenu.node) ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onExpandChild(contextMenu.node.id, 'theory');
                    setContextMenu(null);
                  }}
                >
                  添加前置理论
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExpandChild(contextMenu.node.id, 'foundation');
                    setContextMenu(null);
                  }}
                >
                  添加底层常识
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectNode(contextMenu.node.id);
                    setKindFilter('all');
                    setLinkingFrom({
                      sourceId: contextMenu.node.id,
                      mode: 'prerequisite',
                    });
                    setContextMenu(null);
                  }}
                >
                  连接已有前置
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onAddUpperTheory(contextMenu.node.id);
                    setContextMenu(null);
                  }}
                >
                  新建上层理论
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectNode(contextMenu.node.id);
                    setKindFilter('all');
                    setLinkingFrom({
                      sourceId: contextMenu.node.id,
                      mode: 'support',
                    });
                    setContextMenu(null);
                  }}
                >
                  连接上层节点
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                onExpandChild(contextMenu.node.id, 'application');
                setContextMenu(null);
              }}
            >
              延伸应用
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectNode(contextMenu.node.id);
                setContextMenu(null);
              }}
            >
              查看节点详情
            </button>
            {contextMenu.node.kind !== 'root' && (
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  onDeleteNode(contextMenu.node.id);
                  setContextMenu(null);
                }}
              >
                删除节点
              </button>
            )}
          </div>
        )}
      </div>
      <footer className="pg-status">
        <div className="pg-totals">
          <span title="节点总数">
            <GalaxyIcon name="graph" size={14} />
            {counts.all} 节点
          </span>
          <span title="连线总数">
            <GalaxyIcon name="link" size={13} />
            {galaxy.edges.length} 连线
          </span>
          <span title="已绑定的不同文档">
            <GalaxyIcon name="doc" size={13} />
            {docCount} 文档
          </span>
          {!!isolated.length && (
            <button
              type="button"
              title="定位下一个未连接的节点"
              onClick={() => {
                const index = isolated.findIndex(
                  (n) => n.id === selectedNodeId,
                );
                const target = isolated[(index + 1) % isolated.length]!;
                centerNode(target);
                onSelectNode(target.id);
              }}
            >
              {isolated.length} 未连接
            </button>
          )}
        </div>
        <span className="pg-hint">双击空白新建 · 拖动平移 · 滚轮缩放</span>
        <div className="pg-view-tools" role="group" aria-label="星系视图">
          <button
            type="button"
            title="网格与轨道"
            aria-label="网格与轨道"
            aria-pressed={guides}
            onClick={() => setGuides((v) => !v)}
          >
            <GalaxyIcon name="orbit" />
          </button>
          <button
            type="button"
            aria-label="缩小"
            title="缩小"
            onClick={() => zoomAt(1 / 1.2)}
          >
            <GalaxyIcon name="minus" />
          </button>
          <button
            type="button"
            className="pg-zoom-readout"
            title="适配全部节点"
            onClick={fitView}
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            aria-label="放大"
            title="放大"
            onClick={() => zoomAt(1.2)}
          >
            <GalaxyIcon name="plus" />
          </button>
          <button
            type="button"
            aria-label="适配全部节点"
            title="适配全部节点"
            onClick={fitView}
          >
            <GalaxyIcon name="fit" />
          </button>
        </div>
      </footer>
    </div>
  );
}
