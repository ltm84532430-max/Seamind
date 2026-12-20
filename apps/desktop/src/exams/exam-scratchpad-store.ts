export type ScratchpadTool = 'pen' | 'highlighter' | 'line' | 'eraser' | 'pan';
export type ScratchpadPaperStyle = 'dot' | 'grid' | 'lined' | 'blank';
export type ScratchpadScope = 'question' | 'exam';
export type ScratchpadDockMode = 'right' | 'bottom' | 'expanded';

export interface ScratchpadPoint {
  x: number;
  y: number;
}

export interface ScratchpadStroke {
  id: string;
  tool: 'pen' | 'highlighter' | 'line';
  /** 'ink' resolves dynamically to theme foreground so dark/light themes both stay crisp. */
  color: string;
  width: number;
  /** Flattened [x0, y0, x1, y1, ...] rounded to 0.5px for compact localStorage persistence. */
  points: number[];
}

export interface ExamScratchpadBook {
  version: 1;
  updatedAt: number;
  pages: Record<string, ScratchpadStroke[]>;
}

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
 * intersects any segment of `stroke`.
 */
export function hitTestScratchpadStroke(
  stroke: ScratchpadStroke,
  x: number,
  y: number,
  eraserRadius = 11,
): boolean {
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
              item.tool === 'line') &&
            typeof item.color === 'string' &&
            typeof item.width === 'number' &&
            Array.isArray(item.points) &&
            item.points.length >= 2,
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
