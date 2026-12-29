import {
  findNodesInGroup,
  NODE_CARD_HEIGHT,
  NODE_CARD_WIDTH,
  type CanvasSide,
  type EngineeringEdge,
  type EngineeringGroup,
  type EngineeringNode,
} from './model';

export type LayoutDirection = 'RIGHT' | 'DOWN';

const PAD_X = 24;
const PAD_TOP = 36;
const PAD_BOTTOM = 22;

export function captureGroupMemberships(
  groups: readonly EngineeringGroup[],
  nodes: readonly EngineeringNode[],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const g of groups) {
    map.set(g.id, new Set(findNodesInGroup(g, nodes)));
  }
  return map;
}

export function fitGroupsToMembers(
  groups: readonly EngineeringGroup[],
  nodes: readonly EngineeringNode[],
  memberships: ReadonlyMap<string, ReadonlySet<string>>,
): EngineeringGroup[] {
  if (!groups.length) return [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return groups.map((g) => {
    const ids = memberships.get(g.id);
    if (!ids || !ids.size) return g;
    const members = [...ids]
      .map((id) => byId.get(id))
      .filter((n): n is EngineeringNode => Boolean(n));
    if (!members.length) return g;
    const minX = Math.min(...members.map((n) => n.x)) - PAD_X;
    const minY = Math.min(...members.map((n) => n.y)) - PAD_TOP;
    const maxX = Math.max(...members.map((n) => n.x + NODE_CARD_WIDTH)) + PAD_X;
    const maxY =
      Math.max(...members.map((n) => n.y + NODE_CARD_HEIGHT)) + PAD_BOTTOM;
    return {
      ...g,
      x: Math.round(minX),
      y: Math.round(minY),
      width: Math.max(180, Math.round(maxX - minX)),
      height: Math.max(120, Math.round(maxY - minY)),
    };
  });
}

export function inferSidesForPair(
  a: Pick<EngineeringNode, 'x' | 'y'>,
  b: Pick<EngineeringNode, 'x' | 'y'>,
  direction: LayoutDirection = 'RIGHT',
): [CanvasSide, CanvasSide] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (direction === 'DOWN') {
    if (Math.abs(dy) >= 20) {
      return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
    }
    return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  }
  if (Math.abs(dx) >= 24) {
    return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  }
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

export function inferBlueprintEdgeSides(
  nodes: readonly EngineeringNode[],
  edges: readonly EngineeringEdge[],
  direction: LayoutDirection = 'RIGHT',
  overwriteExisting = false,
): EngineeringEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return edges.map((e) => {
    if (!overwriteExisting && e.fromSide && e.toSide) return e;
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return e;
    const [fromSide, toSide] = inferSidesForPair(a, b, direction);
    return { ...e, fromSide, toSide };
  });
}

/**
 * Deterministic topological layered layout with group-aware ordering,
 * non-overlapping card spacing, tight group re-wrapping, and clean 4-side edge anchors.
 */
