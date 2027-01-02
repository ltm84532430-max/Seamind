export type PageTurnStyle = 'curl' | 'slide' | 'fade' | 'none';

export const PAGE_TURN_STYLE_STORAGE_KEY = 'seamind:epub:turn-style:v1';

export const PAGE_TURN_STYLES: ReadonlyArray<{
  id: PageTurnStyle;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'curl',
    label: '仿真卷页',
    shortLabel: '卷页',
    description: '真 3D 纸张卷曲与光影（不支持时平滑衔接）',
  },
  {
    id: 'slide',
    label: '滑动推页',
    shortLabel: '平移',
    description: '跟手横向滑动推页，跨章连翻零卡顿',
  },
  {
    id: 'fade',
    label: '柔光淡切',
    shortLabel: '淡切',
    description: '克制柔光交叉淡入，适合精读代码与公式',
  },
  {
    id: 'none',
    label: '无动画',
    shortLabel: '无',
    description: '即时瞬切，适合快速翻检',
  },
];

export function normalizePageTurnStyle(
  raw: string | null | undefined,
): PageTurnStyle {
  if (raw === 'curl' || raw === 'slide' || raw === 'fade' || raw === 'none') {
    return raw;
  }
  return 'curl';
}

export function readSavedPageTurnStyle(): PageTurnStyle {
  try {
    return normalizePageTurnStyle(
      localStorage.getItem(PAGE_TURN_STYLE_STORAGE_KEY),
    );
  } catch {
    return 'curl';
  }
}

export function savePageTurnStyle(style: PageTurnStyle): void {
  try {
    localStorage.setItem(PAGE_TURN_STYLE_STORAGE_KEY, style);
  } catch {
    // ignore storage quota errors
  }
}

export type ReaderTapZone = 'prev' | 'toggle-chrome' | 'next';

/**
 * Kindle / Apple Books style 3-zone horizontal tap classifier:
 * - Left 22%  -> previous page
 * - Right 22% -> next page
 * - Center 56% -> toggle reader chrome / bottom bar
 */
export function classifyReaderTapZone(
  clientX: number,
  stageLeft: number,
  stageWidth: number,
): ReaderTapZone {
  if (!Number.isFinite(stageWidth) || stageWidth <= 1) {
    return 'toggle-chrome';
  }
  const ratio = (clientX - stageLeft) / stageWidth;
  if (ratio <= 0.22) return 'prev';
  if (ratio >= 0.78) return 'next';
  return 'toggle-chrome';
}

export interface WheelTurnSignal {
  /** Signed primary scroll delta (>0 = next page, <0 = prev page), or 0 if ignored */
  delta: number;
  /** True when the wheel came from a discrete mouse notch vs continuous trackpad */
  discrete: boolean;
  /** Dominant axis of the gesture */
  axis: 'x' | 'y';
}

/**
 * Unifies vertical mouse wheel + two-finger vertical/horizontal trackpad swipes
 * into a clean directional page-turn signal.
 */
export function classifyReaderWheelTurn(input: {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  viewportHeight: number;
  viewportWidth?: number;
}): WheelTurnSignal {
  const {
    deltaX,
    deltaY,
    deltaMode,
    viewportHeight,
    viewportWidth = 1000,
  } = input;
  const scaleY =
    deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(300, viewportHeight) : 1;
  const scaleX =
    deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(400, viewportWidth) : 1;
  const dx = deltaX * scaleX;
  const dy = deltaY * scaleY;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX < 0.5 && absY < 0.5) {
    return { delta: 0, discrete: false, axis: 'y' };
  }

  // Horizontal two-finger trackpad swipe wins when clearly horizontal
  if (absX > absY * 1.15 && absX >= 4) {
    return {
      delta: dx,
      discrete: deltaMode !== 0 || absX >= 90,
      axis: 'x',
    };
  }

  if (absY >= absX) {
    return {
      delta: dy,
      discrete: deltaMode !== 0 || absY >= 70,
      axis: 'y',
    };
  }

  return { delta: 0, discrete: false, axis: 'y' };
}

/**
 * Velocity-aware inertial commit decision for interactive pointer drags & flicks.
 * A fast short flick commits the flip even before crossing 26% of the page width;
 * a slow hesitant release settles smoothly back onto the stack.
 */
export function computeTurnCommitDecision(
  dir: 'next' | 'prev',
  progress: number,
  velocityPerSec: number,
  isQuickClick: boolean,
): boolean {
  if (isQuickClick) return true;
  if (dir === 'next') {
    if (velocityPerSec > 0.65 && progress > 0.05) return true;
    if (velocityPerSec < -0.65 && progress < 0.88) return false;
    return progress > 0.24;
  }
  if (velocityPerSec < -0.65 && progress < 0.95) return true;
  if (velocityPerSec > 0.65 && progress > 0.12) return false;
  return progress < 0.76;
}
