/**
 * OOP Domain Aggregate managing Whiteboard nodes, edges, strokes, and spatial culling.
 */

import type { Rect2D } from '../whiteboard-geometry';
import type {
  WhiteboardEdge,
  WhiteboardNode,
  WhiteboardStroke,
} from '../whiteboard-types';
import { WhiteboardSpatialIndex } from './WhiteboardSpatialIndex';

interface IndexedStroke {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  stroke: WhiteboardStroke;
}

export class WhiteboardSceneModel {
  private readonly nodeIndex = new WhiteboardSpatialIndex<WhiteboardNode>(256);
  private readonly strokeIndex = new WhiteboardSpatialIndex<IndexedStroke>(256);
  private readonly nodeMap = new Map<string, WhiteboardNode>();
  private edges: readonly WhiteboardEdge[] = [];

  sync(
    nodes: readonly WhiteboardNode[],
    edges: readonly WhiteboardEdge[],
    strokes: readonly WhiteboardStroke[],
  ): void {
    this.nodeMap.clear();
    for (const n of nodes) {
      this.nodeMap.set(n.id, n);
    }
    this.nodeIndex.rebuild(nodes);
    this.edges = edges;

    const indexedStrokes: IndexedStroke[] = [];
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of stroke.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const pad = Math.max(4, stroke.width);
      indexedStrokes.push({
        id: stroke.id,
        x: minX - pad,
        y: minY - pad,
        width: Math.max(1, maxX - minX + pad * 2),
        height: Math.max(1, maxY - minY + pad * 2),
        stroke,
      });
    }
    this.strokeIndex.rebuild(indexedStrokes);
  }

  getNode(id: string): WhiteboardNode | undefined {
    return this.nodeMap.get(id);
  }

  queryVisibleNodes(viewportWorld: Rect2D, margin = 180): WhiteboardNode[] {
    return this.nodeIndex.queryRect(viewportWorld, margin);
  }

  queryVisibleStrokes(viewportWorld: Rect2D, margin = 120): WhiteboardStroke[] {
    return this.strokeIndex
      .queryRect(viewportWorld, margin)
      .map((entry) => entry.stroke);
  }

  queryVisibleEdges(visibleNodeIds: ReadonlySet<string>): WhiteboardEdge[] {
    const out: WhiteboardEdge[] = [];
    for (const edge of this.edges) {
      if (
        visibleNodeIds.has(edge.fromNode) ||
        visibleNodeIds.has(edge.toNode)
      ) {
        out.push(edge);
      }
    }
    return out;
  }
}
