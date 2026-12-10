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

/** Inverse of SVG xMidYMid meet; account for unused letterbox space. */
export function minimapPointToWorld(
  point: Point2D,
  size: { width: number; height: number },
  bounds: Rect2D,
): Point2D {
  const scale = Math.min(
    size.width / bounds.width,
    size.height / bounds.height,
  );
  if (!Number.isFinite(scale) || scale <= 0)
    return { x: bounds.x, y: bounds.y };
  const offsetX = (size.width - bounds.width * scale) / 2;
  const offsetY = (size.height - bounds.height * scale) / 2;
  return {
    x:
      bounds.x +
      Math.max(0, Math.min(bounds.width, (point.x - offsetX) / scale)),
    y:
      bounds.y +
      Math.max(0, Math.min(bounds.height, (point.y - offsetY) / scale)),
  };
}

export function getNodeAnchorPoint(
  node: Pick<WhiteboardNode, 'x' | 'y' | 'width' | 'height'> &
    Partial<Pick<WhiteboardNode, 'visual' | 'type'>>,
  side: WhiteboardSide,
): Point2D {
  const x = Math.round(node.x);
  const y = Math.round(node.y);
  const width = Math.round(node.width);
  const height = Math.round(node.height);
  const cx = x + Math.round(width / 2);
  const cy = y + Math.round(height / 2);
  switch (side) {
    case 'top':
      return { x: cx, y };
    case 'right':
      return { x: x + width, y: cy };
    case 'bottom':
      return { x: cx, y: y + height };
    case 'left':
      return { x, y: cy };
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
  bends: readonly Point2D[] = [],
): { d: string; mid: Point2D; endAngleDeg: number } {
  if (bends.length) {
    const points = [from, ...bends, to];
    const middle = points[Math.floor(points.length / 2)];
    const last = bends[bends.length - 1];
    return {
      d: points
        .map(
          ({ x, y }, index) =>
            `${index ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`,
        )
        .join(' '),
      mid: middle,
      endAngleDeg: (Math.atan2(to.y - last.y, to.x - last.x) * 180) / Math.PI,
    };
  }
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
    const horizontalFrom = fromSide === 'left' || fromSide === 'right';
    const horizontalTo = toSide === 'left' || toSide === 'right';
    const n1 = sideNormal(fromSide);
    const n2 = sideNormal(toSide);
    const a = { x: from.x + n1.x * 24, y: from.y + n1.y * 24 };
    const b = { x: to.x + n2.x * 24, y: to.y + n2.y * 24 };
    let points: Point2D[];
    if (horizontalFrom && horizontalTo && dx * n1.x > 0 && dx * n2.x < 0) {
      const x = (from.x + to.x) / 2;
      points = [from, { x, y: from.y }, { x, y: to.y }, to];
    } else if (
      !horizontalFrom &&
      !horizontalTo &&
      dy * n1.y > 0 &&
      dy * n2.y < 0
    ) {
      const y = (from.y + to.y) / 2;
      points = [from, { x: from.x, y }, { x: to.x, y }, to];
    } else if (horizontalFrom !== horizontalTo) {
      const elbow = horizontalFrom
        ? { x: to.x, y: from.y }
        : { x: from.x, y: to.y };
      const exits = (elbow.x - from.x) * n1.x + (elbow.y - from.y) * n1.y > 0;
      const enters = (elbow.x - to.x) * n2.x + (elbow.y - to.y) * n2.y > 0;
      points =
        exits && enters
          ? [from, elbow, to]
          : [
              from,
              a,
              horizontalFrom ? { x: a.x, y: b.y } : { x: b.x, y: a.y },
              b,
              to,
            ];
    } else if (horizontalFrom) {
      const y = Math.min(from.y, to.y) - 48;
      points = [from, a, { x: a.x, y }, { x: b.x, y }, b, to];
    } else {
      const x = Math.min(from.x, to.x) - 48;
      points = [from, a, { x, y: a.y }, { x, y: b.y }, b, to];
    }
    points = points.filter(
      (point, i) =>
        !i || point.x !== points[i - 1].x || point.y !== points[i - 1].y,
    );
    const lengths = points
      .slice(1)
      .map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
    let half = lengths.reduce((sum, length) => sum + length, 0) / 2;
    let mid = from;
    for (let i = 0; i < lengths.length; i += 1) {
      if (half <= lengths[i]) {
        const t = lengths[i] ? half / lengths[i] : 0;
        mid = {
          x: points[i].x + (points[i + 1].x - points[i].x) * t,
          y: points[i].y + (points[i + 1].y - points[i].y) * t,
        };
        break;
      }
      half -= lengths[i];
    }
    const previous = points.at(-2) ?? from;
    return {
      d: points
        .map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' '),
      mid,
      endAngleDeg:
        (Math.atan2(to.y - previous.y, to.x - previous.x) * 180) / Math.PI,
    };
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
  const tolerance =
    Math.max(0.01, Number.isFinite(epsilon) ? epsilon : 1.6) ** 2;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    let best = tolerance;
    let index = -1;
    for (let i = start + 1; i < end; i += 1) {
      const distance = pointSegmentDistanceSquared(
        points[i],
        points[start],
        points[end],
      );
      if (distance > best) {
        best = distance;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

export function pointSegmentDistanceSquared(
  point: Point2D,
  start: Point2D,
  end: Point2D,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            ((point.x - start.x) * dx + (point.y - start.y) * dy) / length,
          ),
        );
  return (point.x - start.x - t * dx) ** 2 + (point.y - start.y - t * dy) ** 2;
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
  for (let i = 0; i < stroke.points.length; i += 1) {
    if (
      pointSegmentDistanceSquared(
        point,
        stroke.points[i],
        stroke.points[Math.max(0, i - 1)],
      ) <= r2
    )
      return true;
  }
  return false;
}

export function findGroupChildIds(
  groupNode: WhiteboardNode,
  allNodes: readonly WhiteboardNode[],
): string[] {
  if (groupNode.type !== 'group') return [];
  if (groupNode.memberIds) {
    const members = new Set(groupNode.memberIds);
    return allNodes
      .filter((node) => node.type !== 'group' && members.has(node.id))
      .map((node) => node.id);
  }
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

/** Standard ray-casting point-in-polygon test. */
export function pointInPolygon(
  point: Point2D,
  polygon: readonly Point2D[],
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
): boolean {
  const cross = (o: Point2D, p: Point2D, q: Point2D) =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  ) {
    return true;
  }
  return false;
}

/** True when a node bounding box lies inside or overlaps a freehand lasso polygon. */
export function rectIntersectsPolygon(
  rect: Rect2D,
  polygon: readonly Point2D[],
): boolean {
  if (polygon.length < 3) return false;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of polygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (
    rect.x + rect.width < minX ||
    rect.x > maxX ||
    rect.y + rect.height < minY ||
    rect.y > maxY
  ) {
    return false;
  }

  const rx2 = rect.x + rect.width;
  const ry2 = rect.y + rect.height;
  const testPoints: Point2D[] = [
    { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    { x: rect.x, y: rect.y },
    { x: rx2, y: rect.y },
    { x: rx2, y: ry2 },
    { x: rect.x, y: ry2 },
  ];
  for (const pt of testPoints) {
    if (pointInPolygon(pt, polygon)) return true;
  }
  for (const pt of polygon) {
    if (pt.x >= rect.x && pt.x <= rx2 && pt.y >= rect.y && pt.y <= ry2) {
      return true;
    }
  }
  const rectEdges: Array<[Point2D, Point2D]> = [
    [testPoints[1], testPoints[2]],
    [testPoints[2], testPoints[3]],
    [testPoints[3], testPoints[4]],
    [testPoints[4], testPoints[1]],
  ];
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const p1 = polygon[j];
    const p2 = polygon[i];
    for (const [r1, r2] of rectEdges) {
      if (segmentsIntersect(p1, p2, r1, r2)) return true;
    }
  }
  return false;
}

export function lassoPolygonPath(points: readonly Point2D[]): string {
  if (points.length < 2) return '';
  return `${points
    .map(
      (pt, index) =>
        `${index === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
    )
    .join(' ')} Z`;
}

/**
 * Normalizes a user-entered webpage URL for whiteboard iframe embedding.
 * Only permits http(s) URLs; automatically prepends https:// (or http:// for localhost).
 */
export function normalizeWebEmbedUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return null;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(\/|$)/i.test(
          trimmed,
        )
      ? `http://${trimmed}`
      : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (
      !parsed.hostname ||
      (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function webEmbedHostLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '') || url;
  } catch {
    return url;
  }
}
