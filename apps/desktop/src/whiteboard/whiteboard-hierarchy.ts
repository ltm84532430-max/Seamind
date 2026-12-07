import type {
  WhiteboardCanvas,
  WhiteboardChildCanvas,
  WhiteboardDocument,
  WhiteboardNode,
} from './whiteboard-types';

export function whiteboardCanvasTrail(
  board: WhiteboardDocument,
  path: readonly string[],
): WhiteboardNode[] {
  const trail: WhiteboardNode[] = [];
  let canvas: WhiteboardCanvas = board;
  for (const id of path) {
    const owner = canvas.nodes.find((node) => node.id === id);
    if (!owner?.childCanvas) break;
    trail.push(owner);
    canvas = owner.childCanvas;
  }
  return trail;
}

export function readWhiteboardCanvas(
  board: WhiteboardDocument,
  path: readonly string[],
): WhiteboardDocument {
  const trail = whiteboardCanvasTrail(board, path);
  const canvas = trail.at(-1)?.childCanvas;
  if (!canvas) return board;
  const { viewport, edges, strokes, nodes } = canvas;
  return { ...board, viewport, edges, strokes, nodes };
}

export function writeWhiteboardCanvas(
  root: WhiteboardDocument,
  path: readonly string[],
  active: WhiteboardDocument,
): WhiteboardDocument {
  const { viewport, nodes, edges, strokes } = active;
  const content = { viewport, nodes, edges, strokes };
  function replace(canvas: WhiteboardCanvas, depth: number): WhiteboardCanvas {
    const ownerId = path[depth];
    return {
      ...canvas,
      nodes: canvas.nodes.map((node) => {
        const child = node.childCanvas;
        if (node.id !== ownerId || !child) return node;
        if (depth + 1 < path.length)
          return {
            ...node,
            childCanvas: { ...child, ...replace(child, depth + 1) },
          };
        const entryNodeId = content.nodes.some(
          (item) => item.id === child.entryNodeId,
        )
          ? child.entryNodeId
          : undefined;
        return { ...node, childCanvas: { ...content, entryNodeId } };
      }),
    };
  }
  const board = path.length
    ? {
        ...root,
        ...replace(root, 0),
        title: active.title,
        category: active.category,
      }
    : active;
  return {
    ...board,
    updatedAt: active.updatedAt,
    version: board.nodes.some((node) => node.childCanvas) ? 2 : 1,
  };
}

export interface WhiteboardHierarchyEntry {
  node: WhiteboardNode;
  path: string[];
  isCanvas: boolean;
  children: WhiteboardHierarchyEntry[];
}

export function describeWhiteboardHierarchy(board: WhiteboardDocument) {
  const byOwner = new Map<string, number>();
  let nestedNodes = 0;
  let maxDepth = 0;
  function describe(
    nodes: WhiteboardNode[],
    path: string[],
    entryNodeId?: string,
  ): { entries: WhiteboardHierarchyEntry[]; canvasCount: number } {
    let canvasCount = 0;
    const entries: WhiteboardHierarchyEntry[] = [];
    for (const node of nodes) {
      if (node.id === entryNodeId) continue;
      const child = node.childCanvas;
      if (path.length) nestedNodes += 1;
      if (!child) {
        if (path.length)
          entries.push({ node, path, isCanvas: false, children: [] });
        continue;
      }
      const childPath = [...path, node.id];
      maxDepth = Math.max(maxDepth, childPath.length);
      const details = describe(child.nodes, childPath, child.entryNodeId);
      const branchCount = 1 + details.canvasCount;
      canvasCount += branchCount;
      byOwner.set(node.id, branchCount);
      entries.push({
        node,
        path: childPath,
        isCanvas: true,
        children: details.entries,
      });
    }
    return { entries, canvasCount };
  }
  return { ...describe(board.nodes, []), byOwner, nestedNodes, maxDepth };
}

export function* walkWhiteboardNodes(
  canvas: WhiteboardCanvas,
  path: string[] = [],
): Generator<{ node: WhiteboardNode; path: string[] }> {
  for (const node of canvas.nodes) {
    yield { node, path };
    if (node.childCanvas)
      yield* walkWhiteboardNodes(node.childCanvas, [...path, node.id]);
  }
}

export function syncWhiteboardChildEntry(node: WhiteboardNode): WhiteboardNode {
  const child = node.childCanvas;
  if (!child?.entryNodeId) return node;
  return {
    ...node,
    childCanvas: {
      ...child,
      nodes: child.nodes.map((entry) =>
        entry.id === child.entryNodeId
          ? { ...entry, title: node.title, tone: node.tone }
          : entry,
      ),
    },
  };
}

export function restoreWhiteboardCanvasNodes(
  current: WhiteboardNode[],
  snapshot: WhiteboardNode[],
): WhiteboardNode[] {
  const latest = new Map(current.map((node) => [node.id, node]));
  return snapshot.map((node) => {
    const existing = latest.get(node.id);
    if (!node.childCanvas || !existing?.childCanvas) return node;
    // Undo operations on the current canvas leave edits in a child canvas intact.
    const restored = { ...node, childCanvas: existing.childCanvas };
    return existing.title === node.title && existing.tone === node.tone
      ? restored
      : syncWhiteboardChildEntry(restored);
  });
}

export function cloneWhiteboardChildCanvas(
  canvas: WhiteboardChildCanvas,
): WhiteboardChildCanvas {
  const ids = new Map(
    canvas.nodes.map((node) => [node.id, crypto.randomUUID()]),
  );
  return {
    viewport: { ...canvas.viewport },
    entryNodeId: canvas.entryNodeId ? ids.get(canvas.entryNodeId) : undefined,
    nodes: canvas.nodes.map(({ childCanvas, ...node }) => ({
      ...structuredClone(node),
      id: ids.get(node.id)!,
      memberIds: node.memberIds?.map((id) => ids.get(id)!),
      childCanvas: childCanvas
        ? cloneWhiteboardChildCanvas(childCanvas)
        : undefined,
    })),
    edges: canvas.edges.map((edge) => ({
      ...structuredClone(edge),
      id: crypto.randomUUID(),
      fromNode: ids.get(edge.fromNode)!,
      toNode: ids.get(edge.toNode)!,
    })),
    strokes: canvas.strokes.map((stroke) => ({
      ...structuredClone(stroke),
      id: crypto.randomUUID(),
    })),
  };
}
