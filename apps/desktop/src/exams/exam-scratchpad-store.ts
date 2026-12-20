export type ScratchpadTool =
  'pen' | 'highlighter' | 'line' | 'text' | 'eraser' | 'pan';
export type ScratchpadPaperStyle = 'dot' | 'grid' | 'lined' | 'blank';
export type ScratchpadScope = 'question' | 'exam';
export type ScratchpadDockMode = 'right' | 'bottom' | 'expanded';

export interface ScratchpadPoint {
  x: number;
  y: number;
}

export interface ScratchpadViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface ScratchpadStroke {
  id: string;
  tool: 'pen' | 'highlighter' | 'line' | 'text';
  /** 'ink' resolves dynamically to theme foreground so dark/light themes both stay crisp. */
  color: string;
  width: number;
  /** Flattened [x0, y0, x1, y1, ...] rounded to 0.5px for compact localStorage persistence. */
  points: number[];
  /** Optional per-point relative ink weight [0.45..1.25] for velocity-based calligraphic pen feel. */
  weights?: number[];
  /** Text content when tool === 'text' (anchored at points[0], points[1]). */
  text?: string;
}

export interface ExamScratchpadBook {
  version: 1;
  updatedAt: number;
  pages: Record<string, ScratchpadStroke[]>;
}

export const SCRATCHPAD_MIN_ZOOM = 0.35;
export const SCRATCHPAD_MAX_ZOOM = 3.0;

export const SCRATCHPAD_COLORS = [
  {
    id: 'ink',
    label: '默认墨色',
    swatchLight: '#1c2128',
    swatchDark: '#eef2f6',
  },
  {
    id: '#2563eb',
    label: '深蓝',
    swatchLight: '#2563eb',
    swatchDark: '#60a5fa',
  },
  {
    id: '#dc2626',
    label: '批改红',
    swatchLight: '#dc2626',
    swatchDark: '#f87171',
  },
  {
    id: '#0f766e',
    label: '青绿',
    swatchLight: '#0f766e',
    swatchDark: '#2dd4bf',
  },
  {
    id: '#d97706',
    label: '琥珀',
    swatchLight: '#d97706',
    swatchDark: '#fbbf24',
  },
] as const;

export const SCRATCHPAD_WIDTHS = [
  { value: 2, label: '细' },
  { value: 3.5, label: '中' },
  { value: 6, label: '粗' },
] as const;

const STORAGE_PREFIX = 'seamind.exam.scratchpad.v1:';
const PREF_KEY = 'seamind.exam.scratchpad.prefs.v1';
const MAX_STORED_BYTES = 1_500_000;

export interface ScratchpadPrefs {
  dock: ScratchpadDockMode;
  paper: ScratchpadPaperStyle;
  scope: ScratchpadScope;
  size: number;
}

const DEFAULT_PREFS: ScratchpadPrefs = {
  dock: 'right',
  paper: 'grid',
  scope: 'question',
  size: 440,
};

export function clampScratchpadZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(
    SCRATCHPAD_MIN_ZOOM,
    Math.min(SCRATCHPAD_MAX_ZOOM, Math.round(zoom * 1000) / 1000),
  );
}

export function scratchpadStorageKey(bookKey: string, examId: string): string {
  return `${STORAGE_PREFIX}${bookKey}:${examId}`;
}

export function scratchpadPageKey(
  scope: ScratchpadScope,
  questionId: string,
): string {
  return scope === 'exam' ? '__exam__' : `q:${questionId}`;
}

export function roundCoord(value: number): number {
  return Math.round(value * 2) / 2;
}

export function roundWeight(value: number): number {
  return Math.round(Math.max(0.42, Math.min(1.25, value)) * 100) / 100;
}

export function appendStrokePoint(
  points: number[],
  x: number,
  y: number,
  minDistance = 1.6,
): number[] {
  const rx = roundCoord(x);
  const ry = roundCoord(y);
  const len = points.length;
  if (len >= 2) {
    const dx = rx - points[len - 2];
    const dy = ry - points[len - 1];
    if (dx * dx + dy * dy < minDistance * minDistance) {
      return points;
    }
  }
  return [...points, rx, ry];
}

/**
 * Corner-preserving EMA streamline filter for mouse handwriting:
 * - Strong tremor damping on gentle curves (loops of 0/3/6/8/9, strokes of Chinese characters)
 * - Crisp response on sharp turns > 55 deg (corners of 2/4/7,折/钩) so digits never feel mushy.
 */
