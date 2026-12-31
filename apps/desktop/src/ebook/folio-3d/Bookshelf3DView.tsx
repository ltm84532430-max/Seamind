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
  fallbackClothPalette,
  formatSpineDisplayTitle,
  pickTierShowcaseItem,
  sampleCoverClothPalette,
  selectBookBindingVariant,
  type BookclothPalette,
  type BookshelfCabinetMaterial,
  type BookshelfDisplayMode,
} from './spine-palette';
import './bookshelf-3d.css';

const MATERIAL_STORAGE_KEY = 'seamind:ebook:shelf3d-material:v1';
const DISPLAY_STORAGE_KEY = 'seamind:ebook:shelf3d-display:v1';

function readCabinetMaterial(): BookshelfCabinetMaterial {
  try {
    const raw = localStorage.getItem(MATERIAL_STORAGE_KEY);
    if (raw === 'oak' || raw === 'obsidian' || raw === 'walnut') return raw;
  } catch {
    // ignore storage errors
  }
  return 'walnut';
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
  progressPercent: number;
  pageNumber?: number;
  coverDataUrl?: string | null;
  category: string;
  epub?: EpubBookDocument;
  epubMeta?: EpubBookMetadata | null;
  pdf?: PdfBookDocument;
}

export interface Bookshelf3DTier {
  id: string;
  label: string;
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

  const isReading =
    (item.progressPercent > 0 && item.progressPercent < 99) ||
    (item.pageNumber ?? 0) > 1;
  const shouldLean = isLastInRow && canLean;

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
        shouldLean ? 'is-leaning' : '',
        isContextActive ? 'is-context-active' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={vars}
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
        title={`《${item.title}》· ${progressLabel}`}
        aria-label={`打开《${item.title}》`}
      >
        <span className="folio-book3d-shadow" aria-hidden="true" />
        <span className="folio-book3d-body" aria-hidden="true">
          <span className="folio-book3d-top" />
          <span className="folio-book3d-spine">
            {/* Woven headband at top & bottom of bookblock */}
            <span className="folio-book3d-headband is-top" />
            <span className="folio-book3d-headband is-bottom" />
            {/* Left French-groove hardcover hinge crease */}
            <span className="folio-book3d-groove" />
            {/* Raised spine ribs for classic-ribbed variant */}
            {binding === 'classic-ribbed' && (
              <>
                <span className="folio-book3d-rib is-r1" />
                <span className="folio-book3d-rib is-r2" />
                <span className="folio-book3d-rib is-r3" />
                <span className="folio-book3d-rib is-r4" />
              </>
            )}
            {/* Subtle silk bookmark ribbon for actively read books */}
            {isReading && <span className="folio-book3d-ribbon" />}

            {/* Top-aligned vertical title track — NEVER clips opening characters! */}
            <span className="folio-book3d-spine-title-wrap">
              <span className="folio-book3d-spine-title">{displayTitle}</span>
            </span>

            {/* Restrained bottom colophon mark (replaces loud EPUB/PDF text) */}
            <span className="folio-book3d-colophon">
              <i className="folio-book3d-colophon-mark" />
              {item.kind === 'pdf' && (
                <span className="folio-book3d-pdf-tag">PDF</span>
              )}
            </span>

            {/* Micro bottom brass reading progress hairline */}
            {item.kind === 'epub' && item.progressPercent > 0 && (
              <span className="folio-book3d-spine-progress">
                <i
                  style={{ width: `${Math.min(100, item.progressPercent)}%` }}
                />
              </span>
            )}
          </span>

