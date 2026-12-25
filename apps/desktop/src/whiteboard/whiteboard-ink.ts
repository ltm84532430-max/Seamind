import {
  pointInPolygon,
  type Point2D,
  type Rect2D,
} from './whiteboard-geometry';
import type {
  WhiteboardStroke,
  WhiteboardStrokePoint,
} from './whiteboard-types';

export interface StabilizerSample {
  x: number;
  y: number;
  pressure: number;
  time: number;
}

/**
 * Adaptive exponential stabilizer + speed-simulated fountain-pen pressure.
 * Smooths mouse tremor while keeping sharp turns and handwriting strokes responsive.
 */
export function stabilizeStrokePoint(
  prev: StabilizerSample | null,
  rawX: number,
  rawY: number,
  rawPressure: number,
  isStylus: boolean,
  time: number,
  stabilizerEnabled: boolean,
): StabilizerSample {
  if (!prev) {
    return {
      x: rawX,
      y: rawY,
      pressure: isStylus && rawPressure > 0 ? clamp01(rawPressure) : 0.62,
      time,
    };
  }

  const dist = Math.hypot(rawX - prev.x, rawY - prev.y);
  const dt = Math.max(4, time - prev.time);
  const speed = dist / dt; // world units per ms

  let x = rawX;
  let y = rawY;
  if (stabilizerEnabled) {
    // Adaptive alpha: fast strokes track closely (~0.72), slow careful handwriting smooths gently (~0.38)
    const alpha = Math.max(0.36, Math.min(0.76, 0.36 + speed * 0.28));
    x = prev.x + (rawX - prev.x) * alpha;
    y = prev.y + (rawY - prev.y) * alpha;
  }

  let targetPressure: number;
  if (isStylus && rawPressure > 0) {
    targetPressure = clamp01(rawPressure);
  } else {
    // Natural calligraphy velocity curve: slower strokes press thicker, quick sweeps taper thinner
    const normalizedSpeed = Math.min(1, speed / 1.45);
    targetPressure = 0.88 - normalizedSpeed * 0.48;
  }
  const pressure = prev.pressure + (targetPressure - prev.pressure) * 0.35;

  return { x, y, pressure, time };
}

function clamp01(v: number): number {
  return Math.max(0.08, Math.min(1, v));
}

/**
 * Builds a closed SVG outline polygon path with natural fountain-pen stroke width variation,
 * start/end taper, and rounded caps.
 */
export function strokeToOutlinePath(
  points: readonly WhiteboardStrokePoint[],
  baseWidth: number,
): string {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) {
    const r = Math.max(0.9, baseWidth * 0.48);
    const { x, y } = points[0];
    return `M ${(x - r).toFixed(1)} ${y.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(x + r).toFixed(1)} ${y.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(x - r).toFixed(1)} ${y.toFixed(1)} Z`;
  }

  // Cumulative arc length for gentle start/end taper
  const cumLen = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    cumLen[i] =
      cumLen[i - 1] +
      Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const totalLen = cumLen[n - 1];
  const startTaper = Math.min(14, totalLen * 0.16);
  const endTaper = Math.min(20, totalLen * 0.22);

  const leftPts: Point2D[] = [];
  const rightPts: Point2D[] = [];

  let prevNx = 0;
  let prevNy = 1;

  for (let i = 0; i < n; i += 1) {
    const p = points[i];
    const pPrev = points[Math.max(0, i - 1)];
    const pNext = points[Math.min(n - 1, i + 1)];
    const dx = pNext.x - pPrev.x;
    const dy = pNext.y - pPrev.y;
    const len = Math.hypot(dx, dy);

    let nx = prevNx;
    let ny = prevNy;
    if (len > 1e-4) {
      nx = -dy / len;
      ny = dx / len;
      prevNx = nx;
      prevNy = ny;
    }

    const pressure =
      typeof p.pressure === 'number' && Number.isFinite(p.pressure)
        ? clamp01(p.pressure)
        : 0.62;

    let taper = 1;
    if (startTaper > 0 && cumLen[i] < startTaper) {
      taper *= 0.55 + 0.45 * (cumLen[i] / startTaper);
    }
    const distFromEnd = totalLen - cumLen[i];
    if (endTaper > 0 && distFromEnd < endTaper) {
      taper *= 0.35 + 0.65 * (distFromEnd / endTaper);
    }

    // Half-width scales smoothly between 0.38x and 1.18x of baseWidth/2
    const radius = Math.max(
      0.45,
      baseWidth * 0.5 * (0.42 + pressure * 0.78) * taper,
    );
    leftPts.push({ x: p.x + nx * radius, y: p.y + ny * radius });
    rightPts.push({ x: p.x - nx * radius, y: p.y - ny * radius });
  }

  // Smooth contour around left side -> end cap -> reversed right side -> start cap
  const contour: Point2D[] = [...leftPts, ...rightPts.reverse()];
  const m = contour.length;
  if (m < 3) return '';

  const startMidX = (contour[m - 1].x + contour[0].x) / 2;
  const startMidY = (contour[m - 1].y + contour[0].y) / 2;
  const parts: string[] = [`M ${startMidX.toFixed(1)} ${startMidY.toFixed(1)}`];

  for (let i = 0; i < m; i += 1) {
    const cur = contour[i];
    const next = contour[(i + 1) % m];
    const midX = (cur.x + next.x) / 2;
    const midY = (cur.y + next.y) / 2;
    parts.push(
      `Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}, ${midX.toFixed(1)} ${midY.toFixed(1)}`,
    );
  }
  parts.push('Z');
  return parts.join(' ');
}

