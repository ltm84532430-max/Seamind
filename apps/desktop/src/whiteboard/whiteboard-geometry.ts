import type {
  WhiteboardEdge,
  WhiteboardEdgeStyle,
  WhiteboardNode,
  WhiteboardSide,
  WhiteboardStroke,
  WhiteboardStrokePoint,
} from './whiteboard-types';

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getNodeAnchorPoint(
  node: Pick<WhiteboardNode, 'x' | 'y' | 'width' | 'height'> &
    Partial<Pick<WhiteboardNode, 'visual' | 'type'>>,
  side: WhiteboardSide,
): Point2D {
  const isUnderlineBranch =
    node.visual === 'branch' && node.type !== 'field' && node.type !== 'group';
  const sideY = isUnderlineBranch
    ? node.y + node.height - 1
    : node.y + node.height / 2;
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y };
    case 'right':
      return { x: node.x + node.width, y: sideY };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: sideY };
  }
}

export function pickNearestSide(
  node: Pick<WhiteboardNode, 'x' | 'y' | 'width' | 'height'> &
    Partial<Pick<WhiteboardNode, 'visual' | 'type'>>,
  point: Point2D,
): WhiteboardSide {
  const sides: WhiteboardSide[] = ['top', 'right', 'bottom', 'left'];
  let best: WhiteboardSide = 'left';
  let bestDist = Infinity;
  for (const side of sides) {
    const anchor = getNodeAnchorPoint(node, side);
    const d = (anchor.x - point.x) ** 2 + (anchor.y - point.y) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = side;
    }
  }
  return best;
}

function sideNormal(side: WhiteboardSide): Point2D {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

export function computeEdgePath(
  from: Point2D,
  fromSide: WhiteboardSide,
  to: Point2D,
  toSide: WhiteboardSide,
  style: WhiteboardEdgeStyle = 'curved',
): { d: string; mid: Point2D; endAngleDeg: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);

  if (style === 'straight') {
    const endAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return {
      d: `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)}`,
      mid: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
      endAngleDeg,
    };
  }

  if (style === 'orthogonal') {
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    const horizFirst = fromSide === 'left' || fromSide === 'right';
    const d = horizFirst
      ? `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${midX.toFixed(1)} ${from.y.toFixed(1)} L ${midX.toFixed(1)} ${to.y.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)}`
      : `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${from.x.toFixed(1)} ${midY.toFixed(1)} L ${to.x.toFixed(1)} ${midY.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
    const endAngleDeg = horizFirst ? (dx >= 0 ? 0 : 180) : dy >= 0 ? 90 : -90;
    return { d, mid: { x: midX, y: midY }, endAngleDeg };
  }

  // Smooth cubic Bézier mindmap curve
  const offset = Math.max(36, Math.min(160, dist * 0.42));
  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  const c1 = { x: from.x + n1.x * offset, y: from.y + n1.y * offset };
  const c2 = { x: to.x + n2.x * offset, y: to.y + n2.y * offset };

  // Cubic Bézier midpoint at t = 0.5
  const mid = {
    x: 0.125 * from.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * to.x,
    y: 0.125 * from.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * to.y,
  };
  const endAngleDeg = (Math.atan2(to.y - c2.y, to.x - c2.x) * 180) / Math.PI;

  return {
    d: `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${to.x.toFixed(1)} ${to.y.toFixed(1)}`,
    mid,
    endAngleDeg,
  };
}

/** Ramer-Douglas-Peucker simplification for crisp, lightweight freehand strokes. */
export function simplifyPoints(
  points: readonly WhiteboardStrokePoint[],
  epsilon = 1.6,
): WhiteboardStrokePoint[] {
  if (points.length <= 2) return [...points];

  const first = points[0];
  const last = points[points.length - 1];
  let maxDist = 0;
  let maxIdx = 0;
  const lineDx = last.x - first.x;
  const lineDy = last.y - first.y;
  const denom = Math.hypot(lineDx, lineDy);

  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const dist =
      denom < 1e-6
        ? Math.hypot(p.x - first.x, p.y - first.y)
        : Math.abs(
            lineDy * p.x - lineDx * p.y + last.x * first.y - last.y * first.x,
          ) / denom;
    if (dist > maxDist) {
      maxDist = dist;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPoints(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPoints(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/** Converts freehand stroke points into a smooth quadratic Bézier SVG path string. */
export function pointsToSmoothSvgPath(
  points: readonly WhiteboardStrokePoint[],
): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.1).toFixed(1)} ${(p.y + 0.1).toFixed(1)}`;
  }
  if (points.length === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    d += ` Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}, ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export function rectIntersects(a: Rect2D, b: Rect2D): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function strokeHitTest(
  stroke: WhiteboardStroke,
  point: Point2D,
  radius = 12,
): boolean {
  const r2 = (radius + stroke.width / 2) ** 2;
  for (const p of stroke.points) {
    if ((p.x - point.x) ** 2 + (p.y - point.y) ** 2 <= r2) {
      return true;
    }
  }
  return false;
}

export function findGroupChildIds(
  groupNode: WhiteboardNode,
  allNodes: readonly WhiteboardNode[],
): string[] {
  if (groupNode.type !== 'group') return [];
  return allNodes
    .filter((n) => {
      if (n.id === groupNode.id || n.type === 'group') return false;
      const cx = n.x + n.width / 2;
      const cy = n.y + n.height / 2;
      return (
        cx >= groupNode.x &&
        cx <= groupNode.x + groupNode.width &&
        cy >= groupNode.y &&
        cy <= groupNode.y + groupNode.height
      );
    })
    .map((n) => n.id);
}

export function computeContentBounds(
  nodes: readonly WhiteboardNode[],
  strokes: readonly WhiteboardStroke[],
): Rect2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  if (!Number.isFinite(minX)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/** Parses YouTube URL or raw video ID + optional timestamp (`?t=125` or `1m30s` or `#90`). */
export function parseVideoLinkInput(raw: string): {
  videoId: string;
  startSeconds: number;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parseTimeToken = (token: string | null): number => {
    if (!token) return 0;
    const clean = token.trim().toLowerCase();
    if (/^\d+$/.test(clean)) return Number(clean);
    let total = 0;
    const h = /(\d+)h/.exec(clean);
    const m = /(\d+)m/.exec(clean);
    const s = /(\d+)s/.exec(clean);
    if (h) total += Number(h[1]) * 3600;
    if (m) total += Number(m[1]) * 60;
    if (s) total += Number(s[1]);
    return total;
  };

  if (/^[a-zA-Z0-9_-]{11}(?:#\d+)?$/.test(trimmed)) {
    const [id, sec] = trimmed.split('#');
    return { videoId: id, startSeconds: sec ? Number(sec) : 0 };
  }

  try {
    const url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    const host = url.hostname.toLowerCase();
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    } else if (host.includes('youtube.com')) {
      videoId =
        url.searchParams.get('v') ??
        /^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/.exec(
          url.pathname,
        )?.[1] ??
        '';
    }
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
    const t =
      url.searchParams.get('t') ??
      url.searchParams.get('start') ??
      (url.hash ? url.hash.replace(/^#t?=?/i, '') : null);
    return { videoId, startSeconds: parseTimeToken(t) };
  } catch {
    return null;
  }
}

export function formatVideoTimestamp(seconds?: number): string {
  if (!seconds || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function edgeMatchesNode(edge: WhiteboardEdge, nodeId: string): boolean {
  return edge.fromNode === nodeId || edge.toNode === nodeId;
}
