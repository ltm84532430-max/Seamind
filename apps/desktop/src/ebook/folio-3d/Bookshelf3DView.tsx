import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { EpubBookDocument, PdfBookDocument } from '../../library/library';
import type { EpubBookMetadata } from '../ebook-storage';
import PdfBookCover from '../PdfBookCover';
import {
  computeBookPhysicalMetrics,
  computeSpineFontSizePx,
  computeStickyTabCount,
  computeTierCatalogStats,
  curateTierShelfLayout,
  fallbackClothPalette,
  formatReadingSlipSnippet,
  formatSpineDisplayTitle,
  isBookActivelyReading,
  isBookCompleted,
  matchesShelfSpotlight,
  normalizeCabinetMaterial,
  sampleCoverClothPalette,
  selectBookBindingVariant,
  type BookclothPalette,
  type BookshelfCabinetMaterial,
  type BookshelfDisplayMode,
  type BookshelfSpotlightFilter,
  type ShowcaseCuratorRole,
  type TierShowcaseSlipVariant,
} from './spine-palette';
import {
  BookshelfSoundEngine,
  readShelfSoundPrefs,
  saveShelfSoundPrefs,
  type ShelfSoundPrefs,
} from './shelf-sound';
import './bookshelf-3d.css';

const MATERIAL_STORAGE_KEY = 'seamind:ebook:shelf3d-material:v1';
const DISPLAY_STORAGE_KEY = 'seamind:ebook:shelf3d-display:v1';

function readCabinetMaterial(): BookshelfCabinetMaterial {
  try {
    return normalizeCabinetMaterial(localStorage.getItem(MATERIAL_STORAGE_KEY));
  } catch {
    return 'walnut';
  }
}

function readDisplayMode(): BookshelfDisplayMode {
  try {
    const raw = localStorage.getItem(DISPLAY_STORAGE_KEY);
    if (raw === 'compact' || raw === 'showcase') return raw;
  } catch {
    // ignore storage errors
  }
  return 'showcase';
}

function formatBookFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface Bookshelf3DItem {
  kind: 'epub' | 'pdf';
  key: string;
  title: string;
  fileSize: number;
  updatedAt: number;
  lastReadAt?: number;
  hasCover?: boolean;
  progressPercent: number;
  pageNumber?: number;
  coverDataUrl?: string | null;
  currentChapterLabel?: string;
  latestExcerpt?: string;
  category: string;
  annotationCount?: number;
  hasNote?: boolean;
  examCount?: number;
  dueExamCount?: number;
  readingMinutes?: number;
  epub?: EpubBookDocument;
  epubMeta?: EpubBookMetadata | null;
  pdf?: PdfBookDocument;
}

export interface Bookshelf3DTier {
  id: string;
  label: string;
  categoryValue?: string;
  items: Bookshelf3DItem[];
}

function useBookClothPalette(
  coverDataUrl: string | null | undefined,
  bookKey: string,
): BookclothPalette {
  const fallback = useMemo(() => fallbackClothPalette(bookKey), [bookKey]);
  const [palette, setPalette] = useState<BookclothPalette>(fallback);

  useEffect(() => {
    setPalette(fallback);
    if (!coverDataUrl) return;
    let alive = true;
    void sampleCoverClothPalette(coverDataUrl, bookKey).then((sampled) => {
      if (alive) setPalette(sampled);
    });
    return () => {
      alive = false;
    };
  }, [coverDataUrl, bookKey, fallback]);

  return palette;
}