export interface SnappedShapeResult {
  kind: 'line' | 'rectangle' | 'ellipse';
  label: string;
  points: WhiteboardStrokePoint[];
}

/**
 * Snaps a straight line between two endpoints, magnetically locking near 0/45/90 deg angles.
 */
export function buildSnappedLinePoints(
  start: WhiteboardStrokePoint,
  end: WhiteboardStrokePoint,
  lockAngles = true,
): WhiteboardStrokePoint[] {
  let ex = end.x;
  let ey = end.y;
  if (lockAngles) {
    const dx = ex - start.x;
    const dy = ey - start.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) {
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const snappedDeg = Math.round(angleDeg / 45) * 45;
      if (Math.abs(angleDeg - snappedDeg) <= 7) {
        const rad = (snappedDeg * Math.PI) / 180;
        ex = start.x + Math.cos(rad) * dist;
        ey = start.y + Math.sin(rad) * dist;
      }
    }
  }
  return [
    { x: start.x, y: start.y, pressure: 0.65 },
    { x: ex, y: ey, pressure: 0.65 },
  ];
}

/**
 * Hold-to-Snap recognizer: inspects a drawn stroke and snaps it to a crisp
 * straight line, rectangle, or ellipse when the geometry matches cleanly.
 */
export function recognizeSnappedShape(
  points: readonly WhiteboardStrokePoint[],
): SnappedShapeResult | null {
  if (points.length < 4) return null;
  const first = points[0];
  const last = points[points.length - 1];

  let pathLen = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      pathLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    }
  }

  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  const boxW = maxX - minX;
  const boxH = maxY - minY;

  // 1) Straight line check
  if (chord >= 28 && pathLen <= chord * 1.22) {
    let maxDev = 0;
    for (const p of points) {
      const dev = pointToSegmentDistance(p, first, last);
      if (dev > maxDev) maxDev = dev;
    }
    if (maxDev <= Math.max(11, chord * 0.085)) {
      return {
        kind: 'line',
        label: '已吸附直线',
        points: buildSnappedLinePoints(first, last, true),
      };
    }
  }

  // 2) Closed shapes (ellipse / rectangle)
  const minDim = Math.min(boxW, boxH);
  const maxDim = Math.max(boxW, boxH);
  const closeThreshold = Math.max(30, maxDim * 0.38);
  if (minDim >= 24 && pathLen >= 80 && chord <= closeThreshold) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = boxW / 2;
    const ry = boxH / 2;

    // Measure normalized radial fit to ellipse vs edge fit to rectangle
    let ellipseErrSum = 0;
    let rectErrSum = 0;
    for (const p of points) {
      const nx = (p.x - cx) / rx;
      const ny = (p.y - cy) / ry;
      ellipseErrSum += Math.abs(Math.hypot(nx, ny) - 1);

      const dEdge = Math.min(
        Math.abs(p.x - minX),
        Math.abs(maxX - p.x),
        Math.abs(p.y - minY),
        Math.abs(maxY - p.y),
      );
      rectErrSum += dEdge / minDim;
    }
    const avgEllipseErr = ellipseErrSum / points.length;
    const avgRectErr = rectErrSum / points.length;

    if (avgRectErr < 0.16 && avgRectErr < avgEllipseErr * 0.85) {
      return {
        kind: 'rectangle',
        label: '已吸附矩形',
        points: [
          { x: minX, y: minY, pressure: 0.65 },
          { x: maxX, y: minY, pressure: 0.65 },
          { x: maxX, y: maxY, pressure: 0.65 },
          { x: minX, y: maxY, pressure: 0.65 },
          { x: minX, y: minY, pressure: 0.65 },
        ],
      };
    }

    if (avgEllipseErr < 0.24) {
      const steps = 44;
      const snapped: WhiteboardStrokePoint[] = [];
      for (let i = 0; i <= steps; i += 1) {
        const theta = (i / steps) * Math.PI * 2;
        snapped.push({
          x: cx + Math.cos(theta) * rx,
          y: cy + Math.sin(theta) * ry,
          pressure: 0.65,
        });
      }
      return {
        kind: 'ellipse',
        label: '已吸附椭圆',
        points: snapped,
      };
    }
  }

  return null;
}

