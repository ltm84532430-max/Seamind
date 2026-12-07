import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  type CodeLogicEdge,
  type CodeLogicGraphDocument,
  type CodeLogicGroup,
  type CodeLogicLayoutDirection,
  type CodeLogicNode,
  type CodeLogicViewport,
} from '../domain/types';

/* ==========================================================================
   Code Logic Graph — Deterministic Sugiyama Compound DAG Layered Layout
   Phases:
   1. Cycle breaking via DFS (marks back-edges so ranking stays strictly acyclic)
   2. Longest-path topological rank assignment
   3. 4-pass forward/backward barycenter crossing minimization
   4. Coordinate assignment (TB or LR) + padded swimlane group bounds
   5. Fit-to-viewport framing math
   ========================================================================== */

const RANK_GAP_TB = 58;
const NODE_GAP_TB = 40;
const RANK_GAP_LR = 82;
const NODE_GAP_LR = 32;
const GROUP_PAD_X = 22;
const GROUP_PAD_TOP = 46;
const GROUP_PAD_BOTTOM = 26;
const ORIGIN_X = 48;
const ORIGIN_Y = 48;

/**
 * Computes a guaranteed-safe rendered height for a semantic node card so cards
 * with I/O ribbons, telemetry footers, or risk notes NEVER overflow their swimlane frame.
 */
export function estimateRenderedNodeHeight(node: CodeLogicNode): number {
  let minH = 98;
  const hasIo =
    (node.inputs && node.inputs.length > 0) ||
    (node.outputs && node.outputs.length > 0);
  if (hasIo) minH += 22;
  const hasTelemetry =
    node.metrics?.executionStatus === 'success' ||
    node.metrics?.executionStatus === 'error' ||
    Boolean(node.metrics?.riskNote);
  if (hasTelemetry) minH += 24;
  return Math.max(node.height || DEFAULT_NODE_HEIGHT, minH);
}

export interface LayoutLogicGraphOptions {
  direction?: CodeLogicLayoutDirection;
  preservePinned?: boolean;
}