const StandingBook3D = memo(function StandingBook3D({
  item,
  rootPath,
  colorIndex,
  isLastInRow,
  canLean,
  isContextActive,
  spotlightState,
  canDrag,
  isDragging,
  onDragStartBook,
  onDragEndBook,
  onHoverChange,
  onOpen,
  onContextMenu,
}: {
  item: Bookshelf3DItem;
  rootPath: string;
  colorIndex: number;
  isLastInRow: boolean;
  canLean: boolean;
  isContextActive: boolean;
  spotlightState: 'neutral' | 'hit' | 'dim';
  canDrag: boolean;
  isDragging: boolean;
  onDragStartBook: (item: Bookshelf3DItem) => void;
  onDragEndBook: () => void;
  onHoverChange: (
    item: Bookshelf3DItem | null,
    anchorEl: HTMLElement | null,
  ) => void;
  onOpen: (item: Bookshelf3DItem) => void;
  onContextMenu: (item: Bookshelf3DItem, x: number, y: number) => void;
}) {
  const metrics = useMemo(
    () => computeBookPhysicalMetrics(item.fileSize, item.key, item.kind),
    [item.fileSize, item.key, item.kind],
  );
  const palette = useBookClothPalette(item.coverDataUrl, item.key);
  const binding = useMemo(() => selectBookBindingVariant(item.key), [item.key]);
  const displayTitle = useMemo(
    () => formatSpineDisplayTitle(item.title),
    [item.title],
  );
  const spineFontPx = useMemo(
    () =>
      computeSpineFontSizePx(
        displayTitle,
        metrics.thicknessPx,
        metrics.heightPx,
      ),
    [displayTitle, metrics.thicknessPx, metrics.heightPx],
  );

  const isReading = isBookActivelyReading(item);
  const completed = isBookCompleted(item);
  const stickyTabCount = computeStickyTabCount(item.annotationCount);
  const hasDueExam = (item.dueExamCount ?? 0) > 0;
  const shouldLean = isLastInRow && canLean && spotlightState !== 'hit';

  const vars = {
    '--b-thick': `${metrics.thicknessPx}px`,
    '--b-height': `${metrics.heightPx}px`,
    '--b-cover-w': `${metrics.coverWidthPx}px`,
    '--b-font-size': `${spineFontPx}px`,
    '--b-cloth': palette.cloth,
    '--b-cloth-deep': palette.clothDeep,
    '--b-cloth-light': palette.clothLight,
    '--b-ink': palette.ink,
    '--b-ink-muted': palette.inkMuted,
    '--b-foil': palette.foil,
    '--b-band': palette.bandAccent ?? palette.clothDeep,
  } as CSSProperties;

  const progressLabel =
    item.kind === 'pdf'
      ? item.pageNumber
        ? `第 ${item.pageNumber} 页`
        : 'PDF'
      : completed
        ? '已读完'
        : item.progressPercent > 0
          ? `已读 ${item.progressPercent}%`
          : '未开始';

  return (
    <article
      className={[
        'folio-book3d-slot',
        `is-binding-${binding}`,
        palette.isLight ? 'is-light-cloth' : '',
        isReading ? 'is-reading' : '',
        completed ? 'is-completed' : '',
        shouldLean ? 'is-leaning' : '',
        isContextActive ? 'is-context-active' : '',
        spotlightState === 'hit' ? 'is-spotlight-hit' : '',
        spotlightState === 'dim' ? 'is-spotlight-dimmed' : '',
        isDragging ? 'is-dragging' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={vars}
      draggable={canDrag}
      onDragStart={(e) => {
        if (!canDrag) return;
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', item.key);
        } catch {
          // ignore
        }
        onHoverChange(null, null);
        onDragStartBook(item);
      }}
      onDragEnd={() => onDragEndBook()}
      onMouseEnter={(e) => onHoverChange(item, e.currentTarget)}
      onMouseLeave={() => onHoverChange(null, null)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(item, e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className="folio-book3d-btn"
        onClick={() => onOpen(item)}
        onFocus={(e) => onHoverChange(item, e.currentTarget.parentElement)}
        onBlur={() => onHoverChange(null, null)}
        onKeyDown={(e) => {
          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            onContextMenu(
              item,
              r.left + r.width * 0.5,
              r.top + r.height * 0.45,
            );
          }
        }}
        title={`《${item.title}》· ${progressLabel}${canDrag ? '（可拖至其他层换分类）' : ''}`}
        aria-label={`打开《${item.title}》`}
      >
        <span className="folio-book3d-shadow" aria-hidden="true" />
        <span className="folio-book3d-body" aria-hidden="true">
          {stickyTabCount > 0 && (
            <span className="folio-book3d-tabs" aria-hidden="true">
              {Array.from({ length: stickyTabCount }, (_, idx) => (
                <i key={idx} className={`folio-sticky-tab is-t${idx + 1}`} />
              ))}
            </span>
          )}
          {hasDueExam && (
            <span className="folio-book3d-exam-clip" aria-hidden="true" />
          )}

          <span className="folio-book3d-top" />
          <span className="folio-book3d-spine">
            <span className="folio-book3d-headband is-top" />
            <span className="folio-book3d-headband is-bottom" />
            <span className="folio-book3d-groove" />
            {binding === 'classic-ribbed' && (
              <>
                <span className="folio-book3d-rib is-r1" />
                <span className="folio-book3d-rib is-r2" />
                <span className="folio-book3d-rib is-r3" />
                <span className="folio-book3d-rib is-r4" />
              </>
            )}
            {isReading && <span className="folio-book3d-ribbon" />}
            {completed && (
              <span className="folio-book3d-complete-star" aria-hidden="true">
                ✦
              </span>
            )}

            <span className="folio-book3d-spine-title-wrap">
              <span className="folio-book3d-spine-title">{displayTitle}</span>
            </span>

            <span className="folio-book3d-colophon">
              <i
                className={`folio-book3d-colophon-mark${item.hasNote ? ' is-has-note' : ''}`}
              />
              {item.kind === 'pdf' && (
                <span className="folio-book3d-pdf-tag">PDF</span>
              )}
            </span>

            {item.kind === 'epub' && item.progressPercent > 0 && (
              <span className="folio-book3d-spine-progress">
                <i
                  style={{ width: `${Math.min(100, item.progressPercent)}%` }}
                />
              </span>
            )}
          </span>

          <span className="folio-book3d-cover">
            {item.kind === 'epub' ? (
              item.coverDataUrl ? (
                <img src={item.coverDataUrl} alt="" loading="lazy" />
              ) : (
                <span className="folio-book3d-cover-fallback">
                  <strong>{displayTitle}</strong>
                  <span>EPUB</span>
                </span>
              )
            ) : item.pdf ? (
              <PdfBookCover
                rootPath={rootPath}
                book={item.pdf}
                colorIndex={colorIndex}
              />
            ) : null}
          </span>
        </span>
      </button>
    </article>
  );
});

const StackedBookVolume = memo(function StackedBookVolume({
  item,
  stackIndex,
  isContextActive,
  spotlightState,
  canDrag,
  isDragging,
  onDragStartBook,
  onDragEndBook,
  onHoverChange,
  onOpen,
  onContextMenu,
}: {
  item: Bookshelf3DItem;
  stackIndex: number;
  isContextActive: boolean;
  spotlightState: 'neutral' | 'hit' | 'dim';
  canDrag: boolean;
  isDragging: boolean;
  onDragStartBook: (item: Bookshelf3DItem) => void;
  onDragEndBook: () => void;
  onHoverChange: (
    item: Bookshelf3DItem | null,
    anchorEl: HTMLElement | null,
  ) => void;
  onOpen: (item: Bookshelf3DItem) => void;
  onContextMenu: (item: Bookshelf3DItem, x: number, y: number) => void;
}) {
  const palette = useBookClothPalette(item.coverDataUrl, item.key);
  const displayTitle = useMemo(
    () => formatSpineDisplayTitle(item.title),
    [item.title],
  );
  const metrics = useMemo(
    () => computeBookPhysicalMetrics(item.fileSize, item.key, item.kind),
    [item.fileSize, item.key, item.kind],
  );
  const completed = isBookCompleted(item);
  const stackWidth = Math.max(134, Math.min(168, 166 - stackIndex * 9));
  const stackHeight = Math.max(
    24,
    Math.min(34, Math.round(metrics.thicknessPx * 0.72)),
  );

  const vars = {
    '--hs-w': `${stackWidth}px`,
    '--hs-h': `${stackHeight}px`,
    '--b-cloth': palette.cloth,
    '--b-cloth-deep': palette.clothDeep,
    '--b-cloth-light': palette.clothLight,
    '--b-ink': palette.ink,
    '--b-foil': palette.foil,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={[
        'folio-hstack-book',
        palette.isLight ? 'is-light-cloth' : '',
        isContextActive ? 'is-context-active' : '',
        spotlightState === 'hit' ? 'is-spotlight-hit' : '',
        spotlightState === 'dim' ? 'is-spotlight-dimmed' : '',
        isDragging ? 'is-dragging' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={vars}
      draggable={canDrag}
      onDragStart={(e) => {
        if (!canDrag) return;
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', item.key);
        } catch {
          // ignore
        }
        onHoverChange(null, null);
        onDragStartBook(item);
      }}
      onDragEnd={() => onDragEndBook()}
      onMouseEnter={(e) => onHoverChange(item, e.currentTarget)}
      onMouseLeave={() => onHoverChange(null, null)}
      onClick={() => onOpen(item)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(item, e.clientX, e.clientY);
      }}
      title={`《${item.title}》${completed ? ' · 已读完' : ''}`}
      aria-label={`打开横叠书籍《${item.title}》`}
    >
      <span className="folio-hstack-pages" aria-hidden="true" />
      <span className="folio-hstack-spine">
        <i className="folio-hstack-band is-left" aria-hidden="true" />
        <span className="folio-hstack-title">{displayTitle}</span>
        {completed && (
          <i className="folio-hstack-star" aria-hidden="true">
            ✦
          </i>
        )}
        <i className="folio-hstack-band is-right" aria-hidden="true" />
      </span>
    </button>
  );
});

const TierCatalogCard = memo(function TierCatalogCard({
  tierLabel,
  items,
  activeFilter,
  onSelectFilter,
}: {
  tierLabel: string;
  items: readonly Bookshelf3DItem[];
  activeFilter: BookshelfSpotlightFilter;
  onSelectFilter: (next: BookshelfSpotlightFilter) => void;
}) {
  const stats = useMemo(() => computeTierCatalogStats(items), [items]);
  const primaryFilter: BookshelfSpotlightFilter =
    stats.dueExams > 0
      ? 'exams'
      : stats.totalAnnotations > 0 || stats.noteCount > 0
        ? 'annotated'
        : stats.readingCount > 0
          ? 'reading'
          : 'all';

  return (
    <button
      type="button"
      className="folio-catalog-card"
      onClick={() =>
        onSelectFilter(activeFilter === primaryFilter ? 'all' : primaryFilter)
      }
      title="点击在书架上高亮聚焦本区重点书籍"
    >
      <span className="folio-catalog-head">
        <span>CATALOG</span>
        <em>{String(stats.total).padStart(2, '0')} VOL</em>
      </span>
      <strong className="folio-catalog-title">{tierLabel}</strong>
      <div className="folio-catalog-meter">
        <div className="folio-catalog-meter-track">
          <i style={{ width: `${stats.avgProgress}%` }} />
        </div>
        <span>{stats.avgProgress}%</span>
      </div>
      <div className="folio-catalog-rows">
        <span>
          在读 <b>{stats.readingCount}</b>
        </span>
        <span>
          批注 <b>{stats.totalAnnotations}</b>
        </span>
        <span>
          笔记 <b>{stats.noteCount}</b>
        </span>
        <span>
          试卷 <b>{stats.totalExams}</b>
        </span>
      </div>
    </button>
  );
});

function resolveReadingSlipRoleLabel(
  role: ShowcaseCuratorRole,
  item: Bookshelf3DItem,
): string {
  switch (role) {
    case 'due-exam':
      return (item.dueExamCount ?? 0) > 0
        ? `待复习 · ${item.dueExamCount} 卷`
        : '复习重点';
    case 'reading':
      return '正在精读';
    case 'annotated':
      return (item.annotationCount ?? 0) > 0 ? '批注精选' : '笔记重点';
    case 'completed':
      return '已完读';
    default:
      return '馆藏推荐';
  }
}

/**
 * Tsutaya-style Face-Out Showcase Book standing on a brass/steel display easel
 * paired with a printed Bookstore Reading Slip showing 100% real study telemetry
 * (active chapter, latest highlight excerpt, reading progress & annotations).
 */
const ShowcaseBookEasel = memo(function ShowcaseBookEasel({
  item,
  role,
  slotIndex,
  slipVariant,
  rootPath,
  colorIndex,
  isContextActive,
  spotlightState,
  canDrag,
  isDragging,
  onDragStartBook,
  onDragEndBook,
  onHoverShowcase,
  onOpen,
  onContextMenu,
}: {
  item: Bookshelf3DItem;
  role: ShowcaseCuratorRole;
  slotIndex: number;
  slipVariant: TierShowcaseSlipVariant;
  rootPath: string;
  colorIndex: number;
  isContextActive: boolean;
  spotlightState: 'neutral' | 'hit' | 'dim';
  canDrag: boolean;
  isDragging: boolean;
  onDragStartBook: (item: Bookshelf3DItem) => void;
  onDragEndBook: () => void;
  onHoverShowcase: (item: Bookshelf3DItem) => void;
  onOpen: (item: Bookshelf3DItem) => void;
  onContextMenu: (item: Bookshelf3DItem, x: number, y: number) => void;
}) {
  const palette = useBookClothPalette(item.coverDataUrl, item.key);
  const displayTitle = useMemo(
    () => formatSpineDisplayTitle(item.title),
    [item.title],
  );
  const isReading = isBookActivelyReading(item);
  const completed = isBookCompleted(item);
  const stickyTabCount = computeStickyTabCount(item.annotationCount);
  const hasDueExam = (item.dueExamCount ?? 0) > 0;
  const roleLabel = resolveReadingSlipRoleLabel(role, item);

  const chapterText = useMemo(
    () => formatReadingSlipSnippet(item.currentChapterLabel, 28),
    [item.currentChapterLabel],
  );
  const excerptText = useMemo(
    () => formatReadingSlipSnippet(item.latestExcerpt, 30),
    [item.latestExcerpt],
  );
  const authorText = useMemo(
    () => formatReadingSlipSnippet(item.epubMeta?.author, 24),
    [item.epubMeta?.author],
  );

  const slipBodyLine = chapterText
    ? { kind: 'chapter' as const, text: `§ ${chapterText}` }
    : excerptText
      ? { kind: 'excerpt' as const, text: `“${excerptText}”` }
      : authorText
        ? { kind: 'author' as const, text: authorText }
        : {
            kind: 'meta' as const,
            text: [item.kind.toUpperCase(), formatBookFileSize(item.fileSize)]
              .filter(Boolean)
              .join(' · '),
          };

  const progressShort =
    item.kind === 'pdf'
      ? item.pageNumber
        ? `P${item.pageNumber}`
        : 'PDF'
      : completed
        ? '已完读'
        : item.progressPercent > 0
          ? `${item.progressPercent}%`
          : '未开卷';

  const secondaryStat =
    (item.dueExamCount ?? 0) > 0
      ? `待复习 ${item.dueExamCount}`
      : (item.annotationCount ?? 0) > 0
        ? `批注 ${item.annotationCount}`
        : item.hasNote
          ? '已建笔记'
          : (item.readingMinutes ?? 0) > 0
            ? `${item.readingMinutes}m`
            : formatBookFileSize(item.fileSize);

  const vars = {
    '--b-cloth': palette.cloth,
    '--b-cloth-deep': palette.clothDeep,
    '--b-cloth-light': palette.clothLight,
    '--b-ink': palette.ink,
    '--b-ink-muted': palette.inkMuted,
    '--b-foil': palette.foil,
  } as CSSProperties;

  return (
    <article
      className={[
        'folio-showcase-unit',
        `is-slot-${slotIndex % 3}`,
        `is-role-${role}`,
        `is-slip-${slipVariant}`,
        isContextActive ? 'is-context-active' : '',
        spotlightState === 'hit' ? 'is-spotlight-hit' : '',
        spotlightState === 'dim' ? 'is-spotlight-dimmed' : '',
        isDragging ? 'is-dragging' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={vars}
      draggable={canDrag}
      onDragStart={(e) => {
        if (!canDrag) return;
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', item.key);
        } catch {
          // ignore
        }
        onDragStartBook(item);
      }}
      onDragEnd={() => onDragEndBook()}
      onMouseEnter={() => onHoverShowcase(item)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(item, e.clientX, e.clientY);
      }}
    >
      <div className="folio-showcase-easel">
        <button
          type="button"
          className="folio-showcase-btn"
          onClick={() => onOpen(item)}
          onKeyDown={(e) => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              onContextMenu(
                item,
                r.left + r.width * 0.5,
                r.top + r.height * 0.45,
              );
            }
          }}
          title={`《${item.title}》· ${roleLabel} · ${progressShort}${canDrag ? '（可拖至其他层换分类）' : ''}`}
          aria-label={`打开展台书籍《${item.title}》`}
        >
          <span className="folio-showcase-wall-shadow" aria-hidden="true" />
          <span className="folio-showcase-shadow" aria-hidden="true" />
          <span className="folio-showcase-stand-back" aria-hidden="true" />
          <span className="folio-showcase-book" aria-hidden="true">
            {stickyTabCount > 0 && (
              <span className="folio-showcase-tabs" aria-hidden="true">
                {Array.from({ length: stickyTabCount }, (_, idx) => (
                  <i key={idx} className={`folio-sticky-tab is-t${idx + 1}`} />
                ))}
              </span>
            )}
            {hasDueExam && (
              <span className="folio-showcase-exam-clip" aria-hidden="true" />
            )}
            <span className="folio-showcase-edge" />
            <span className="folio-showcase-face">
              {item.kind === 'epub' ? (
                item.coverDataUrl ? (
                  <img src={item.coverDataUrl} alt="" loading="lazy" />
                ) : (
                  <span className="folio-book3d-cover-fallback">
                    <strong>{displayTitle}</strong>
                    <span>{item.epubMeta?.author || 'EPUB'}</span>
                  </span>
                )
              ) : item.pdf ? (
                <PdfBookCover
                  rootPath={rootPath}
                  book={item.pdf}
                  colorIndex={colorIndex}
                />
              ) : null}
              {isReading && <span className="folio-showcase-ribbon" />}
              <span className="folio-showcase-sheen" />
              {item.kind === 'epub' && item.progressPercent > 0 && (
                <span className="folio-showcase-hairline">
                  <i
                    style={{
                      width: `${Math.min(100, item.progressPercent)}%`,
                    }}
                  />
                </span>
              )}
            </span>
          </span>
          <span className="folio-showcase-stand-lip" aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        className="folio-reading-slip"
        onClick={() => onOpen(item)}
        title={`点击打开《${item.title}》`}
        aria-label={`打开荐书卡片《${item.title}》`}
      >
        <span className="folio-slip-pin" aria-hidden="true" />
        <span className="folio-slip-kicker">
          <i className="folio-slip-dot" aria-hidden="true" />
          <span>{roleLabel}</span>
        </span>
        <strong className="folio-slip-title">{displayTitle}</strong>
        {slipVariant === 'side' && (
          <span className={`folio-slip-note is-${slipBodyLine.kind}`}>
            {slipBodyLine.text}
          </span>
        )}
        <span className="folio-slip-foot">
          <span>{progressShort}</span>
          {secondaryStat && <em>{secondaryStat}</em>}
        </span>
      </button>
    </article>
  );
});

