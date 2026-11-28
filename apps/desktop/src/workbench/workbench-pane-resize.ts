export type DocPaneResizeMode = 'edit' | 'split' | 'read';

export const OUTLINE_WIDTH_STORAGE_KEY = 'seamind.docWorkbench.outlineWidth';
export const DEFAULT_OUTLINE_WIDTH = 240;
export const MIN_OUTLINE_WIDTH = 180;
export const MAX_OUTLINE_WIDTH = 560;

export const DOC_SPLIT_RATIO_STORAGE_KEY = 'seamind.docWorkbench.splitRatio';
export const DEFAULT_DOC_SPLIT_RATIO = 0.45;
export const MIN_DOC_SPLIT_RATIO = 0.22;
export const MAX_DOC_SPLIT_RATIO = 0.78;

export const KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH = 264;
export const KNOWLEDGE_SIDEBAR_MIN_WIDTH = 200;
export const KNOWLEDGE_SIDEBAR_MAX_WIDTH = 640;

export function clampOutlineWidth(
  value: number,
  containerWidth?: number,
  mode: DocPaneResizeMode = 'read',
  compact = false,
): number {
  const safeValue = Number.isFinite(value) ? value : DEFAULT_OUTLINE_WIDTH;
  let effectiveMax = MAX_OUTLINE_WIDTH;
  if (
    typeof containerWidth === 'number' &&
    Number.isFinite(containerWidth) &&
    containerWidth > 0
  ) {
    const minContentWidth =
      mode === 'split' ? (compact ? 260 : 380) : compact ? 220 : 300;
    const room = Math.floor(containerWidth - minContentWidth);
    effectiveMax = Math.max(
      MIN_OUTLINE_WIDTH,
      Math.min(MAX_OUTLINE_WIDTH, room),
    );
  }
  return Math.max(
    MIN_OUTLINE_WIDTH,
    Math.min(effectiveMax, Math.round(safeValue)),
  );
}

export function readStoredOutlineWidth(): number {
  try {
    const raw = localStorage.getItem(OUTLINE_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_OUTLINE_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed)
      ? clampOutlineWidth(parsed)
      : DEFAULT_OUTLINE_WIDTH;
  } catch {
    return DEFAULT_OUTLINE_WIDTH;
  }
}

export function writeStoredOutlineWidth(width: number): void {
  try {
    localStorage.setItem(
      OUTLINE_WIDTH_STORAGE_KEY,
      String(clampOutlineWidth(width)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clampDocSplitRatio(value: number): number {
  const safeValue = Number.isFinite(value) ? value : DEFAULT_DOC_SPLIT_RATIO;
  return Math.max(
    MIN_DOC_SPLIT_RATIO,
    Math.min(MAX_DOC_SPLIT_RATIO, Math.round(safeValue * 1000) / 1000),
  );
}

export function readStoredDocSplitRatio(): number {
  try {
    const raw = localStorage.getItem(DOC_SPLIT_RATIO_STORAGE_KEY);
    if (!raw) return DEFAULT_DOC_SPLIT_RATIO;
    const parsed = Number(raw);
    return Number.isFinite(parsed)
      ? clampDocSplitRatio(parsed)
      : DEFAULT_DOC_SPLIT_RATIO;
  } catch {
    return DEFAULT_DOC_SPLIT_RATIO;
  }
}

export function writeStoredDocSplitRatio(ratio: number): void {
  try {
    localStorage.setItem(
      DOC_SPLIT_RATIO_STORAGE_KEY,
      String(clampDocSplitRatio(ratio)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clampKnowledgeSidebarWidth(
  value: number,
  containerWidth?: number,
): number {
  const safeValue = Number.isFinite(value)
    ? value
    : KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH;
  let effectiveMax = KNOWLEDGE_SIDEBAR_MAX_WIDTH;
  if (
    typeof containerWidth === 'number' &&
    Number.isFinite(containerWidth) &&
    containerWidth > 0
  ) {
    const minMainWidth = Math.min(320, Math.round(containerWidth * 0.42));
    const room = Math.floor(containerWidth - minMainWidth);
    effectiveMax = Math.max(
      KNOWLEDGE_SIDEBAR_MIN_WIDTH,
      Math.min(KNOWLEDGE_SIDEBAR_MAX_WIDTH, room),
    );
  }
  return Math.max(
    KNOWLEDGE_SIDEBAR_MIN_WIDTH,
    Math.min(effectiveMax, Math.round(safeValue)),
  );
}
