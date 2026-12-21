import { previewSourceBlockRange } from './markdown-preview-source';

export type DocReadingFlow = 'scroll' | 'paginated';
export type DocBookPageLayout = 'single' | 'spread';
export type DocBookLineHeight = 'compact' | 'standard' | 'relaxed';
export type DocBookPaper = 'theme' | 'cream' | 'sepia';
export type DocBookFontFamily =
  | 'theme'
  | 'noto-sans'
  | 'noto-serif'
  | 'misans'
  | 'wenkai'
  | 'fangsong'
  | 'mono';

export interface DocBookFontPreset {
  id: DocBookFontFamily;
  label: string;
  title: string;
  stack?: string;
}

export interface DocReadingPrefs {
  flow: DocReadingFlow;
  pageLayout: DocBookPageLayout;
  fontSize: number;
  fontFamily: DocBookFontFamily;
  lineHeight: DocBookLineHeight;
  paper: DocBookPaper;
  wheelTurn: boolean;
}

export interface DocBookAnchor {
  blockIndex: number;
  rowIndex?: number;
  codeLine?: number;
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

export const MIN_BOOK_FONT_SIZE = 10;
export const MAX_BOOK_FONT_SIZE = 22;
export const SPREAD_MIN_STAGE_WIDTH = 980;
export const SINGLE_MAX_COLUMN_WIDTH = 740;
export const SPREAD_MAX_TOTAL_WIDTH = 1240;
export const SINGLE_COLUMN_GAP = 48;
export const SPREAD_COLUMN_GAP = 56;

export const DOC_FONT_PRESETS: readonly DocBookFontPreset[] = [
  {
    id: 'theme',
    label: '跟随主题',
    title: '跟随全局主题默认字体',
  },
  {
    id: 'noto-sans',
    label: '思源黑体',
    title: '思源黑体 (Noto Sans SC / Noto Sans · SIL OFL 1.1)',
    stack:
      "'Noto Sans SC', 'Noto Sans', 'Source Han Sans SC', 'Inter', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
  },
  {
    id: 'noto-serif',
    label: '思源宋体',
    title: '思源宋体 (Noto Serif SC / Source Serif 4 · SIL OFL 1.1)',
    stack:
      "'Source Serif 4', 'Literata', Georgia, 'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', 'STSong', serif",
  },
  {
    id: 'misans',
    label: 'MiSans',
    title: 'MiSans (小米免费商用人文无衬线字体)',
    stack:
      "'MiSans', 'Inter', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
  },
  {
    id: 'wenkai',
    label: '霞鹜文楷',
    title: '霞鹜文楷 (LXGW WenKai · SIL OFL 1.1；未安装时回退系统楷体)',
    stack:
      "'LXGW WenKai', 'LXGW WenKai Screen', 'LXGW WenKai Lite', 'STKaiti', 'KaiTi', 'Kaiti SC', serif",
  },
  {
    id: 'fangsong',
    label: '仿宋',
    title: '仿宋书刊排版 (STFangsong / FangSong，回退思源宋体)',
    stack:
      "'STFangsong', 'FangSong', 'FangSong_GB2312', 'Noto Serif SC', serif",
  },
  {
    id: 'mono',
    label: '开源等宽',
    title:
      '开源等宽 (JetBrains Mono / Fira Code / Cascadia Mono · SIL OFL 1.1)',
    stack:
      "'JetBrains Mono', 'Fira Code', 'Cascadia Mono', 'Cascadia Code', 'Sarasa Mono SC', Consolas, 'Noto Sans SC', monospace",
  },
];

export const DOC_FONT_FAMILY_VALUES: Record<
  DocBookFontFamily,
  string | undefined
> = Object.fromEntries(
  DOC_FONT_PRESETS.map((preset) => [preset.id, preset.stack]),
) as Record<DocBookFontFamily, string | undefined>;

export const DEFAULT_DOC_READING_PREFS: DocReadingPrefs = {
  flow: 'scroll',
  pageLayout: 'single',
  fontSize: 16,
  fontFamily: 'theme',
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

export function normalizeDocFontFamily(value: unknown): DocBookFontFamily {
  if (typeof value === 'string' && value in DOC_FONT_FAMILY_VALUES) {
    return value as DocBookFontFamily;
  }
  return DEFAULT_DOC_READING_PREFS.fontFamily;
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
      fontFamily: normalizeDocFontFamily(parsed.fontFamily),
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
          (['rowIndex', 'codeLine', 'sourceLine', 'columnOffset'] as const)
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
  cached?: readonly string[],
): string[] {
  // 1. Ensure wide bare tables sit inside a column-safe horizontal scroll wrapper
  const directTables = Array.from(root.children).filter(
    (child): child is HTMLTableElement => child.tagName === 'TABLE',
  );
  for (const table of directTables) {
    const wrapper = document.createElement('div');
    wrapper.className = 'kb-table-scroll';
    const lines = table.getAttribute('data-seamind-source-lines');
    if (lines) wrapper.setAttribute('data-seamind-source-lines', lines);
    table.parentNode?.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  }

  // Clear old constraints before measuring. Never alternate layout reads and
  // class writes for individual code blocks in a multicolumn document.
  const children = Array.from(root.children);
  const modes = new Array<string>(children.length).fill('');
  const measurements: {
    el: HTMLElement;
    idx: number;
    isCodeCard: boolean;
    isCallout: boolean;
  }[] = [];
  for (const [idx, el] of children.entries()) {
    if (!(el instanceof HTMLElement)) continue;
    if (el.dataset.kbBlockIdx !== String(idx))
      el.dataset.kbBlockIdx = String(idx);
    el.classList.remove(
      'is-kb-keep-whole',
      'is-kb-split-table',
      'is-kb-tall-code',
      'is-kb-flow-block',
      'is-kb-media-block',
    );
    if (cached) {
      modes[idx] = cached[idx] ?? '';
      continue;
    }

    const hasImage =
      el.tagName === 'FIGURE' ||
      (el.tagName === 'P' &&
        el.querySelector('img') !== null &&
        (el.textContent?.trim().length ?? 0) <= 120);
    if (hasImage) {
      modes[idx] = 'is-kb-media-block';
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

    if (isDiagramCard) {
      modes[idx] = 'is-kb-keep-whole';
    } else if (isCodeCard || isCallout || el.tagName === 'BLOCKQUOTE') {
      measurements.push({ el, idx, isCodeCard, isCallout });
    }
  }
  for (const { el, idx, isCodeCard, isCallout } of measurements) {
    const mode = classifyBlockPaginationBehavior({
      tagName: el.tagName,
      isCodeCard,
      isDiagramCard: false,
      isCallout,
      blockHeight: el.offsetHeight,
      pageHeight: pageInnerHeight,
    });
    modes[idx] = 'is-kb-' + mode;
  }
  for (const [idx, mode] of modes.entries()) {
    if (mode) children[idx].classList.add(mode);
  }
  return modes;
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

interface BookSlot extends DocBookAnchor {
  page: number;
  rowEnd?: number;
}

export interface BookPageIndex {
  total: number;
  first: Map<number, DocBookAnchor>;
  sources: Map<number, BookSlot[]>;
  blocks: Map<number, BookSlot[]>;
  headings: { page: number; title: string; top: number }[];
}

function addSlot(map: Map<number, BookSlot[]>, key: number, slot: BookSlot) {
  const group = map.get(key);
  if (group) group.push(slot);
  else map.set(key, [slot]);
}

// A split code fence may occupy several columns. Read O(log lines) rects per
// fragment, without measuring every highlighted token or retaining its DOM.
function firstCodeLine(el: HTMLElement, x: number) {
  const numbers = el.getElementsByClassName('kb-code-number');
  let lo = 0;
  let hi = numbers.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (numbers[mid].getBoundingClientRect().left < x - 4) lo = mid + 1;
    else hi = mid;
  }
  return Number(numbers[lo]?.getAttribute('data-line')) || undefined;
}

export function buildBookPageIndex(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
): BookPageIndex {
  const bounds = root.getBoundingClientRect();
  const index: BookPageIndex = {
    total: 1,
    first: new Map(),
    sources: new Map(),
    blocks: new Map(),
    headings: [],
  };
  const pageAt = (left: number) =>
    Math.max(0, Math.floor((left - bounds.left + 4) / metrics.pageStride));
  for (const block of root.children) {
    if (!(block instanceof HTMLElement)) continue;
    const blockIndex = Number(block.dataset.kbBlockIdx);
    const sourceLine = previewSourceBlockRange(block)?.[0];
    const rowIndex =
      block.dataset.kbRowStart === undefined
        ? undefined
        : Number(block.dataset.kbRowStart);
    const rowEnd =
      block.dataset.kbRowEnd === undefined
        ? undefined
        : Number(block.dataset.kbRowEnd);
    const code = block.classList.contains('kb-article-code');
    let columnOffset = 0;
    const rects = block.getClientRects();
    for (const rect of rects) {
      if (!rect.height || !rect.width) continue;
      const page = pageAt(rect.left);
      index.total = Math.max(index.total, page + 1);
      if (!Number.isInteger(blockIndex)) continue;
      const codeLine = code
        ? rects.length === 1
          ? 1
          : firstCodeLine(block, rect.left)
        : undefined;
      const anchor = {
        blockIndex,
        sourceLine,
        rowIndex,
        codeLine,
        columnOffset: columnOffset++,
      };
      const slot = { ...anchor, rowEnd, page };
      addSlot(index.blocks, blockIndex, slot);
      if (sourceLine !== undefined) addSlot(index.sources, sourceLine, slot);
      if (!index.first.has(page)) index.first.set(page, anchor);
    }
  }
  for (const heading of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const rect = heading.getBoundingClientRect();
    index.headings.push({
      page: pageAt(rect.left),
      title: heading.textContent?.trim() ?? '',
      top: rect.top - bounds.top,
    });
  }
  return index;
}

export function resolveBookPage(
  index: BookPageIndex,
  anchor: DocBookAnchor,
): number | undefined {
  const slots =
    (anchor.sourceLine !== undefined
      ? index.sources.get(anchor.sourceLine)
      : undefined) ?? index.blocks.get(anchor.blockIndex);
  if (!slots?.length) return undefined;
  const { rowIndex, codeLine } = anchor;
  if (rowIndex !== undefined) {
    const row = slots.find(
      (slot) =>
        slot.rowIndex !== undefined &&
        rowIndex >= slot.rowIndex &&
        slot.rowEnd !== undefined &&
        rowIndex < slot.rowEnd,
    );
    if (row) return row.page;
  }
  if (codeLine !== undefined) {
    let lo = 0;
    let hi = slots.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((slots[mid].codeLine ?? Infinity) <= codeLine) lo = mid + 1;
      else hi = mid;
    }
    if (lo) return slots[lo - 1].page;
  }
  return slots[Math.min(anchor.columnOffset ?? 0, slots.length - 1)].page;
}

export function bookChapterAt(
  index: BookPageIndex,
  page: number,
  height: number,
) {
  const { headings } = index;
  let lo = 0;
  let hi = headings.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (headings[mid].page < page) lo = mid + 1;
    else hi = mid;
  }
  const top = Math.max(72, Math.min(148, height * 0.18));
  let active = lo - 1;
  for (let i = lo; i < headings.length && headings[i].page === page; i++) {
    if (headings[i].top <= top) {
      active = i;
      break;
    }
  }
  if (active < 0 && headings[0]?.page === page) active = 0;
  return { active, title: headings[active]?.title ?? '' };
}

// Keep the standalone helpers for consumers without a mounted reader.
export function countBookPages(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
) {
  return buildBookPageIndex(root, metrics).total;
}

export function findVisibleBookAnchor(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  currentPage: number,
): DocBookAnchor {
  return (
    buildBookPageIndex(root, metrics).first.get(currentPage) ?? {
      blockIndex: 0,
    }
  );
}

export function findBookAnchorPage(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  totalPages: number,
  anchor: DocBookAnchor,
) {
  const page = resolveBookPage(buildBookPageIndex(root, metrics), anchor);
  return page === undefined ? undefined : Math.min(page, totalPages - 1);
}

export function findRunningChapterTitle(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  currentPage: number,
): string {
  return bookChapterAt(
    buildBookPageIndex(root, metrics),
    currentPage,
    metrics.viewportHeight,
  ).title;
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
