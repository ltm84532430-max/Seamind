import type {
  WhiteboardDocument,
  WhiteboardEdge,
  WhiteboardNode,
} from './whiteboard-types';

export const MINDMAP_HORIZONTAL_GAP = 92;
export const MINDMAP_MULTI_HORIZONTAL_GAP = 110;

/** More generous vertical sibling gap as branches grow denser. */
export function mindmapSiblingGap(siblingCount: number): number {
  if (siblingCount >= 9) return 48;
  if (siblingCount >= 5) return 42;
  return 36;
}

export function mindmapHorizontalGap(siblingCount: number): number {
  return siblingCount >= 6
    ? MINDMAP_MULTI_HORIZONTAL_GAP
    : MINDMAP_HORIZONTAL_GAP;
}

/**
 * Computes a clean, non-overlapping position for a newly created child node
 * without disturbing any existing manually-arranged nodes on the canvas.
 */
export function placeNewMindmapChild(
  doc: WhiteboardDocument,
  parentNode: WhiteboardNode,
  childSize: { width: number; height: number },
  afterId?: string,
): { x: number; y: number } {
  const forest = mindmapForest(doc.nodes, doc.edges, false);
  const existingChildIds = forest.children.get(parentNode.id) ?? [];
  const existingChildren = existingChildIds
    .map((id) => doc.nodes.find((n) => n.id === id))
    .filter((n): n is WhiteboardNode => Boolean(n));

  const nextCount = existingChildren.length + 1;
  const gapX = mindmapHorizontalGap(nextCount);
  const gapY = mindmapSiblingGap(nextCount);

  const x = Math.round(parentNode.x + parentNode.width + gapX);
  let y: number;

  if (existingChildren.length === 0) {
    y = Math.round(parentNode.y + (parentNode.height - childSize.height) / 2);
  } else {
    const afterNode = afterId
      ? existingChildren.find((n) => n.id === afterId)
      : undefined;
    if (afterNode) {
      y = Math.round(afterNode.y + afterNode.height + gapY);
    } else {
      const lowestBottom = existingChildren.reduce(
        (maxBottom, n) => Math.max(maxBottom, n.y + n.height),
        -Infinity,
      );
      y = Math.round(lowestBottom + gapY);
    }
  }

  // Avoid landing directly on top of another visible non-group node.
  const hidden = hiddenMindmapNodes(doc.nodes, doc.edges);
  const obstacles = doc.nodes.filter(
    (n) => n.type !== 'group' && n.id !== parentNode.id && !hidden.has(n.id),
  );
  const padX = 12;
  const padY = 14;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const hit = obstacles.find(
      (n) =>
        x < n.x + n.width + padX &&
        x + childSize.width + padX > n.x &&
        y < n.y + n.height + padY &&
        y + childSize.height + padY > n.y,
    );
    if (!hit) break;
    y = Math.round(hit.y + hit.height + gapY);
  }

  return { x, y };
}

/** Builds a deterministic spanning forest. Cross-links and cycles remain relations. */
export function mindmapForest(
  nodes: readonly WhiteboardNode[],
  edges: readonly WhiteboardEdge[],
  managedOnly = false,
) {
  const byId = new Map(
    nodes.filter((n) => n.type !== 'group').map((n) => [n.id, n]),
  );
  const children = new Map<string, string[]>();
  const parent = new Map<string, string>();
  const treeEdges = new Set<string>();
  const candidates = edges.filter(
    (e) =>
      (managedOnly
        ? e.mindmap === true
        : e.mindmap === true ||
          (e.mindmap !== false && !e.arrow && !e.label.trim())) &&
      byId.has(e.fromNode) &&
      byId.has(e.toNode) &&
      e.fromNode !== e.toNode,
  );
  const outgoing = new Map<string, WhiteboardEdge[]>();
  const incoming = new Set(candidates.map((e) => e.toNode));
  for (const edge of candidates) {
    const list = outgoing.get(edge.fromNode) ?? [];
    list.push(edge);
    outgoing.set(edge.fromNode, list);
  }
  const roots = [...byId.keys()].filter((id) => !incoming.has(id));
  const visited = new Set<string>();
  for (const start of [...roots, ...byId.keys()]) {
    if (visited.has(start)) continue;
    visited.add(start);
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      for (const edge of outgoing.get(id) ?? []) {
        if (visited.has(edge.toNode)) continue;
        visited.add(edge.toNode);
        parent.set(edge.toNode, id);
        const list = children.get(id) ?? [];
        list.push(edge.toNode);
        children.set(id, list);
        treeEdges.add(edge.id);
        queue.push(edge.toNode);
      }
    }
  }
  return { byId, children, parent, treeEdges };
}

