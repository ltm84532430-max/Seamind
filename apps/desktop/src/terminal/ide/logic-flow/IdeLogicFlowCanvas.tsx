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
  computeFlowLineage,
  findFlowNodeAtLine,
  recomputeFlowContainerBounds,
  resolveNextFlowNode,
  routeAllFlowEdges,
  routeSingleFlowEdge,
  sortFlowNodesForTraversal,
  type FlowContainer,
  type FlowEdge,
  type FlowNode,
  type IdeFlowGraph,
  type RoutedFlowEdge,
} from './fast-flow-engine';

export interface IdeLogicCodeHighlight {
  startLine: number;
  endLine: number;
  mode: 'selected' | 'hover';
  label?: string;
  kind?: string;
  /** Incrementing nonce so re-clicking the same node still scrolls cleanly. */
  nonce: number;
}

export interface IdeLogicFlowCanvasProps {
  graph: IdeFlowGraph;
  cursorLine: number | null;
  cursorFollow: boolean;
  onHighlightCode: (
    payload: Omit<IdeLogicCodeHighlight, 'nonce'> | null,
    scroll: boolean,
    focusEditor: boolean,
  ) => void;
  onToggleContainerCollapse: (containerId: string) => void;
  onToggleAllContainers: (collapse: boolean) => void;
  onToggleDirection: () => void;
  onResetLayout: () => void;
}

interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.2;

function edgeColorClass(kind: FlowEdge['kind']): string {
  if (kind === 'true') return 'is-edge-true';
  if (kind === 'false') return 'is-edge-false';
  if (kind === 'break') return 'is-edge-break';
  if (kind === 'loop_back') return 'is-edge-loop';
  return 'is-edge-next';
}

function NodeShapeShell({
  node,
  highlighted,
  selected,
}: {
  node: FlowNode;
  highlighted: boolean;
  selected: boolean;
}) {
  const w = node.width;
  const h = node.height;

  if (node.shape === 'hexagon') {
    const cut = 14;
    const pts = `${cut},1 ${w - cut},1 ${w - 1},${h / 2} ${w - cut},${h - 1} ${cut},${h - 1} 1,${h / 2}`;
    return (
      <svg
        className="ilf-shape-svg"
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        aria-hidden="true"
      >
        <polygon
          points={pts}
          className={`ilf-hex-poly${selected ? ' is-selected' : highlighted ? ' is-hi' : ''}`}
        />
      </svg>
    );
  }

  if (node.shape === 'cylinder') {
    const ry = 6.5;
    const rx = (w - 4) / 2;
    const cx = w / 2;
    const topY = ry + 1.5;
    const botY = h - ry - 1.5;
    return (
      <svg
        className="ilf-shape-svg"
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        aria-hidden="true"
      >
        <path
          d={`M 2 ${topY} L 2 ${botY} A ${rx} ${ry} 0 0 0 ${w - 2} ${botY} L ${w - 2} ${topY} Z`}
          className={`ilf-cyl-body${selected ? ' is-selected' : highlighted ? ' is-hi' : ''}`}
        />
        <ellipse
          cx={cx}
          cy={topY}
          rx={rx}
          ry={ry}
          className={`ilf-cyl-cap${selected ? ' is-selected' : highlighted ? ' is-hi' : ''}`}
        />
      </svg>
    );
  }

  return null;
}

