import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EpubBookDocument, PdfBookDocument } from '../library/library';

export type BookContextMenuTarget =
  | {
      kind: 'epub';
      x: number;
      y: number;
      book: EpubBookDocument;
      title: string;
      currentCategory: string;
      examCount: number;
      hasPlan: boolean;
      progressPercent: number;
    }
  | {
      kind: 'pdf';
      examCount: number;
      hasPlan: boolean;
      x: number;
      y: number;
      book: PdfBookDocument;
      title: string;
      currentCategory: string;
      pageNumber?: number;
    };

export interface EbookContextMenuProps {
  target: BookContextMenuTarget;
  categories: readonly string[];
  onClose: () => void;
  onOpenEpub: (book: EpubBookDocument) => void;
  onOpenPdf: (book: PdfBookDocument) => void;
  onRevealInExplorer?: (target: BookContextMenuTarget) => void;
  onOpenLocalFile?: (target: BookContextMenuTarget) => void;
  onAssignEpubCategory: (book: EpubBookDocument, category: string) => void;
  onAssignPdfCategory: (book: PdfBookDocument, category: string) => void;
  onCreateNewCategory: (
    target:
      | { kind: 'epub'; book: EpubBookDocument }
      | { kind: 'pdf'; book: PdfBookDocument },
  ) => void;
  onOpenExams: (bookKey: string) => void;
  onOpenReadingPlan: (
    target:
      | { kind: 'epub'; book: EpubBookDocument }
      | { kind: 'pdf'; book: PdfBookDocument },
    title: string,
  ) => void;
  onCreateTask: (book: EpubBookDocument) => void;
  onSendToNotebook?: (target: BookContextMenuTarget) => void;
  onRequestDeleteEpub: (book: EpubBookDocument) => void;
  onRequestDeletePdf: (book: PdfBookDocument) => void;
}

const VIEWPORT_MARGIN = 12;