/** Identifies back-edges via deterministic DFS so the remaining graph is a strict DAG. */
export function findCycleBackEdgeIds(
  nodes: readonly CodeLogicNode[],
  edges: readonly CodeLogicEdge[],
): Set<string> {
  const outMap = new Map<string, CodeLogicEdge[]>();
  for (const n of nodes) outMap.set(n.id, []);
  for (const e of edges) {
    if (e.sourceNodeId === e.targetNodeId) continue;
    outMap.get(e.sourceNodeId)?.push(e);
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const backEdgeIds = new Set<string>();

  const dfs = (u: string) => {
    state.set(u, 1);
    const outgoing = outMap.get(u) ?? [];
    for (const edge of outgoing) {
      const v = edge.targetNodeId;
      const st = state.get(v) ?? 0;
      if (st === 1) {
        backEdgeIds.add(edge.id);
      } else if (st === 0) {
        dfs(v);
      }
    }
    state.set(u, 2);
  };

  for (const n of nodes) {
    if ((state.get(n.id) ?? 0) === 0) dfs(n.id);
  }
  return backEdgeIds;
}

/** Computes deterministic longest-path layer indices on the acyclic DAG. */
function assignLayers(
  nodes: readonly CodeLogicNode[],
  dagEdges: readonly CodeLogicEdge[],
): Map<string, number> {
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  const orderIdx = new Map<string, number>();

  nodes.forEach((n, idx) => {
    inDegree.set(n.id, 0);
    children.set(n.id, []);
    orderIdx.set(n.id, idx);
  });

  for (const e of dagEdges) {
    if (!children.has(e.sourceNodeId) || !inDegree.has(e.targetNodeId))
      continue;
    children.get(e.sourceNodeId)!.push(e.targetNodeId);
    inDegree.set(e.targetNodeId, (inDegree.get(e.targetNodeId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) queue.push(n.id);
  }

  const layer = new Map<string, number>();
  for (const n of nodes) layer.set(n.id, 0);

  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    const uLayer = layer.get(u) ?? 0;
    for (const v of children.get(u) ?? []) {
      const nextRank = Math.max(layer.get(v) ?? 0, uLayer + 1);
      layer.set(v, nextRank);
      const rem = (inDegree.get(v) ?? 1) - 1;
      inDegree.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }

  // Group cohesion nudge: keep disconnected cells stacked cleanly in cell order
  const maxLayerByGroup = new Map<string, number>();
  for (const n of nodes) {
    const g = n.groupId ?? '__root__';
    const r = layer.get(n.id) ?? 0;
    maxLayerByGroup.set(g, Math.max(maxLayerByGroup.get(g) ?? 0, r));
  }

  // Ensure nodes without edges still follow source anchor order when sharing a group
  const hasEdge = new Set<string>();
  for (const e of dagEdges) {
    hasEdge.add(e.sourceNodeId);
    hasEdge.add(e.targetNodeId);
  }

  const isolatedByGroup = new Map<string, CodeLogicNode[]>();
  for (const n of nodes) {
    if (!hasEdge.has(n.id)) {
      const g = n.groupId ?? '__root__';
      const arr = isolatedByGroup.get(g) ?? [];
      arr.push(n);
      isolatedByGroup.set(g, arr);
    }
  }
  for (const [, isoNodes] of isolatedByGroup.entries()) {
    isoNodes.sort(
      (a, b) => (orderIdx.get(a.id) ?? 0) - (orderIdx.get(b.id) ?? 0),
    );
    isoNodes.forEach((n, i) => {
      if (isoNodes.length > 3) {
        layer.set(n.id, Math.floor(i / 3));
      }
    });
  }

  return layer;
}

/** Counts adjacent-layer edge crossings for early-exit convergence checks. */
function countTotalCrossings(
  ranks: readonly string[][],
  children: ReadonlyMap<string, string[]>,
): number {
  let total = 0;
  const posA = new Map<string, number>();
  const posB = new Map<string, number>();

  for (let r = 0; r < ranks.length - 1; r += 1) {
    posA.clear();
    posB.clear();
    const upper = ranks[r];
    const lower = ranks[r + 1];
    for (let i = 0; i < upper.length; i += 1) posA.set(upper[i], i);
    for (let i = 0; i < lower.length; i += 1) posB.set(lower[i], i);

    const pairs: Array<[number, number]> = [];
    for (const u of upper) {
      const ui = posA.get(u)!;
      const ch = children.get(u);
      if (!ch) continue;
      for (const v of ch) {
        const vi = posB.get(v);
        if (vi !== undefined) pairs.push([ui, vi]);
      }
    }
    for (let i = 0; i < pairs.length; i += 1) {
      const [u1, v1] = pairs[i];
      for (let j = i + 1; j < pairs.length; j += 1) {
        const [u2, v2] = pairs[j];
        if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) total += 1;
      }
    }
  }
  return total;
}

/** Adaptive barycenter sorting with early-exit once crossings converge to 0 or plateau. */
function minimizeCrossings(
  ranks: string[][],
  dagEdges: readonly CodeLogicEdge[],
  groupOrderMap: ReadonlyMap<string, number>,
  nodeById: ReadonlyMap<string, CodeLogicNode>,
): void {
  if (ranks.length <= 1 || dagEdges.length === 0) return;

  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const e of dagEdges) {
    let p = parents.get(e.targetNodeId);
    if (!p) {
      p = [];
      parents.set(e.targetNodeId, p);
    }
    p.push(e.sourceNodeId);
    let c = children.get(e.sourceNodeId);
    if (!c) {
      c = [];
      children.set(e.sourceNodeId, c);
    }
    c.push(e.targetNodeId);
  }

  let bestCrossings = countTotalCrossings(ranks, children);
  if (bestCrossings === 0) return;

  const neighborOrder = new Map<string, number>();
  const currentPos = new Map<string, number>();
  const bary = new Map<string, number>();

  const sortRankByNeighbors = (
    rankIdx: number,
    neighborRankIdx: number,
    neighborMap: Map<string, string[]>,
  ) => {
    const rank = ranks[rankIdx];
    if (rank.length <= 1) return;
    neighborOrder.clear();
    currentPos.clear();
    bary.clear();

    const nbRank = ranks[neighborRankIdx];
    for (let i = 0; i < nbRank.length; i += 1) neighborOrder.set(nbRank[i], i);
    for (let i = 0; i < rank.length; i += 1) currentPos.set(rank[i], i);

    for (const id of rank) {
      const nbs = neighborMap.get(id);
      if (nbs && nbs.length > 0) {
        let sum = 0;
        let count = 0;
        for (const nb of nbs) {
          const pos = neighborOrder.get(nb);
          if (pos !== undefined) {
            sum += pos;
            count += 1;
          }
        }
        bary.set(id, count > 0 ? sum / count : (currentPos.get(id) ?? 0));
      } else {
        bary.set(id, currentPos.get(id) ?? 0);
      }
    }

    rank.sort((a, b) => {
      const diff = (bary.get(a) ?? 0) - (bary.get(b) ?? 0);
      if (Math.abs(diff) > 0.001) return diff;
      const ga = groupOrderMap.get(nodeById.get(a)?.groupId ?? '') ?? 999;
      const gb = groupOrderMap.get(nodeById.get(b)?.groupId ?? '') ?? 999;
      if (ga !== gb) return ga - gb;
      return (currentPos.get(a) ?? 0) - (currentPos.get(b) ?? 0);
    });
  };

  for (let pass = 0; pass < 4; pass += 1) {
    for (let r = 1; r < ranks.length; r += 1) {
      sortRankByNeighbors(r, r - 1, parents);
    }
    for (let r = ranks.length - 2; r >= 0; r -= 1) {
      sortRankByNeighbors(r, r + 1, children);
    }
    const nextCrossings = countTotalCrossings(ranks, children);
    if (nextCrossings === 0 || nextCrossings >= bestCrossings) break;
    bestCrossings = nextCrossings;
  }
}

/** Single-pass O(V + G) swimlane group bounding box computation (safe for 60fps drag). */
export function computeGroupBounds(
  groups: readonly CodeLogicGroup[],
  nodes: readonly CodeLogicNode[],
): CodeLogicGroup[] {
  const accByGroup = new Map<
    string,
    { minX: number; minY: number; maxX: number; maxY: number }
  >();

  for (const n of nodes) {
    if (!n.groupId) continue;
    const acc = accByGroup.get(n.groupId);
    const nx2 = n.x + n.width;
    const ny2 = n.y + estimateRenderedNodeHeight(n);
    if (!acc) {
      accByGroup.set(n.groupId, {
        minX: n.x,
        minY: n.y,
        maxX: nx2,
        maxY: ny2,
      });
    } else {
      if (n.x < acc.minX) acc.minX = n.x;
      if (n.y < acc.minY) acc.minY = n.y;
      if (nx2 > acc.maxX) acc.maxX = nx2;
      if (ny2 > acc.maxY) acc.maxY = ny2;
    }
  }

  return groups.map((group) => {
    const acc = accByGroup.get(group.id);
    if (!acc) return { ...group, bounds: undefined };
    return {
      ...group,
      bounds: {
        x: Math.round(acc.minX - GROUP_PAD_X),
        y: Math.round(acc.minY - GROUP_PAD_TOP),
        width: Math.round(acc.maxX - acc.minX + GROUP_PAD_X * 2),
        height: Math.round(
          acc.maxY - acc.minY + GROUP_PAD_TOP + GROUP_PAD_BOTTOM,
        ),
      },
    };
  });
}

/**
 * Runs deterministic Sugiyama layered layout on a CodeLogicGraphDocument.
 * Groups nodes by cell/module swimlane cleanly with center-axis alignment.
 */
export function layoutLogicGraph(
  doc: CodeLogicGraphDocument,
  options: LayoutLogicGraphOptions = {},
): CodeLogicGraphDocument {
  const direction = options.direction ?? doc.direction ?? 'TB';
  const preservePinned = options.preservePinned ?? false;
  if (doc.nodes.length === 0) {
    return { ...doc, direction, groups: computeGroupBounds(doc.groups, []) };
  }

  const normalizedNodes = doc.nodes.map((n) => ({
    ...n,
    width: n.width || DEFAULT_NODE_WIDTH,
    height: estimateRenderedNodeHeight(n),
  }));
  const nodeById = new Map(normalizedNodes.map((n) => [n.id, n]));
  const groupOrderMap = new Map(doc.groups.map((g, i) => [g.id, i]));

  const backEdgeIds = findCycleBackEdgeIds(normalizedNodes, doc.edges);
  const dagEdges = doc.edges.filter(
    (e) => e.sourceNodeId !== e.targetNodeId && !backEdgeIds.has(e.id),
  );

  // Lay out per group block in clean centered swimlanes when multiple groups exist
  const hasMultipleGroups = doc.groups.length > 1;
  const positioned = new Map<string, { x: number; y: number }>();

  if (hasMultipleGroups) {
    // Single O(V) pass to bucket nodes by groupId instead of O(G * V) filter scans
    const membersByGroup = new Map<string, CodeLogicNode[]>();
    const ungrouped: CodeLogicNode[] = [];
    for (const n of normalizedNodes) {
      if (n.groupId && groupOrderMap.has(n.groupId)) {
        let arr = membersByGroup.get(n.groupId);
        if (!arr) {
          arr = [];
          membersByGroup.set(n.groupId, arr);
        }
        arr.push(n);
      } else {
        ungrouped.push(n);
      }
    }

    // Also pre-bucket intra-group edges in O(E)
    const edgesByGroup = new Map<string, CodeLogicEdge[]>();
    const ungroupedEdges: CodeLogicEdge[] = [];
    for (const e of dagEdges) {
      const sg = nodeById.get(e.sourceNodeId)?.groupId;
      const tg = nodeById.get(e.targetNodeId)?.groupId;
      if (sg && sg === tg && groupOrderMap.has(sg)) {
        let arr = edgesByGroup.get(sg);
        if (!arr) {
          arr = [];
          edgesByGroup.set(sg, arr);
        }
        arr.push(e);
      } else if (
        (!sg || !groupOrderMap.has(sg)) &&
        (!tg || !groupOrderMap.has(tg))
      ) {
        ungroupedEdges.push(e);
      }
    }

    interface PlannedBlock {
      ranks: string[][];
      crossSizes: number[];
      maxCrossSize: number;
    }

    const planSubgraph = (
      subNodes: CodeLogicNode[],
      subEdges: CodeLogicEdge[],
    ): PlannedBlock | null => {
      if (subNodes.length === 0) return null;
      const layers = assignLayers(subNodes, subEdges);
      let maxLayer = 0;
      for (const r of layers.values()) {
        if (r > maxLayer) maxLayer = r;
      }
      const ranks: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
      for (const n of subNodes) {
        ranks[layers.get(n.id) ?? 0].push(n.id);
      }
      minimizeCrossings(ranks, subEdges, groupOrderMap, nodeById);

      const crossSizes = ranks.map((ids) =>
        ids.reduce(
          (sum, id, idx) =>
            sum +
            (direction === 'TB'
              ? (nodeById.get(id)?.width ?? DEFAULT_NODE_WIDTH)
              : (nodeById.get(id)?.height ?? DEFAULT_NODE_HEIGHT)) +
            (idx > 0 ? (direction === 'TB' ? NODE_GAP_TB : NODE_GAP_LR) : 0),
          0,
        ),
      );
      const maxCrossSize = Math.max(
        ...crossSizes,
        direction === 'TB' ? DEFAULT_NODE_WIDTH : DEFAULT_NODE_HEIGHT,
      );
      return { ranks, crossSizes, maxCrossSize };
    };

    const plannedBlocks: PlannedBlock[] = [];
    for (const g of doc.groups) {
      const members = membersByGroup.get(g.id);
      if (!members || members.length === 0) continue;
      const block = planSubgraph(members, edgesByGroup.get(g.id) ?? []);
      if (block) plannedBlocks.push(block);
    }
    if (ungrouped.length > 0) {
      const block = planSubgraph(ungrouped, ungroupedEdges);
      if (block) plannedBlocks.push(block);
    }

    // Align all swimlanes around a shared architectural center axis
    const globalCrossMax = plannedBlocks.reduce(
      (max, blk) => Math.max(max, blk.maxCrossSize),
      direction === 'TB' ? DEFAULT_NODE_WIDTH : DEFAULT_NODE_HEIGHT,
    );

    let cursorPrimary = direction === 'TB' ? ORIGIN_Y : ORIGIN_X;
    for (const block of plannedBlocks) {
      if (direction === 'TB') {
        let y = cursorPrimary + GROUP_PAD_TOP;
        for (let r = 0; r < block.ranks.length; r += 1) {
          const ids = block.ranks[r];
          let x =
            ORIGIN_X + GROUP_PAD_X + (globalCrossMax - block.crossSizes[r]) / 2;
          let rankH = 0;
          for (const id of ids) {
            const node = nodeById.get(id)!;
            positioned.set(id, { x: Math.round(x), y: Math.round(y) });
            x += node.width + NODE_GAP_TB;
            if (node.height > rankH) rankH = node.height;
          }
          y += rankH + RANK_GAP_TB;
        }
        cursorPrimary = y - RANK_GAP_TB + GROUP_PAD_BOTTOM + 52;
      } else {
        let x = cursorPrimary + GROUP_PAD_X;
        for (let r = 0; r < block.ranks.length; r += 1) {
          const ids = block.ranks[r];
          let y =
            ORIGIN_Y +
            GROUP_PAD_TOP +
            (globalCrossMax - block.crossSizes[r]) / 2;
          let rankW = 0;
          for (const id of ids) {
            const node = nodeById.get(id)!;
            positioned.set(id, { x: Math.round(x), y: Math.round(y) });
            y += node.height + NODE_GAP_LR;
            if (node.width > rankW) rankW = node.width;
          }
          x += rankW + RANK_GAP_LR;
        }
        cursorPrimary = x - RANK_GAP_LR + GROUP_PAD_X + 62;
      }
    }
  } else {
    const layers = assignLayers(normalizedNodes, dagEdges);
    let maxLayer = 0;
    for (const r of layers.values()) maxLayer = Math.max(maxLayer, r);
    const ranks: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
    for (const n of normalizedNodes) {
      ranks[layers.get(n.id) ?? 0].push(n.id);
    }
    minimizeCrossings(ranks, dagEdges, groupOrderMap, nodeById);

    if (direction === 'TB') {
      const rankWidths = ranks.map((ids) =>
        ids.reduce(
          (sum, id, idx) =>
            sum +
            (nodeById.get(id)?.width ?? DEFAULT_NODE_WIDTH) +
            (idx > 0 ? NODE_GAP_TB : 0),
          0,
        ),
      );
      const maxRankW = Math.max(...rankWidths, DEFAULT_NODE_WIDTH);
      let y = ORIGIN_Y + GROUP_PAD_TOP;
      for (let r = 0; r < ranks.length; r += 1) {
        const ids = ranks[r];
        let x = ORIGIN_X + GROUP_PAD_X + (maxRankW - rankWidths[r]) / 2;
        let rankH = 0;
        for (const id of ids) {
          const node = nodeById.get(id)!;
          positioned.set(id, { x: Math.round(x), y: Math.round(y) });
          x += node.width + NODE_GAP_TB;
          rankH = Math.max(rankH, node.height);
        }
        y += rankH + RANK_GAP_TB;
      }
    } else {
      const rankHeights = ranks.map((ids) =>
        ids.reduce(
          (sum, id, idx) =>
            sum +
            (nodeById.get(id)?.height ?? DEFAULT_NODE_HEIGHT) +
            (idx > 0 ? NODE_GAP_LR : 0),
          0,
        ),
      );
      const maxRankH = Math.max(...rankHeights, DEFAULT_NODE_HEIGHT);
      let x = ORIGIN_X + GROUP_PAD_X;
      for (let r = 0; r < ranks.length; r += 1) {
        const ids = ranks[r];
        let y = ORIGIN_Y + GROUP_PAD_TOP + (maxRankH - rankHeights[r]) / 2;
        let rankW = 0;
        for (const id of ids) {
          const node = nodeById.get(id)!;
          positioned.set(id, { x: Math.round(x), y: Math.round(y) });
          y += node.height + NODE_GAP_LR;
          rankW = Math.max(rankW, node.width);
        }
        x += rankW + RANK_GAP_LR;
      }
    }
  }

  const nextNodes = normalizedNodes.map((node) => {
    if (preservePinned && node.pinnedPosition) return node;
    const pos = positioned.get(node.id);
    if (!pos) return node;
    return { ...node, x: pos.x, y: pos.y, pinnedPosition: false };
  });

  return {
    ...doc,
    direction,
    nodes: nextNodes,
    groups: computeGroupBounds(doc.groups, nextNodes),
  };
}

export function computeLogicGraphWorldBounds(doc: CodeLogicGraphDocument): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const g of doc.groups) {
    if (!g.bounds) continue;
    minX = Math.min(minX, g.bounds.x);
    minY = Math.min(minY, g.bounds.y);
    maxX = Math.max(maxX, g.bounds.x + g.bounds.width);
    maxY = Math.max(maxY, g.bounds.y + g.bounds.height);
  }
  for (const n of doc.nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + estimateRenderedNodeHeight(n));
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, width: 800, height: 600 };
  }
  const pad = 44;
  return {
    minX: Math.round(minX - pad),
    minY: Math.round(minY - pad),
    width: Math.max(240, Math.round(maxX - minX + pad * 2)),
    height: Math.max(200, Math.round(maxY - minY + pad * 2)),
  };
}

export function computeLogicGraphFitViewport(
  doc: CodeLogicGraphDocument,
  containerWidth: number,
  containerHeight: number,
): CodeLogicViewport {
  const safeW = Math.max(240, containerWidth);
  const safeH = Math.max(180, containerHeight);
  const bounds = computeLogicGraphWorldBounds(doc);
  const zoom = Math.max(
    0.25,
    Math.min(
      1.15,
      Math.min((safeW - 28) / bounds.width, (safeH - 28) / bounds.height),
    ),
  );
  const x = Math.round((safeW - bounds.width * zoom) / 2 - bounds.minX * zoom);
  const y = Math.round((safeH - bounds.height * zoom) / 2 - bounds.minY * zoom);
  return { x, y, zoom: Math.round(zoom * 1000) / 1000 };
}