const FlowNodeItem = memo(function FlowNodeItem({
  node,
  selected,
  cursorActive,
  inLineage,
  dimmed,
  registerDom,
  onPointerDown,
  onHover,
  onDoubleClick,
}: {
  node: FlowNode;
  selected: boolean;
  cursorActive: boolean;
  inLineage: boolean;
  dimmed: boolean;
  registerDom: (id: string, el: HTMLDivElement | null) => void;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>, node: FlowNode) => void;
  onHover: (node: FlowNode | null) => void;
  onDoubleClick: (node: FlowNode) => void;
}) {
  const lineTag =
    node.startLine === node.endLine
      ? `L${node.startLine}`
      : `L${node.startLine}–${node.endLine}`;

  return (
    <div
      ref={(el) => registerDom(node.id, el)}
      className={[
        'ilf-node',
        `is-shape-${node.shape}`,
        `is-kind-${node.kind}`,
        selected ? 'is-selected' : '',
        cursorActive ? 'is-cursor' : '',
        inLineage ? 'is-lineage' : '',
        dimmed ? 'is-dimmed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        width: `${node.width}px`,
        height: `${node.height}px`,
        transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
      }}
      title={`${node.label}（${lineTag}）· 单击点亮代码 · Enter / ↑↓ 切换上下区块 · 双击聚焦编辑 · 可直接拖动`}
      onPointerDown={(e) => onPointerDown(e, node)}
      onPointerEnter={() => onHover(node)}
      onPointerLeave={() => onHover(null)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick(node);
      }}
    >
      {/* Stately-style initial entry curved marker for the first statement inside a compound block */}
      {node.isContainerEntry && (
        <svg
          className="ilf-entry-marker"
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
        >
          <circle cx="4" cy="4" r="2.4" fill="currentColor" />
          <path
            d="M4 6.5V11a3 3 0 0 0 3 3h8.2M12.4 11.4L15.4 14l-3 2.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}

      <NodeShapeShell
        node={node}
        highlighted={inLineage || cursorActive}
        selected={selected}
      />

      <div className="ilf-node-inner">
        {node.shape === 'hexagon' && (
          <span className="ilf-diamond-glyph" aria-hidden="true">
            ◆
          </span>
        )}
        <span className="ilf-node-label">{node.label}</span>
        <span className="ilf-node-line">{lineTag}</span>
      </div>
    </div>
  );
});