export function computeLayeredBlueprintLayout(
  nodes: readonly EngineeringNode[],
  edges: readonly EngineeringEdge[],
  groups: readonly EngineeringGroup[] = [],
  direction: LayoutDirection = 'RIGHT',
  explicitMemberships?: ReadonlyMap<string, ReadonlySet<string>>,
): {
  nodes: EngineeringNode[];
  edges: EngineeringEdge[];
  groups: EngineeringGroup[];
} {
  if (!nodes.length) {
    return { nodes: [], edges: [...edges], groups: [...groups] };
  }

  const memberships =
    explicitMemberships ?? captureGroupMemberships(groups, nodes);
  const nodeGroupOrder = new Map<string, number>();
  groups.forEach((g, idx) => {
    for (const nid of memberships.get(g.id) ?? []) {
      if (!nodeGroupOrder.has(nid)) nodeGroupOrder.set(nid, idx);
    }
  });

  const ids = new Set(nodes.map((n) => n.id));
  const origIndex = new Map(nodes.map((n, i) => [n.id, i]));
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of nodes) {
    adj.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    adj.get(e.from)!.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  // Kahn's topological layering with cycle fallback
  const layerOf = new Map<string, number>();
  const remaining = new Set(nodes.map((n) => n.id));
  const deg = new Map(inDegree);

  while (remaining.size > 0) {
    const ready = [...remaining].filter((id) => (deg.get(id) ?? 0) === 0);
    const wave =
      ready.length > 0
        ? ready
        : [
            [...remaining].sort(
              (a, b) =>
                (deg.get(a) ?? 0) - (deg.get(b) ?? 0) ||
                (origIndex.get(a) ?? 0) - (origIndex.get(b) ?? 0),
            )[0]!,
          ];

    for (const u of wave) {
      remaining.delete(u);
      if (!layerOf.has(u)) layerOf.set(u, 0);
      const uLayer = layerOf.get(u)!;
      for (const v of adj.get(u) ?? []) {
        if (!remaining.has(v)) continue;
        deg.set(v, Math.max(0, (deg.get(v) ?? 0) - 1));
        layerOf.set(v, Math.max(layerOf.get(v) ?? 0, uLayer + 1));
      }
    }
  }

  // Group nodes by computed layer
  const layers = new Map<number, EngineeringNode[]>();
  for (const n of nodes) {
    const layer = layerOf.get(n.id) ?? 0;
    const bucket = layers.get(layer) ?? [];
    bucket.push(n);
    layers.set(layer, bucket);
  }

  const sortedLayerNums = [...layers.keys()].sort((a, b) => a - b);
  for (const l of sortedLayerNums) {
    layers.get(l)!.sort((a, b) => {
      const ga = nodeGroupOrder.get(a.id) ?? 9999;
      const gb = nodeGroupOrder.get(b.id) ?? 9999;
      if (ga !== gb) return ga - gb;
      if (a.group !== b.group) return a.group.localeCompare(b.group, 'zh-CN');
      return (origIndex.get(a.id) ?? 0) - (origIndex.get(b.id) ?? 0);
    });
  }

  const maxCountInLayer = Math.max(
    1,
    ...sortedLayerNums.map((l) => layers.get(l)!.length),
  );

  const hasGroups = groups.length > 0;
  const colStep =
    direction === 'RIGHT'
      ? NODE_CARD_WIDTH + (hasGroups ? 104 : 84)
      : NODE_CARD_WIDTH + (hasGroups ? 56 : 38);
  const rowStep =
    direction === 'RIGHT'
      ? NODE_CARD_HEIGHT + (hasGroups ? 40 : 28)
      : NODE_CARD_HEIGHT + (hasGroups ? 92 : 70);

  const originX = 72;
  const originY = 92;
  const coords = new Map<string, { x: number; y: number }>();

  sortedLayerNums.forEach((l, layerIdx) => {
    const bucket = layers.get(l)!;
    const spanOffset =
      ((maxCountInLayer - bucket.length) / 2) *
      (direction === 'RIGHT' ? rowStep : colStep);
    bucket.forEach((n, idx) => {
      if (direction === 'RIGHT') {
        coords.set(n.id, {
          x: Math.round(originX + layerIdx * colStep),
          y: Math.round(originY + spanOffset + idx * rowStep),
        });
      } else {
        coords.set(n.id, {
          x: Math.round(originX + spanOffset + idx * colStep),
          y: Math.round(originY + layerIdx * rowStep),
        });
      }
    });
  });

  const laidOutNodes = nodes.map((n) => {
    const pt = coords.get(n.id);
    return pt ? { ...n, x: pt.x, y: pt.y } : n;
  });

  const laidOutGroups = fitGroupsToMembers(groups, laidOutNodes, memberships);
  const laidOutEdges = inferBlueprintEdgeSides(
    laidOutNodes,
    edges,
    direction,
    true,
  );

  return {
    nodes: laidOutNodes,
    edges: laidOutEdges,
    groups: laidOutGroups,
  };
}
