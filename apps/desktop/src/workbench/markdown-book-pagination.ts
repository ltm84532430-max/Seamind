import { previewSourceBlockRange } from './markdown-preview-source';

export type DocReadingFlow = 'scroll' | 'paginated';
export type DocBookPageLayout = 'single' | 'spread';
export type DocBookLineHeight = 'compact' | 'standard' | 'relaxed';
export type DocBookPaper = 'theme' | 'cream' | 'sepia';

export interface DocReadingPrefs {
  flow: DocReadingFlow;
  pageLayout: DocBookPageLayout;
  fontSize: number;
  lineHeight: DocBookLineHeight;
  paper: DocBookPaper;
  wheelTurn: boolean;
}

export interface DocBookAnchor {
  blockIndex: number;
  rowIndex?: number;
  sourceLine?: number;
  columnOffset?: number;
}

export interface DocBookPosition extends DocBookAnchor {
  pageFraction: number;
  updatedAt: number;
}

export interface BookPaginationMetrics {
  effectiveLayout: DocBookPageLayout;
  columnsPerView: 1 | 2;
  columnWidth: number;
  columnGap: number;
  viewportWidth: number;
  viewportHeight: number;
  pageStride: number;
}

export const DOC_READING_PREFS_KEY = 'seamind.docReadingPrefs.v1';
const DOC_BOOK_POS_PREFIX = 'seamind.docBookPos.v1:';

export const MIN_BOOK_FONT_SIZE = 14;
export const MAX_BOOK_FONT_SIZE = 22;
export const SPREAD_MIN_STAGE_WIDTH = 980;
export const SINGLE_MAX_COLUMN_WIDTH = 740;
export const SPREAD_MAX_TOTAL_WIDTH = 1240;
export const SINGLE_COLUMN_GAP = 48;
export const SPREAD_COLUMN_GAP = 56;

export const DEFAULT_DOC_READING_PREFS: DocReadingPrefs = {
  flow: 'scroll',
  pageLayout: 'single',
  fontSize: 16,
  lineHeight: 'standard',
  paper: 'theme',
  wheelTurn: true,
};

export const DOC_LINE_HEIGHT_VALUES: Record<DocBookLineHeight, number> = {
  compact: 1.6,
  standard: 1.82,
  relaxed: 2.02,
};

export function clampBookFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_DOC_READING_PREFS.fontSize;
  return Math.max(
    MIN_BOOK_FONT_SIZE,
    Math.min(MAX_BOOK_FONT_SIZE, Math.round(size)),
  );
}

export function readDocReadingPrefs(): DocReadingPrefs {
  try {
    const raw = localStorage.getItem(DOC_READING_PREFS_KEY);
    if (!raw) return { ...DEFAULT_DOC_READING_PREFS };
    const parsed = JSON.parse(raw) as Partial<DocReadingPrefs>;
    return {
      flow: parsed.flow === 'paginated' ? 'paginated' : 'scroll',
      pageLayout: parsed.pageLayout === 'spread' ? 'spread' : 'single',
      fontSize: clampBookFontSize(
        typeof parsed.fontSize === 'number'
          ? parsed.fontSize
          : DEFAULT_DOC_READING_PREFS.fontSize,
      ),
      lineHeight:
        parsed.lineHeight === 'compact' ||
        parsed.lineHeight === 'standard' ||
        parsed.lineHeight === 'relaxed'
          ? parsed.lineHeight
          : 'standard',
      paper:
        parsed.paper === 'cream' || parsed.paper === 'sepia'
          ? parsed.paper
          : 'theme',
      wheelTurn:
        typeof parsed.wheelTurn === 'boolean' ? parsed.wheelTurn : true,
    };
  } catch {
    return { ...DEFAULT_DOC_READING_PREFS };
  }
}

