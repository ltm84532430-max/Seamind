import {
  memo,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  LogicChainEdge,
  LogicChainNode,
  LogicChainViewport,
} from './logic-chain-types';

export interface MinimapNodeRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tone: LogicChainNode['tone'];
  selected: boolean;
}

export interface LogicChainMinimapProps {
  nodes: readonly MinimapNodeRect[];
  edges: readonly LogicChainEdge[];
  viewport: LogicChainViewport;
  stageWidth: number;
  stageHeight: number;
  onPanToWorld: (worldX: number, worldY: number) => void;
}

const MAP_W = 192;
const MAP_H = 122;
const PAD = 12;

export const LogicChainMinimap = memo(function LogicChainMinimap({
  nodes,
  edges,
  viewport,
  stageWidth,
  stageHeight,
  onPanToWorld,
}: LogicChainMinimapProps) {
  const draggingRef = useRef(false);

  const bounds = useMemo(() => {
    const viewLeft = -viewport.x / viewport.zoom;
    const viewTop = -viewport.y / viewport.zoom;
    const viewRight = viewLeft + stageWidth / viewport.zoom;
    const viewBottom = viewTop + stageHeight / viewport.zoom;

    let minX = viewLeft;
    let minY = viewTop;
    let maxX = viewRight;
    let maxY = viewBottom;

    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.width > maxX) maxX = n.x + n.width;
      if (n.y + n.height > maxY) maxY = n.y + n.height;
    }

    const worldW = Math.max(240, maxX - minX);
    const worldH = Math.max(160, maxY - minY);
    const scale = Math.min(
      (MAP_W - PAD * 2) / worldW,
      (MAP_H - PAD * 2) / worldH,
    );
    const offsetX = (MAP_W - worldW * scale) / 2 - minX * scale;
    const offsetY = (MAP_H - worldH * scale) / 2 - minY * scale;

    return {
      scale,
      offsetX,
      offsetY,
      camX: viewLeft * scale + offsetX,
      camY: viewTop * scale + offsetY,
      camW: (stageWidth / viewport.zoom) * scale,
      camH: (stageHeight / viewport.zoom) * scale,
    };
  }, [nodes, stageHeight, stageWidth, viewport.x, viewport.y, viewport.zoom]);

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  if (nodes.length === 0 || stageWidth < 40 || stageHeight < 40) return null;

  const panFromClient = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const worldX = (localX - bounds.offsetX) / bounds.scale;
    const worldY = (localY - bounds.offsetY) / bounds.scale;
    onPanToWorld(worldX, worldY);
  };

  return (
    <div
      className="lc-minimap"
      aria-label="画布缩略导航图"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <svg
        width={MAP_W}
        height={MAP_H}
        viewBox={`0 0 ${MAP_W} ${MAP_H}`}
        className="lc-minimap-svg"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          panFromClient(e);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          panFromClient(e);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
      >
        {edges.map((edge) => {
          const from = byId.get(edge.fromId);
          const to = byId.get(edge.toId);
          if (!from || !to) return null;
          const x1 = (from.x + from.width / 2) * bounds.scale + bounds.offsetX;
          const y1 = (from.y + from.height / 2) * bounds.scale + bounds.offsetY;
          const x2 = (to.x + to.width / 2) * bounds.scale + bounds.offsetX;
          const y2 = (to.y + to.height / 2) * bounds.scale + bounds.offsetY;
          return (
            <line
              key={edge.id}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              className="lc-minimap-edge"
            />
          );
        })}

        {nodes.map((n) => (
          <rect
            key={n.id}
            x={n.x * bounds.scale + bounds.offsetX}
            y={n.y * bounds.scale + bounds.offsetY}
            width={Math.max(4, n.width * bounds.scale)}
            height={Math.max(3, n.height * bounds.scale)}
            rx={1.5}
            className={`lc-minimap-node tone-${n.tone}${n.selected ? ' is-selected' : ''}`}
          />
        ))}

        <rect
          x={bounds.camX}
          y={bounds.camY}
          width={Math.max(8, bounds.camW)}
          height={Math.max(6, bounds.camH)}
          rx={2}
          className="lc-minimap-camera"
        />
      </svg>
    </div>
  );
});