export function filterHandwritingPoint(
  points: number[],
  rawX: number,
  rawY: number,
  minDistance = 1.2,
): { x: number; y: number } | null {
  const len = points.length;
  if (len < 2) {
    return { x: roundCoord(rawX), y: roundCoord(rawY) };
  }
  const prevX = points[len - 2];
  const prevY = points[len - 1];
  const dx = rawX - prevX;
  const dy = rawY - prevY;
  const dist = Math.hypot(dx, dy);
  if (dist < minDistance) return null;

  let alpha = 0.56;
  if (len >= 4) {
    const p2x = points[len - 4];
    const p2y = points[len - 3];
    const vx1 = prevX - p2x;
    const vy1 = prevY - p2y;
    const len1 = Math.hypot(vx1, vy1);
    if (len1 > 0.5) {
      const cosTheta = (vx1 * dx + vy1 * dy) / (len1 * dist);
      // Sharp corner (angle > ~55 deg): reduce smoothing to keep corners crisp.
      if (cosTheta < 0.57) {
        alpha = 0.88;
      } else if (cosTheta < 0.85) {
        alpha = 0.68;
      }
    }
  }
  return {
    x: roundCoord(prevX + dx * alpha),
    y: roundCoord(prevY + dy * alpha),
  };
}

/**
 * Computes natural velocity-modulated pen ink weight (gel/fountain pen feel):
 * slower deliberate writing (digits, corners) -> fuller ink (~1.06),
 * faster sweeps (horizontal bars, tails) -> sleeker line (~0.62).
 */
export function computeHandwritingWeight(
  distWorld: number,
  dtMs: number,
  prevWeight = 0.96,
): number {
  const speed = distWorld / Math.max(4, dtMs);
  // Map speed in [0.05 .. 1.6] px/ms -> weight in [1.08 .. 0.58]
  const normalized = Math.max(0, Math.min(1, (speed - 0.05) / 1.55));
  const target = 1.08 - normalized * 0.5;
  return roundWeight(prevWeight * 0.68 + target * 0.32);
}

/**
 * Applies slight calligraphic taper to the final 2–3 samples of a completed pen stroke.
 */
export function finalizeHandwritingWeights(weights: number[]): number[] {
  if (weights.length < 4) return weights;
  const next = [...weights];
  const last = next.length - 1;
  next[last] = roundWeight(next[last] * 0.58);
  next[last - 1] = roundWeight(next[last - 1] * 0.78);
  next[last - 2] = roundWeight(next[last - 2] * 0.9);
  return next;
}

/**
 * Snaps a straight line endpoint:
 * - When `lock45` is true (Shift held): locks strictly to 45-degree increments.
 * - Otherwise: magnetically snaps within `magneticDeg` (default 4.5°) of exact horizontal/vertical
 *   so determinant bars, fraction lines, and underlines drawn with a mouse are effortlessly straight.
 */
export function snapLineEndpoint(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  lock45: boolean,
  magneticDeg = 4.5,
): { x: number; y: number } {
  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return { x: roundCoord(endX), y: roundCoord(endY) };

  if (lock45) {
    const angle =
      Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return {
      x: roundCoord(startX + Math.cos(angle) * dist),
      y: roundCoord(startY + Math.sin(angle) * dist),
    };
  }

  const deg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
  if (deg <= magneticDeg) {
    return { x: roundCoord(endX), y: roundCoord(startY) };
  }
  if (90 - deg <= magneticDeg) {
    return { x: roundCoord(startX), y: roundCoord(endY) };
  }
  return { x: roundCoord(endX), y: roundCoord(endY) };
}

/**
 * Detects whether a freehand pen stroke held still at the end was intended as a straight line
 * (GoodNotes / Apple Notes style hold-to-straighten for fraction bars & matrix brackets).
 */
export function isStraightLineCandidate(points: number[], zoom = 1): boolean {
  if (points.length < 6) return false;
  const x0 = points[0];
  const y0 = points[1];
  const x1 = points[points.length - 2];
  const y1 = points[points.length - 1];
  const chord = Math.hypot(x1 - x0, y1 - y0);
  const minChord = 26 / Math.max(0.35, zoom);
  if (chord < minChord) return false;

  let pathLen = 0;
  let maxDeviation = 0;
  for (let i = 0; i < points.length - 2; i += 2) {
    pathLen += Math.hypot(
      points[i + 2] - points[i],
      points[i + 3] - points[i + 1],
    );
    const dev = Math.sqrt(
      pointToSegmentDistSq(points[i], points[i + 1], x0, y0, x1, y1),
    );
    if (dev > maxDeviation) maxDeviation = dev;
  }
  if (pathLen <= 0.01) return false;
  const straightness = chord / pathLen;
  const maxAllowedDev = Math.max(9 / Math.max(0.35, zoom), chord * 0.13);
  return straightness >= 0.88 && maxDeviation <= maxAllowedDev;
}

export function textStrokeFontSize(width: number): number {
  if (width >= 5.5) return 19;
  if (width >= 3) return 16;
  return 13.5;
}

export function estimateTextStrokeBox(stroke: ScratchpadStroke): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const x = stroke.points[0] ?? 0;
  const y = stroke.points[1] ?? 0;
  const fontSize = textStrokeFontSize(stroke.width);
  const lineHeight = fontSize * 1.45;
  const lines = (stroke.text ?? '').split('\n');
  let maxCols = 4;
  for (const line of lines) {
    let cols = 0;
    for (const ch of line) {
      cols += ch.charCodeAt(0) > 127 ? 1.05 : 0.62;
    }
    if (cols > maxCols) maxCols = cols;
  }
  return {
    x: x - 4,
    y: y - 4,
    width: Math.max(32, maxCols * fontSize + 10),
    height: Math.max(lineHeight, lines.length * lineHeight + 8),
  };
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

