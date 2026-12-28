/**
 * Pure geometry & lockstep scrollbind helpers for Continuous Dual-Page
 * (two-column book-spread) code reading in IdeCodeEditor.
 *
 * Left column displays lines [N .. N + K - 1] and Right column continues
 * immediately from [N + K .. N + 2K - 1], scrolling together in pixel lockstep.
 */

export interface DualPageScrollTargets {
  primaryScrollTop: number;
  secondaryScrollTop: number;
}

export interface DualPageLineRanges {
  linesPerPage: number;
  leftStart: number;
  leftEnd: number;
  rightStart: number;
  rightEnd: number;
  rightBeyondEof: boolean;
}

/**
 * Number of complete source lines visible in one column of height `clientHeight`.
 */
export function computeDualPageLinesPerPage(
  clientHeight: number,
  lineHeight: number,
): number {
  if (
    !Number.isFinite(clientHeight) ||
    !Number.isFinite(lineHeight) ||
    clientHeight <= 0 ||
    lineHeight <= 0
  ) {
    return 1;
  }
  return Math.max(1, Math.floor(clientHeight / lineHeight));
}

/**
 * Exact vertical pixel offset separating the Right page from the Left page.
 * Snapped to an integer multiple of `lineHeight` so the top line of Page 2 is
 * always the exact line immediately following the last full line of Page 1,
 * never skipping a line and never showing a clipped top half-line.
 */
export function computeDualPageOffset(
  clientHeight: number,
  lineHeight: number,
): number {
  if (
    !Number.isFinite(clientHeight) ||
    !Number.isFinite(lineHeight) ||
    clientHeight <= 0 ||
    lineHeight <= 0
  ) {
    return 0;
  }
  const linesPerPage = computeDualPageLinesPerPage(clientHeight, lineHeight);
  return linesPerPage * lineHeight;
}

/**
 * Bottom padding needed on the Right pane's `.cm-content` so it can always
 * scroll freely to `primaryScrollTop + pageOffset` even on short files (where
 * totalLines <= linesPerPage) or near EOF without browser clamping duplicating
 * Page 1 lines onto Page 2.
 */
export function computeDualPageTailPadding(
  clientHeight: number,
  pageOffset: number,
  extraBreathPx = 64,
): number {
  const safeClient = Number.isFinite(clientHeight)
    ? Math.max(0, clientHeight)
    : 0;
  const safeOffset = Number.isFinite(pageOffset) ? Math.max(0, pageOffset) : 0;
  const safeExtra = Number.isFinite(extraBreathPx)
    ? Math.max(0, extraBreathPx)
    : 0;
  return Math.ceil(safeClient + safeOffset + safeExtra);
}

/**
 * Given the Left (primary) pane's scrollTop, compute the exact Right
 * (secondary) pane scrollTop in lockstep.
 */
export function syncScrollFromPrimary(
  primaryScrollTop: number,
  pageOffset: number,
): number {
  const safePrimary = Number.isFinite(primaryScrollTop)
    ? Math.max(0, primaryScrollTop)
    : 0;
  const safeOffset = Number.isFinite(pageOffset) ? Math.max(0, pageOffset) : 0;
  return safePrimary + safeOffset;
}

/**
 * Given the Right (secondary) pane's scrollTop, compute the synchronized Left
 * scrollTop and clamped Right scrollTop so Page 2 never scrolls above line
 * (K + 1) to overlap Page 1, and never drifts past the synchronized EOF limit.
 */
export function syncScrollFromSecondary(
  secondaryScrollTop: number,
  pageOffset: number,
  maxPrimaryScrollTop: number,
): DualPageScrollTargets {
  const safeOffset = Number.isFinite(pageOffset) ? Math.max(0, pageOffset) : 0;
  const safeMaxPrimary = Number.isFinite(maxPrimaryScrollTop)
    ? Math.max(0, maxPrimaryScrollTop)
    : 0;
  const safeSecondary = Number.isFinite(secondaryScrollTop)
    ? secondaryScrollTop
    : safeOffset;

  const rawPrimary = safeSecondary - safeOffset;
  const primaryScrollTop = Math.max(0, Math.min(safeMaxPrimary, rawPrimary));
  return {
    primaryScrollTop,
    secondaryScrollTop: primaryScrollTop + safeOffset,
  };
}

/**
 * Compute 1-based visible line ranges for Page 1 (left) and Page 2 (right),
 * plus whether Page 2 starts past the end of the current document.
 */
export function computeDualPageLineRanges(
  primaryScrollTop: number,
  clientHeight: number,
  lineHeight: number,
  totalLines: number,
): DualPageLineRanges {
  const safeTotal = Math.max(1, Math.floor(totalLines || 1));
  const safeLineH = lineHeight > 0 ? lineHeight : 20;
  const linesPerPage = computeDualPageLinesPerPage(clientHeight, safeLineH);
  const safePrimaryTop = Math.max(0, primaryScrollTop || 0);
  const topLineZeroBased = Math.floor((safePrimaryTop + 0.5) / safeLineH);

  const leftStart = Math.min(safeTotal, topLineZeroBased + 1);
  const leftEnd = Math.min(safeTotal, topLineZeroBased + linesPerPage);
  const rightRawStart = topLineZeroBased + linesPerPage + 1;
  const rightBeyondEof = rightRawStart > safeTotal;
  const rightStart = rightBeyondEof ? safeTotal : rightRawStart;
  const rightEnd = rightBeyondEof
    ? safeTotal
    : Math.min(safeTotal, rightRawStart + linesPerPage - 1);

  return {
    linesPerPage,
    leftStart,
    leftEnd,
    rightStart,
    rightEnd,
    rightBeyondEof,
  };
}