export function IdeLogicFlowCanvas({
  graph,
  cursorLine,
  cursorFollow,
  onHighlightCode,
  onToggleContainerCollapse,
  onToggleAllContainers,
  onToggleDirection,
  onResetLayout,
}: IdeLogicFlowCanvasProps) {
  const viewportElRef = useRef<HTMLDivElement>(null);
  const worldElRef = useRef<HTMLDivElement>(null);
  const zoomLabelRef = useRef<HTMLSpanElement>(null);

  // Per-node manual drag offsets preserved across text-only edits with matching structureHash
  const [userOffsets, setUserOffsets] = useState<
    Record<string, { dx: number; dy: number }>
  >({});
  const lastHashRef = useRef<string>(graph.structureHash);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(
    null,
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  // Reset manual offsets only when topology structurally changes
  useEffect(() => {
    if (lastHashRef.current !== graph.structureHash) {
      lastHashRef.current = graph.structureHash;
      setUserOffsets({});
    }
  }, [graph.structureHash]);

  // Apply user offsets onto nodes & recompute compound frames cleanly
  const { effectiveNodes, effectiveContainers } = useMemo(() => {
    const hasOffsets = Object.keys(userOffsets).length > 0;
    const effNodes = hasOffsets
      ? graph.nodes.map((n) => {
          const off = userOffsets[n.id];
          return off ? { ...n, x: n.x + off.dx, y: n.y + off.dy } : n;
        })
      : graph.nodes;
    const effContainers: FlowContainer[] = graph.containers.map((c) => ({
      ...c,
    }));
    if (hasOffsets) {
      recomputeFlowContainerBounds(effContainers, effNodes);
    }
    return { effectiveNodes: effNodes, effectiveContainers: effContainers };
  }, [graph.containers, graph.nodes, userOffsets]);

  const nodeById = useMemo(
    () => new Map(effectiveNodes.map((n) => [n.id, n])),
    [effectiveNodes],
  );

  const orderedNodes = useMemo(
    () => sortFlowNodesForTraversal(effectiveNodes, graph.direction),
    [effectiveNodes, graph.direction],
  );

  const selectedNodeIndex = useMemo(
    () =>
      selectedNodeId
        ? orderedNodes.findIndex((n) => n.id === selectedNodeId)
        : -1,
    [orderedNodes, selectedNodeId],
  );

  const routedEdges = useMemo(
    () => routeAllFlowEdges(effectiveNodes, graph.edges, graph.direction),
    [effectiveNodes, graph.direction, graph.edges],
  );

  // O(1) connected edges lookup for 60fps direct-DOM single-node drag!
  const connectedEdgesByNode = useMemo(() => {
    const map = new Map<string, FlowEdge[]>();
    for (const e of graph.edges) {
      let s = map.get(e.sourceId);
      if (!s) {
        s = [];
        map.set(e.sourceId, s);
      }
      s.push(e);
      let t = map.get(e.targetId);
      if (!t) {
        t = [];
        map.set(e.targetId, t);
      }
      t.push(e);
    }
    return map;
  }, [graph.edges]);

  // Direct DOM ref maps — ZERO React re-renders during pan, zoom, or node dragging!
  const nodeDomMapRef = useRef(new Map<string, HTMLDivElement>());
  const edgePathMapRef = useRef(new Map<string, SVGPathElement>());
  const edgeHitMapRef = useRef(new Map<string, SVGPathElement>());
  const edgeLabelMapRef = useRef(new Map<string, SVGGElement>());

  const registerNodeDom = useCallback(
    (id: string, el: HTMLDivElement | null) => {
      if (el) nodeDomMapRef.current.set(id, el);
      else nodeDomMapRef.current.delete(id);
    },
    [],
  );

  const vpRef = useRef<Viewport>({ x: 24, y: 20, zoom: 1 });
  const rafVpRef = useRef<number | null>(null);
  const hasFittedOnceRef = useRef<string>('');

  const flushViewport = useCallback(() => {
    rafVpRef.current = null;
    const vp = vpRef.current;
    if (worldElRef.current) {
      worldElRef.current.style.transform = `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})`;
    }
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(vp.zoom * 100)}%`;
    }
  }, []);

  const scheduleViewport = useCallback(
    (next: Viewport) => {
      vpRef.current = next;
      if (rafVpRef.current === null) {
        rafVpRef.current = window.requestAnimationFrame(flushViewport);
      }
    },
    [flushViewport],
  );

  const fitView = useCallback(() => {
    const host = viewportElRef.current;
    if (!host || effectiveNodes.length === 0) return;
    const rect = host.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of effectiveNodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    for (const c of effectiveContainers) {
      if (c.collapsed) continue;
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x + c.width);
      maxY = Math.max(maxY, c.y + c.height);
    }
    const contentW = Math.max(120, maxX - minX);
    const contentH = Math.max(100, maxY - minY);
    const padX = 36;
    const padTop = 32;
    const padBottom = 80; // Reserve clearance above floating bottom HUD
    const fitZoom = Math.min(
      1.04,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (rect.width - padX * 2) / contentW,
          (rect.height - padTop - padBottom) / contentH,
        ),
      ),
    );
    const zoom = Math.round(fitZoom * 100) / 100;
    const usableH = Math.max(80, rect.height - padBottom);
    const x = Math.round((rect.width - contentW * zoom) / 2 - minX * zoom);
    const y = Math.round(
      Math.max(padTop, (usableH - contentH * zoom) / 2) - minY * zoom,
    );
    scheduleViewport({ x, y, zoom });
  }, [effectiveContainers, effectiveNodes, scheduleViewport]);

  // Fit ONLY on file switch or direction switch — never hijack user's camera during typing!
  const fitKey = `${graph.title}:${graph.direction}`;
  useEffect(() => {
    if (hasFittedOnceRef.current === fitKey) return;
    hasFittedOnceRef.current = fitKey;
    const raf = window.requestAnimationFrame(fitView);
    return () => window.cancelAnimationFrame(raf);
  }, [fitKey, fitView]);

  useEffect(() => {
    return () => {
      if (rafVpRef.current !== null)
        window.cancelAnimationFrame(rafVpRef.current);
    };
  }, []);

  // Cursor-to-graph reverse highlight
  const cursorNode = useMemo(
    () =>
      cursorFollow ? findFlowNodeAtLine(effectiveNodes, cursorLine) : null,
    [cursorFollow, cursorLine, effectiveNodes],
  );

  // Active illuminated lineage (hover previews take subtle priority if nothing selected)
  const activeFocusNodeId = selectedNodeId ?? hoveredNodeId;
  const lineage = useMemo(() => {
    if (!activeFocusNodeId || !nodeById.has(activeFocusNodeId)) return null;
    return computeFlowLineage(activeFocusNodeId, graph.edges);
  }, [activeFocusNodeId, graph.edges, nodeById]);

  // Pan & single-node drag refs (100% pure DOM during drag — zero React re-renders!)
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
    node: FlowNode;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    curX: number;
    curY: number;
    moved: boolean;
    rafId: number | null;
  } | null>(null);

  const zoomAt = useCallback(
    (cx: number, cy: number, factor: number) => {
      const prev = vpRef.current;
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, Math.round(prev.zoom * factor * 1000) / 1000),
      );
      const scale = nextZoom / prev.zoom;
      scheduleViewport({
        x: Math.round(cx - (cx - prev.x) * scale),
        y: Math.round(cy - (cy - prev.y) * scale),
        zoom: nextZoom,
      });
    },
    [scheduleViewport],
  );

  const handleWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const host = viewportElRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      zoomAt(
        e.clientX - rect.left,
        e.clientY - rect.top,
        e.deltaY < 0 ? 1.1 : 0.91,
      );
    },
    [zoomAt],
  );

  const handleViewportPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (
        (e.target as HTMLElement).closest(
          '.ilf-node, .ilf-container-head, .ilf-hud, .ilf-edge-group',
        )
      ) {
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      viewportElRef.current?.classList.add('is-panning');
      panRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: vpRef.current.x,
        origY: vpRef.current.y,
        moved: false,
      };
    },
    [],
  );

  const handleNodePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, node: FlowNode) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      viewportElRef.current?.setPointerCapture(e.pointerId);
      nodeDragRef.current = {
        pointerId: e.pointerId,
        node,
        startX: e.clientX,
        startY: e.clientY,
        origX: node.x,
        origY: node.y,
        curX: node.x,
        curY: node.y,
        moved: false,
        rafId: null,
      };
    },
    [],
  );

  const handleViewportPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const nd = nodeDragRef.current;
      if (nd && nd.pointerId === e.pointerId) {
        const z = vpRef.current.zoom;
        const dx = (e.clientX - nd.startX) / z;
        const dy = (e.clientY - nd.startY) / z;
        if (!nd.moved && Math.hypot(dx, dy) > 4) {
          nd.moved = true;
          viewportElRef.current?.classList.add('is-dragging-node');
          nodeDomMapRef.current.get(nd.node.id)?.classList.add('is-dragging');
        }
        if (nd.moved) {
          nd.curX = Math.round((nd.origX + dx) / 4) * 4;
          nd.curY = Math.round((nd.origY + dy) / 4) * 4;
          if (nd.rafId === null) {
            nd.rafId = window.requestAnimationFrame(() => {
              nd.rafId = null;
              const el = nodeDomMapRef.current.get(nd.node.id);
              if (el) {
                el.style.transform = `translate3d(${nd.curX}px, ${nd.curY}px, 0)`;
              }
              // Incrementally patch ONLY edges connected to this node — <0.1ms total!
              const connected = connectedEdgesByNode.get(nd.node.id);
              if (connected) {
                const movedBox = {
                  x: nd.curX,
                  y: nd.curY,
                  width: nd.node.width,
                  height: nd.node.height,
                };
                for (const edge of connected) {
                  const src =
                    edge.sourceId === nd.node.id
                      ? movedBox
                      : nodeById.get(edge.sourceId);
                  const dst =
                    edge.targetId === nd.node.id
                      ? movedBox
                      : nodeById.get(edge.targetId);
                  if (!src || !dst) continue;
                  const r = routeSingleFlowEdge(
                    edge,
                    src,
                    dst,
                    graph.direction,
                  );
                  edgePathMapRef.current
                    .get(edge.id)
                    ?.setAttribute('d', r.pathD);
                  edgeHitMapRef.current
                    .get(edge.id)
                    ?.setAttribute('d', r.pathD);
                  edgeLabelMapRef.current
                    .get(edge.id)
                    ?.setAttribute(
                      'transform',
                      `translate(${r.labelX}, ${r.labelY})`,
                    );
                }
              }
            });
          }
        }
        return;
      }

      const pan = panRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        const dx = e.clientX - pan.startX;
        const dy = e.clientY - pan.startY;
        if (!pan.moved && Math.hypot(dx, dy) > 3) pan.moved = true;
        scheduleViewport({
          ...vpRef.current,
          x: Math.round(pan.origX + dx),
          y: Math.round(pan.origY + dy),
        });
      }
    },
    [connectedEdgesByNode, graph.direction, nodeById, scheduleViewport],
  );

  const finalizePointer = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const nd = nodeDragRef.current;
      if (nd && nd.pointerId === e.pointerId) {
        if (nd.rafId !== null) window.cancelAnimationFrame(nd.rafId);
        nodeDragRef.current = null;
        viewportElRef.current?.classList.remove('is-dragging-node');
        nodeDomMapRef.current.get(nd.node.id)?.classList.remove('is-dragging');

        if (nd.moved) {
          const baseNode = graph.nodes.find((n) => n.id === nd.node.id);
          if (baseNode) {
            const dx = nd.curX - baseNode.x;
            const dy = nd.curY - baseNode.y;
            setUserOffsets((prev) => ({ ...prev, [nd.node.id]: { dx, dy } }));
          }
        } else {
          // Single click: select node + illuminate bound source lines in IDE editor!
          setSelectedEdgeId(null);
          setSelectedContainerId(null);
          setSelectedNodeId(nd.node.id);
          viewportElRef.current?.focus({ preventScroll: true });
          onHighlightCode(
            {
              startLine: nd.node.startLine,
              endLine: nd.node.endLine,
              mode: 'selected',
              label: nd.node.label,
              kind: nd.node.kind,
            },
            true,
            false,
          );
        }
        return;
      }

      const pan = panRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        panRef.current = null;
        viewportElRef.current?.classList.remove('is-panning');
        if (!pan.moved) {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
          setSelectedContainerId(null);
          onHighlightCode(null, false, false);
        }
      }
    },
    [graph.nodes, onHighlightCode],
  );

  const handleNodeHover = useCallback(
    (node: FlowNode | null) => {
      if (nodeDragRef.current?.moved || panRef.current?.moved) return;
      setHoveredNodeId(node?.id ?? null);
      if (selectedNodeId || selectedEdgeId || selectedContainerId) return;
      if (node) {
        onHighlightCode(
          {
            startLine: node.startLine,
            endLine: node.endLine,
            mode: 'hover',
            label: node.label,
            kind: node.kind,
          },
          false,
          false,
        );
      } else {
        onHighlightCode(null, false, false);
      }
    },
    [onHighlightCode, selectedContainerId, selectedEdgeId, selectedNodeId],
  );

  const handleNodeDoubleClick = useCallback(
    (node: FlowNode) => {
      // Double-clicking a collapsed container summary node expands it immediately
      const collapsedContainer = effectiveContainers.find(
        (c) => c.collapsed && c.entryNodeId === node.id,
      );
      if (collapsedContainer) {
        onToggleContainerCollapse(collapsedContainer.id);
        return;
      }
      setSelectedNodeId(node.id);
      setSelectedEdgeId(null);
      setSelectedContainerId(null);
      onHighlightCode(
        {
          startLine: node.startLine,
          endLine: node.endLine,
          mode: 'selected',
          label: node.label,
          kind: node.kind,
        },
        true,
        true,
      );
    },
    [effectiveContainers, onHighlightCode, onToggleContainerCollapse],
  );

  const ensureNodeVisible = useCallback(
    (node: FlowNode) => {
      const host = viewportElRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;

      const vp = vpRef.current;
      const sx1 = node.x * vp.zoom + vp.x;
      const sy1 = node.y * vp.zoom + vp.y;
      const sx2 = (node.x + node.width) * vp.zoom + vp.x;
      const sy2 = (node.y + node.height) * vp.zoom + vp.y;

      const padX = 44;
      const padTop = 44;
      const padBottom = 76; // Clear the floating bottom HUD

      let nextX = vp.x;
      let nextY = vp.y;

      if (sx1 < padX) {
        nextX += padX - sx1;
      } else if (sx2 > rect.width - padX) {
        nextX -= sx2 - (rect.width - padX);
      }

      if (sy1 < padTop) {
        nextY += padTop - sy1;
      } else if (sy2 > rect.height - padBottom) {
        nextY -= sy2 - (rect.height - padBottom);
      }

      if (nextX !== vp.x || nextY !== vp.y) {
        scheduleViewport({
          x: Math.round(nextX),
          y: Math.round(nextY),
          zoom: vp.zoom,
        });
      }
    },
    [scheduleViewport],
  );

  const stepToNode = useCallback(
    (delta: 1 | -1) => {
      const next = resolveNextFlowNode({
        orderedNodes,
        containers: effectiveContainers,
        edges: graph.edges,
        selectedNodeId,
        selectedContainerId,
        selectedEdgeId,
        cursorNodeId: cursorNode?.id ?? null,
        delta,
      });
      if (!next) return;
      setSelectedNodeId(next.id);
      setSelectedEdgeId(null);
      setSelectedContainerId(null);
      ensureNodeVisible(next);
      viewportElRef.current?.focus({ preventScroll: true });
      onHighlightCode(
        {
          startLine: next.startLine,
          endLine: next.endLine,
          mode: 'selected',
          label: next.label,
          kind: next.kind,
        },
        true,
        false,
      );
    },
    [
      cursorNode?.id,
      effectiveContainers,
      ensureNodeVisible,
      graph.edges,
      onHighlightCode,
      orderedNodes,
      selectedContainerId,
      selectedEdgeId,
      selectedNodeId,
    ],
  );

  const handleEdgeClick = useCallback(
    (edge: FlowEdge) => {
      setSelectedNodeId(null);
      setSelectedContainerId(null);
      setSelectedEdgeId(edge.id);
      viewportElRef.current?.focus({ preventScroll: true });
      onHighlightCode(
        {
          startLine: edge.startLine,
          endLine: edge.endLine,
          mode: 'selected',
          label: edge.label || edge.kind,
          kind: 'edge',
        },
        true,
        false,
      );
    },
    [onHighlightCode],
  );

  const handleContainerSelect = useCallback(
    (c: FlowContainer) => {
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setSelectedContainerId(c.id);
      viewportElRef.current?.focus({ preventScroll: true });
      onHighlightCode(
        {
          startLine: c.startLine,
          endLine: c.endLine,
          mode: 'selected',
          label: c.title,
          kind: c.kind,
        },
        true,
        false,
      );
    },
    [onHighlightCode],
  );

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const targetEl = e.target as HTMLElement | null;
      const inButton = Boolean(targetEl?.closest('button'));

      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (inButton) return;
        e.preventDefault();
        e.stopPropagation();
        stepToNode(e.shiftKey ? -1 : 1);
      } else if (
        e.key === 'ArrowDown' ||
        (graph.direction === 'LR' && e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        e.stopPropagation();
        stepToNode(1);
      } else if (
        e.key === 'ArrowUp' ||
        (graph.direction === 'LR' && e.key === 'ArrowLeft')
      ) {
        e.preventDefault();
        e.stopPropagation();
        stepToNode(-1);
      } else if (e.key === 'Escape') {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setSelectedContainerId(null);
        onHighlightCode(null, false, false);
      } else if (e.key === 'f' || e.key === 'F' || e.key === '0') {
        e.preventDefault();
        fitView();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        const host = viewportElRef.current;
        if (host) zoomAt(host.clientWidth / 2, host.clientHeight / 2, 1.16);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        const host = viewportElRef.current;
        if (host) zoomAt(host.clientWidth / 2, host.clientHeight / 2, 0.86);
      }
    },
    [fitView, graph.direction, onHighlightCode, stepToNode, zoomAt],
  );

  // Fallback listener when an annotated block is actively selected and focus drifted to non-editable chrome
  useEffect(() => {
    if (!selectedNodeId && !selectedContainerId && !selectedEdgeId) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const activeEl = document.activeElement as HTMLElement | null;
      // Already handled by `.ilf-viewport` onKeyDown
      if (activeEl && viewportElRef.current?.contains(activeEl)) return;
      // Never intercept typing/navigation inside CodeMirror, inputs, or buttons
      if (
        activeEl?.closest(
          '.cm-editor, input, textarea, select, button, [contenteditable="true"]',
        )
      ) {
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        stepToNode(e.shiftKey ? -1 : 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepToNode(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepToNode(-1);
      } else if (e.key === 'Escape') {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setSelectedContainerId(null);
        onHighlightCode(null, false, false);
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [
    onHighlightCode,
    selectedContainerId,
    selectedEdgeId,
    selectedNodeId,
    stepToNode,
  ]);

  const anyContainerCollapsed = effectiveContainers.some((c) => c.collapsed);
  const svgW = Math.max(1200, graph.bounds.width + 320);
  const svgH = Math.max(1000, graph.bounds.height + 320);

  return (
    <div
      ref={viewportElRef}
      className="ilf-viewport"
      tabIndex={0}
      aria-label="IDE 静态代码逻辑流画布"
      onWheel={handleWheel}
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handleViewportPointerMove}
      onPointerUp={finalizePointer}
      onPointerCancel={finalizePointer}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={worldElRef}
        className="ilf-world"
        style={{
          transform: `translate3d(${vpRef.current.x}px, ${vpRef.current.y}px, 0) scale(${vpRef.current.zoom})`,
        }}
      >
        {/* Compound Containers (Loops / Functions / Classes — Stately Style) */}
        {effectiveContainers.map((c) => {
          if (c.collapsed) return null;
          const isSelected = selectedContainerId === c.id;
          return (
            <div
              key={c.id}
              className={`ilf-container is-${c.kind}${isSelected ? ' is-selected' : ''}`}
              style={{
                transform: `translate3d(${c.x}px, ${c.y}px, 0)`,
                width: `${c.width}px`,
                height: `${c.height}px`,
              }}
            >
              <div className="ilf-container-head">
                <button
                  type="button"
                  className="ilf-container-collapse"
                  title="收起该复合块"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleContainerCollapse(c.id);
                  }}
                >
                  ▾
                </button>
                <button
                  type="button"
                  className="ilf-container-title-btn"
                  title={`点击点亮完整代码块（${c.badge ?? ''}）`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleContainerSelect(c);
                  }}
                >
                  <strong>{c.title}</strong>
                  {c.badge && <span>{c.badge}</span>}
                </button>
              </div>
            </div>
          );
        })}

        {/* Crisp Rounded-Elbow Orthogonal SVG Edge Layer (Direct DOM Patched on Drag) */}
        <svg
          className="ilf-edge-svg"
          width={svgW}
          height={svgH}
          aria-hidden="true"
        >
          <defs>
            <marker
              id="ilf-arrow-muted"
              viewBox="0 0 10 10"
              refX="8.4"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path
                d="M 1 1.8 L 8.8 5 L 1 8.2 L 2.8 5 z"
                style={{ fill: 'var(--ilf-edge)' }}
              />
            </marker>
            <marker
              id="ilf-arrow-lit"
              viewBox="0 0 10 10"
              refX="8.4"
              refY="5"
              markerWidth="6.8"
              markerHeight="6.8"
              orient="auto-start-reverse"
            >
              <path
                d="M 1 1.8 L 8.8 5 L 1 8.2 L 2.8 5 z"
                style={{ fill: 'var(--ilf-accent)' }}
              />
            </marker>
            <marker
              id="ilf-arrow-break"
              viewBox="0 0 10 10"
              refX="8.4"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path
                d="M 1 1.8 L 8.8 5 L 1 8.2 L 2.8 5 z"
                style={{ fill: 'var(--ilf-amber)' }}
              />
            </marker>
          </defs>
          {routedEdges.map((r: RoutedFlowEdge) => {
            const isSel = selectedEdgeId === r.edge.id;
            const isHov = hoveredEdgeId === r.edge.id;
            const isLit =
              isSel ||
              isHov ||
              Boolean(lineage && lineage.edgeIds.has(r.edge.id));
            const isDim = Boolean(lineage && !isLit && !isSel && !isHov);
            const lbl = r.edge.label ?? '';
            const pillW = Math.max(32, lbl.length * 6.8 + 14);
            const markerUrl = isLit
              ? 'url(#ilf-arrow-lit)'
              : r.edge.kind === 'break'
                ? 'url(#ilf-arrow-break)'
                : 'url(#ilf-arrow-muted)';
            return (
              <g
                key={r.edge.id}
                className={`ilf-edge-group ${edgeColorClass(r.edge.kind)}${isLit ? ' is-lit' : ''}${isDim ? ' is-dimmed' : ''}`}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerEnter={() => setHoveredEdgeId(r.edge.id)}
                onPointerLeave={() => setHoveredEdgeId(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  handleEdgeClick(r.edge);
                }}
              >
                <path
                  ref={(el) => {
                    if (el) edgeHitMapRef.current.set(r.edge.id, el);
                    else edgeHitMapRef.current.delete(r.edge.id);
                  }}
                  d={r.pathD}
                  fill="none"
                  stroke="transparent"
                  strokeWidth="14"
                  className="ilf-edge-hit"
                />
                <path
                  ref={(el) => {
                    if (el) edgePathMapRef.current.set(r.edge.id, el);
                    else edgePathMapRef.current.delete(r.edge.id);
                  }}
                  d={r.pathD}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={isLit ? 2.1 : 1.45}
                  strokeDasharray={
                    r.edge.kind === 'loop_back' ? '4 3' : undefined
                  }
                  markerEnd={markerUrl}
                  className="ilf-edge-path"
                />
                {lbl && (
                  <g
                    ref={(el) => {
                      if (el) edgeLabelMapRef.current.set(r.edge.id, el);
                      else edgeLabelMapRef.current.delete(r.edge.id);
                    }}
                    transform={`translate(${r.labelX}, ${r.labelY})`}
                    className="ilf-edge-pill"
                  >
                    <rect
                      x={-pillW / 2}
                      y={-9.5}
                      width={pillW}
                      height={19}
                      rx={9.5}
                      className="ilf-edge-pill-bg"
                    />
                    <text
                      x={0}
                      y={3.4}
                      textAnchor="middle"
                      className="ilf-edge-pill-txt"
                    >
                      {lbl}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* Semantic Geometric Nodes */}
        {effectiveNodes.map((node) => {
          const isSel = selectedNodeId === node.id;
          const isCursor = cursorNode?.id === node.id;
          const inLin = Boolean(lineage && lineage.nodeIds.has(node.id));
          const isDim = Boolean(lineage && !inLin);
          return (
            <FlowNodeItem
              key={node.id}
              node={node}
              selected={isSel}
              cursorActive={isCursor}
              inLineage={inLin}
              dimmed={isDim}
              registerDom={registerNodeDom}
              onPointerDown={handleNodePointerDown}
              onHover={handleNodeHover}
              onDoubleClick={handleNodeDoubleClick}
            />
          );
        })}
      </div>

      {/* Ultra-Clean Floating Bottom HUD */}
      <div className="ilf-hud" role="toolbar" aria-label="逻辑画布工具栏">
        <button
          type="button"
          className="ilf-hud-btn"
          title="缩小 (-)"
          onClick={() => {
            const host = viewportElRef.current;
            if (host) zoomAt(host.clientWidth / 2, host.clientHeight / 2, 0.86);
          }}
        >
          −
        </button>
        <span ref={zoomLabelRef} className="ilf-hud-zoom">
          {Math.round(vpRef.current.zoom * 100)}%
        </span>
        <button
          type="button"
          className="ilf-hud-btn"
          title="放大 (+)"
          onClick={() => {
            const host = viewportElRef.current;
            if (host) zoomAt(host.clientWidth / 2, host.clientHeight / 2, 1.16);
          }}
        >
          +
        </button>
        <span className="ilf-hud-sep" aria-hidden="true" />
        <button
          type="button"
          className="ilf-hud-btn"
          title="适应视口 (F)"
          onClick={fitView}
        >
          适应
        </button>
        <button
          type="button"
          className="ilf-hud-btn"
          title={graph.direction === 'TB' ? '切换为横向流向' : '切换为纵向流向'}
          onClick={onToggleDirection}
        >
          {graph.direction === 'TB' ? '纵向 ↓' : '横向 →'}
        </button>
        {effectiveContainers.length > 0 && (
          <button
            type="button"
            className="ilf-hud-btn"
            title={anyContainerCollapsed ? '展开所有块' : '折叠循环/函数块'}
            onClick={() => onToggleAllContainers(!anyContainerCollapsed)}
          >
            {anyContainerCollapsed ? '展开块' : '折叠块'}
          </button>
        )}
        {Object.keys(userOffsets).length > 0 && (
          <button
            type="button"
            className="ilf-hud-btn"
            title="复位所有手动拖动位置"
            onClick={() => {
              setUserOffsets({});
              onResetLayout();
              window.requestAnimationFrame(fitView);
            }}
          >
            复位
          </button>
        )}
        {(selectedNodeId || selectedEdgeId || selectedContainerId) && (
          <>
            <span className="ilf-hud-sep" aria-hidden="true" />
            <button
              type="button"
              className="ilf-hud-btn"
              title="上一个标注区块（↑ / Shift+Enter）"
              aria-label="上一个标注区块"
              onClick={() => stepToNode(-1)}
            >
              ↑
            </button>
            {selectedNodeIndex >= 0 && (
              <span
                className="ilf-hud-step"
                title="按 Enter / ↓ 定位下一个区块，按 ↑ 定位上一个区块"
              >
                {selectedNodeIndex + 1}/{orderedNodes.length}
              </span>
            )}
            <button
              type="button"
              className="ilf-hud-btn"
              title="下一个标注区块（Enter / ↓）"
              aria-label="下一个标注区块"
              onClick={() => stepToNode(1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="ilf-hud-btn is-accent"
              title="清除选中与代码点亮 (Esc)"
              onClick={() => {
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
                setSelectedContainerId(null);
                onHighlightCode(null, false, false);
              }}
            >
              取消点亮
            </button>
          </>
        )}
      </div>
    </div>
  );
}