export function Bookshelf3DView({
  tiers,
  rootPath,
  busy,
  activeContextKey,
  onOpenItem,
  onContextMenuItem,
  onMoveItemCategory,
  onImport,
}: {
  tiers: Bookshelf3DTier[];
  rootPath: string;
  busy: boolean;
  activeContextKey: string | null;
  onOpenItem: (item: Bookshelf3DItem) => void;
  onContextMenuItem: (item: Bookshelf3DItem, x: number, y: number) => void;
  onMoveItemCategory?: (item: Bookshelf3DItem, targetCategory: string) => void;
  onImport: () => void;
}) {
  const [material, setMaterial] =
    useState<BookshelfCabinetMaterial>(readCabinetMaterial);
  const [displayMode, setDisplayMode] =
    useState<BookshelfDisplayMode>(readDisplayMode);
  const [soundPrefs, setSoundPrefs] =
    useState<ShelfSoundPrefs>(readShelfSoundPrefs);
  const [spotlightFilter, setSpotlightFilter] =
    useState<BookshelfSpotlightFilter>('all');
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [activeTierId, setActiveTierId] = useState<string | null>(
    () => tiers[0]?.id ?? null,
  );
  const [draggingItem, setDraggingItem] = useState<Bookshelf3DItem | null>(
    null,
  );
  const [dropTierId, setDropTierId] = useState<string | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{
    item: Bookshelf3DItem;
    left: number;
    top: number;
    alignRight: boolean;
  } | null>(null);

  const canDragBooks = Boolean(onMoveItemCategory) && tiers.length > 1;

  const spotlightCounts = useMemo(() => {
    const allItems = tiers.flatMap((t) => t.items);
    return {
      all: allItems.length,
      reading: allItems.filter((i) => matchesShelfSpotlight(i, 'reading'))
        .length,
      annotated: allItems.filter((i) => matchesShelfSpotlight(i, 'annotated'))
        .length,
      exams: allItems.filter((i) => matchesShelfSpotlight(i, 'exams')).length,
      completed: allItems.filter((i) => matchesShelfSpotlight(i, 'completed'))
        .length,
    };
  }, [tiers]);

  const resolveSpotlightState = useCallback(
    (item: Bookshelf3DItem): 'neutral' | 'hit' | 'dim' => {
      if (spotlightFilter === 'all') return 'neutral';
      return matchesShelfSpotlight(item, spotlightFilter) ? 'hit' : 'dim';
    },
    [spotlightFilter],
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const cabinetTiersRef = useRef<HTMLDivElement>(null);
  const styleMenuRef = useRef<HTMLDivElement>(null);
  const tierRefs = useRef(new Map<string, HTMLElement>());
  const partedSiblingsRef = useRef<HTMLElement[]>([]);
  const soundEngineRef = useRef<BookshelfSoundEngine | null>(null);
  const materialRef = useRef(material);
  materialRef.current = material;
  const [bayWidthPx, setBayWidthPx] = useState(1280);

  if (!soundEngineRef.current) {
    soundEngineRef.current = new BookshelfSoundEngine();
  }

  useEffect(() => {
    soundEngineRef.current?.configure(soundPrefs);
  }, [soundPrefs]);

  useEffect(() => {
    const engine = soundEngineRef.current;
    return () => {
      engine?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!soundPrefs.enabled || soundPrefs.volume <= 0) return;
    const unlock = () => soundEngineRef.current?.unlock();
    window.addEventListener('pointerdown', unlock, {
      passive: true,
      capture: true,
    });
    window.addEventListener('keydown', unlock, {
      passive: true,
      capture: true,
    });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [soundPrefs.enabled, soundPrefs.volume]);

  const updateSoundPrefs = useCallback(
    (updater: (prev: ShelfSoundPrefs) => ShelfSoundPrefs) => {
      setSoundPrefs((prev) => {
        const next = updater(prev);
        saveShelfSoundPrefs(next);
        soundEngineRef.current?.configure(next);
        return next;
      });
    },
    [],
  );

  const handleToggleSound = useCallback(() => {
    updateSoundPrefs((prev) => {
      const nextEnabled = !prev.enabled;
      const nextVolume =
        nextEnabled && prev.volume <= 0.02 ? 0.62 : prev.volume;
      return { enabled: nextEnabled, volume: nextVolume };
    });
    // Unlock & audition immediately when turning sound ON
    if (!soundPrefs.enabled) {
      window.setTimeout(() => {
        soundEngineRef.current?.unlock();
        soundEngineRef.current?.playGlide({
          bookKey: '__preview_toggle__',
          thicknessPx: 42,
          surface: 'standing',
          material: materialRef.current,
          force: true,
        });
      }, 10);
    }
  }, [soundPrefs.enabled, updateSoundPrefs]);

  const handleAuditionSound = useCallback(() => {
    soundEngineRef.current?.unlock();
    soundEngineRef.current?.playGlide({
      bookKey: `__preview_${Date.now()}`,
      thicknessPx: 40,
      surface: 'standing',
      material: materialRef.current,
      force: true,
    });
  }, []);

  const handleOpenBook = useCallback(
    (item: Bookshelf3DItem) => {
      soundEngineRef.current?.unlock();
      soundEngineRef.current?.playOpen(materialRef.current);
      onOpenItem(item);
    },
    [onOpenItem],
  );

  const handleHoverShowcase = useCallback((item: Bookshelf3DItem) => {
    const metrics = computeBookPhysicalMetrics(
      item.fileSize,
      item.key,
      item.kind,
    );
    soundEngineRef.current?.playGlide({
      bookKey: item.key,
      thicknessPx: metrics.thicknessPx,
      surface: 'showcase',
      material: materialRef.current,
    });
  }, []);

  useEffect(() => {
    const el = cabinetTiersRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const syncWidth = (rawW: number) => {
      // Bucket to 40px increments so window drag resizing stays silky smooth
      const bucketed = Math.max(520, Math.round((rawW - 44) / 40) * 40);
      setBayWidthPx((curr) => (curr === bucketed ? curr : bucketed));
    };
    syncWidth(el.clientWidth || 1280);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        syncWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const clearPartedSiblings = useCallback(() => {
    for (const el of partedSiblingsRef.current) {
      el.classList.remove('is-parted-right');
    }
    partedSiblingsRef.current = [];
  }, []);

  useEffect(() => clearPartedSiblings, [clearPartedSiblings]);

  useEffect(() => {
    if (!styleMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        styleMenuRef.current &&
        !styleMenuRef.current.contains(e.target as Node)
      ) {
        setStyleMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStyleMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [styleMenuOpen]);

  const handleSelectMaterial = useCallback((next: BookshelfCabinetMaterial) => {
    setMaterial(next);
    try {
      localStorage.setItem(MATERIAL_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const handleSelectDisplayMode = useCallback(
    (next: BookshelfDisplayMode) => {
      clearPartedSiblings();
      setDisplayMode(next);
      setHoveredInfo(null);
      try {
        localStorage.setItem(DISPLAY_STORAGE_KEY, next);
      } catch {
        // ignore
      }
    },
    [clearPartedSiblings],
  );

  const handleJumpTier = useCallback((tierId: string) => {
    setActiveTierId(tierId);
    const el = tierRefs.current.get(tierId);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleHoverBook = useCallback(
    (item: Bookshelf3DItem | null, anchorEl: HTMLElement | null) => {
      clearPartedSiblings();
      if (!item || !anchorEl || !stageRef.current) {
        setHoveredInfo(null);
        return;
      }

      const isStandingSlot = anchorEl.classList.contains('folio-book3d-slot');
      const metrics = computeBookPhysicalMetrics(
        item.fileSize,
        item.key,
        item.kind,
      );
      soundEngineRef.current?.playGlide({
        bookKey: item.key,
        thicknessPx: metrics.thicknessPx,
        surface: isStandingSlot ? 'standing' : 'stacked',
        material: materialRef.current,
      });

      if (isStandingSlot) {
        const baseBottom = anchorEl.offsetTop + anchorEl.offsetHeight;
        const parted: HTMLElement[] = [];
        let sibling = anchorEl.nextElementSibling as HTMLElement | null;
        while (sibling) {
          const sibBottom = sibling.offsetTop + sibling.offsetHeight;
          if (Math.abs(sibBottom - baseBottom) <= 44) {
            sibling.classList.add('is-parted-right');
            parted.push(sibling);
          }
          sibling = sibling.nextElementSibling as HTMLElement | null;
        }
        partedSiblingsRef.current = parted;
      }

      const stageRect = stageRef.current.getBoundingClientRect();
      const bookRect = anchorEl.getBoundingClientRect();
      const cardW = 248;
      const openedRightEdge = isStandingSlot
        ? bookRect.left + Math.max(bookRect.width, 32) + 114
        : bookRect.right;
      const spaceRight = stageRect.right - openedRightEdge;
      const alignRight = spaceRight < cardW + 18;
      const rawLeft = alignRight
        ? bookRect.left - stageRect.left - cardW - 14
        : openedRightEdge - stageRect.left + 12;
      const clampedLeft = Math.max(
        14,
        Math.min(stageRect.width - cardW - 14, rawLeft),
      );
      const rawTop = isStandingSlot
        ? bookRect.top - stageRect.top + 8
        : bookRect.top - stageRect.top - 52;
      setHoveredInfo({
        item,
        left: Math.round(clampedLeft),
        top: Math.round(Math.max(12, rawTop)),
        alignRight,
      });
    },
    [clearPartedSiblings],
  );

  const materialLabel =
    material === 'walnut'
      ? '牛津胡桃'
      : material === 'oak'
        ? '京都原木'
        : material === 'bauhaus'
          ? '包豪斯钢木'
          : '午夜聚光';

  const hoveredProgressLabel = hoveredInfo
    ? hoveredInfo.item.kind === 'pdf'
      ? hoveredInfo.item.pageNumber
        ? `第 ${hoveredInfo.item.pageNumber} 页`
        : 'PDF 书籍'
      : isBookCompleted(hoveredInfo.item)
        ? '已读完'
        : hoveredInfo.item.progressPercent > 0
          ? `已读 ${hoveredInfo.item.progressPercent}%`
          : '尚未开卷'
    : '';

  return (
    <div
      ref={stageRef}
      className="folio-shelf3d-stage"
      data-cabinet-material={material}
      data-display-mode={displayMode}
      data-spotlight-active={spotlightFilter !== 'all' ? '1' : '0'}
      aria-label="3D 实体书架视图"
    >
      <div className="folio-shelf3d-topbar">
        <div
          className="folio-shelf3d-jump-strip"
          role="navigation"
          aria-label="书架分区快速跳转"
        >
          {tiers.map((tier) => (
            <button
              key={tier.id}
              type="button"
              className={`folio-jump-chip${activeTierId === tier.id ? ' is-active' : ''}`}
              onClick={() => handleJumpTier(tier.id)}
            >
              <span>{tier.label}</span>
              <em>{tier.items.length}</em>
            </button>
          ))}
        </div>

        <div
          className="folio-spotlight-strip"
          role="group"
          aria-label="书架聚光灯筛选"
        >
          {(
            [
              { id: 'all', label: '全部', count: spotlightCounts.all },
              { id: 'reading', label: '在读', count: spotlightCounts.reading },
              {
                id: 'annotated',
                label: '批注',
                count: spotlightCounts.annotated,
              },
              { id: 'exams', label: '试卷', count: spotlightCounts.exams },
              {
                id: 'completed',
                label: '完读',
                count: spotlightCounts.completed,
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`folio-spot-chip${spotlightFilter === opt.id ? ' is-active' : ''}`}
              aria-pressed={spotlightFilter === opt.id}
              disabled={opt.id !== 'all' && opt.count === 0}
              onClick={() =>
                setSpotlightFilter((curr) =>
                  curr === opt.id && opt.id !== 'all' ? 'all' : opt.id,
                )
              }
            >
              <span>{opt.label}</span>
              {opt.id !== 'all' && opt.count > 0 && <em>{opt.count}</em>}
            </button>
          ))}
        </div>

        <div className="folio-shelf3d-actions">
          <button
            type="button"
            className={`folio-sound-toggle${soundPrefs.enabled && soundPrefs.volume > 0 ? ' is-on' : ''}`}
            aria-pressed={soundPrefs.enabled && soundPrefs.volume > 0}
            title={
              soundPrefs.enabled && soundPrefs.volume > 0
                ? `书架滑书音效已开启（${Math.round(soundPrefs.volume * 100)}%，点击静音）`
                : '开启书架滑书音效'
            }
            aria-label={
              soundPrefs.enabled && soundPrefs.volume > 0
                ? '静音书架音效'
                : '开启书架音效'
            }
            onClick={handleToggleSound}
          >
            {soundPrefs.enabled && soundPrefs.volume > 0 ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2.5 6.2H5l3.2-2.7v9L5 9.8H2.5V6.2Z" />
                <path d="M10.8 5.6a3.4 3.4 0 0 1 0 4.8" />
                <path d="M12.7 3.8a6 6 0 0 1 0 8.4" />
              </svg>
            ) : (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2.5 6.2H5l3.2-2.7v9L5 9.8H2.5V6.2Z" />
                <path d="m10.8 6.1 3.4 3.8" />
                <path d="m14.2 6.1-3.4 3.8" />
              </svg>
            )}
          </button>

          <div ref={styleMenuRef} className="folio-shelf3d-style-wrap">
            <button
              type="button"
              className={`folio-shelf3d-style-trigger${styleMenuOpen ? ' is-open' : ''}`}
              aria-expanded={styleMenuOpen}
              aria-haspopup="dialog"
              title="切换书柜建筑主题与陈列方式"
              onClick={() => setStyleMenuOpen((v) => !v)}
            >
              <span
                className={`folio-mat-dot is-${material}`}
                aria-hidden="true"
              />
              <span>{materialLabel}</span>
              <span className="folio-style-sep" aria-hidden="true">
                ·
              </span>
              <span className="folio-style-mode">
                {displayMode === 'showcase' ? '展陈' : '紧凑'}
              </span>
              <i className="folio-style-caret" aria-hidden="true">
                ▾
              </i>
            </button>

            {styleMenuOpen && (
              <div
                className="folio-shelf3d-style-pop"
                role="dialog"
                aria-label="书柜外观设置"
              >
                <div className="folio-style-sec">
                  <span className="folio-style-sec-title">书房建筑光影</span>
                  <div className="folio-style-grid-2">
                    {(
                      [
                        {
                          id: 'walnut',
                          label: '牛津胡桃木',
                          sub: '暖色射灯 · 黄铜',
                        },
                        {
                          id: 'oak',
                          label: '京都原木',
                          sub: '漫射日光 · 纸签',
                        },
                        {
                          id: 'bauhaus',
                          label: '包豪斯钢木',
                          sub: '哑黑钢架 · 机构风',
                        },
                        {
                          id: 'midnight',
                          label: '午夜聚光',
                          sub: '悬停追光 · 暗曜石',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`folio-style-card is-theme${material === opt.id ? ' is-active' : ''}`}
                        aria-pressed={material === opt.id}
                        onClick={() => handleSelectMaterial(opt.id)}
                      >
                        <span
                          className={`folio-mat-swatch is-${opt.id}`}
                          aria-hidden="true"
                        />
                        <strong>{opt.label}</strong>
                        <small>{opt.sub}</small>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="folio-style-divider" aria-hidden="true" />

                <div className="folio-style-sec">
                  <span className="folio-style-sec-title">陈列方式</span>
                  <div className="folio-style-seg-2">
                    <button
                      type="button"
                      className={displayMode === 'showcase' ? 'is-active' : ''}
                      aria-pressed={displayMode === 'showcase'}
                      onClick={() => handleSelectDisplayMode('showcase')}
                    >
                      <strong>书店策展</strong>
                      <small>多封面展台 · 荐书卡 · 横叠</small>
                    </button>
                    <button
                      type="button"
                      className={displayMode === 'compact' ? 'is-active' : ''}
                      aria-pressed={displayMode === 'compact'}
                      onClick={() => handleSelectDisplayMode('compact')}
                    >
                      <strong>紧凑书脊</strong>
                      <small>全书脊紧密排列</small>
                    </button>
                  </div>
                </div>

                <div className="folio-style-divider" aria-hidden="true" />

                <div className="folio-style-sec">
                  <div className="folio-style-sec-head">
                    <span className="folio-style-sec-title">滑书音效</span>
                    <div className="folio-style-sound-meta">
                      <button
                        type="button"
                        className="folio-style-audition-btn"
                        disabled={!soundPrefs.enabled || soundPrefs.volume <= 0}
                        onClick={handleAuditionSound}
                      >
                        试听
                      </button>
                      <button
                        type="button"
                        className={`folio-style-switch-pill${soundPrefs.enabled && soundPrefs.volume > 0 ? ' is-on' : ''}`}
                        onClick={handleToggleSound}
                      >
                        {soundPrefs.enabled && soundPrefs.volume > 0
                          ? '开启'
                          : '静音'}
                      </button>
                    </div>
                  </div>
                  <div className="folio-style-sound-row">
                    <input
                      type="range"
                      className="folio-style-volume-range"
                      min={0}
                      max={100}
                      step={2}
                      value={
                        soundPrefs.enabled
                          ? Math.round(soundPrefs.volume * 100)
                          : 0
                      }
                      aria-label="书架滑书音效音量"
                      onChange={(e) => {
                        const nextVol = Number(e.target.value) / 100;
                        updateSoundPrefs(() => ({
                          enabled: nextVol > 0,
                          volume: nextVol,
                        }));
                      }}
                    />
                    <span className="folio-style-volume-val">
                      {soundPrefs.enabled
                        ? `${Math.round(soundPrefs.volume * 100)}%`
                        : '0%'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="folio-cabinet">
        <div className="folio-cabinet-crown" aria-hidden="true" />

        <div className="folio-cabinet-body">
          <div className="folio-cabinet-stile is-left" aria-hidden="true" />

          <div ref={cabinetTiersRef} className="folio-cabinet-tiers">
            {tiers.map((tier, tierIdx) => {
              const {
                standing: spineItems,
                stacked: stackedItems,
                showcases,
                slipVariant,
                showCatalogCard,
              } = curateTierShelfLayout(tier.items, displayMode, {
                bayWidthPx,
              });
              const tierDropValue = tier.categoryValue;
              const canDropHere =
                Boolean(draggingItem) &&
                Boolean(onMoveItemCategory) &&
                tierDropValue !== undefined &&
                draggingItem!.category !== tierDropValue;
              const isDropActive = canDropHere && dropTierId === tier.id;
              const baySerial = String(tierIdx + 1).padStart(2, '0');

              return (
                <section
                  key={tier.id}
                  ref={(el) => {
                    if (el) tierRefs.current.set(tier.id, el);
                    else tierRefs.current.delete(tier.id);
                  }}
                  className={[
                    'folio-shelf3d-tier',
                    canDropHere ? 'is-drop-ready' : '',
                    isDropActive ? 'is-drop-target' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onDragOver={(e) => {
                    if (!canDropHere) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTierId !== tier.id) setDropTierId(tier.id);
                  }}
                  onDragLeave={(e) => {
                    if (!isDropActive) return;
                    const related = e.relatedTarget as Node | null;
                    if (!related || !e.currentTarget.contains(related)) {
                      setDropTierId((curr) => (curr === tier.id ? null : curr));
                    }
                  }}
                  onDrop={(e) => {
                    if (!canDropHere || !draggingItem || !onMoveItemCategory)
                      return;
                    e.preventDefault();
                    soundEngineRef.current?.unlock();
                    soundEngineRef.current?.playSetDown(materialRef.current);
                    onMoveItemCategory(draggingItem, tierDropValue!);
                    setDraggingItem(null);
                    setDropTierId(null);
                  }}
                >
                  <div className="folio-shelf3d-bay">
                    <div className="folio-bay-backplate" aria-hidden="true" />
                    <div className="folio-bay-led-strip" aria-hidden="true" />
                    <div className="folio-bay-cove" aria-hidden="true" />
                    <div className="folio-bay-spotlights" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                      <span />
                    </div>
                    <header className="folio-bay-frieze">
                      <span className="folio-brass-plaque">
                        <i className="folio-plaque-pin" aria-hidden="true" />
                        <em className="folio-plaque-index">{baySerial}</em>
                        <span className="folio-plaque-name">{tier.label}</span>
                        <small className="folio-plaque-count">
                          {tier.items.length} 册
                        </small>
                        <i className="folio-plaque-pin" aria-hidden="true" />
                      </span>
                      {isDropActive ? (
                        <span className="folio-drop-banner">
                          松手归入「{tier.label}」
                        </span>
                      ) : (
                        tierIdx === 0 && (
                          <span className="folio-shelf3d-tier-hint">
                            悬停展开封面 · 单击开卷 · 拖拽跨层分类 · 右键管理
                          </span>
                        )
                      )}
                    </header>

                    <div
                      className={`folio-shelf3d-floor${spineItems.length === 0 ? ' is-gallery-only' : ''}`}
                    >
                      <div className="folio-shelf3d-row">
                        {spineItems.map((item, idx) => (
                          <StandingBook3D
                            key={item.key}
                            item={item}
                            rootPath={rootPath}
                            colorIndex={idx}
                            isLastInRow={idx === spineItems.length - 1}
                            canLean={
                              spineItems.length >= 3 &&
                              stackedItems.length === 0
                            }
                            isContextActive={activeContextKey === item.key}
                            spotlightState={resolveSpotlightState(item)}
                            canDrag={canDragBooks}
                            isDragging={draggingItem?.key === item.key}
                            onDragStartBook={setDraggingItem}
                            onDragEndBook={() => {
                              setDraggingItem(null);
                              setDropTierId(null);
                            }}
                            onHoverChange={handleHoverBook}
                            onOpen={handleOpenBook}
                            onContextMenu={onContextMenuItem}
                          />
                        ))}

                        {spineItems.length > 0 && (
                          <span className="folio-bookend" aria-hidden="true">
                            <span className="folio-bookend-stem" />
                            <span className="folio-bookend-foot" />
                          </span>
                        )}

                        {stackedItems.length > 0 && (
                          <div
                            className="folio-hstack-group"
                            aria-label="横叠藏书"
                          >
                            <span
                              className="folio-hstack-paperweight"
                              aria-hidden="true"
                            />
                            {stackedItems.map((stackItem, stackIdx) => (
                              <StackedBookVolume
                                key={stackItem.key}
                                item={stackItem}
                                stackIndex={stackedItems.length - 1 - stackIdx}
                                isContextActive={
                                  activeContextKey === stackItem.key
                                }
                                spotlightState={resolveSpotlightState(
                                  stackItem,
                                )}
                                canDrag={canDragBooks}
                                isDragging={draggingItem?.key === stackItem.key}
                                onDragStartBook={setDraggingItem}
                                onDragEndBook={() => {
                                  setDraggingItem(null);
                                  setDropTierId(null);
                                }}
                                onHoverChange={handleHoverBook}
                                onOpen={handleOpenBook}
                                onContextMenu={onContextMenuItem}
                              />
                            ))}
                          </div>
                        )}

                        {showCatalogCard && (
                          <TierCatalogCard
                            tierLabel={tier.label}
                            items={tier.items}
                            activeFilter={spotlightFilter}
                            onSelectFilter={setSpotlightFilter}
                          />
                        )}

                        {tierIdx === tiers.length - 1 && (
                          <button
                            type="button"
                            className="folio-book3d-add-end"
                            onClick={onImport}
                            disabled={busy}
                            title="导入 EPUB 或 PDF 到 3D 书架"
                            aria-label="添加电子书"
                          >
                            <strong>＋</strong>
                            <span>添书</span>
                          </button>
                        )}
                      </div>

                      {showcases.length > 0 && (
                        <div
                          className={`folio-showcase-gallery is-count-${showcases.length} is-slip-${slipVariant}`}
                          aria-label={`${tier.label}策展展台`}
                        >
                          {showcases.map((entry, slotIdx) => {
                            const showcaseColorIdx = Math.max(
                              0,
                              tier.items.findIndex(
                                (i) => i.key === entry.item.key,
                              ),
                            );
                            return (
                              <ShowcaseBookEasel
                                key={entry.item.key}
                                item={entry.item}
                                role={entry.role}
                                slotIndex={slotIdx}
                                slipVariant={slipVariant}
                                rootPath={rootPath}
                                colorIndex={showcaseColorIdx}
                                isContextActive={
                                  activeContextKey === entry.item.key
                                }
                                spotlightState={resolveSpotlightState(
                                  entry.item,
                                )}
                                canDrag={canDragBooks}
                                isDragging={
                                  draggingItem?.key === entry.item.key
                                }
                                onDragStartBook={setDraggingItem}
                                onDragEndBook={() => {
                                  setDraggingItem(null);
                                  setDropTierId(null);
                                }}
                                onHoverShowcase={handleHoverShowcase}
                                onOpen={handleOpenBook}
                                onContextMenu={onContextMenuItem}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="folio-shelf3d-plank" aria-hidden="true" />
                  </div>
                </section>
              );
            })}
          </div>

          <div className="folio-cabinet-stile is-right" aria-hidden="true" />
        </div>

        <div className="folio-cabinet-plinth" aria-hidden="true" />
      </div>

      {hoveredInfo && (
        <aside
          className={`folio-hover-card${hoveredInfo.alignRight ? ' is-left-side' : ''}`}
          style={{
            left: `${hoveredInfo.left}px`,
            top: `${hoveredInfo.top}px`,
          }}
          aria-hidden="true"
        >
          <div className="folio-hover-cover">
            {hoveredInfo.item.kind === 'epub' ? (
              hoveredInfo.item.coverDataUrl ? (
                <img src={hoveredInfo.item.coverDataUrl} alt="" />
              ) : (
                <div className="folio-hover-cover-empty">
                  <span>{hoveredInfo.item.kind.toUpperCase()}</span>
                </div>
              )
            ) : hoveredInfo.item.pdf ? (
              <PdfBookCover
                rootPath={rootPath}
                book={hoveredInfo.item.pdf}
                colorIndex={0}
              />
            ) : null}
          </div>
          <div className="folio-hover-meta">
            <strong className="folio-hover-title">
              {hoveredInfo.item.title}
            </strong>
            {hoveredInfo.item.epubMeta?.author && (
              <span className="folio-hover-author">
                {hoveredInfo.item.epubMeta.author}
              </span>
            )}
            <div className="folio-hover-badges">
              <span>{hoveredInfo.item.kind.toUpperCase()}</span>
              {formatBookFileSize(hoveredInfo.item.fileSize) && (
                <span>{formatBookFileSize(hoveredInfo.item.fileSize)}</span>
              )}
              <span>{hoveredProgressLabel}</span>
            </div>
            {((hoveredInfo.item.annotationCount ?? 0) > 0 ||
              hoveredInfo.item.hasNote ||
              (hoveredInfo.item.examCount ?? 0) > 0 ||
              (hoveredInfo.item.readingMinutes ?? 0) > 0) && (
              <div className="folio-hover-signals">
                {(hoveredInfo.item.annotationCount ?? 0) > 0 && (
                  <span>批注 {hoveredInfo.item.annotationCount}</span>
                )}
                {hoveredInfo.item.hasNote && (
                  <span className="is-note">已建笔记</span>
                )}
                {(hoveredInfo.item.dueExamCount ?? 0) > 0 ? (
                  <span className="is-due">
                    待复习 {hoveredInfo.item.dueExamCount} 卷
                  </span>
                ) : (hoveredInfo.item.examCount ?? 0) > 0 ? (
                  <span>试卷 {hoveredInfo.item.examCount}</span>
                ) : null}
                {(hoveredInfo.item.readingMinutes ?? 0) > 0 && (
                  <span>{hoveredInfo.item.readingMinutes} 分钟</span>
                )}
              </div>
            )}
            {hoveredInfo.item.kind === 'epub' &&
              hoveredInfo.item.progressPercent > 0 && (
                <div className="folio-hover-bar">
                  <i
                    style={{
                      width: `${Math.min(100, hoveredInfo.item.progressPercent)}%`,
                    }}
                  />
                </div>
              )}
          </div>
        </aside>
      )}
    </div>
  );
}