          {/* Angled right side cover face (glimpsed during Z-axis lift) */}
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

/**
 * Bookstore-style Face-Out Showcase Book standing on a brass display easel
 * on the right side of a shelf tier — showcases the active/recent book cover
 * and naturally balances sparse shelves.
 */
const ShowcaseBookEasel = memo(function ShowcaseBookEasel({
  item,
  rootPath,
  colorIndex,
  isContextActive,
  onOpen,
  onContextMenu,
}: {
  item: Bookshelf3DItem;
  rootPath: string;
  colorIndex: number;
  isContextActive: boolean;
  onOpen: (item: Bookshelf3DItem) => void;
  onContextMenu: (item: Bookshelf3DItem, x: number, y: number) => void;
}) {
  const palette = useBookClothPalette(item.coverDataUrl, item.key);
  const displayTitle = useMemo(
    () => formatSpineDisplayTitle(item.title),
    [item.title],
  );
  const isReading =
    (item.progressPercent > 0 && item.progressPercent < 99) ||
    (item.pageNumber ?? 0) > 1;
  const statusTag = isReading
    ? item.kind === 'epub'
      ? `在读 · ${item.progressPercent}%`
      : `在读 · P${item.pageNumber}`
    : '推荐展台';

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
      className={`folio-showcase-easel${isContextActive ? ' is-context-active' : ''}`}
      style={vars}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(item, e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className="folio-showcase-btn"
        onClick={() => onOpen(item)}
        title={`《${item.title}》· ${statusTag}（点击继续阅读，右键管理）`}
        aria-label={`打开展台书籍《${item.title}》`}
      >
        <span className="folio-showcase-shadow" aria-hidden="true" />
        <span className="folio-showcase-stand-back" aria-hidden="true" />
        <span className="folio-showcase-book" aria-hidden="true">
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
            <span className="folio-showcase-sheen" />
            <span className="folio-showcase-caption">
              <span className="folio-showcase-tag">{statusTag}</span>
              <strong className="folio-showcase-title">{displayTitle}</strong>
              {item.kind === 'epub' && item.progressPercent > 0 && (
                <span className="folio-showcase-bar">
                  <i
                    style={{ width: `${Math.min(100, item.progressPercent)}%` }}
                  />
                </span>
              )}
            </span>
          </span>
        </span>
        <span className="folio-showcase-stand-lip" aria-hidden="true" />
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
  onImport,
}: {
  tiers: Bookshelf3DTier[];
  rootPath: string;
  busy: boolean;
  activeContextKey: string | null;
  onOpenItem: (item: Bookshelf3DItem) => void;
  onContextMenuItem: (item: Bookshelf3DItem, x: number, y: number) => void;
  onImport: () => void;
}) {
  const [material, setMaterial] =
    useState<BookshelfCabinetMaterial>(readCabinetMaterial);
  const [displayMode, setDisplayMode] =
    useState<BookshelfDisplayMode>(readDisplayMode);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [activeTierId, setActiveTierId] = useState<string | null>(
    () => tiers[0]?.id ?? null,
  );
  const [hoveredInfo, setHoveredInfo] = useState<{
    item: Bookshelf3DItem;
    left: number;
    top: number;
    alignRight: boolean;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const styleMenuRef = useRef<HTMLDivElement>(null);
  const tierRefs = useRef(new Map<string, HTMLElement>());
  const partedSiblingsRef = useRef<HTMLElement[]>([]);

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

      // Smoothly part right-hand neighbors on the SAME visual shelf row via pure GPU
      // transform (zero layout reflow & zero multi-row wrap glitch) so middle books pop
      // completely open and reveal their 3D front cover unobstructed.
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

      const stageRect = stageRef.current.getBoundingClientRect();
      const bookRect = anchorEl.getBoundingClientRect();
      const cardW = 248;
      // Reserve clearance past the popped-open 3D front cover (~110px at rotateY(-46deg))
      const openedRightEdge =
        bookRect.left + Math.max(bookRect.width, 32) + 114;
      const spaceRight = stageRect.right - openedRightEdge;
      const alignRight = spaceRight < cardW + 18;
      const rawLeft = alignRight
        ? bookRect.left - stageRect.left - cardW - 14
        : openedRightEdge - stageRect.left + 12;
      const clampedLeft = Math.max(
        14,
        Math.min(stageRect.width - cardW - 14, rawLeft),
      );
      const rawTop = bookRect.top - stageRect.top + 8;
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
    material === 'walnut' ? '胡桃木' : material === 'oak' ? '浅橡木' : '暗曜石';

  const hoveredProgressLabel = hoveredInfo
    ? hoveredInfo.item.kind === 'pdf'
      ? hoveredInfo.item.pageNumber
        ? `第 ${hoveredInfo.item.pageNumber} 页`
        : 'PDF 书籍'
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
      aria-label="3D 实体书架视图"
    >
      {/* Top Institutional Bookcase Strip: Partition Quick-Jump + Grouped Cabinet Style Pill */}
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

        <div ref={styleMenuRef} className="folio-shelf3d-style-wrap">
          <button
            type="button"
            className={`folio-shelf3d-style-trigger${styleMenuOpen ? ' is-open' : ''}`}
            aria-expanded={styleMenuOpen}
            aria-haspopup="dialog"
            title="切换书柜材质与陈列方式"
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
              {displayMode === 'showcase' ? '展台' : '紧凑'}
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
                <span className="folio-style-sec-title">书柜材质</span>
                <div className="folio-style-grid-3">
                  {(
                    [
                      { id: 'walnut', label: '胡桃木' },
                      { id: 'oak', label: '浅橡木' },
                      { id: 'obsidian', label: '暗曜石' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`folio-style-card${material === opt.id ? ' is-active' : ''}`}
                      aria-pressed={material === opt.id}
                      onClick={() => handleSelectMaterial(opt.id)}
                    >
                      <span
                        className={`folio-mat-swatch is-${opt.id}`}
                        aria-hidden="true"
                      />
                      <span>{opt.label}</span>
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
                    <strong>书店展台</strong>
                    <small>重点书正面立放</small>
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
            </div>
          )}
        </div>
      </div>

      {/* Unified Architectural Hardwood Bookcase Cabinet */}
      <div className="folio-cabinet">
        <div className="folio-cabinet-crown" aria-hidden="true" />

        <div className="folio-cabinet-body">
          <div className="folio-cabinet-stile is-left" aria-hidden="true" />

          <div className="folio-cabinet-tiers">
            {tiers.map((tier, tierIdx) => {
              const showcaseItem =
                displayMode === 'showcase'
                  ? pickTierShowcaseItem(tier.items)
                  : null;
              const spineItems = showcaseItem
                ? tier.items.filter((i) => i.key !== showcaseItem.key)
                : tier.items;
              const showcaseColorIdx = showcaseItem
                ? Math.max(
                    0,
                    tier.items.findIndex((i) => i.key === showcaseItem.key),
                  )
                : 0;

              return (
                <section
                  key={tier.id}
                  ref={(el) => {
                    if (el) tierRefs.current.set(tier.id, el);
                    else tierRefs.current.delete(tier.id);
                  }}
                  className="folio-shelf3d-tier"
                >
                  <div className="folio-shelf3d-bay">
                    {/* Embedded Warm Cabinet Cove Lighting & Brass Index Plaque */}
                    <div className="folio-bay-cove" aria-hidden="true" />
                    <header className="folio-bay-frieze">
                      <span className="folio-brass-plaque">
                        <i className="folio-plaque-pin" aria-hidden="true" />
                        <span className="folio-plaque-name">{tier.label}</span>
                        <small className="folio-plaque-count">
                          {tier.items.length} 册
                        </small>
                        <i className="folio-plaque-pin" aria-hidden="true" />
                      </span>
                      {tierIdx === 0 && (
                        <span className="folio-shelf3d-tier-hint">
                          悬停预览封面 · 单击开卷 · 右键管理
                        </span>
                      )}
                    </header>

                    {/* Standing Spine Row + Weighted Brass Bookend + Optional Right Showcase Easel */}
                    <div className="folio-shelf3d-floor">
                      <div className="folio-shelf3d-row">
                        {spineItems.map((item, idx) => (
                          <StandingBook3D
                            key={item.key}
                            item={item}
                            rootPath={rootPath}
                            colorIndex={idx}
                            isLastInRow={idx === spineItems.length - 1}
                            canLean={spineItems.length >= 3}
                            isContextActive={activeContextKey === item.key}
                            onHoverChange={handleHoverBook}
                            onOpen={onOpenItem}
                            onContextMenu={onContextMenuItem}
                          />
                        ))}

                        {/* Weighted L-shaped Brass/Iron Bookend stabilizing the standing books */}
                        {spineItems.length > 0 && (
                          <span className="folio-bookend" aria-hidden="true">
                            <span className="folio-bookend-stem" />
                            <span className="folio-bookend-foot" />
                          </span>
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

                      {showcaseItem && (
                        <ShowcaseBookEasel
                          item={showcaseItem}
                          rootPath={rootPath}
                          colorIndex={showcaseColorIdx}
                          isContextActive={
                            activeContextKey === showcaseItem.key
                          }
                          onOpen={onOpenItem}
                          onContextMenu={onContextMenuItem}
                        />
                      )}
                    </div>

                    {/* Solid Chamfered Shelf Plank */}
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

      {/* Zero-Jitter Floating Book Inspection Card (pointer-events: none) */}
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