export function EbookContextMenu({
  target,
  categories,
  onClose,
  onOpenEpub,
  onOpenPdf,
  onRevealInExplorer,
  onOpenLocalFile,
  onAssignEpubCategory,
  onAssignPdfCategory,
  onCreateNewCategory,
  onOpenExams,
  onOpenReadingPlan,
  onCreateTask,
  onSendToNotebook,
  onRequestDeleteEpub,
  onRequestDeletePdf,
}: EbookContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [coords, setCoords] = useState({ left: target.x, top: target.y });

  useEffect(() => {
    setCategoryOpen(false);
  }, [target.kind, target.book.relativePath, target.x, target.y]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(
      VIEWPORT_MARGIN,
      window.innerWidth - rect.width - VIEWPORT_MARGIN,
    );
    const maxTop = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - rect.height - VIEWPORT_MARGIN,
    );
    const nextLeft = Math.min(Math.max(VIEWPORT_MARGIN, target.x), maxLeft);
    const nextTop = Math.min(Math.max(VIEWPORT_MARGIN, target.y), maxTop);
    setCoords({ left: nextLeft, top: nextTop });
  }, [target.x, target.y, categoryOpen, categories.length]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const onScroll = (event: Event) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const onBlur = () => onClose();

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [onClose]);

  const applyCategory = (category: string) => {
    if (target.kind === 'epub') {
      onAssignEpubCategory(target.book, category);
    } else {
      onAssignPdfCategory(target.book, category);
    }
    onClose();
  };

  const subtitle =
    target.kind === 'epub'
      ? `EPUB · 读至 ${target.progressPercent}%`
      : target.pageNumber
        ? `PDF · 第 ${target.pageNumber} 页`
        : 'PDF 电子书';

  return (
    <div
      ref={menuRef}
      className="ebook-book-context-menu"
      role="menu"
      aria-label={`《${target.title}》快捷操作`}
      style={{ left: coords.left, top: coords.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="ebook-ctx-head">
        <strong title={target.title}>{target.title}</strong>
        <span>{subtitle}</span>
      </div>

      <div className="ebook-ctx-group">
        <button
          type="button"
          role="menuitem"
          className="ebook-ctx-item"
          onClick={() => {
            if (target.kind === 'epub') onOpenEpub(target.book);
            else onOpenPdf(target.book);
            onClose();
          }}
        >
          <CtxIcon kind="open" />
          <span className="ebook-ctx-label">
            {target.kind === 'epub' ? '打开阅读' : '打开 PDF 阅读'}
          </span>
        </button>

        {onRevealInExplorer && (
          <button
            type="button"
            role="menuitem"
            className="ebook-ctx-item"
            onClick={() => {
              onRevealInExplorer(target);
              onClose();
            }}
          >
            <CtxIcon kind="locate" />
            <span className="ebook-ctx-label">在文件资源管理器中定位</span>
          </button>
        )}

        {onOpenLocalFile && (
          <button
            type="button"
            role="menuitem"
            className="ebook-ctx-item"
            onClick={() => {
              onOpenLocalFile(target);
              onClose();
            }}
          >
            <CtxIcon kind="external" />
            <span className="ebook-ctx-label">使用系统默认程序打开</span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          aria-expanded={categoryOpen}
          className={`ebook-ctx-item${categoryOpen ? ' is-expanded' : ''}`}
          onClick={() => setCategoryOpen((open) => !open)}
        >
          <CtxIcon kind="folder" />
          <span className="ebook-ctx-label">分组书籍</span>
          <span className="ebook-ctx-meta">
            {target.currentCategory || '未分类'}
          </span>
          <span className="ebook-ctx-caret" aria-hidden="true">
            <CtxIcon kind="chevron" />
          </span>
        </button>

        {categoryOpen && (
          <div className="ebook-ctx-sublist" role="group" aria-label="选择分类">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={!target.currentCategory}
              className={`ebook-ctx-subitem${!target.currentCategory ? ' is-selected' : ''}`}
              onClick={() => applyCategory('')}
            >
              <span>未分类</span>
              {!target.currentCategory && (
                <span className="ebook-ctx-check" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
            {categories.map((category) => {
              const selected = target.currentCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`ebook-ctx-subitem${selected ? ' is-selected' : ''}`}
                  onClick={() => applyCategory(category)}
                >
                  <span title={category}>{category}</span>
                  {selected && (
                    <span className="ebook-ctx-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              role="menuitem"
              className="ebook-ctx-subitem is-create"
              onClick={() => {
                onCreateNewCategory(
                  target.kind === 'epub'
                    ? { kind: 'epub', book: target.book }
                    : { kind: 'pdf', book: target.book },
                );
                onClose();
              }}
            >
              <span>＋ 新建分类…</span>
            </button>
          </div>
        )}
      </div>

      <>
        <div className="ebook-ctx-divider" role="separator" />
        <div className="ebook-ctx-group">
          <button
            type="button"
            role="menuitem"
            className="ebook-ctx-item"
            onClick={() => {
              onOpenExams(target.book.relativePath);
              onClose();
            }}
          >
            <CtxIcon kind="exam" />
            <span className="ebook-ctx-label">关联试卷</span>
            <span
              className={`ebook-ctx-badge${target.examCount > 0 ? ' has-value' : ''}`}
            >
              {target.examCount}
            </span>
          </button>

          {onSendToNotebook && (
            <button
              type="button"
              role="menuitem"
              className="ebook-ctx-item"
              onClick={() => {
                onSendToNotebook(target);
                onClose();
              }}
            >
              <CtxIcon kind="notebook" />
              <span className="ebook-ctx-label">发送到 NotebookLM…</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="ebook-ctx-item"
            onClick={() => {
              onOpenReadingPlan(
                target.kind === 'epub'
                  ? { kind: 'epub', book: target.book }
                  : { kind: 'pdf', book: target.book },
                target.title,
              );
              onClose();
            }}
          >
            <CtxIcon kind="plan" />
            <span className="ebook-ctx-label">
              {target.hasPlan ? '编辑阅读计划' : '制定阅读计划'}
            </span>
            {target.hasPlan && (
              <span className="ebook-ctx-badge has-value">进行中</span>
            )}
          </button>

          {target.kind === 'epub' && (
            <button
              type="button"
              role="menuitem"
              className="ebook-ctx-item"
              onClick={() => {
                onCreateTask(target.book);
                onClose();
              }}
            >
              <CtxIcon kind="task" />
              <span className="ebook-ctx-label">添加到任务</span>
            </button>
          )}
        </div>
      </>

      <div className="ebook-ctx-divider" role="separator" />
      <div className="ebook-ctx-group">
        <button
          type="button"
          role="menuitem"
          className="ebook-ctx-item is-danger"
          onClick={() => {
            if (target.kind === 'epub') onRequestDeleteEpub(target.book);
            else onRequestDeletePdf(target.book);
            onClose();
          }}
        >
          <CtxIcon kind="trash" />
          <span className="ebook-ctx-label">
            {target.kind === 'epub' ? '删除电子书' : '删除 PDF'}
          </span>
        </button>
      </div>
    </div>
  );
}

function CtxIcon({
  kind,
}: {
  kind:
    | 'open'
    | 'locate'
    | 'external'
    | 'folder'
    | 'exam'
    | 'plan'
    | 'task'
    | 'notebook'
    | 'trash'
    | 'chevron';
}) {
  const props = {
    width: kind === 'chevron' ? 12 : 14,
    height: kind === 'chevron' ? 12 : 14,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'ebook-ctx-icon',
    'aria-hidden': true,
  };
  switch (kind) {
    case 'open':
      return (
        <svg {...props}>
          <path d="M2.4 3.4h4A1.8 1.8 0 0 1 8.2 5.2v7.6H2.4V3.4Z" />
          <path d="M13.6 3.4h-4a1.8 1.8 0 0 0-1.8 1.8v7.6h5.8V3.4Z" />
        </svg>
      );
    case 'locate':
      return (
        <svg {...props}>
          <path d="M2.2 4.4a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.5h4.9a1.2 1.2 0 0 1 1.2 1.2v5.7a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2V4.4Z" />
          <circle cx="8.6" cy="8.5" r="1.7" />
          <path d="m9.9 9.8 1.3 1.3" />
        </svg>
      );
    case 'external':
      return (
        <svg {...props}>
          <path d="M9.5 2.5h4v4" />
          <path d="M13.5 2.5 7.8 8.2" />
          <path d="M12.5 8.8v3.4a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3V4.8a1.3 1.3 0 0 1 1.3-1.3h3.4" />
        </svg>
      );
    case 'folder':
      return (
        <svg {...props}>
          <path d="M2.2 4.4a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.5h4.9a1.2 1.2 0 0 1 1.2 1.2v5.7a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2V4.4Z" />
        </svg>
      );
    case 'exam':
      return (
        <svg {...props}>
          <rect x="3" y="2.2" width="10" height="11.6" rx="1.5" />
          <path d="M5.4 5.6h5.2M5.4 8.3h5.2M5.4 11l1.2 1.1 2.2-2.2" />
        </svg>
      );
    case 'plan':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5v3.2l2.1 1.4" />
        </svg>
      );
    case 'task':
      return (
        <svg {...props}>
          <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2" />
          <path d="m5.5 8.1 1.7 1.7 3.3-3.5" />
        </svg>
      );
    case 'notebook':
      return (
        <svg {...props}>
          <rect x="2.6" y="2.2" width="10.8" height="11.6" rx="1.6" />
          <path d="M5.6 2.2v11.6M8.1 6h3.2M8.1 8.8h3.2" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...props}>
          <path d="M3.2 4.5h9.6M6.2 4.5V3.1a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.4M4.4 4.5l.6 8.3a1.1 1.1 0 0 0 1.1 1h3.8a1.1 1.1 0 0 0 1.1-1l.6-8.3" />
        </svg>
      );
    case 'chevron':
      return (
        <svg {...props}>
          <path d="M6 3.5 10.5 8 6 12.5" />
        </svg>
      );
  }
}
