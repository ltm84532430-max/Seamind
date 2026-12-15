import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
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

function drawHexagon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
) {
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boundsRef = useRef({ w: 800, h: 600 });
  const viewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [viewportTick, setViewportTick] = useState(0);
  const [zoomPct, setZoomPct] = useState(100);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<PrereqNodeKind | 'all'>('all');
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

  const countsByKind = useMemo(() => {
    const counts = { theory: 0, foundation: 0, application: 0 };
    for (const n of galaxy.nodes) {
      if (n.kind === 'theory') counts.theory += 1;
      else if (n.kind === 'foundation') counts.foundation += 1;
      else if (n.kind === 'application') counts.application += 1;
    }
    return counts;
  }, [galaxy.nodes]);

  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const lineage = useMemo(
    () => (activeFocusId ? collectPrereqLineage(galaxy, activeFocusId) : null),
    [galaxy, activeFocusId],
  );

  const fitView = useCallback(() => {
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
      0.35,
      Math.min(1.35, Math.min((w - 110) / spanX, (h - 110) / spanY)),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    viewportRef.current = { x: -cx * zoom, y: -cy * zoom, zoom };
    setZoomPct(Math.round(zoom * 100));
    setViewportTick((t) => t + 1);
  }, [galaxy.nodes, getRadius]);

  // Fit whenever switching to a different galaxy
  useEffect(() => {
    if (lastGalaxyIdRef.current !== galaxy.id) {
      lastGalaxyIdRef.current = galaxy.id;
      setLinkingFrom(null);
      setSelectedEdgeId(null);
      setKindFilter('all');
      window.requestAnimationFrame(() => fitView());
    }
  }, [galaxy.id, fitView]);

  // Focus smoothly on a requested node (e.g. clicking a related node in drawer)
  useEffect(() => {
    if (!focusNodeNonce) return;
    const target = galaxy.nodes.find((n) => n.id === focusNodeNonce.nodeId);
    if (!target) return;
    const vp = viewportRef.current;
    const zoom = Math.max(0.85, Math.min(1.4, vp.zoom));
    viewportRef.current = { x: -target.x * zoom, y: -target.y * zoom, zoom };
    setZoomPct(Math.round(zoom * 100));
    setViewportTick((t) => t + 1);
  }, [focusNodeNonce, galaxy.nodes]);

  // Escape cancels linking or context menu
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLinkingFrom(null);
        setContextMenu(null);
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

  const hitTestNode = useCallback(
    (wx: number, wy: number): PrereqGalaxyNode | null => {
      const hitPad = 8 / viewportRef.current.zoom;
      for (let i = galaxy.nodes.length - 1; i >= 0; i -= 1) {
        const raw = galaxy.nodes[i]!;
        const n = nodeMap.get(raw.id) ?? raw;
        const r = Math.max(8, getRadius(n)) + hitPad;
        if ((wx - n.x) ** 2 + (wy - n.y) ** 2 <= r * r) {
          return n;
        }
      }
      return null;
    },
    [galaxy.nodes, nodeMap, getRadius],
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

  // ResizeObserver for crisp HiDPI canvas sizing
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
    const border =
      styles.getPropertyValue('--ui-border-default').trim() || '#cbd5e1';
    const cardBg =
      styles.getPropertyValue('--ui-surface-card').trim() || '#ffffff';
    const canvasBg =
      styles.getPropertyValue('--ui-prose-bg').trim() ||
      styles.getPropertyValue('--ui-surface-canvas').trim() ||
      cardBg;

    // Institutional calibrated matte-precision colors (zero neon / zero plastic)
    const KIND_STROKE: Record<Exclude<PrereqNodeKind, 'root'>, string> = {
      theory: '#4a88d8',
      foundation: '#19a278',
      application: '#d4902a',
    };
    const KIND_TINT: Record<Exclude<PrereqNodeKind, 'root'>, string> = {
      theory: 'rgba(74, 136, 216, 0.14)',
      foundation: 'rgba(25, 162, 120, 0.14)',
      application: 'rgba(212, 144, 42, 0.14)',
    };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { x, y, zoom } = viewportRef.current;
    const px = 1 / zoom;

    // 0. Strict pixel-aligned architectural micro-grid (1px hairlines & crosshairs)
    const gridStep = Math.max(28, Math.min(56, Math.round(36 * zoom)));
    const offsetX = (((w / 2 + x) % gridStep) + gridStep) % gridStep;
    const offsetY = (((h / 2 + y) % gridStep) + gridStep) % gridStep;
    ctx.save();
    ctx.fillStyle = border;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    let colIdx = 0;
    for (let gx = offsetX; gx < w; gx += gridStep) {
      const sx = Math.round(gx) + 0.5;
      let rowIdx = 0;
      for (let gy = offsetY; gy < h; gy += gridStep) {
        const sy = Math.round(gy) + 0.5;
        if (colIdx % 4 === 0 && rowIdx % 4 === 0) {
          ctx.globalAlpha = 0.22;
          ctx.beginPath();
          ctx.moveTo(sx - 2.5, sy);
          ctx.lineTo(sx + 2.5, sy);
          ctx.moveTo(sx, sy - 2.5);
          ctx.lineTo(sx, sy + 2.5);
          ctx.stroke();
        } else {
          ctx.globalAlpha = 0.14;
          ctx.fillRect(Math.round(gx), Math.round(gy), 1, 1);
        }
        rowIdx += 1;
      }
      colIdx += 1;
    }
    ctx.restore();

    ctx.save();
    ctx.translate(w / 2 + x, h / 2 + y);
    ctx.scale(zoom, zoom);

    // 1. Institutional polar coordinate reticle centered on root (zero fuzzy glow)
    const rootNode = nodeMap.get(galaxy.rootNodeId);
    if (rootNode) {
      const maxDepth = Math.max(
        2,
        ...galaxy.nodes.map((n) => nodeDepths.get(n.id) ?? 1),
      );
      const ringCount = Math.min(4, maxDepth);
      const outerR = 175 + (ringCount - 1) * 145;

      // Subtle hairline orthogonal reference axes through center origin
      ctx.save();
      ctx.strokeStyle = border;
      ctx.lineWidth = px;
      ctx.globalAlpha = 0.14;
      ctx.setLineDash([3 * px, 5 * px]);
      ctx.beginPath();
      ctx.moveTo(rootNode.x - outerR - 24, rootNode.y);
      ctx.lineTo(rootNode.x + outerR + 24, rootNode.y);
      ctx.moveTo(rootNode.x, rootNode.y - outerR - 24);
      ctx.lineTo(rootNode.x, rootNode.y + outerR + 24);
      ctx.stroke();
      ctx.restore();

      // Concentric 1px technical orbital rings with cardinal caliper ticks
      ctx.save();
      ctx.strokeStyle = border;
      ctx.fillStyle = muted;
      for (let lv = 1; lv <= ringCount; lv += 1) {
        const ringR = 175 + (lv - 1) * 145;
        ctx.globalAlpha = lv === 1 ? 0.34 : Math.max(0.14, 0.28 - lv * 0.04);
        ctx.lineWidth = px;
        ctx.setLineDash([3 * px, 5 * px]);
        ctx.beginPath();
        ctx.arc(rootNode.x, rootNode.y, ringR, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp 3px meridian ticks
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.36;
        const tLen = 3 * px;
        ctx.beginPath();
        ctx.moveTo(rootNode.x, rootNode.y - ringR - tLen);
        ctx.lineTo(rootNode.x, rootNode.y - ringR + tLen);
        ctx.moveTo(rootNode.x, rootNode.y + ringR - tLen);
        ctx.lineTo(rootNode.x, rootNode.y + ringR + tLen);
        ctx.moveTo(rootNode.x - ringR - tLen, rootNode.y);
        ctx.lineTo(rootNode.x - ringR + tLen, rootNode.y);
        ctx.moveTo(rootNode.x + ringR - tLen, rootNode.y);
        ctx.lineTo(rootNode.x + ringR + tLen, rootNode.y);
        ctx.stroke();

        // Monospaced engineering ring label
        ctx.globalAlpha = 0.48;
        ctx.font = `600 ${Math.max(8, 9 * px)}px var(--ui-font-mono, monospace)`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `L${lv}`,
          rootNode.x + 6 * px,
          rootNode.y - ringR - 6 * px,
        );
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
        Boolean(activeFocusId) && !isInLineage && !isSelectedEdge;

      const edgeColor =
        edge.relation === 'prerequisite'
          ? b.kind === 'foundation'
            ? KIND_STROKE.foundation
            : KIND_STROKE.theory
          : edge.relation === 'application'
            ? KIND_STROKE.application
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
            : 0.58;
      ctx.strokeStyle = isSelectedEdge ? accent : edgeColor;
      ctx.fillStyle = isSelectedEdge ? accent : edgeColor;
      ctx.lineWidth = (isSelectedEdge ? 1.75 : isInLineage ? 1.4 : 1.0) * px;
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
      const arrowLen = (isInLineage || isSelectedEdge ? 6.8 : 5.6) * px;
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
        const lineColor = isSupport
          ? KIND_STROKE.foundation
          : KIND_STROKE.theory;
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

    // Helper: draw 4 crisp institutional corner caliper brackets around focused nodes
    const drawCornerBrackets = (
      cx: number,
      cy: number,
      halfBox: number,
      color: string,
    ) => {
      const leg = Math.max(4, Math.min(6.5, halfBox * 0.34));
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2 * px;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(cx - halfBox, cy - halfBox + leg);
      ctx.lineTo(cx - halfBox, cy - halfBox);
      ctx.lineTo(cx - halfBox + leg, cy - halfBox);
      // Top-right
      ctx.moveTo(cx + halfBox - leg, cy - halfBox);
      ctx.lineTo(cx + halfBox, cy - halfBox);
      ctx.lineTo(cx + halfBox, cy - halfBox + leg);
      // Bottom-right
      ctx.moveTo(cx + halfBox, cy + halfBox - leg);
      ctx.lineTo(cx + halfBox, cy + halfBox);
      ctx.lineTo(cx + halfBox - leg, cy + halfBox);
      // Bottom-left
      ctx.moveTo(cx - halfBox + leg, cy + halfBox);
      ctx.lineTo(cx - halfBox, cy + halfBox);
      ctx.lineTo(cx - halfBox, cy + halfBox - leg);
      ctx.stroke();
      ctx.restore();
    };

    // 4. Draw strict-pixel institutional schematic nodes (matte interior, 1px crisp perimeter, depth-scaled)
    for (const rawNode of galaxy.nodes) {
      const node = nodeMap.get(rawNode.id) ?? rawNode;
      const depth = nodeDepths.get(node.id) ?? 1;
      const r = getRadius(node);
      const isSelected = node.id === selectedNodeId;
      const isHovered = node.id === hoveredNodeId;
      const isLinkingSrc = linkingFrom?.sourceId === node.id;
      const isSupportCandidate =
        linkingFrom?.mode === 'support' &&
        node.id !== linkingFrom.sourceId &&
        node.kind !== 'foundation';
      const isInLineage =
        node.id === activeFocusId ||
        Boolean(lineage?.prerequisiteNodeIds.has(node.id)) ||
        Boolean(lineage?.dependentNodeIds.has(node.id));
      const matchesFilter =
        kindFilter === 'all' ||
        node.kind === kindFilter ||
        node.kind === 'root';
      const dimmed =
        !matchesFilter ||
        (Boolean(activeFocusId) && !isInLineage && !linkingFrom);

      const strokeColor =
        node.kind === 'root' ? accent : KIND_STROKE[node.kind];
      const tintFill =
        node.kind === 'root' ? `${accent}1c` : KIND_TINT[node.kind];

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.18 : 1;

      // Crisp selection / hover caliper frame (NO blurry glow)
      if (
        isSelected ||
        isHovered ||
        isLinkingSrc ||
        (isSupportCandidate && isHovered)
      ) {
        drawCornerBrackets(
          node.x,
          node.y,
          r * 1.18 + 5 * px,
          isSelected || isLinkingSrc ? strokeColor : border,
        );
      }

      const lineW = (isSelected || isLinkingSrc ? 1.75 : 1.25) * px;

      if (node.kind === 'root') {
        // Institutional optical reticle center star
        ctx.fillStyle = canvasBg;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = tintFill;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fill();

        // Outer precision dashed reticle
        ctx.save();
        ctx.strokeStyle = strokeColor;
        ctx.globalAlpha = dimmed ? 0.15 : 0.48;
        ctx.lineWidth = px;
        ctx.setLineDash([2.5 * px, 2.5 * px]);
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 4.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Primary 1.5px ring
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.5 * px;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.stroke();

        // Inner concentric crosshair ring + 4 ticks
        ctx.lineWidth = px;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r * 0.56, 0, Math.PI * 2);
        ctx.stroke();

        const tickIn = r * 0.72;
        const tickOut = r + 2.5;
        ctx.beginPath();
        ctx.moveTo(node.x, node.y - tickOut);
        ctx.lineTo(node.x, node.y - tickIn);
        ctx.moveTo(node.x, node.y + tickIn);
        ctx.lineTo(node.x, node.y + tickOut);
        ctx.moveTo(node.x - tickOut, node.y);
        ctx.lineTo(node.x - tickIn, node.y);
        ctx.moveTo(node.x + tickIn, node.y);
        ctx.lineTo(node.x + tickOut, node.y);
        ctx.stroke();

        // Solid crisp center core
        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(node.x, node.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      } else if (node.kind === 'foundation') {
        // Atomic bedrock schematic diamond with inner core + flat terminal floor bar
        const dr = r * 1.12;
        ctx.fillStyle = canvasBg;
        drawDiamond(ctx, node.x, node.y, dr);
        ctx.fill();

        ctx.fillStyle = tintFill;
        drawDiamond(ctx, node.x, node.y, dr);
        ctx.fill();

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        drawDiamond(ctx, node.x, node.y, dr);
        ctx.stroke();

        // Inner crisp diamond core
        ctx.lineWidth = px;
        drawDiamond(ctx, node.x, node.y, Math.max(2.6, dr * 0.42));
        ctx.stroke();

        ctx.fillStyle = strokeColor;
        ctx.fillRect(node.x - 1.2, node.y - 1.2, 2.4, 2.4);

        // Terminal atomic bedrock horizontal floor tick below bottom vertex
        ctx.lineWidth = 1.2 * px;
        const barY = node.y + dr + 2.5 * px;
        const barHalf = Math.max(3.5, dr * 0.36);
        ctx.beginPath();
        ctx.moveTo(node.x - barHalf, barY);
        ctx.lineTo(node.x + barHalf, barY);
        ctx.stroke();
      } else if (node.kind === 'application') {
        // Precision institutional amber hexagon (matte interior + crisp 1px rim + center pin)
        const hr = r * 1.06;
        ctx.fillStyle = canvasBg;
        drawHexagon(ctx, node.x, node.y, hr);
        ctx.fill();

        ctx.fillStyle = tintFill;
        drawHexagon(ctx, node.x, node.y, hr);
        ctx.fill();

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        drawHexagon(ctx, node.x, node.y, hr);
        ctx.stroke();

        ctx.lineWidth = 0.85 * px;
        ctx.globalAlpha = dimmed ? 0.14 : 0.45;
        drawHexagon(ctx, node.x, node.y, hr * 0.52);
        ctx.stroke();
        ctx.globalAlpha = dimmed ? 0.18 : 1;

        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(node.x, node.y, Math.max(1.6, r * 0.17), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Precision institutional steel-blue theory node (matte flat interior + 1px ring + center pin)
        ctx.fillStyle = canvasBg;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = tintFill;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(node.x, node.y, Math.max(1.8, r * 0.2), 0, Math.PI * 2);
        ctx.fill();
      }

      // Bound Knowledge document count: strict rectangular monospaced telemetry tag
      if (node.boundDocPaths.length > 0) {
        const tagText = String(node.boundDocPaths.length);
        const tagH = Math.max(12 * px, 10);
        const tagW = Math.max(tagH, (tagText.length * 6.5 + 6) * px);
        const tx = node.x + r * 0.78;
        const ty = node.y - r * 0.78 - tagH * 0.5;
        ctx.fillStyle = canvasBg;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = px;
        ctx.fillRect(tx, ty, tagW, tagH);
        ctx.strokeRect(tx, ty, tagW, tagH);

        ctx.fillStyle = ink;
        ctx.font = `600 ${Math.max(8, 8.8 * px)}px var(--ui-font-mono, monospace)`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagText, tx + tagW * 0.5, ty + tagH * 0.5 + 0.3 * px);
      }

      // Depth-scaled crisp institutional typography with clean flat backdrop plate
      const baseFont =
        node.kind === 'root'
          ? 12.5
          : depth <= 1
            ? 11.2
            : depth === 2
              ? 10.4
              : 9.6;
      const fontSize = baseFont * px;
      ctx.font = `${node.kind === 'root' || isSelected ? 600 : 500} ${fontSize}px var(--ui-font, system-ui, sans-serif)`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const chars = Array.from(node.title);
      const label =
        chars.length > 18 ? `${chars.slice(0, 17).join('')}…` : node.title;
      const labelY =
        node.y + (node.kind === 'foundation' ? r * 1.12 + 7 * px : r + 7 * px);

      const textMetrics = ctx.measureText(label);
      const padX = 3.5 * px;
      const padY = 1.5 * px;
      ctx.fillStyle = canvasBg;
      ctx.globalAlpha = dimmed ? 0.14 : 0.86;
      ctx.fillRect(
        node.x - textMetrics.width * 0.5 - padX,
        labelY - padY,
        textMetrics.width + padX * 2,
        fontSize + padY * 2,
      );

      ctx.globalAlpha = dimmed
        ? 0.24
        : isSelected || isHovered || node.kind === 'root'
          ? 1
          : 0.88;
      ctx.fillStyle = ink;
      ctx.fillText(label, node.x, labelY);

      ctx.restore();
    }

    ctx.restore();
  }, [
    galaxy,
    nodeMap,
    nodeDepths,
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

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const syncBounds = () => {
      const rect = host.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        boundsRef.current = { w: rect.width, h: rect.height };
        paint();
      }
    };
    syncBounds();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncBounds);
    ro.observe(host);
    return () => ro.disconnect();
  }, [paint]);

  useEffect(() => {
    paint();
  }, [paint, viewportTick]);

  const zoomAt = useCallback(
    (factor: number, screenX?: number, screenY?: number) => {
      const { w, h } = boundsRef.current;
      const vp = viewportRef.current;
      const nextZoom = Math.max(0.28, Math.min(2.6, vp.zoom * factor));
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

  const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    const sx = rect ? e.clientX - rect.left : undefined;
    const sy = rect ? e.clientY - rect.top : undefined;
    zoomAt(e.deltaY < 0 ? 1.12 : 0.89, sx, sy);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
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
    dragRef.current = null;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (drag.kind === 'node' && drag.nodeId) {
      if (drag.moved && liveDragPos && liveDragPos.nodeId === drag.nodeId) {
        onMoveNode(drag.nodeId, liveDragPos.x, liveDragPos.y);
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
  const selectedNodeScreen = selectedNode
    ? worldToScreen(selectedNode.x, selectedNode.y)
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

  const canSelectedExpandPrereq = selectedNode
    ? canNodeExpandPrerequisite(selectedNode)
    : false;

  return (
    <div className="pg-canvas-host" ref={hostRef}>
      <canvas
        ref={canvasRef}
        className={`pg-canvas${linkingFrom ? ' is-linking' : ''}`}
        aria-label={`知识前置星系画布：${galaxy.title}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!dragRef.current) setHoveredNodeId(null);
        }}
        onDoubleClick={(e) => {
          const { wx, wy } = screenToWorld(e.clientX, e.clientY);
          const hit = hitTestNode(wx, wy);
          if (!hit) {
            onAddFreeNode('theory', wx, wy);
          }
        }}
        onContextMenu={(e) => {
          const { wx, wy } = screenToWorld(e.clientX, e.clientY);
          const hit = hitTestNode(wx, wy);
          if (!hit) return;
          e.preventDefault();
          onSelectNode(hit.id);
          setContextMenu({ node: hit, x: e.clientX, y: e.clientY });
        }}
      />

      {/* Top-Left Legend & Semantic Type Filter Strip */}
      <div className="pg-hud-left">
        <span className="pg-hud-title">{galaxy.title}</span>
        <div
          className="pg-legend-pills"
          role="group"
          aria-label="按节点类型筛选高亮"
        >
          <button
            type="button"
            className={`pg-legend-pill${kindFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setKindFilter('all')}
          >
            全部 {galaxy.nodes.length}
          </button>
          <button
            type="button"
            className={`pg-legend-pill is-theory${kindFilter === 'theory' ? ' is-active' : ''}`}
            onClick={() =>
              setKindFilter((f) => (f === 'theory' ? 'all' : 'theory'))
            }
          >
            <i className="pg-legend-dot is-theory" />
            理论 {countsByKind.theory}
          </button>
          <button
            type="button"
            className={`pg-legend-pill is-foundation${kindFilter === 'foundation' ? ' is-active' : ''}`}
            onClick={() =>
              setKindFilter((f) => (f === 'foundation' ? 'all' : 'foundation'))
            }
          >
            <i className="pg-legend-dot is-foundation" />
            底层常识 {countsByKind.foundation}
          </button>
          <button
            type="button"
            className={`pg-legend-pill is-application${kindFilter === 'application' ? ' is-active' : ''}`}
            onClick={() =>
              setKindFilter((f) =>
                f === 'application' ? 'all' : 'application',
              )
            }
          >
            <i className="pg-legend-dot is-application" />
            应用 {countsByKind.application}
          </button>
        </div>
      </div>

      {/* Top-Right Canvas GUI Operations */}
      <div className="pg-hud-right">
        <div className="pg-hud-group" role="group" aria-label="星系快捷操作">
          {selectedNode?.kind === 'foundation' ? (
            <>
              <button
                type="button"
                className="pg-hud-btn is-theory"
                title="基于当前底层常识向上新建一个被它支撑的理论节点"
                onClick={() => onAddUpperTheory(selectedNode.id)}
              >
                + 支撑理论
              </button>
              <button
                type="button"
                className={`pg-hud-btn is-foundation${linkingFrom?.mode === 'support' ? ' is-active' : ''}`}
                title="连续点击多个已有上层理论/应用节点，反向建立「底层支撑」关系（点击空白或 Esc 结束）"
                onClick={() => {
                  if (linkingFrom) {
                    setLinkingFrom(null);
                    return;
                  }
                  setLinkingFrom({
                    sourceId: selectedNode.id,
                    mode: 'support',
                  });
                }}
              >
                {linkingFrom?.mode === 'support' ? '完成反连' : '反向连理论'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="pg-hud-btn is-theory"
                title="向当前选中节点（或中心主题）扩展一个理论节点"
                onClick={() =>
                  onExpandChild(selectedNode?.id ?? galaxy.rootNodeId, 'theory')
                }
              >
                + 理论
              </button>
              <button
                type="button"
                className="pg-hud-btn is-foundation"
                title="向当前选中节点（或中心主题）扩展一个终结底层常识前置节点"
                onClick={() =>
                  onExpandChild(
                    selectedNode?.id ?? galaxy.rootNodeId,
                    'foundation',
                  )
                }
              >
                + 常识
              </button>
            </>
          )}
          <button
            type="button"
            className="pg-hud-btn is-application"
            title="向当前选中节点（或中心主题）扩展一个应用节点"
            onClick={() =>
              onExpandChild(
                selectedNode?.id ?? galaxy.rootNodeId,
                'application',
              )
            }
          >
            + 应用
          </button>
          {selectedNode?.kind !== 'foundation' && (
            <button
              type="button"
              className={`pg-hud-btn${linkingFrom ? ' is-active' : ''}`}
              title={
                linkingFrom
                  ? '点击目标节点完成前置连线（Esc 取消）'
                  : '先选中源节点，再点击此按钮连接多前置 DAG 依赖'
              }
              onClick={() => {
                if (linkingFrom) {
                  setLinkingFrom(null);
                  return;
                }
                const src = selectedNode ?? nodeMap.get(galaxy.rootNodeId);
                if (!src || !canNodeExpandPrerequisite(src)) return;
                setLinkingFrom({ sourceId: src.id, mode: 'prerequisite' });
              }}
            >
              {linkingFrom ? '取消连线' : '连前置'}
            </button>
          )}
        </div>
        <button
          type="button"
          className="pg-hud-btn is-surface"
          title="按星系层级轨道自动整理全部节点位置"
          onClick={() => {
            onAutoLayout();
            window.requestAnimationFrame(() => fitView());
          }}
        >
          整理星系
        </button>
      </div>

      {/* Active Linking Mode Banner */}
      {linkingFrom && (
        <div className="pg-linking-banner" role="status">
          <span>
            {linkingFrom.mode === 'support'
              ? `反向支撑模式：连续点击上层理论或应用节点，让「${nodeMap.get(linkingFrom.sourceId)?.title ?? '节点'}」成为它们的前置支撑（点击空白或 Esc 结束）`
              : `正在为「${nodeMap.get(linkingFrom.sourceId)?.title ?? '节点'}」连接前置依赖：请点击目标节点（Esc 取消）`}
          </span>
          <button
            type="button"
            className="pg-ghost-btn"
            onClick={() => setLinkingFrom(null)}
          >
            {linkingFrom.mode === 'support' ? '完成' : '取消'}
          </button>
        </div>
      )}

      {/* Selected-Node Quick Floating Expansion Bar */}
      {selectedNode &&
        selectedNodeScreen &&
        !linkingFrom &&
        !liveDragPos &&
        selectedNodeScreen.sx > 40 &&
        selectedNodeScreen.sx < boundsRef.current.w - 40 &&
        selectedNodeScreen.sy > 60 &&
        selectedNodeScreen.sy < boundsRef.current.h - 40 && (
          <div
            className="pg-node-quickbar"
            style={{
              left: Math.max(
                148,
                Math.min(boundsRef.current.w - 155, selectedNodeScreen.sx),
              ),
              top: Math.max(
                54,
                selectedNodeScreen.sy -
                  getRadius(selectedNode) * viewportRef.current.zoom -
                  40,
              ),
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {selectedNode.kind === 'foundation' ? (
              <>
                <button
                  type="button"
                  title="基于此底层常识向上新建一个理论节点（理论 → 常识）"
                  onClick={() => onAddUpperTheory(selectedNode.id)}
                >
                  +上层理论
                </button>
                <button
                  type="button"
                  title="连续点击多个已有上层理论/应用节点，反向建立底层支撑"
                  onClick={() =>
                    setLinkingFrom({
                      sourceId: selectedNode.id,
                      mode: 'support',
                    })
                  }
                >
                  连上层理论
                </button>
                <button
                  type="button"
                  title="扩展下游应用节点"
                  onClick={() => onExpandChild(selectedNode.id, 'application')}
                >
                  +应用
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!canSelectedExpandPrereq}
                  title="扩展下级前置理论节点"
                  onClick={() => onExpandChild(selectedNode.id, 'theory')}
                >
                  +理论
                </button>
                <button
                  type="button"
                  disabled={!canSelectedExpandPrereq}
                  title="添加底层常识（终结原子前置）"
                  onClick={() => onExpandChild(selectedNode.id, 'foundation')}
                >
                  +常识
                </button>
                <button
                  type="button"
                  title="扩展下游应用节点"
                  onClick={() => onExpandChild(selectedNode.id, 'application')}
                >
                  +应用
                </button>
                <button
                  type="button"
                  title="点击另一个已有前置节点建立多前置 DAG 依赖"
                  onClick={() =>
                    setLinkingFrom({
                      sourceId: selectedNode.id,
                      mode: 'prerequisite',
                    })
                  }
                >
                  连前置
                </button>
                {selectedNode.kind === 'theory' && (
                  <button
                    type="button"
                    title="将此理论反向连向需要它的更上层理论/应用"
                    onClick={() =>
                      setLinkingFrom({
                        sourceId: selectedNode.id,
                        mode: 'support',
                      })
                    }
                  >
                    支撑上层
                  </button>
                )}
              </>
            )}
            {selectedNode.kind !== 'root' && (
              <button
                type="button"
                className="is-danger"
                title="删除此节点"
                onClick={() => onDeleteNode(selectedNode.id)}
              >
                ×
              </button>
            )}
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
            onClick={() => setSelectedEdgeId(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Hover Tooltip */}
      {hoveredNode &&
        hoveredScreen &&
        !liveDragPos &&
        hoveredNode.id !== selectedNodeId && (
          <div
            className="pg-tooltip"
            style={{
              left: Math.min(
                hoveredScreen.sx + 18,
                Math.max(12, boundsRef.current.w - 250),
              ),
              top: Math.min(
                hoveredScreen.sy + 14,
                Math.max(12, boundsRef.current.h - 110),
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

      {/* Bottom-Left Subtle Interaction Hint */}
      <div className="pg-bottom-hint">
        双击空白处新建节点 · 拖拽节点调整星系 · 点击节点展开知识与绑定文档
      </div>

      {/* Bottom-Right Zoom Pill */}
      <div className="pg-zoom-pill" aria-label="星系缩放控制">
        <button type="button" title="缩小" onClick={() => zoomAt(0.84)}>
          −
        </button>
        <button
          type="button"
          className="pg-zoom-readout"
          title="适配全部节点"
          onClick={fitView}
        >
          {zoomPct}%
        </button>
        <button type="button" title="放大" onClick={() => zoomAt(1.18)}>
          +
        </button>
      </div>

      {/* Right-Click Node Context Menu */}
      {contextMenu && (
        <div
          className="pg-sb-ctx-menu"
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 190),
            top: Math.min(contextMenu.y, window.innerHeight - 210),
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
                + 扩展前置理论节点
              </button>
              <button
                type="button"
                onClick={() => {
                  onExpandChild(contextMenu.node.id, 'foundation');
                  setContextMenu(null);
                }}
              >
                + 添加底层常识前置
              </button>
              <button
                type="button"
                onClick={() => {
                  setLinkingFrom({
                    sourceId: contextMenu.node.id,
                    mode: 'prerequisite',
                  });
                  setContextMenu(null);
                }}
              >
                连线到已有前置节点…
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
                + 新建被支撑的上层理论
              </button>
              <button
                type="button"
                onClick={() => {
                  setLinkingFrom({
                    sourceId: contextMenu.node.id,
                    mode: 'support',
                  });
                  setContextMenu(null);
                }}
              >
                反向连线至上层理论（可连多个）…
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
            + 扩展应用节点
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectNode(contextMenu.node.id);
              setContextMenu(null);
            }}
          >
            打开右侧知识与绑定文档面板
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
  );
}