function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq),
  );
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Partial stroke eraser: splits a stroke cleanly around the circular eraser cursor,
 * returning surviving segments (or empty array if completely erased).
 */
export function eraseStrokePartially(
  stroke: WhiteboardStroke,
  center: Point2D,
  radius: number,
  makeId: () => string,
): { changed: boolean; replacements: WhiteboardStroke[] } {
  const pts = stroke.points;
  if (pts.length === 0) return { changed: false, replacements: [stroke] };
  const hitRadius = radius + stroke.width * 0.5;

  // Quick check: does any point or segment intersect the eraser circle?
  let anyHit = false;
  for (let i = 0; i < pts.length; i += 1) {
    if (Math.hypot(pts[i].x - center.x, pts[i].y - center.y) <= hitRadius) {
      anyHit = true;
      break;
    }
    if (
      i > 0 &&
      pointToSegmentDistance(center, pts[i - 1], pts[i]) <= hitRadius
    ) {
      anyHit = true;
      break;
    }
  }
  if (!anyHit) return { changed: false, replacements: [stroke] };

  const runs: WhiteboardStrokePoint[][] = [];
  let current: WhiteboardStrokePoint[] = [];

  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const pointHit = Math.hypot(p.x - center.x, p.y - center.y) <= hitRadius;
    const segHit =
      i > 0 &&
      !pointHit &&
      current.length > 0 &&
      pointToSegmentDistance(center, pts[i - 1], p) <= hitRadius;

    if (pointHit) {
      if (current.length >= 2) runs.push(current);
      current = [];
    } else if (segHit) {
      if (current.length >= 2) runs.push(current);
      current = [p];
    } else {
      current.push(p);
    }
  }
  if (current.length >= 2) runs.push(current);

  const replacements: WhiteboardStroke[] = runs.map((run, idx) => ({
    ...stroke,
    id: idx === 0 ? stroke.id : makeId(),
    points: run,
  }));

  return { changed: true, replacements };
}

/** Tests whether a stroke intersects a freehand lasso polygon. */
export function strokeIntersectsPolygon(
  stroke: WhiteboardStroke,
  polygon: readonly Point2D[],
): boolean {
  if (polygon.length < 3 || stroke.points.length === 0) return false;
  for (const pt of stroke.points) {
    if (pointInPolygon(pt, polygon)) return true;
  }
  return false;
}

/** Tests whether a stroke intersects a selection rectangle (marquee). */
export function strokeIntersectsRect(
  stroke: WhiteboardStroke,
  rect: Rect2D,
): boolean {
  const x2 = rect.x + rect.width;
  const y2 = rect.y + rect.height;
  for (const pt of stroke.points) {
    if (pt.x >= rect.x && pt.x <= x2 && pt.y >= rect.y && pt.y <= y2) {
      return true;
    }
  }
  return false;
}

/** Computes the tight world bounding box around a set of strokes. */
export function computeStrokesBounds(
  strokes: readonly WhiteboardStroke[],
): Rect2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let found = false;

  for (const stroke of strokes) {
    const pad = Math.max(3, stroke.width * 0.6);
    for (const pt of stroke.points) {
      found = true;
      if (pt.x - pad < minX) minX = pt.x - pad;
      if (pt.y - pad < minY) minY = pt.y - pad;
      if (pt.x + pad > maxX) maxX = pt.x + pad;
      if (pt.y + pad > maxY) maxY = pt.y + pad;
    }
  }
  if (!found) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(16, maxX - minX),
    height: Math.max(16, maxY - minY),
  };
}

export function translateStrokes(
  strokes: readonly WhiteboardStroke[],
  selectedIds: ReadonlySet<string>,
  dx: number,
  dy: number,
): WhiteboardStroke[] {
  if (selectedIds.size === 0 || (dx === 0 && dy === 0)) return [...strokes];
  return strokes.map((s) =>
    selectedIds.has(s.id)
      ? {
          ...s,
          points: s.points.map((pt) => ({
            ...pt,
            x: pt.x + dx,
            y: pt.y + dy,
          })),
        }
      : s,
  );
}

export function scaleStrokes(
  strokes: readonly WhiteboardStroke[],
  selectedIds: ReadonlySet<string>,
  anchor: Point2D,
  scaleX: number,
  scaleY: number,
): WhiteboardStroke[] {
  if (selectedIds.size === 0) return [...strokes];
  const avgScale = Math.max(0.25, Math.min(4, (scaleX + scaleY) / 2));
  return strokes.map((s) =>
    selectedIds.has(s.id)
      ? {
          ...s,
          width: Math.max(1, Math.min(48, s.width * avgScale)),
          points: s.points.map((pt) => ({
            ...pt,
            x: anchor.x + (pt.x - anchor.x) * scaleX,
            y: anchor.y + (pt.y - anchor.y) * scaleY,
          })),
        }
      : s,
  );
}
