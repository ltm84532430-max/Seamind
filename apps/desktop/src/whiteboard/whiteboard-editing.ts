import {
  computeContentBounds,
  findGroupChildIds,
  pickNearestSide,
  rectIntersects,
  type Point2D,
  type Rect2D,
} from './whiteboard-geometry';
import type { WhiteboardDocument, WhiteboardNode } from './whiteboard-types';

export function placeWhiteboardInsert(
  board: WhiteboardDocument,
  view: Rect2D,
  size: Pick<Rect2D, 'width' | 'height'>,
  preferredCenter?: Point2D,
): Point2D & { needsFocus: boolean } {
  const gap = 28;
  const center = {
    x: view.x + (view.width - size.width) / 2,
    y: view.y + (view.height - size.height) / 2,
  };
  const inkBounds = computeContentBounds([], board.strokes);
  const obstacles = inkBounds ? [...board.nodes, inkBounds] : board.nodes;
  if (
    !obstacles.length &&
    (view.width < size.width + gap * 2 || view.height < size.height + gap * 2)
  ) {
    return { ...center, needsFocus: true };
  }
  const left = view.x + gap;
  const right = view.x + view.width - size.width - gap;
  const top = view.y + gap;
  const bottom = view.y + view.height - size.height - gap;
  const preferred = preferredCenter && {
    x: Math.max(left, Math.min(right, preferredCenter.x - size.width / 2)),
    y: Math.max(top, Math.min(bottom, preferredCenter.y - size.height / 2)),
  };
  const positions = [
    ...(preferred ? [preferred] : []),
    center,
    { x: right, y: center.y },
    { x: left, y: center.y },
    { x: center.x, y: bottom },
    { x: center.x, y: top },
    { x: right, y: top },
    { x: left, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  for (const point of positions) {
    if (point.x < left || point.x > right || point.y < top || point.y > bottom)
      continue;
    const proposed = {
      x: point.x - gap,
      y: point.y - gap,
      width: size.width + gap * 2,
      height: size.height + gap * 2,
    };
    if (!obstacles.some((obstacle) => rectIntersects(proposed, obstacle))) {
      return { ...point, needsFocus: false };
    }
  }
  const occupied = computeContentBounds(board.nodes, board.strokes);
  return {
    x: occupied ? occupied.x + occupied.width + gap * 2 : center.x,
    y: center.y,
    needsFocus: true,
  };
}

export type WhiteboardArrangeAction =
  | 'left'
  | 'center-x'
  | 'right'
  | 'top'
  | 'center-y'
  | 'bottom'
  | 'distribute-x'
  | 'distribute-y'
  | 'front'
  | 'back'
  | 'lock';

export function arrangeWhiteboardNodes(
  nodes: WhiteboardNode[],
  selectedIds: readonly string[],
  action: WhiteboardArrangeAction,
): WhiteboardNode[] {
  const selected = new Set(selectedIds);
  const selectedNodes = nodes.filter((node) => selected.has(node.id));
  if (selectedNodes.length === 0) return nodes;
  if (action === 'lock') {
    const locked = selectedNodes.some((node) => !node.locked);
    return nodes.map((node) =>
      selected.has(node.id) ? { ...node, locked } : node,
    );
  }
  if (action === 'front' || action === 'back') {
    const byLayer = [...nodes].sort((a, b) => a.zIndex - b.zIndex);
    const moving = byLayer.filter((node) => selected.has(node.id));
    const rest = byLayer.filter((node) => !selected.has(node.id));
    const ordered =
      action === 'front' ? [...rest, ...moving] : [...moving, ...rest];
    const layers = new Map(ordered.map((node, index) => [node.id, index + 1]));
    return nodes.map((node) => ({ ...node, zIndex: layers.get(node.id)! }));
  }

  const members = new Map(
    selectedNodes
      .filter((node) => node.type === 'group')
      .map((node) => [node.id, findGroupChildIds(node, nodes)] as const),
  );
  const memberIds = new Set([...members.values()].flat());
  const movable = selectedNodes.filter(
    (node) => !node.locked && !memberIds.has(node.id),
  );
  const axis = ['left', 'center-x', 'right', 'distribute-x'].includes(action)
    ? 'x'
    : 'y';
  const length = axis === 'x' ? 'width' : 'height';
  const distribute = action === 'distribute-x' || action === 'distribute-y';
  if (movable.length < (distribute ? 3 : 2)) return nodes;
  const min = Math.min(...movable.map((node) => node[axis]));
  const max = Math.max(...movable.map((node) => node[axis] + node[length]));
  const offsets = new Map<string, number>();
  const setOffset = (node: WhiteboardNode, coordinate: number) => {
    const delta = coordinate - node[axis];
    offsets.set(node.id, delta);
    for (const id of members.get(node.id) ?? []) offsets.set(id, delta);
  };

  if (distribute) {
    const ordered = [...movable].sort((a, b) => a[axis] - b[axis]);
    const size = ordered.reduce((sum, node) => sum + node[length], 0);
    const gap = (max - min - size) / (ordered.length - 1);
    let cursor = min;
    for (const node of ordered) {
      setOffset(node, cursor);
      cursor += node[length] + gap;
    }
  } else {
    for (const node of movable) {
      const target =
        action === 'left' || action === 'top'
          ? min
          : action === 'right' || action === 'bottom'
            ? max - node[length]
            : (min + max - node[length]) / 2;
      setOffset(node, target);
    }
  }
  return nodes.map((node) => {
    const delta = offsets.get(node.id);
    return delta && !node.locked
      ? { ...node, [axis]: node[axis] + delta }
      : node;
  });
}

export function whiteboardSelection(
  scene: WhiteboardDocument,
  selectedIds: readonly string[],
): WhiteboardDocument {
  const ids = new Set(selectedIds);
  for (const node of scene.nodes) {
    if (ids.has(node.id)) {
      for (const id of findGroupChildIds(node, scene.nodes)) ids.add(id);
    }
  }
  const nodes = scene.nodes
    .filter((node) => ids.has(node.id))
    .map((node) =>
      node.memberIds
        ? { ...node, memberIds: node.memberIds.filter((id) => ids.has(id)) }
        : node,
    );
  return {
    ...scene,
    version: nodes.some((node) => node.childCanvas) ? 2 : 1,
    nodes,
    edges: scene.edges.filter(
      (edge) => ids.has(edge.fromNode) && ids.has(edge.toNode),
    ),
    strokes: [],
  };
}

export function connectorTarget(
  scene: WhiteboardDocument,
  sourceId: string,
  point: Point2D,
  hidden: ReadonlySet<string>,
) {
  const margin = 12 / scene.viewport.zoom;
  let best: WhiteboardNode | undefined;
  for (const node of scene.nodes) {
    if (node.id === sourceId || node.type === 'group' || hidden.has(node.id))
      continue;
    if (point.x < node.x - margin || point.x > node.x + node.width + margin)
      continue;
    if (point.y < node.y - margin || point.y > node.y + node.height + margin)
      continue;
    if (!best || node.zIndex >= best.zIndex) best = node;
  }
  return best ? { node: best, side: pickNearestSide(best, point) } : null;
}