/**
 * Returns true if the eraser circle centered at (x, y) with radius `eraserRadius`
 * intersects any segment (or text box) of `stroke`.
 */
export function hitTestScratchpadStroke(
  stroke: ScratchpadStroke,
  x: number,
  y: number,
  eraserRadius = 11,
): boolean {
  if (stroke.tool === 'text') {
    const box = estimateTextStrokeBox(stroke);
    return (
      x >= box.x - eraserRadius &&
      x <= box.x + box.width + eraserRadius &&
      y >= box.y - eraserRadius &&
      y <= box.y + box.height + eraserRadius
    );
  }
  const pts = stroke.points;
  if (pts.length < 2) return false;
  const effectiveRadius =
    eraserRadius +
    (stroke.tool === 'highlighter' ? stroke.width * 1.8 : stroke.width * 0.55);
  const thresholdSq = effectiveRadius * effectiveRadius;
  if (pts.length === 2) {
    const dx = x - pts[0];
    const dy = y - pts[1];
    return dx * dx + dy * dy <= thresholdSq;
  }
  for (let i = 0; i < pts.length - 2; i += 2) {
    if (
      pointToSegmentDistSq(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <=
      thresholdSq
    ) {
      return true;
    }
  }
  return false;
}

export function resolveStrokeColor(color: string, dark: boolean): string {
  if (color === 'ink') return dark ? '#eef2f6' : '#1c2128';
  const preset = SCRATCHPAD_COLORS.find((item) => item.id === color);
  if (preset) return dark ? preset.swatchDark : preset.swatchLight;
  return color;
}

export function loadExamScratchpad(
  bookKey: string,
  examId: string,
): ExamScratchpadBook {
  if (typeof window === 'undefined') {
    return { version: 1, updatedAt: 0, pages: {} };
  }
  try {
    const raw = window.localStorage.getItem(
      scratchpadStorageKey(bookKey, examId),
    );
    if (!raw) return { version: 1, updatedAt: 0, pages: {} };
    const parsed = JSON.parse(raw) as Partial<ExamScratchpadBook>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.pages &&
      typeof parsed.pages === 'object'
    ) {
      const cleanPages: Record<string, ScratchpadStroke[]> = {};
      for (const [key, list] of Object.entries(parsed.pages)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const valid = list.filter(
          (item): item is ScratchpadStroke =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            (item.tool === 'pen' ||
              item.tool === 'highlighter' ||
              item.tool === 'line' ||
              item.tool === 'text') &&
            typeof item.color === 'string' &&
            typeof item.width === 'number' &&
            Array.isArray(item.points) &&
            item.points.length >= 2 &&
            (item.tool !== 'text' ||
              (typeof item.text === 'string' && item.text.trim().length > 0)),
        );
        if (valid.length > 0) cleanPages[key] = valid;
      }
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        pages: cleanPages,
      };
    }
  } catch {
    // Ignore corrupted storage and start clean.
  }
  return { version: 1, updatedAt: 0, pages: {} };
}

export function saveExamScratchpad(
  bookKey: string,
  examId: string,
  book: ExamScratchpadBook,
): boolean {
  if (typeof window === 'undefined') return false;
  const key = scratchpadStorageKey(bookKey, examId);
  const compactPages: Record<string, ScratchpadStroke[]> = {};
  for (const [pageId, strokes] of Object.entries(book.pages)) {
    if (strokes.length > 0) compactPages[pageId] = strokes;
  }
  if (Object.keys(compactPages).length === 0) {
    try {
      window.localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  const payload = JSON.stringify({
    version: 1,
    updatedAt: Date.now(),
    pages: compactPages,
  });
  if (payload.length > MAX_STORED_BYTES) return false;
  try {
    window.localStorage.setItem(key, payload);
    return true;
  } catch {
    return false;
  }
}

export function loadScratchpadPrefs(): ScratchpadPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ScratchpadPrefs>;
    const dock: ScratchpadDockMode =
      parsed.dock === 'bottom' || parsed.dock === 'expanded'
        ? parsed.dock
        : 'right';
    const paper: ScratchpadPaperStyle =
      parsed.paper === 'dot' ||
      parsed.paper === 'grid' ||
      parsed.paper === 'lined' ||
      parsed.paper === 'blank'
        ? parsed.paper
        : DEFAULT_PREFS.paper;
    const scope: ScratchpadScope =
      parsed.scope === 'exam' ? 'exam' : 'question';
    const size =
      typeof parsed.size === 'number' && Number.isFinite(parsed.size)
        ? Math.max(240, Math.min(760, Math.round(parsed.size)))
        : DEFAULT_PREFS.size;
    return { dock, paper, scope, size };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveScratchpadPrefs(prefs: ScratchpadPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures.
  }
}