function layoutForestRoots(
  doc: WhiteboardDocument,
  forest: ReturnType<typeof mindmapForest>,
  roots: Iterable<string>,
  promoteLegacy: boolean,
): WhiteboardDocument {
  const positions = new Map<string, { x: number; y: number }>();
  const spans = new Map<string, number>();
  const componentIds = new Set<string>();
  for (const id of roots) {
    const root = forest.byId.get(id);
    if (!root) continue;
    // Promotion must include collapsed descendants so future drag/delete uses
    // the same hierarchy as folding and keyboard navigation.
    if (promoteLegacy) {
      const members = [id];
      for (let i = 0; i < members.length; i++) {
        componentIds.add(members[i]);
        for (const child of forest.children.get(members[i]) ?? [])
          members.push(child);
      }
    }
    const order = [id];
    for (let i = 0; i < order.length; i++) {
      if (!forest.byId.get(order[i])?.collapsed)
        for (const child of forest.children.get(order[i]) ?? [])
          order.push(child);
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const key = order[i];
      const children = forest.byId.get(key)?.collapsed
        ? []
        : (forest.children.get(key) ?? []);
      const gapY = mindmapSiblingGap(children.length);
      const total =
        children.reduce((sum, child) => sum + (spans.get(child) ?? 0), 0) +
        Math.max(0, children.length - 1) * gapY;
      spans.set(key, Math.max(forest.byId.get(key)!.height, total));
    }
    positions.set(id, { x: root.x, y: root.y });
    for (const key of order) {
      const node = forest.byId.get(key)!;
      const pos = positions.get(key)!;
      const children = node.collapsed ? [] : (forest.children.get(key) ?? []);
      const gapY = mindmapSiblingGap(children.length);
      const gapX = mindmapHorizontalGap(children.length);
      const total =
        children.reduce((sum, child) => sum + spans.get(child)!, 0) +
        Math.max(0, children.length - 1) * gapY;
      let top = pos.y + node.height / 2 - total / 2;
      for (const child of children) {
        const next = forest.byId.get(child)!;
        positions.set(child, {
          x: Math.round(pos.x + node.width + gapX),
          y: Math.round(top + (spans.get(child)! - next.height) / 2),
        });
        top += spans.get(child)! + gapY;
      }
    }
  }
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    if (node.locked) return node;
    const position = positions.get(node.id);
    if (!position || (position.x === node.x && position.y === node.y))
      return node;
    changed = true;
    return { ...node, ...position };
  });
  const edges = promoteLegacy
    ? doc.edges.map((edge) => {
        if (
          edge.mindmap === true ||
          !forest.treeEdges.has(edge.id) ||
          !componentIds.has(edge.fromNode)
        )
          return edge;
        changed = true;
        // Layout owns hierarchy and positions, not connector presentation.
        return { ...edge, mindmap: true };
      })
    : doc.edges;
  return changed ? { ...doc, nodes, edges } : doc;
}

/** Variable-size subtree layout with a fixed root and no overlapping sibling subtrees. */
export function layoutMindmap(
  doc: WhiteboardDocument,
  anchorId?: string,
  managedOnly = false,
): WhiteboardDocument {
  const forest = mindmapForest(doc.nodes, doc.edges, managedOnly);
  let rootId = anchorId;
  while (rootId && forest.parent.has(rootId))
    rootId = forest.parent.get(rootId);
  const roots = rootId
    ? [rootId]
    : [...forest.byId.keys()].filter((id) => !forest.parent.has(id));
  return layoutForestRoots(doc, forest, roots, !managedOnly);
}

/** Reflow size changes only within their managed trees, once per affected root. */
export function layoutMindmapComponents(
  doc: WhiteboardDocument,
  changedIds: Iterable<string>,
): WhiteboardDocument {
  const forest = mindmapForest(doc.nodes, doc.edges, true);
  const roots = new Set<string>();
  const rootCache = new Map<string, string>();
  for (const id of changedIds) {
    if (
      !forest.byId.has(id) ||
      (!forest.parent.has(id) && !forest.children.has(id))
    )
      continue;
    let rootId = id;
    const path: string[] = [];
    while (forest.parent.has(rootId) && !rootCache.has(rootId)) {
      path.push(rootId);
      rootId = forest.parent.get(rootId)!;
    }
    rootId = rootCache.get(rootId) ?? rootId;
    rootCache.set(rootId, rootId);
    for (const member of path) rootCache.set(member, rootId);
    roots.add(rootId);
  }
  if (!roots.size) return doc;
  return layoutForestRoots(doc, forest, roots, false);
}

export function mindmapNeighbor(
  doc: WhiteboardDocument,
  id: string,
  key: string,
): string | undefined {
  const { children, parent, byId } = mindmapForest(doc.nodes, doc.edges);
  if (key === 'ArrowLeft') return parent.get(id);
  if (key === 'ArrowRight')
    return byId.get(id)?.collapsed ? undefined : children.get(id)?.[0];
  const parentId = parent.get(id);
  const siblings = parentId
    ? (children.get(parentId) ?? [])
    : [...byId.keys()].filter((n) => !parent.has(n));
  const index = siblings.indexOf(id);
  return siblings[index + (key === 'ArrowUp' ? -1 : 1)];
}

export function hiddenMindmapNodes(
  nodes: readonly WhiteboardNode[],
  edges: readonly WhiteboardEdge[],
): Set<string> {
  const { children } = mindmapForest(nodes, edges);
  const hidden = new Set<string>();
  const queue: string[] = [];
  for (const node of nodes)
    if (node.collapsed) queue.push(...(children.get(node.id) ?? []));
  for (let i = 0; i < queue.length; i++) {
    if (hidden.has(queue[i])) continue;
    hidden.add(queue[i]);
    for (const child of children.get(queue[i]) ?? []) queue.push(child);
  }
  return hidden;
}

export function managedBranchIds(
  doc: WhiteboardDocument,
  ids: readonly string[],
): Set<string> {
  const { children } = mindmapForest(doc.nodes, doc.edges, true);
  const result = new Set(ids);
  const queue = [...ids];
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]) ?? []) {
      if (result.has(child)) continue;
      result.add(child);
      queue.push(child);
    }
  }
  return result;
}
