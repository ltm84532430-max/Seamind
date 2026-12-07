import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  CODE_LOGIC_EDGE_META,
  CODE_LOGIC_NODE_META,
  type CodeLogicAnchorCellInput,
  type CodeLogicEdge,
  type CodeLogicGraphDocument,
  type CodeLogicGroup,
  type CodeLogicNode,
  type CodeLogicNodeDriftStatus,
  type CodeLogicNodeKind,
  type CodeLogicViewMode,
  type CodeLogicViewport,
} from '../domain/types';
import {
  computeBlastRadius,
  foldCollapsedGroups,
  projectLogicGraphView,
} from '../algorithms/cpg-view-projector';
import { applyRuntimeTelemetryToGraph } from '../algorithms/cpg-runtime-overlay';
import { layoutLogicGraphWithElk } from '../algorithms/elk-layout-adapter';
import {
  computeLineageSubgraph,
  routeAllLogicEdges,
  type LineageSubgraph,
  type RoutedLogicEdge,
} from '../algorithms/orthogonal-router';
import {
  computeGroupBounds,
  computeLogicGraphFitViewport,
  computeLogicGraphWorldBounds,
  estimateRenderedNodeHeight,
} from '../algorithms/sugiyama-layout';
import { CodeLogicInspectorDrawer } from './CodeLogicInspectorDrawer';
import { CodeLogicNodeCard } from './CodeLogicNodeCard';

/* ==========================================================================
   Code Logic Graph — 60fps Zero-React-Re-render Canvas
   Performance engineering:
   - Panning & zooming mutate GPU transform + minimap rect + zoom readout via
     direct DOM refs inside requestAnimationFrame (ZERO React re-renders per frame!)
   - Dragging a node coalesces updates to 1 rAF per vsync and commits only on drop
   - SVG edge layer is isolated in React.memo so HUD/search changes skip edge DOM work
   - Full keyboard navigation: Arrow keys walk upstream/downstream, F/0 fit, +/- zoom, Esc clear
   ========================================================================== */

