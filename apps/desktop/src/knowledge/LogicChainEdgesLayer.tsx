import { memo, useMemo } from 'react';
import { computeLogicEdgeCurve } from './logic-chain-store';
import {
  LOGIC_CHAIN_RELATION_LABEL,
  type LogicChainDirection,
  type LogicChainEdge,
} from './logic-chain-types';

export interface NodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LogicChainEdgesLayerProps {
  markerId: string;
  edges: readonly LogicChainEdge[];
  nodeRectMap: ReadonlyMap<string, NodeRect>;
  direction: LogicChainDirection;
  selectedEdgeId: string | null;
  highlightedEdgeIds: ReadonlySet<string> | null;
  liveConnectCurve: string | null;
  onSelectEdge: (edgeId: string) => void;
}

export const LogicChainEdgesLayer = memo(function LogicChainEdgesLayer({
  markerId,
  edges,
  nodeRectMap,
  direction,
  selectedEdgeId,
  highlightedEdgeIds,
  liveConnectCurve,
  onSelectEdge,
}: LogicChainEdgesLayerProps) {
  // Compute each edge's cubic bezier + midpoint ONCE per layout update
  const computedEdges = useMemo(() => {
    const list: Array<{
      edge: LogicChainEdge;
      d: string;
      midX: number;
      midY: number;
      label: string;
    }> = [];
    for (const edge of edges) {
      const fromRect = nodeRectMap.get(edge.fromId);
      const toRect = nodeRectMap.get(edge.toId);
      if (!fromRect || !toRect) continue;
      const { d, midX, midY } = computeLogicEdgeCurve(
        fromRect,
        toRect,
        fromRect.width,
        fromRect.height,
        direction,
        toRect.width,
        toRect.height,
      );
      list.push({
        edge,
        d,
        midX,
        midY,
        label: edge.label?.trim() || LOGIC_CHAIN_RELATION_LABEL[edge.relation],
      });
    }
    return list;
  }, [direction, edges, nodeRectMap]);

  return (
    <>
      <svg className="lc-edges-svg" aria-hidden="true">
        <defs>
          <marker
            id={`lc-arrow-${markerId}`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto"
          >
            <path d="M 0 1.2 L 9 5 L 0 8.8 z" className="lc-arrow-head" />
          </marker>
          <marker
            id={`lc-arrow-hi-${markerId}`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto"
          >
            <path
              d="M 0 1.2 L 9 5 L 0 8.8 z"
              className="lc-arrow-head is-highlight"
            />
          </marker>
        </defs>

        {computedEdges.map(({ edge, d }) => {
          const isSelected = edge.id === selectedEdgeId;
          const isLineageHit = highlightedEdgeIds?.has(edge.id) ?? false;
          const isDimmed = Boolean(
            highlightedEdgeIds && !isLineageHit && !isSelected,
          );
          const useHiMarker = isSelected || isLineageHit;

          return (
            <g key={edge.id}>
              <path
                d={d}
                className="lc-edge-hit"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectEdge(edge.id);
                }}
              />
              <path
                d={d}
                className={`lc-edge-path${isSelected ? ' is-selected' : ''}${isLineageHit ? ' is-lineage' : ''}${isDimmed ? ' is-dimmed' : ''}`}
                strokeDasharray={edge.dashed ? '6 4' : undefined}
                markerEnd={`url(#${useHiMarker ? `lc-arrow-hi-${markerId}` : `lc-arrow-${markerId}`})`}
              />
            </g>
          );
        })}

        {liveConnectCurve && (
          <path
            d={liveConnectCurve}
            className="lc-edge-draft"
            markerEnd={`url(#lc-arrow-hi-${markerId})`}
          />
        )}
      </svg>

      {computedEdges.map(({ edge, midX, midY, label }) => {
        const isSelected = edge.id === selectedEdgeId;
        const isLineageHit = highlightedEdgeIds?.has(edge.id) ?? false;
        const isDimmed = Boolean(
          highlightedEdgeIds && !isLineageHit && !isSelected,
        );
        return (
          <button
            key={`pill-${edge.id}`}
            type="button"
            className={`lc-edge-pill${isSelected ? ' is-selected' : ''}${isLineageHit ? ' is-lineage' : ''}${isDimmed ? ' is-dimmed' : ''}`}
            style={{
              transform: `translate3d(${midX}px, ${midY}px, 0) translate(-50%, -50%)`,
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelectEdge(edge.id);
            }}
          >
            {label}
          </button>
        );
      })}
    </>
  );
});
