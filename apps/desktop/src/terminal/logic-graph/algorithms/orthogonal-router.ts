import type {
  CodeLogicEdge,
  CodeLogicLayoutDirection,
  CodeLogicNode,
} from '../domain/types';

/* ==========================================================================
   Code Logic Graph — Multi-Port Rounded Orthogonal Router & Lineage BFS
   ========================================================================== */

export interface RoutedLogicEdge {
  edge: CodeLogicEdge;
  pathD: string;
  sourcePoint: { x: number; y: number };
  targetPoint: { x: number; y: number };
  labelPoint: { x: number; y: number };
  isBackEdge: boolean;
}

const CORNER_R = 5;

function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

function buildRoundedOrthoPath(
  pts: ReadonlyArray<{ x: number; y: number }>,
): string {
  if (pts.length < 2) return '';
  if (pts.length === 2) {
    return `M ${r1(pts[0].x)} ${r1(pts[0].y)} L ${r1(pts[1].x)} ${r1(pts[1].y)}`;
  }

  let d = `M ${r1(pts[0].x)} ${r1(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 0.5 || len2 < 0.5) continue;
    const rad = Math.min(CORNER_R, len1 / 2, len2 / 2);
    const bx = curr.x - (dx1 / len1) * rad;
    const by = curr.y - (dy1 / len1) * rad;
    const ax = curr.x + (dx2 / len2) * rad;
    const ay = curr.y + (dy2 / len2) * rad;
    d += ` L ${r1(bx)} ${r1(by)} Q ${r1(curr.x)} ${r1(curr.y)} ${r1(ax)} ${r1(ay)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${r1(last.x)} ${r1(last.y)}`;
  return d;
}

function distributedPortRatio(index: number, total: number): number {
  if (total <= 1) return 0.5;
  const span = Math.min(0.64, 0.24 * (total - 1));
  const start = 0.5 - span / 2;
  return start + (span * index) / (total - 1);
}

interface LabelRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
}

function resolveCollisionFreeLabelPoint(
  desiredX: number,
  desiredY: number,
  label: string | undefined,
  placed: LabelRect[],
  nodeRects: readonly LabelRect[] = [],
): { x: number; y: number } {
  if (!label) return { x: desiredX, y: desiredY };
  const halfW = Math.max(24, Math.min(20, label.length) * 3.8 + 10);
  const halfH = 10;

  const candidateOffsets: ReadonlyArray<[number, number]> = [
    [0, 0],
    [0, -14],
    [0, 14],
    [36, 0],
    [-36, 0],
    [0, -26],
    [0, 26],
    [48, -14],
    [-48, 14],
    [68, 0],
    [-68, 0],
  ];

  for (const [dx, dy] of candidateOffsets) {
    const cx = desiredX + dx;
    const cy = desiredY + dy;
    const rect: LabelRect = {
      x1: cx - halfW,
      y1: cy - halfH,
      x2: cx + halfW,
      y2: cy + halfH,
    };
    let collides = false;
    for (let i = 0; i < nodeRects.length; i += 1) {
      if (rectsOverlap(rect, nodeRects[i])) {
        collides = true;
        break;
      }
    }
    if (!collides) {
      for (let i = 0; i < placed.length; i += 1) {
        if (rectsOverlap(rect, placed[i])) {
          collides = true;
          break;
        }
      }
    }
    if (!collides) {
      placed.push(rect);
      return { x: r1(cx), y: r1(cy) };
    }
  }

  const fallbackRect: LabelRect = {
    x1: desiredX - halfW,
    y1: desiredY - halfH,
    x2: desiredX + halfW,
    y2: desiredY + halfH,
  };
  placed.push(fallbackRect);
  return { x: r1(desiredX), y: r1(desiredY) };
}

function pointNearNodeBorder(
  pt: { x: number; y: number },
  node: CodeLogicNode,
  tolerance = 14,
): boolean {
  const inX =
    pt.x >= node.x - tolerance && pt.x <= node.x + node.width + tolerance;
  const inY =
    pt.y >= node.y - tolerance && pt.y <= node.y + node.height + tolerance;
  return inX && inY;
}

function segmentHitsRect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  rect: LabelRect,
): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (
    maxX <= rect.x1 ||
    minX >= rect.x2 ||
    maxY <= rect.y1 ||
    minY >= rect.y2
  ) {
    return false;
  }
  return true;
}

function pathHitsObstacles(
  pts: ReadonlyArray<{ x: number; y: number }>,
  obstacles: readonly LabelRect[],
): LabelRect[] {
  const hits: LabelRect[] = [];
  for (const obs of obstacles) {
    for (let i = 0; i < pts.length - 1; i += 1) {
      if (segmentHitsRect(pts[i], pts[i + 1], obs)) {
        hits.push(obs);
        break;
      }
    }
  }
  return hits;
}

/**
 * Computes evenly spaced multi-port rounded orthogonal SVG paths for all edges.
 * Features O(1) port index lookup, lane-separated orthogonal channels, and
 * collision-free edge label placement.
 */
export function routeAllLogicEdges(
  nodes: readonly CodeLogicNode[],
  edges: readonly CodeLogicEdge[],
  direction: CodeLogicLayoutDirection,
): RoutedLogicEdge[] {
  const nodeById = new Map<string, CodeLogicNode>();
  for (const n of nodes) nodeById.set(n.id, n);

  const outGroups = new Map<string, CodeLogicEdge[]>();
  const inGroups = new Map<string, CodeLogicEdge[]>();

  for (const e of edges) {
    if (!nodeById.has(e.sourceNodeId) || !nodeById.has(e.targetNodeId))
      continue;
    let outArr = outGroups.get(e.sourceNodeId);
    if (!outArr) {
      outArr = [];
      outGroups.set(e.sourceNodeId, outArr);
    }
    outArr.push(e);
    let inArr = inGroups.get(e.targetNodeId);
    if (!inArr) {
      inArr = [];
      inGroups.set(e.targetNodeId, inArr);
    }
    inArr.push(e);
  }

  // Sort ports by opposite node's orthogonal coordinate & build O(1) port index maps
  const outPortIndex = new Map<string, number>();
  const inPortIndex = new Map<string, number>();

  for (const list of outGroups.values()) {
    list.sort((a, b) => {
      const na = nodeById.get(a.targetNodeId)!;
      const nb = nodeById.get(b.targetNodeId)!;
      return direction === 'TB' ? na.x - nb.x : na.y - nb.y;
    });
    for (let i = 0; i < list.length; i += 1) outPortIndex.set(list[i].id, i);
  }
  for (const list of inGroups.values()) {
    list.sort((a, b) => {
      const na = nodeById.get(a.sourceNodeId)!;
      const nb = nodeById.get(b.sourceNodeId)!;
      return direction === 'TB' ? na.x - nb.x : na.y - nb.y;
    });
    for (let i = 0; i < list.length; i += 1) inPortIndex.set(list[i].id, i);
  }

  // Track channel lane occupancy so parallel edges never stack on the same horizontal/vertical track
  const channelCounts = new Map<number, number>();
  const detourLaneCount = { left: 0, right: 0, top: 0, bottom: 0 };
  const placedLabels: LabelRect[] = [];
  const allNodeRects: LabelRect[] = nodes.map((n) => ({
    x1: n.x - 4,
    y1: n.y - 4,
    x2: n.x + n.width + 4,
    y2: n.y + n.height + 4,
  }));
  const routed: RoutedLogicEdge[] = [];

  for (const edge of edges) {
    const src = nodeById.get(edge.sourceNodeId);
    const dst = nodeById.get(edge.targetNodeId);
    if (!src || !dst) continue;

    // Prefer ELK.js obstacle-avoiding polyline when present and still attached to src/dst
    if (
      edge.routedPoints &&
      edge.routedPoints.length >= 2 &&
      pointNearNodeBorder(edge.routedPoints[0], src) &&
      pointNearNodeBorder(edge.routedPoints[edge.routedPoints.length - 1], dst)
    ) {
      const pts = edge.routedPoints;
      const startPt = pts[0];
      const endPt = pts[pts.length - 1];
      const isBackEdge =
        direction === 'TB'
          ? endPt.y < startPt.y - 10
          : endPt.x < startPt.x - 10;
      const labelPoint = edge.labelPosition
        ? edge.labelPosition
        : resolveCollisionFreeLabelPoint(
            (startPt.x + endPt.x) / 2,
            (startPt.y + endPt.y) / 2,
            edge.label,
            placedLabels,
            allNodeRects,
          );
      routed.push({
        edge,
        pathD: buildRoundedOrthoPath(pts),
        sourcePoint: startPt,
        targetPoint: endPt,
        labelPoint,
        isBackEdge,
      });
      continue;
    }

    const otherObstacles: LabelRect[] = [];
    for (const n of nodes) {
      if (n.id === src.id || n.id === dst.id) continue;
      otherObstacles.push({
        x1: n.x - 6,
        y1: n.y - 6,
        x2: n.x + n.width + 6,
        y2: n.y + n.height + 6,
      });
    }

    const outLen = outGroups.get(edge.sourceNodeId)?.length ?? 1;
    const inLen = inGroups.get(edge.targetNodeId)?.length ?? 1;
    const outIdx = outPortIndex.get(edge.id) ?? 0;
    const inIdx = inPortIndex.get(edge.id) ?? 0;
    const outRatio = distributedPortRatio(outIdx, outLen);
    const inRatio = distributedPortRatio(inIdx, inLen);

    if (direction === 'TB') {
      const sy = src.y + src.height;
      const ty = dst.y;
      const isBackEdge = ty < sy - 10;

      if (!isBackEdge) {
        const sx = src.x + src.width * outRatio;
        const tx = dst.x + dst.width * inRatio;
        const rawMidY = sy + (ty - sy) * 0.5;
        const bandKey = Math.round(rawMidY / 20);
        const laneSeq = channelCounts.get(bandKey) ?? 0;
        channelCounts.set(bandKey, laneSeq + 1);
        const laneStep =
          laneSeq === 0
            ? 0
            : (laneSeq % 2 === 1 ? -1 : 1) * Math.ceil(laneSeq / 2) * 7;
        const maxOffset = Math.max(0, (ty - sy) * 0.32 - 8);
        const clampedOffset = Math.max(
          -maxOffset,
          Math.min(maxOffset, laneStep),
        );
        const midY = rawMidY + clampedOffset;

        let pts =
          Math.abs(sx - tx) < 1.5
            ? [
                { x: sx, y: sy },
                { x: tx, y: ty },
              ]
            : [
                { x: sx, y: sy },
                { x: sx, y: midY },
                { x: tx, y: midY },
                { x: tx, y: ty },
              ];

        let labelAnchor = { x: (sx + tx) / 2, y: midY };

        // Obstacle avoidance: detour around intermediate cards via clean left/right side spine
        const hits = pathHitsObstacles(pts, otherObstacles);
        if (hits.length > 0) {
          const minObsX = Math.min(...hits.map((h) => h.x1));
          const maxObsX = Math.max(...hits.map((h) => h.x2));
          const avgX = (sx + tx) / 2;
          const goRight = Math.abs(maxObsX - avgX) <= Math.abs(avgX - minObsX);
          const lane = goRight
            ? detourLaneCount.right++
            : detourLaneCount.left++;
          const detourX = goRight
            ? maxObsX + 20 + (lane % 5) * 14
            : minObsX - 20 - (lane % 5) * 14;
          const stubOutY = sy + 14;
          const stubInY = ty - 14;
          pts = [
            { x: sx, y: sy },
            { x: sx, y: stubOutY },
            { x: detourX, y: stubOutY },
            { x: detourX, y: stubInY },
            { x: tx, y: stubInY },
            { x: tx, y: ty },
          ];
          labelAnchor = { x: detourX, y: (stubOutY + stubInY) / 2 };
        }

        const labelPoint = resolveCollisionFreeLabelPoint(
          labelAnchor.x,
          labelAnchor.y,
          edge.label,
          placedLabels,
          allNodeRects,
        );
        routed.push({
          edge,
          pathD: buildRoundedOrthoPath(pts),
          sourcePoint: { x: sx, y: sy },
          targetPoint: { x: tx, y: ty },
          labelPoint,
          isBackEdge: false,
        });
      } else {
        // Loopback channel on right margin
        const sx = src.x + src.width;
        const syMid = src.y + src.height * 0.5;
        const tx = dst.x + dst.width;
        const tyMid = dst.y + dst.height * 0.5;
        const channelX = Math.max(sx, tx) + 34 + (outIdx % 3) * 14;
        const pts = [
          { x: sx, y: syMid },
          { x: channelX, y: syMid },
          { x: channelX, y: tyMid },
          { x: tx, y: tyMid },
        ];
        const labelPoint = resolveCollisionFreeLabelPoint(
          channelX,
          (syMid + tyMid) / 2,
          edge.label,
          placedLabels,
          allNodeRects,
        );
        routed.push({
          edge,
          pathD: buildRoundedOrthoPath(pts),
          sourcePoint: { x: sx, y: syMid },
          targetPoint: { x: tx, y: tyMid },
          labelPoint,
          isBackEdge: true,
        });
      }
    } else {
      const sx = src.x + src.width;
      const tx = dst.x;
      const isBackEdge = tx < sx - 10;

      if (!isBackEdge) {
        const sy = src.y + src.height * outRatio;
        const ty = dst.y + dst.height * inRatio;
        const rawMidX = sx + (tx - sx) * 0.5;
        const bandKey = Math.round(rawMidX / 20);
        const laneSeq = channelCounts.get(bandKey) ?? 0;
        channelCounts.set(bandKey, laneSeq + 1);
        const laneStep =
          laneSeq === 0
            ? 0
            : (laneSeq % 2 === 1 ? -1 : 1) * Math.ceil(laneSeq / 2) * 8;
        const maxOffset = Math.max(0, (tx - sx) * 0.32 - 8);
        const clampedOffset = Math.max(
          -maxOffset,
          Math.min(maxOffset, laneStep),
        );
        const midX = rawMidX + clampedOffset;

        let pts =
          Math.abs(sy - ty) < 1.5
            ? [
                { x: sx, y: sy },
                { x: tx, y: ty },
              ]
            : [
                { x: sx, y: sy },
                { x: midX, y: sy },
                { x: midX, y: ty },
                { x: tx, y: ty },
              ];
        let labelAnchor = { x: midX, y: (sy + ty) / 2 };

        // Obstacle avoidance for LR: detour cleanly above or below intermediate cards
        const hits = pathHitsObstacles(pts, otherObstacles);
        if (hits.length > 0) {
          const minObsY = Math.min(...hits.map((h) => h.y1));
          const maxObsY = Math.max(...hits.map((h) => h.y2));
          const avgY = (sy + ty) / 2;
          const goBottom = Math.abs(maxObsY - avgY) <= Math.abs(avgY - minObsY);
          const lane = goBottom
            ? detourLaneCount.bottom++
            : detourLaneCount.top++;
          const detourY = goBottom
            ? maxObsY + 20 + (lane % 5) * 14
            : minObsY - 20 - (lane % 5) * 14;
          const stubOutX = sx + 14;
          const stubInX = tx - 14;
          pts = [
            { x: sx, y: sy },
            { x: stubOutX, y: sy },
            { x: stubOutX, y: detourY },
            { x: stubInX, y: detourY },
            { x: stubInX, y: ty },
            { x: tx, y: ty },
          ];
          labelAnchor = { x: (stubOutX + stubInX) / 2, y: detourY };
        }

        const labelPoint = resolveCollisionFreeLabelPoint(
          labelAnchor.x,
          labelAnchor.y,
          edge.label,
          placedLabels,
          allNodeRects,
        );
        routed.push({
          edge,
          pathD: buildRoundedOrthoPath(pts),
          sourcePoint: { x: sx, y: sy },
          targetPoint: { x: tx, y: ty },
          labelPoint,
          isBackEdge: false,
        });
      } else {
        const sxMid = src.x + src.width * 0.5;
        const syBot = src.y + src.height;
        const txMid = dst.x + dst.width * 0.5;
        const tyBot = dst.y + dst.height;
        const channelY = Math.max(syBot, tyBot) + 34 + (outIdx % 3) * 14;
        const pts = [
          { x: sxMid, y: syBot },
          { x: sxMid, y: channelY },
          { x: txMid, y: channelY },
          { x: txMid, y: tyBot },
        ];
        const labelPoint = resolveCollisionFreeLabelPoint(
          (sxMid + txMid) / 2,
          channelY,
          edge.label,
          placedLabels,
          allNodeRects,
        );
        routed.push({
          edge,
          pathD: buildRoundedOrthoPath(pts),
          sourcePoint: { x: sxMid, y: syBot },
          targetPoint: { x: txMid, y: tyBot },
          labelPoint,
          isBackEdge: true,
        });
      }
    }
  }

  return routed;
}

export interface LineageSubgraph {
  focusNodeId: string;
  upstreamNodeIds: Set<string>;
  downstreamNodeIds: Set<string>;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
}

/**
 * Dual-direction BFS computing complete upstream provenance and downstream blast radius
 * from any focused node in strict O(V + E) using head-pointer queues.
 */
export function computeLineageSubgraph(
  focusNodeId: string,
  edges: readonly CodeLogicEdge[],
): LineageSubgraph {
  const inEdges = new Map<string, CodeLogicEdge[]>();
  const outEdges = new Map<string, CodeLogicEdge[]>();
  for (const e of edges) {
    let iArr = inEdges.get(e.targetNodeId);
    if (!iArr) {
      iArr = [];
      inEdges.set(e.targetNodeId, iArr);
    }
    iArr.push(e);
    let oArr = outEdges.get(e.sourceNodeId);
    if (!oArr) {
      oArr = [];
      outEdges.set(e.sourceNodeId, oArr);
    }
    oArr.push(e);
  }

  const upstreamNodeIds = new Set<string>();
  const downstreamNodeIds = new Set<string>();
  const highlightedEdgeIds = new Set<string>();

  // Walk upstream (O(V + E) head pointer)
  const upQueue = [focusNodeId];
  const upVisited = new Set([focusNodeId]);
  let upHead = 0;
  while (upHead < upQueue.length) {
    const cur = upQueue[upHead++];
    for (const e of inEdges.get(cur) ?? []) {
      highlightedEdgeIds.add(e.id);
      if (!upVisited.has(e.sourceNodeId)) {
        upVisited.add(e.sourceNodeId);
        upstreamNodeIds.add(e.sourceNodeId);
        upQueue.push(e.sourceNodeId);
      }
    }
  }

  // Walk downstream (O(V + E) head pointer)
  const dnQueue = [focusNodeId];
  const dnVisited = new Set([focusNodeId]);
  let dnHead = 0;
  while (dnHead < dnQueue.length) {
    const cur = dnQueue[dnHead++];
    for (const e of outEdges.get(cur) ?? []) {
      highlightedEdgeIds.add(e.id);
      if (!dnVisited.has(e.targetNodeId)) {
        dnVisited.add(e.targetNodeId);
        downstreamNodeIds.add(e.targetNodeId);
        dnQueue.push(e.targetNodeId);
      }
    }
  }

  const highlightedNodeIds = new Set<string>([
    focusNodeId,
    ...upstreamNodeIds,
    ...downstreamNodeIds,
  ]);

  return {
    focusNodeId,
    upstreamNodeIds,
    downstreamNodeIds,
    highlightedNodeIds,
    highlightedEdgeIds,
  };
}