export interface CodeLogicGraphCanvasProps {
  doc: CodeLogicGraphDocument;
  cells?: readonly CodeLogicAnchorCellInput[];
  viewMode?: CodeLogicViewMode;
  showMinimap?: boolean;
  showEdgeLabels?: boolean;
  nodeDriftById: Record<string, CodeLogicNodeDriftStatus>;
  selectedNodeId: string | null;
  cursorCellId: string | null;
  cursorLine: number | null;
  cursorFollow: boolean;
  searchQuery: string;
  kindFilter: CodeLogicNodeKind | 'all';
  onSelectNode: (nodeId: string | null) => void;
  onLocateNode: (node: CodeLogicNode, focusEditor: boolean) => void;
  onHoverNode?: (node: CodeLogicNode | null) => void;
  onLocateGroup?: (group: CodeLogicGroup, groupNodes: CodeLogicNode[]) => void;
  onToggleGroupCollapse?: (groupId: string) => void;
  onToggleAllGroupsCollapsed?: (collapse: boolean) => void;
  onClearLocate?: () => void;
  onCommitNodePosition: (nodeId: string, x: number, y: number) => void;
  onAutoLayout: () => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.0;

interface CodeLogicEdgeLayerProps {
  routedEdges: readonly RoutedLogicEdge[];
  svgWidth: number;
  svgHeight: number;
  lineage: LineageSubgraph | null;
  selectedEdgeId: string | null;
  filterMatches: ReadonlySet<string> | null;
  showEdgeLabels: boolean;
  runtimeViewActive: boolean;
  onSelectEdge: (edge: CodeLogicEdge) => void;
}

const CodeLogicEdgeLayer = memo(function CodeLogicEdgeLayer({
  routedEdges,
  svgWidth,
  svgHeight,
  lineage,
  selectedEdgeId,
  filterMatches,
  showEdgeLabels,
  runtimeViewActive,
  onSelectEdge,
}: CodeLogicEdgeLayerProps) {
  return (
    <svg
      className="lg-edge-svg"
      width={svgWidth}
      height={svgHeight}
      aria-hidden="true"
    >
      <defs>
        <marker
          id="lg-arrow-default"
          viewBox="0 0 10 10"
          refX="8.2"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.8 L 8.5 5 L 0 8.2 L 2 5 z" fill="currentColor" />
        </marker>
      </defs>
      {routedEdges.map((r) => {
        const meta = CODE_LOGIC_EDGE_META[r.edge.kind];
        const isHighlighted = lineage
          ? lineage.highlightedEdgeIds.has(r.edge.id)
          : selectedEdgeId === r.edge.id;
        const isDimmed = Boolean(
          (lineage && !isHighlighted) ||
          (filterMatches &&
            !filterMatches.has(r.edge.sourceNodeId) &&
            !filterMatches.has(r.edge.targetNodeId)),
        );
        const rawLabel =
          runtimeViewActive && r.edge.rowTransition
            ? r.edge.rowTransition
            : r.edge.label;
        const labelText =
          showEdgeLabels && rawLabel ? rawLabel.slice(0, 24) : '';
        const labelW = Math.max(40, labelText.length * 6.4 + 12);
        return (
          <g
            key={r.edge.id}
            className={`lg-edge-group${isHighlighted ? ' is-highlighted' : ''}${isDimmed ? ' is-dimmed' : ''}`}
            style={{ color: meta.color }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectEdge(r.edge);
            }}
          >
            <path
              d={r.pathD}
              fill="none"
              stroke="transparent"
              strokeWidth="12"
              className="lg-edge-hit"
            />
            <path
              d={r.pathD}
              fill="none"
              stroke={meta.color}
              strokeWidth={isHighlighted ? 2.0 : 1.35}
              strokeDasharray={meta.dashed ? '4 3' : undefined}
              markerEnd="url(#lg-arrow-default)"
              className="lg-edge-path"
            />
            <circle
              cx={r.sourcePoint.x}
              cy={r.sourcePoint.y}
              r={isHighlighted ? 3 : 2.4}
              className="lg-port-terminal"
              stroke={meta.color}
            />
            {labelText && (
              <g
                transform={`translate(${r.labelPoint.x}, ${r.labelPoint.y})`}
                className="lg-edge-label-wrap"
              >
                <rect
                  x={-labelW / 2}
                  y={-8}
                  width={labelW}
                  height={16}
                  rx={2}
                  className="lg-edge-label-bg"
                />
                <text
                  x={0}
                  y={3.2}
                  textAnchor="middle"
                  className="lg-edge-label-text"
                >
                  {labelText}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
});

export function CodeLogicGraphCanvas({
  doc,
  cells = [],
  viewMode = 'all',
  showMinimap = true,
  showEdgeLabels = true,
  nodeDriftById,
  selectedNodeId,
  cursorCellId,
  cursorLine,
  cursorFollow,
  searchQuery,
  kindFilter,
  onSelectNode,
  onLocateNode,
  onHoverNode,
  onLocateGroup,
  onToggleGroupCollapse,
  onToggleAllGroupsCollapsed,
  onClearLocate,
  onCommitNodePosition,
  onAutoLayout,
}: CodeLogicGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const worldStageRef = useRef<HTMLDivElement>(null);
  const minimapVpRectRef = useRef<SVGRectElement>(null);
  const zoomTextRef = useRef<HTMLSpanElement>(null);

  const viewportRef = useRef<CodeLogicViewport>({ ...doc.viewport });
  const [selectedEdge, setSelectedEdge] = useState<CodeLogicEdge | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [inspectorDismissed, setInspectorDismissed] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [draggingNode, setDraggingNode] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [elkProjectedState, setElkProjectedState] = useState<{
    key: string;
    doc: CodeLogicGraphDocument;
  } | null>(null);

  // Apply P2 runtime telemetry overlay -> view projection -> phase folding -> parallel edge coalescing
  const runtimeEnrichedDoc = useMemo(
    () => applyRuntimeTelemetryToGraph(doc, cells),
    [cells, doc],
  );

  const projectedBaseDoc = useMemo(() => {
    const viewDoc = projectLogicGraphView(runtimeEnrichedDoc, viewMode);
    return foldCollapsedGroups(viewDoc);
  }, [runtimeEnrichedDoc, viewMode]);

  const projectionKey = useMemo(() => {
    const grpKey = doc.groups
      .map((g) => `${g.id}:${g.collapsed ? 1 : 0}`)
      .join(',');
    return `${doc.ownerId}:${doc.scope}:${doc.scopeGroupId ?? ''}:${doc.scopeCellId ?? ''}:${doc.updatedAt}:${doc.direction}:${viewMode}:${grpKey}:${projectedBaseDoc.nodes.length}:${projectedBaseDoc.edges.length}`;
  }, [
    doc.direction,
    doc.groups,
    doc.ownerId,
    doc.scope,
    doc.scopeCellId,
    doc.scopeGroupId,
    doc.updatedAt,
    projectedBaseDoc.edges.length,
    projectedBaseDoc.nodes.length,
    viewMode,
  ]);

  // Run ELK.js compound obstacle-avoiding layout asynchronously in Web Worker
  // whenever projection/folding/direction changes or legacy Sugiyama graph opens
  const needsElkPass = useMemo(() => {
    const hasCollapsed = doc.groups.some((g) => g.collapsed);
    const hasPinned = projectedBaseDoc.nodes.some((n) => n.pinnedPosition);
    if (hasPinned && !hasCollapsed && viewMode === 'all') return false;
    return (
      doc.layoutEngine !== 'elk-layered' ||
      hasCollapsed ||
      viewMode !== 'all' ||
      projectedBaseDoc.edges.some((e) => !e.routedPoints)
    );
  }, [
    doc.groups,
    doc.layoutEngine,
    projectedBaseDoc.edges,
    projectedBaseDoc.nodes,
    viewMode,
  ]);

  useEffect(() => {
    if (!needsElkPass || projectedBaseDoc.nodes.length === 0) return;
    let cancelled = false;
    void layoutLogicGraphWithElk(projectedBaseDoc, {
      direction: projectedBaseDoc.direction,
      preservePinned: false,
      foldCollapsed: false,
    }).then((laidOut) => {
      if (!cancelled) {
        setElkProjectedState({ key: projectionKey, doc: laidOut });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [needsElkPass, projectedBaseDoc, projectionKey]);

  const activeDoc =
    elkProjectedState && elkProjectedState.key === projectionKey
      ? elkProjectedState.doc
      : projectedBaseDoc;

  // Reset inspector dismissed state when user clicks a new node or edge
  useEffect(() => {
    if (selectedNodeId || selectedEdge) {
      setInspectorDismissed(false);
    }
  }, [selectedNodeId, selectedEdge]);

  const rafTransformIdRef = useRef<number | null>(null);
  const pendingNodeDragPosRef = useRef<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const rafNodeDragIdRef = useRef<number | null>(null);

  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const nodeDragRef = useRef<{
    pointerId: number;
    node: CodeLogicNode;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  /** Direct DOM transform + 3-level Semantic Zoom LOD — zero React reconciliation during 60fps pan/zoom */
  const flushViewportToDom = useCallback(() => {
    rafTransformIdRef.current = null;
    const vp = viewportRef.current;
    const stage = worldStageRef.current;
    if (stage) {
      stage.style.transform = `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})`;
      const lod =
        vp.zoom < 0.5 ? 'macro' : vp.zoom < 0.82 ? 'standard' : 'detail';
      if (stage.dataset.lod !== lod) {
        stage.dataset.lod = lod;
      }
    }
    if (zoomTextRef.current) {
      zoomTextRef.current.textContent = `${Math.round(vp.zoom * 100)}%`;
    }
    const vpRect = minimapVpRectRef.current;
    const host = containerRef.current;
    if (vpRect && host) {
      const w = host.clientWidth || 480;
      const h = host.clientHeight || 420;
      vpRect.setAttribute('x', String(Math.round(-vp.x / vp.zoom)));
      vpRect.setAttribute('y', String(Math.round(-vp.y / vp.zoom)));
      vpRect.setAttribute('width', String(Math.round(w / vp.zoom)));
      vpRect.setAttribute('height', String(Math.round(h / vp.zoom)));
    }
  }, []);

  const scheduleViewportDomSync = useCallback(() => {
    if (rafTransformIdRef.current !== null) return;
    rafTransformIdRef.current =
      window.requestAnimationFrame(flushViewportToDom);
  }, [flushViewportToDom]);

  const setViewportImmediate = useCallback(
    (next: CodeLogicViewport) => {
      viewportRef.current = next;
      scheduleViewportDomSync();
    },
    [scheduleViewportDomSync],
  );

  const fitToContainer = useCallback(
    (targetDoc: CodeLogicGraphDocument) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;
      setViewportImmediate(
        computeLogicGraphFitViewport(targetDoc, rect.width, rect.height),
      );
    },
    [setViewportImmediate],
  );

  useEffect(() => {
    return () => {
      if (rafTransformIdRef.current !== null) {
        window.cancelAnimationFrame(rafTransformIdRef.current);
      }
      if (rafNodeDragIdRef.current !== null) {
        window.cancelAnimationFrame(rafNodeDragIdRef.current);
      }
    };
  }, []);

  // Re-fit when switching file/group/cell scope, layout direction, view, collapse, or ELK result
  const elkReadyTag =
    elkProjectedState && elkProjectedState.key === projectionKey
      ? 'elk'
      : 'base';
  const graphIdentity = `${projectionKey}:${elkReadyTag}`;
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => fitToContainer(activeDoc));
    return () => window.cancelAnimationFrame(raf);
  }, [activeDoc, graphIdentity, fitToContainer]);

  // Keep minimap viewport rectangle synchronized when dock is resized
  useEffect(() => {
    const host = containerRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => scheduleViewportDomSync());
    ro.observe(host);
    return () => ro.disconnect();
  }, [scheduleViewportDomSync]);

  const effectiveNodes = useMemo(() => {
    return activeDoc.nodes.map((n) => {
      const safeH = estimateRenderedNodeHeight(n);
      if (draggingNode && n.id === draggingNode.id) {
        return { ...n, x: draggingNode.x, y: draggingNode.y, height: safeH };
      }
      return safeH !== n.height ? { ...n, height: safeH } : n;
    });
  }, [activeDoc.nodes, draggingNode]);

  const effectiveGroups = useMemo(
    () =>
      draggingNode
        ? computeGroupBounds(activeDoc.groups, effectiveNodes)
        : activeDoc.groups.every((g) => g.bounds)
          ? activeDoc.groups
          : computeGroupBounds(activeDoc.groups, effectiveNodes),
    [activeDoc.groups, draggingNode, effectiveNodes],
  );

  const effectiveDoc = useMemo(
    () => ({ ...activeDoc, nodes: effectiveNodes, groups: effectiveGroups }),
    [activeDoc, effectiveGroups, effectiveNodes],
  );

  const routedEdges = useMemo(
    () =>
      routeAllLogicEdges(effectiveNodes, activeDoc.edges, activeDoc.direction),
    [activeDoc.direction, activeDoc.edges, effectiveNodes],
  );

  const worldBounds = useMemo(
    () => computeLogicGraphWorldBounds(effectiveDoc),
    [effectiveDoc],
  );

  const cursorMatchedNodeId = useMemo(() => {
    if (!cursorFollow || !cursorCellId || cursorLine === null) return null;
    let best: CodeLogicNode | null = null;
    for (const n of effectiveNodes) {
      if (n.anchor.cellId !== cursorCellId) continue;
      if (cursorLine >= n.anchor.startLine && cursorLine <= n.anchor.endLine) {
        const span = n.anchor.endLine - n.anchor.startLine;
        const bestSpan = best
          ? best.anchor.endLine - best.anchor.startLine
          : Number.POSITIVE_INFINITY;
        if (span < bestSpan) best = n;
      }
    }
    return best?.id ?? null;
  }, [cursorCellId, cursorFollow, cursorLine, effectiveNodes]);

  const lineage = useMemo(
    () =>
      selectedNodeId && effectiveNodes.some((n) => n.id === selectedNodeId)
        ? computeLineageSubgraph(selectedNodeId, activeDoc.edges)
        : null,
    [activeDoc.edges, effectiveNodes, selectedNodeId],
  );

  const blastRadius = useMemo(
    () =>
      selectedNodeId && effectiveNodes.some((n) => n.id === selectedNodeId)
        ? computeBlastRadius(selectedNodeId, effectiveNodes, activeDoc.edges)
        : null,
    [activeDoc.edges, effectiveNodes, selectedNodeId],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filterMatches = useMemo(() => {
    if (!normalizedQuery && kindFilter === 'all') return null;
    const set = new Set<string>();
    for (const n of effectiveNodes) {
      if (kindFilter !== 'all' && n.kind !== kindFilter) continue;
      if (normalizedQuery) {
        const hay =
          `${n.title} ${n.summary} ${n.anchor.symbolName ?? ''} ${(n.inputs ?? []).join(' ')} ${(n.outputs ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) continue;
      }
      set.add(n.id);
    }
    return set;
  }, [effectiveNodes, kindFilter, normalizedQuery]);

  const nodeById = useMemo(
    () => new Map(effectiveNodes.map((n) => [n.id, n])),
    [effectiveNodes],
  );

  // O(1) adjacency lookup for keyboard navigation & group membership
  const { inEdgeMap, outEdgeMap, nodesByGroupId } = useMemo(() => {
    const inM = new Map<string, CodeLogicEdge[]>();
    const outM = new Map<string, CodeLogicEdge[]>();
    const grpM = new Map<string, CodeLogicNode[]>();
    for (const e of activeDoc.edges) {
      let iArr = inM.get(e.targetNodeId);
      if (!iArr) {
        iArr = [];
        inM.set(e.targetNodeId, iArr);
      }
      iArr.push(e);
      let oArr = outM.get(e.sourceNodeId);
      if (!oArr) {
        oArr = [];
        outM.set(e.sourceNodeId, oArr);
      }
      oArr.push(e);
    }
    for (const n of effectiveNodes) {
      if (!n.groupId) continue;
      let gArr = grpM.get(n.groupId);
      if (!gArr) {
        gArr = [];
        grpM.set(n.groupId, gArr);
      }
      gArr.push(n);
    }
    return { inEdgeMap: inM, outEdgeMap: outM, nodesByGroupId: grpM };
  }, [activeDoc.edges, effectiveNodes]);

  // Auto-pan gently when cursor-follow highlights an off-screen node
  useEffect(() => {
    if (!cursorFollow || !cursorMatchedNodeId) return;
    const node = nodeById.get(cursorMatchedNodeId);
    const host = containerRef.current;
    if (!node || !host) return;
    const vp = viewportRef.current;
    const screenX = node.x * vp.zoom + vp.x;
    const screenY = node.y * vp.zoom + vp.y;
    const screenW = node.width * vp.zoom;
    const screenH = node.height * vp.zoom;
    const pad = 36;
    const outOfView =
      screenX < pad ||
      screenY < pad ||
      screenX + screenW > host.clientWidth - pad ||
      screenY + screenH > host.clientHeight - pad;
    if (outOfView) {
      setViewportImmediate({
        x: Math.round(
          host.clientWidth / 2 - (node.x + node.width / 2) * vp.zoom,
        ),
        y: Math.round(
          host.clientHeight / 2 - (node.y + node.height / 2) * vp.zoom,
        ),
        zoom: vp.zoom,
      });
    }
  }, [cursorFollow, cursorMatchedNodeId, nodeById, setViewportImmediate]);

  const zoomAroundPoint = useCallback(
    (cx: number, cy: number, factor: number) => {
      const prev = viewportRef.current;
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, prev.zoom * factor),
      );
      const scale = nextZoom / prev.zoom;
      setViewportImmediate({
        x: Math.round(cx - (cx - prev.x) * scale),
        y: Math.round(cy - (cy - prev.y) * scale),
        zoom: Math.round(nextZoom * 1000) / 1000,
      });
    },
    [setViewportImmediate],
  );

  const zoomCenter = useCallback(
    (factor: number) => {
      const host = containerRef.current;
      const cx = (host?.clientWidth ?? 480) / 2;
      const cy = (host?.clientHeight ?? 420) / 2;
      zoomAroundPoint(cx, cy, factor);
    },
    [zoomAroundPoint],
  );

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    zoomAroundPoint(
      event.clientX - rect.left,
      event.clientY - rect.top,
      event.deltaY < 0 ? 1.11 : 0.9,
    );
  };

  const handleCanvasPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    if (
      (event.target as HTMLElement).closest(
        '.lg-node-card, .lg-group-header, .lg-group-collapse-btn, .lg-hud-bar, .lg-minimap, .lg-edge-popover, .lg-inspector-drawer',
      )
    ) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const vp = viewportRef.current;
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: vp.x,
      origY: vp.y,
      moved: false,
    };
    setIsPanning(true);
  };

  const handleCanvasPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const nDrag = nodeDragRef.current;
    if (nDrag && nDrag.pointerId === event.pointerId) {
      const zoom = viewportRef.current.zoom;
      const dx = (event.clientX - nDrag.startX) / zoom;
      const dy = (event.clientY - nDrag.startY) / zoom;
      if (!nDrag.moved && Math.hypot(dx, dy) > 5) {
        nDrag.moved = true;
      }
      if (nDrag.moved) {
        pendingNodeDragPosRef.current = {
          id: nDrag.node.id,
          x: Math.round((nDrag.origX + dx) / 8) * 8,
          y: Math.round((nDrag.origY + dy) / 8) * 8,
        };
        if (rafNodeDragIdRef.current === null) {
          rafNodeDragIdRef.current = window.requestAnimationFrame(() => {
            rafNodeDragIdRef.current = null;
            if (pendingNodeDragPosRef.current) {
              setDraggingNode(pendingNodeDragPosRef.current);
            }
          });
        }
      }
      return;
    }

    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dx, dy) > 3) pan.moved = true;
    setViewportImmediate({
      ...viewportRef.current,
      x: Math.round(pan.origX + dx),
      y: Math.round(pan.origY + dy),
    });
  };

  const finalizePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const nDrag = nodeDragRef.current;
    if (nDrag && nDrag.pointerId === event.pointerId) {
      nodeDragRef.current = null;
      const finalPos = pendingNodeDragPosRef.current ?? draggingNode;
      pendingNodeDragPosRef.current = null;
      if (nDrag.moved && finalPos) {
        onCommitNodePosition(finalPos.id, finalPos.x, finalPos.y);
      } else {
        setSelectedEdge(null);
        setSelectedGroupId(null);
        onSelectNode(nDrag.node.id);
        onLocateNode(nDrag.node, false);
      }
      setDraggingNode(null);
      return;
    }

    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      panRef.current = null;
      setIsPanning(false);
      if (!pan.moved) {
        onSelectNode(null);
        setSelectedEdge(null);
        setSelectedGroupId(null);
        onClearLocate?.();
      }
    }
  };

  const handleNodePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, node: CodeLogicNode) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      containerRef.current?.setPointerCapture(event.pointerId);
      nodeDragRef.current = {
        pointerId: event.pointerId,
        node,
        startX: event.clientX,
        startY: event.clientY,
        origX: node.x,
        origY: node.y,
        moved: false,
      };
    },
    [],
  );

  const handleToggleExpand = useCallback((nodeId: string) => {
    setExpandedIds((prev) => ({ ...prev, [nodeId]: !prev[nodeId] }));
  }, []);

  const handleSelectAndLocate = useCallback(
    (node: CodeLogicNode, focus: boolean) => {
      onSelectNode(node.id);
      onLocateNode(node, focus);
    },
    [onLocateNode, onSelectNode],
  );

  // Rigorous keyboard navigation: arrows walk upstream/downstream, F/0 fit, +/- zoom, Esc clear
  const handleCanvasKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input, textarea')) return;
    if (event.key === 'Escape') {
      onSelectNode(null);
      setSelectedEdge(null);
      setSelectedGroupId(null);
      onClearLocate?.();
      return;
    }
    if (event.key === '0' || event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      fitToContainer(effectiveDoc);
      return;
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomCenter(1.18);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoomCenter(0.85);
      return;
    }
    if (
      selectedNodeId &&
      (event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight')
    ) {
      const goUpstream = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
      const candidateEdge = goUpstream
        ? inEdgeMap.get(selectedNodeId)?.[0]
        : outEdgeMap.get(selectedNodeId)?.[0];
      const nextId = candidateEdge
        ? goUpstream
          ? candidateEdge.sourceNodeId
          : candidateEdge.targetNodeId
        : null;
      const nextNode = nextId ? nodeById.get(nextId) : null;
      if (nextNode) {
        event.preventDefault();
        setSelectedGroupId(null);
        onSelectNode(nextNode.id);
        onLocateNode(nextNode, false);
      }
    }
  };

  const svgWidth = Math.max(1600, worldBounds.minX + worldBounds.width + 400);
  const svgHeight = Math.max(1200, worldBounds.minY + worldBounds.height + 400);

  return (
    <div
      ref={containerRef}
      className={`lg-canvas-viewport${isPanning ? ' is-panning' : ''}`}
      tabIndex={0}
      aria-label="代码逻辑交互画布（支持滚轮缩放、拖拽平移、方向键沿链路跳转、F 键适应画布）"
      onWheel={handleWheel}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={finalizePointer}
      onPointerCancel={finalizePointer}
      onLostPointerCapture={finalizePointer}
      onKeyDown={handleCanvasKeyDown}
    >
      {/* Transformed World Stage (direct GPU transform updated via rAF) */}
      <div
        ref={worldStageRef}
        className="lg-world-stage"
        style={{
          transform: `translate3d(${viewportRef.current.x}px, ${viewportRef.current.y}px, 0) scale(${viewportRef.current.zoom})`,
        }}
      >
        {/* Swimlane Group Containers (clickable header locates partition; collapse button folds into super-node) */}
        {effectiveGroups.map((group) => {
          if (!group.bounds) return null;
          const b = group.bounds;
          const gNodes = nodesByGroupId.get(group.id) ?? [];
          const isGroupSelected = selectedGroupId === group.id;
          return (
            <div
              key={group.id}
              className={`lg-group-box${isGroupSelected ? ' is-group-selected' : ''}`}
              style={{
                transform: `translate3d(${b.x}px, ${b.y}px, 0)`,
                width: `${b.width}px`,
                height: `${b.height}px`,
                borderColor: group.color,
              }}
            >
              <div className="lg-group-header-row">
                <button
                  type="button"
                  className="lg-group-header"
                  title="点击定位并框选高亮该分区全部代码"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedEdge(null);
                    onSelectNode(null);
                    setSelectedGroupId(group.id);
                    if (onLocateGroup && gNodes.length > 0) {
                      onLocateGroup(group, gNodes);
                    }
                  }}
                >
                  <span
                    className="lg-group-bar"
                    style={{ backgroundColor: group.color }}
                    aria-hidden="true"
                  />
                  <strong className="lg-group-title">{group.title}</strong>
                  {group.subtitle && (
                    <span className="lg-group-sub">{group.subtitle}</span>
                  )}
                  <span className="lg-group-locate-hint">定位源码 ↗</span>
                </button>
                {onToggleGroupCollapse && gNodes.length >= 2 && (
                  <button
                    type="button"
                    className="lg-group-collapse-btn"
                    title="折叠此阶段为单张复合卡片（自动重排）"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleGroupCollapse(group.id);
                    }}
                  >
                    ▾ 收起
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {/* Memoized Single-Layer SVG Orthogonal Edge Router */}
        <CodeLogicEdgeLayer
          routedEdges={routedEdges}
          svgWidth={svgWidth}
          svgHeight={svgHeight}
          lineage={lineage}
          selectedEdgeId={selectedEdge?.id ?? null}
          filterMatches={filterMatches}
          showEdgeLabels={showEdgeLabels}
          runtimeViewActive={viewMode === 'runtime_trace'}
          onSelectEdge={(edge) => {
            onSelectNode(null);
            setSelectedEdge(edge);
          }}
        />

        {/* Crisp HTML Semantic Node Cards */}
        {effectiveNodes.map((node) => {
          const lineageRole = !lineage
            ? 'none'
            : lineage.focusNodeId === node.id
              ? 'focus'
              : lineage.upstreamNodeIds.has(node.id)
                ? 'upstream'
                : lineage.downstreamNodeIds.has(node.id)
                  ? 'downstream'
                  : 'none';
          const blastHop =
            blastRadius && lineageRole === 'downstream'
              ? (blastRadius.downstreamByHop.get(node.id) ?? null)
              : null;
          const dimmedByLineage = Boolean(
            lineage && !lineage.highlightedNodeIds.has(node.id),
          );
          const dimmedByFilter = Boolean(
            filterMatches && !filterMatches.has(node.id),
          );
          return (
            <CodeLogicNodeCard
              key={node.id}
              node={node}
              selected={selectedNodeId === node.id}
              dimmed={dimmedByLineage || dimmedByFilter}
              lineageRole={lineageRole}
              blastHop={blastHop}
              runtimeViewActive={viewMode === 'runtime_trace'}
              cursorActive={cursorMatchedNodeId === node.id}
              driftStatus={nodeDriftById[node.id] ?? 'synced'}
              expanded={Boolean(expandedIds[node.id])}
              onPointerDownNode={handleNodePointerDown}
              onSelectAndLocate={handleSelectAndLocate}
              onHoverNode={onHoverNode}
              onToggleExpand={handleToggleExpand}
              onExpandCollapsedGroup={onToggleGroupCollapse}
            />
          );
        })}
      </div>

      {/* Institutional Right-Hand Node & Edge Inspector Drawer */}
      {!inspectorDismissed && (
        <CodeLogicInspectorDrawer
          selectedNode={
            selectedNodeId ? (nodeById.get(selectedNodeId) ?? null) : null
          }
          selectedEdge={selectedEdge}
          blastRadius={blastRadius}
          nodesById={nodeById}
          cells={cells}
          onClose={() => {
            setInspectorDismissed(true);
            if (selectedEdge) setSelectedEdge(null);
          }}
          onJumpNode={(target, focus) => {
            setSelectedEdge(null);
            handleSelectAndLocate(target, focus);
          }}
          onExpandCollapsedGroup={onToggleGroupCollapse}
        />
      )}

      {/* Institutional Bottom-Left Zoom, Fit & Phase Folding HUD */}
      <div className="lg-hud-bar">
        <button
          type="button"
          className="lg-hud-btn"
          title="缩小 (-)"
          onClick={() => zoomCenter(0.85)}
        >
          −
        </button>
        <span ref={zoomTextRef} className="lg-hud-zoom">
          {Math.round(viewportRef.current.zoom * 100)}%
        </span>
        <button
          type="button"
          className="lg-hud-btn"
          title="放大 (+)"
          onClick={() => zoomCenter(1.18)}
        >
          +
        </button>
        <span className="lg-hud-sep" />
        <button
          type="button"
          className="lg-hud-btn"
          title="适应画布 (F / 0)"
          onClick={() => fitToContainer(effectiveDoc)}
        >
          适应
        </button>
        <button
          type="button"
          className="lg-hud-btn"
          title="用 ELK 避障引擎重新整理布局"
          onClick={onAutoLayout}
        >
          排版
        </button>
        {onToggleAllGroupsCollapsed && doc.groups.length >= 2 && (
          <button
            type="button"
            className="lg-hud-btn"
            title={
              doc.groups.some((g) => g.collapsed)
                ? '展开所有已折叠阶段'
                : '折叠所有复合阶段为宏观总览'
            }
            onClick={() =>
              onToggleAllGroupsCollapsed(!doc.groups.some((g) => g.collapsed))
            }
          >
            {doc.groups.some((g) => g.collapsed) ? '展开阶段' : '折叠阶段'}
          </button>
        )}
        {(selectedNodeId || selectedGroupId) && (
          <button
            type="button"
            className="lg-hud-btn is-accent"
            onClick={() => {
              onSelectNode(null);
              setSelectedGroupId(null);
              setSelectedEdge(null);
              onClearLocate?.();
            }}
          >
            取消聚焦
          </button>
        )}
      </div>

      {/* Bottom-Right Interactive Minimap (shown when enabled & graph is large enough to pan) */}
      {showMinimap && effectiveNodes.length >= 6 && (
        <div
          className="lg-minimap"
          title="点击小地图快速定位画布视角"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const rx = (e.clientX - rect.left) / rect.width;
            const ry = (e.clientY - rect.top) / rect.height;
            const targetWx = worldBounds.minX + rx * worldBounds.width;
            const targetWy = worldBounds.minY + ry * worldBounds.height;
            const cw = containerRef.current?.clientWidth ?? 480;
            const ch = containerRef.current?.clientHeight ?? 420;
            const z = viewportRef.current.zoom;
            setViewportImmediate({
              x: Math.round(cw / 2 - targetWx * z),
              y: Math.round(ch / 2 - targetWy * z),
              zoom: z,
            });
          }}
        >
          <svg
            viewBox={`${worldBounds.minX} ${worldBounds.minY} ${worldBounds.width} ${worldBounds.height}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {effectiveGroups.map(
              (g) =>
                g.bounds && (
                  <rect
                    key={g.id}
                    x={g.bounds.x}
                    y={g.bounds.y}
                    width={g.bounds.width}
                    height={g.bounds.height}
                    fill={g.color}
                    fillOpacity={0.12}
                    stroke={g.color}
                    strokeOpacity={0.45}
                    strokeWidth={8}
                    rx={12}
                  />
                ),
            )}
            {effectiveNodes.map((n) => (
              <rect
                key={n.id}
                x={n.x}
                y={n.y}
                width={n.width}
                height={n.height}
                fill={
                  n.id === selectedNodeId
                    ? '#d98a3c'
                    : CODE_LOGIC_NODE_META[n.kind].color
                }
                fillOpacity={n.id === selectedNodeId ? 0.95 : 0.72}
                rx={10}
              />
            ))}
            <rect
              ref={minimapVpRectRef}
              x={worldBounds.minX}
              y={worldBounds.minY}
              width={worldBounds.width}
              height={worldBounds.height}
              className="lg-minimap-vp"
            />
          </svg>
        </div>
      )}
    </div>
  );
}