export function writeDocReadingPrefs(prefs: DocReadingPrefs): void {
  try {
    localStorage.setItem(DOC_READING_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function readDocBookPosition(docPath?: string): DocBookPosition | null {
  if (!docPath) return null;
  try {
    const raw = localStorage.getItem(`${DOC_BOOK_POS_PREFIX}${docPath}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DocBookPosition>;
    if (
      typeof parsed.blockIndex === 'number' &&
      Number.isFinite(parsed.blockIndex) &&
      parsed.blockIndex >= 0
    ) {
      return {
        blockIndex: Math.floor(parsed.blockIndex),
        ...Object.fromEntries(
          (['rowIndex', 'sourceLine', 'columnOffset'] as const)
            .filter(
              (key) => Number.isSafeInteger(parsed[key]) && parsed[key]! >= 0,
            )
            .map((key) => [key, parsed[key]]),
        ),
        pageFraction:
          typeof parsed.pageFraction === 'number' &&
          Number.isFinite(parsed.pageFraction)
            ? Math.max(0, Math.min(1, parsed.pageFraction))
            : 0,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeDocBookPosition(
  docPath: string | undefined,
  position: DocBookPosition,
): void {
  if (!docPath) return;
  try {
    localStorage.setItem(
      `${DOC_BOOK_POS_PREFIX}${docPath}`,
      JSON.stringify(position),
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Computes strictly integer pixel column geometry for CSS multi-column pagination.
 * Keeping columnWidth, columnGap, and pageStride exact integers prevents cumulative
 * subpixel drift across 100+ page technical documents in Chromium/WebView2.
 */
export function computeBookPaginationMetrics(input: {
  stageWidth: number;
  stageHeight: number;
  requestedLayout: DocBookPageLayout;
}): BookPaginationMetrics {
  const safeW = Math.max(280, Math.floor(input.stageWidth));
  const safeH = Math.max(220, Math.floor(input.stageHeight));

  const useSpread =
    input.requestedLayout === 'spread' && safeW >= SPREAD_MIN_STAGE_WIDTH;

  if (useSpread) {
    const usableW = Math.min(safeW, SPREAD_MAX_TOTAL_WIDTH);
    const columnGap = SPREAD_COLUMN_GAP;
    const columnWidth = Math.max(260, Math.floor((usableW - columnGap) / 2));
    const viewportWidth = columnWidth * 2 + columnGap;
    return {
      effectiveLayout: 'spread',
      columnsPerView: 2,
      columnWidth,
      columnGap,
      viewportWidth,
      viewportHeight: safeH,
      pageStride: (columnWidth + columnGap) * 2,
    };
  }

  const columnGap = SINGLE_COLUMN_GAP;
  const columnWidth = Math.max(260, Math.min(safeW, SINGLE_MAX_COLUMN_WIDTH));
  return {
    effectiveLayout: 'single',
    columnsPerView: 1,
    columnWidth,
    columnGap,
    viewportWidth: columnWidth,
    viewportHeight: safeH,
    pageStride: columnWidth + columnGap,
  };
}

/**
 * Converts `<article>.scrollWidth` into exact logical page count.
 * A small 4px tolerance prevents 1-2px border/subpixel overflow from creating a ghost blank page.
 */
export function computeTotalBookPages(
  contentScrollWidth: number,
  metrics: BookPaginationMetrics,
): number {
  const colStride = metrics.columnWidth + metrics.columnGap;
  if (colStride <= 0) return 1;
  const effectiveW = Math.max(metrics.columnWidth, contentScrollWidth);
  const totalColumns = Math.max(
    1,
    Math.ceil((effectiveW + metrics.columnGap - 4) / colStride),
  );
  return Math.max(1, Math.ceil(totalColumns / metrics.columnsPerView));
}

export function computePageIndexForRelativeX(
  relativeX: number,
  metrics: BookPaginationMetrics,
  totalPages: number,
): number {
  if (metrics.pageStride <= 0 || totalPages <= 1) return 0;
  const raw = Math.floor(Math.max(0, relativeX + 4) / metrics.pageStride);
  return Math.max(0, Math.min(totalPages - 1, raw));
}

export function classifyBlockPaginationBehavior(input: {
  tagName: string;
  isCodeCard: boolean;
  isDiagramCard: boolean;
  isCallout: boolean;
  blockHeight: number;
  pageHeight: number;
}): 'keep-whole' | 'split-table' | 'tall-code' | 'flow-block' {
  const tag = input.tagName.toUpperCase();
  const threshold = Math.max(160, input.pageHeight * 0.86);

  if (input.isDiagramCard) {
    return 'keep-whole';
  }

  if (tag === 'TABLE') {
    return input.blockHeight > threshold ? 'split-table' : 'keep-whole';
  }

  if (tag === 'PRE' || input.isCodeCard) {
    return input.blockHeight > threshold ? 'tall-code' : 'keep-whole';
  }

  if (tag === 'BLOCKQUOTE' || input.isCallout) {
    return input.blockHeight > input.pageHeight * 0.82
      ? 'flow-block'
      : 'keep-whole';
  }

  return 'flow-block';
}

/**
 * Prepares DOM blocks inside `<article>` for clean book-style pagination:
 * - Stamps deterministic `data-kb-block-idx` anchors for jump-free reflows
 * - Wraps bare tables in `.kb-table-scroll` so wide tables stay inside column bounds
 * - Marks image-only paragraphs so images never tear across pages
 * - Classifies code blocks/quotes before rich blocks are laid out
 */
export function preparePaginatedDomBlocks(
  root: HTMLElement,
  pageInnerHeight: number,
): void {
  // 1. Ensure wide bare tables sit inside a column-safe horizontal scroll wrapper
  const directTables = Array.from(root.children).filter(
    (child): child is HTMLTableElement => child.tagName === 'TABLE',
  );
  for (const table of directTables) {
    const wrapper = document.createElement('div');
    wrapper.className = 'kb-table-scroll';
    table.parentNode?.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  }

  // 2. Stamp stable block indices and classify oversized elements
  const children = Array.from(root.children);
  for (let idx = 0; idx < children.length; idx += 1) {
    const el = children[idx];
    if (!(el instanceof HTMLElement)) continue;
    el.dataset.kbBlockIdx = String(idx);

    el.classList.remove(
      'is-kb-keep-whole',
      'is-kb-split-table',
      'is-kb-tall-code',
      'is-kb-flow-block',
      'is-kb-media-block',
    );

    const hasImage =
      el.tagName === 'FIGURE' ||
      (el.tagName === 'P' &&
        el.querySelector('img') !== null &&
        (el.textContent?.trim().length ?? 0) <= 120);
    if (hasImage) {
      el.classList.add('is-kb-media-block');
      continue;
    }

    if (el.classList.contains('kb-table-scroll')) continue;

    const isDiagramCard =
      el.classList.contains('seamind-mermaid-panel') ||
      el.classList.contains('seamind-plantuml-card') ||
      el.classList.contains('seamind-pele-card') ||
      el.querySelector('.mermaid, .seamind-diagram-svg, .katex-display') !==
        null;

    const isCodeCard =
      el.tagName === 'PRE' ||
      el.classList.contains('seamind-code-card') ||
      el.classList.contains('seamind-text-code-card') ||
      el.classList.contains('seamind-code-block');

    const isCallout = el.classList.contains('seamind-callout');

    if (
      isDiagramCard ||
      isCodeCard ||
      isCallout ||
      el.tagName === 'BLOCKQUOTE'
    ) {
      const mode = classifyBlockPaginationBehavior({
        tagName: el.tagName,
        isCodeCard,
        isDiagramCard,
        isCallout,
        blockHeight: el.offsetHeight,
        pageHeight: pageInnerHeight,
      });
      if (mode === 'keep-whole') el.classList.add('is-kb-keep-whole');
      else if (mode === 'tall-code') el.classList.add('is-kb-tall-code');
      else if (mode === 'flow-block') el.classList.add('is-kb-flow-block');
    }
  }
}

/**
 * Finds the first direct block index visible on the current paginated spread so
 * async image/diagram reflows or window resizes keep the user locked on the exact paragraph.
 */
export function findVisibleAnchorBlockIndex(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  currentPage: number,
): number {
  return findVisibleBookAnchor(root, metrics, currentPage).blockIndex;
}

export function countBookPages(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
): number {
  const left = root.getBoundingClientRect().left;
  let lastPage = 0;
  for (const block of root.children) {
    for (const rect of block.getClientRects()) {
      if (rect.height > 0 && rect.width > 0) {
        lastPage = Math.max(
          lastPage,
          Math.floor((rect.left - left + 4) / metrics.pageStride),
        );
      }
    }
  }
  return lastPage + 1;
}

export function findVisibleBookAnchor(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  currentPage: number,
): DocBookAnchor {
  const left = root.getBoundingClientRect().left;
  const pageStartX = currentPage * metrics.pageStride;
  const pageEndX = pageStartX + metrics.viewportWidth;
  const blocks = root.querySelectorAll<HTMLElement>(
    ':scope > [data-kb-block-idx]',
  );
  let fallback: DocBookAnchor = { blockIndex: 0 };

  for (const el of blocks) {
    const rects = Array.from(el.getClientRects()).filter(
      (rect) => rect.height > 0,
    );
    const index = rects.findIndex((rect) => {
      const x = rect.left - left;
      return x >= pageStartX - 4 && x < pageEndX - 4;
    });
    const anchor = {
      blockIndex: Number(el.dataset.kbBlockIdx),
      rowIndex:
        el.dataset.kbRowStart === undefined
          ? undefined
          : Number(el.dataset.kbRowStart),
      sourceLine: previewSourceBlockRange(el)?.[0],
      columnOffset: Math.max(0, index),
    };
    if (index >= 0) return anchor;
    if (rects[0] && rects[0].left - left < pageStartX + 4) {
      fallback = anchor;
    }
  }
  return fallback;
}

export function findBookAnchorPage(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  totalPages: number,
  anchor: DocBookAnchor,
): number | undefined {
  const blocks = Array.from(root.children).filter(
    (block): block is HTMLElement => block instanceof HTMLElement,
  );
  const matchesSource = (block: HTMLElement) =>
    anchor.sourceLine !== undefined &&
    previewSourceBlockRange(block)?.[0] === anchor.sourceLine;
  const candidates = blocks.filter(matchesSource);
  const matching = candidates.length
    ? candidates
    : blocks.filter(
        (block) => Number(block.dataset.kbBlockIdx) === anchor.blockIndex,
      );
  const row = anchor.rowIndex ?? -1;
  const block =
    matching.find(
      (candidate) =>
        row >= Number(candidate.dataset.kbRowStart) &&
        row < Number(candidate.dataset.kbRowEnd),
    ) ?? matching[0];
  if (!block) return undefined;
  const rects = block.getClientRects();
  const rect = rects[Math.min(anchor.columnOffset ?? 0, rects.length - 1)];
  return rect
    ? computePageIndexForRelativeX(
        rect.left - root.getBoundingClientRect().left,
        metrics,
        totalPages,
      )
    : undefined;
}

/**
 * Finds the active heading title at or immediately preceding the current page
 * for display in the subtle running book header.
 */
export function findRunningChapterTitle(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  currentPage: number,
): string {
  const rootRect = root.getBoundingClientRect();
  const pageEndX = currentPage * metrics.pageStride + metrics.viewportWidth;
  const headings = root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6');
  let active = '';
  for (const h of headings) {
    const rect = h.getBoundingClientRect();
    const relLeft = rect.left - rootRect.left;
    if (relLeft <= pageEndX - 4) {
      const text = h.textContent?.trim();
      if (text) active = text;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Checks whether an inner element (e.g., tall code block or wide table) under the pointer
 * can consume the wheel event before turning the book page.
 */
export function canInnerContainerConsumeWheel(
  target: EventTarget | null,
  boundary: HTMLElement | null,
  deltaY: number,
  deltaX: number,
): boolean {
  let node = target instanceof Element ? target : null;
  const dominantHorizontal = Math.abs(deltaX) > Math.abs(deltaY) * 1.15;

  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    if (!dominantHorizontal) {
      const overflowY = style.overflowY;
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        node.scrollHeight > node.clientHeight + 2
      ) {
        if (
          deltaY > 0 &&
          node.scrollTop + node.clientHeight < node.scrollHeight - 2
        ) {
          return true;
        }
        if (deltaY < 0 && node.scrollTop > 2) {
          return true;
        }
      }
    } else {
      const overflowX = style.overflowX;
      if (
        (overflowX === 'auto' || overflowX === 'scroll') &&
        node.scrollWidth > node.clientWidth + 2
      ) {
        if (
          deltaX > 0 &&
          node.scrollLeft + node.clientWidth < node.scrollWidth - 2
        ) {
          return true;
        }
        if (deltaX < 0 && node.scrollLeft > 2) {
          return true;
        }
      }
    }
    node = node.parentElement;
  }
  return false;
}
