import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { EpubBookDocument, PdfBookDocument } from '../../library/library';
import type { EpubBookMetadata } from '../ebook-storage';
import PdfBookCover from '../PdfBookCover';
import {
  computeBookPhysicalMetrics,
  fallbackClothPalette,
  sampleCoverClothPalette,
  type BookclothPalette,
} from './spine-palette';
import './bookshelf-3d.css';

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

function StandingBook3D({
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
  const metrics = useMemo(
    () => computeBookPhysicalMetrics(item.fileSize, item.key, item.kind),
    [item.fileSize, item.key, item.kind],
  );
  const fallback = useMemo(() => fallbackClothPalette(item.key), [item.key]);
  const [palette, setPalette] = useState<BookclothPalette>(fallback);

  useEffect(() => {
    setPalette(fallback);
    if (!item.coverDataUrl) return;
    let alive = true;
    void sampleCoverClothPalette(item.coverDataUrl, item.key).then(
      (sampled) => {
        if (alive) setPalette(sampled);
      },
    );
    return () => {
      alive = false;
    };
  }, [item.coverDataUrl, item.key, fallback]);

  const vars = {
    '--b-thick': `${metrics.thicknessPx}px`,
    '--b-height': `${metrics.heightPx}px`,
    '--b-cover-w': `${metrics.coverWidthPx}px`,
    '--b-cloth': palette.cloth,
    '--b-cloth-deep': palette.clothDeep,
    '--b-cloth-light': palette.clothLight,
    '--b-ink': palette.ink,
    '--b-ink-muted': palette.inkMuted,
    '--b-foil': palette.foil,
  } as CSSProperties;

  const progressLabel =
    item.kind === 'pdf'
      ? item.pageNumber
        ? `第 ${item.pageNumber} 页`
        : 'PDF'
      : item.progressPercent > 0
        ? `已读 ${item.progressPercent}%`
        : 'EPUB';

  return (
    <article
      className={`folio-book3d-slot${isContextActive ? ' is-context-active' : ''}`}
      style={vars}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(item, e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className="folio-book3d-btn"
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
        title={`《${item.title}》· ${progressLabel}（点击打开阅读，右键更多操作）`}
        aria-label={`打开《${item.title}》`}
      >
        <span className="folio-book3d-shadow" aria-hidden="true" />
        <span className="folio-book3d-body" aria-hidden="true">
          <span className="folio-book3d-top" />
          <span className="folio-book3d-spine">
            {(item.progressPercent > 0 || (item.pageNumber ?? 0) > 1) && (
              <span className="folio-book3d-ribbon" />
            )}
            <span className="folio-book3d-spine-title">{item.title}</span>
            <span className="folio-book3d-spine-badge">
              {item.kind === 'pdf' ? 'PDF' : 'EPUB'}
            </span>
          </span>
          <span className="folio-book3d-cover">
            {item.kind === 'epub' ? (
              item.coverDataUrl ? (
                <img src={item.coverDataUrl} alt="" />
              ) : (
                <span className="folio-book3d-cover-fallback">
                  <strong>{item.title}</strong>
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
            <span className="folio-book3d-cover-foot">
              <span className="folio-book3d-cover-foot-meta">
                <span>{item.kind.toUpperCase()}</span>
                <span>{progressLabel}</span>
              </span>
              {item.kind === 'epub' && (
                <span className="folio-book3d-cover-bar">
                  <i
                    style={{ width: `${Math.min(100, item.progressPercent)}%` }}
                  />
                </span>
              )}
            </span>
          </span>
        </span>
      </button>
    </article>
  );
}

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
  return (
    <div className="folio-shelf3d-stage" aria-label="3D 实体书架视图">
      {tiers.map((tier, tierIdx) => (
        <section className="folio-shelf3d-tier" key={tier.id}>
          <header className="folio-shelf3d-tier-head">
            <span className="folio-shelf3d-tier-title">
              <span>{tier.label}</span>
              <small>{tier.items.length} 册</small>
            </span>
            {tierIdx === 0 && (
              <span className="folio-shelf3d-tier-hint">
                悬停抽出查看封面 · 单击开卷 · 右键管理书籍
              </span>
            )}
          </header>

          <div className="folio-shelf3d-bay">
            <div className="folio-shelf3d-row">
              {tier.items.map((item, idx) => (
                <StandingBook3D
                  key={item.key}
                  item={item}
                  rootPath={rootPath}
                  colorIndex={idx}
                  isContextActive={activeContextKey === item.key}
                  onOpen={onOpenItem}
                  onContextMenu={onContextMenuItem}
                />
              ))}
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
            <div className="folio-shelf3d-plank" aria-hidden="true" />
          </div>
        </section>
      ))}
    </div>
  );
}
