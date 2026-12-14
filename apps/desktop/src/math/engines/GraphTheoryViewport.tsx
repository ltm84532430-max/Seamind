import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { GraphTheoryResult } from '../solvers/math-solvers';

interface GraphTheoryViewportProps {
  result: GraphTheoryResult;
  currentStep: number;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
}

function edgeMatches(
  a: { from: string; to: string },
  b: { from: string; to: string },
  directed: boolean,
): boolean {
  if (a.from === b.from && a.to === b.to) return true;
  if (!directed && a.from === b.to && a.to === b.from) return true;
  return false;
}

export function GraphTheoryViewport({
  result,
  currentStep,
  onMoveNode,
}: GraphTheoryViewportProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const safeStep = Math.max(
    0,
    Math.min(Math.max(0, result.frames.length - 1), Math.round(currentStep)),
  );
  const frame = result.frames[safeStep];
  const visitedSet = new Set(frame?.visited ?? []);
  const frontierSet = new Set(frame?.frontier ?? []);
  const nodeMap = new Map(result.nodes.map((n) => [n.id, n]));

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingId || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(
      0.08,
      Math.min(0.92, (e.clientX - rect.left) / rect.width),
    );
    const ny = Math.max(
      0.08,
      Math.min(0.92, (e.clientY - rect.top) / rect.height),
    );
    onMoveNode(draggingId, nx, ny);
  };

  const viewW = 760;
  const viewH = 440;

  return (
    <div className="math-graph-viewport">
      <div className="math-graph-canvas-wrap">
        <svg
          ref={svgRef}
          className="math-graph-svg"
          viewBox={`0 0 ${viewW} ${viewH}`}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDraggingId(null)}
          onPointerLeave={() => setDraggingId(null)}
        >
          <defs>
            <marker
              id="math-graph-arrow"
              markerWidth="8"
              markerHeight="6"
              refX="19"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L8,3 L0,6 Z" className="math-graph-arrow-head" />
            </marker>
            <marker
              id="math-graph-arrow-active"
              markerWidth="8"
              markerHeight="6"
              refX="19"
              refY="3"
              orient="auto"
            >
              <path
                d="M0,0 L8,3 L0,6 Z"
                className="math-graph-arrow-head-active"
              />
            </marker>
          </defs>

          {result.edges.map((edge) => {
            const from = nodeMap.get(edge.from);
            const to = nodeMap.get(edge.to);
            if (!from || !to) return null;
            const x1 = from.x * viewW;
            const y1 = from.y * viewH;
            const x2 = to.x * viewW;
            const y2 = to.y * viewH;
            const isActive = Boolean(
              frame?.activeEdge &&
              edgeMatches(edge, frame.activeEdge, result.directed),
            );
            const isTree = Boolean(
              frame?.treeEdges.some((te) =>
                edgeMatches(edge, te, result.directed),
              ),
            );
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            return (
              <g key={edge.id}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  className={`math-graph-edge${isTree ? ' is-tree' : ''}${isActive ? ' is-active' : ''}`}
                  markerEnd={
                    result.directed
                      ? isActive || isTree
                        ? 'url(#math-graph-arrow-active)'
                        : 'url(#math-graph-arrow)'
                      : undefined
                  }
                />
                <rect
                  x={mx - 13}
                  y={my - 10}
                  width={26}
                  height={20}
                  rx={6}
                  className={`math-graph-weight-bg${isActive || isTree ? ' is-highlight' : ''}`}
                />
                <text
                  x={mx}
                  y={my + 4}
                  textAnchor="middle"
                  className="math-graph-weight-text"
                >
                  {edge.weight}
                </text>
              </g>
            );
          })}

          {result.nodes.map((node) => {
            const cx = node.x * viewW;
            const cy = node.y * viewH;
            const isCurrent = frame?.currentNode === node.id;
            const isVisited = visitedSet.has(node.id);
            const isFrontier = frontierSet.has(node.id);
            const dist = frame?.distances[node.id];
            return (
              <g
                key={node.id}
                className={`math-graph-node${isCurrent ? ' is-current' : isVisited ? ' is-visited' : isFrontier ? ' is-frontier' : ''}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDraggingId(node.id);
                }}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={18}
                  className="math-graph-node-circle"
                />
                <text
                  x={cx}
                  y={cy + 4}
                  textAnchor="middle"
                  className="math-graph-node-label"
                >
                  {node.id}
                </text>
                <text
                  x={cx}
                  y={cy + 31}
                  textAnchor="middle"
                  className="math-graph-node-dist"
                >
                  {dist === null || dist === undefined ? '∞' : `d=${dist}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {frame && (
        <div className="math-graph-status">
          <div className="math-graph-narration">
            <span className="math-graph-step-badge">
              Step {safeStep + 1} / {result.frames.length}
            </span>
            <span>{frame.message}</span>
          </div>
          <div className="math-graph-table">
            {result.nodes.map((n) => {
              const d = frame.distances[n.id];
              const p = frame.predecessors[n.id];
              const isCur = frame.currentNode === n.id;
              return (
                <div
                  key={n.id}
                  className={`math-graph-cell${isCur ? ' is-current' : ''}`}
                >
                  <span className="math-graph-cell-id">{n.id}</span>
                  <span className="math-graph-cell-val">
                    {d === null || d === undefined ? '∞' : d}
                  </span>
                  <span className="math-graph-cell-pred">
                    {p ? `← ${p}` : '·'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
