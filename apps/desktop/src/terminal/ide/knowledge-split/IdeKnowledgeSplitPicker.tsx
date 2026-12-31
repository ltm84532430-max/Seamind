import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { LibrarySnapshot, MapDocument } from '../../../library/library';
import {
  buildIdeKnowledgePartitions,
  countKnowledgeByKind,
  flattenVisibleKnowledgeItems,
  type IdeKnowledgeKind,
  type IdeKnowledgePartitionNode,
  type IdeKnowledgeSortMode,
} from './ide-knowledge-split-model';
import './ide-knowledge-split.css';

const KIND_STORAGE_KEY = 'seamind:ide-kb-split-kind:v1';
const SORT_STORAGE_KEY = 'seamind:ide-kb-split-sort:v1';

function readStoredKind(): IdeKnowledgeKind {
  try {
    const raw = localStorage.getItem(KIND_STORAGE_KEY);
    if (raw === 'mindmap' || raw === 'doc') return raw;
  } catch {
    // ignore
  }
  return 'doc';
}

function readStoredSort(): IdeKnowledgeSortMode {
  try {
    const raw = localStorage.getItem(SORT_STORAGE_KEY);
    if (raw === 'recent' || raw === 'order') return raw;
  } catch {
    // ignore
  }
  return 'order';
}

function renderHighlightedText(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const firstToken = q.split(/\s+/)[0]?.replace(/^#/, '');
  if (!firstToken) return text;
  const idx = text.toLocaleLowerCase().indexOf(firstToken.toLocaleLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="iks-mark">
        {text.slice(idx, idx + firstToken.length)}
      </mark>
      {text.slice(idx + firstToken.length)}
    </>
  );
}

export interface IdeKnowledgeSplitPickerProps {
  snapshot: LibrarySnapshot | null;
  activeRelativePath: string | null;
  activeViewMode: IdeKnowledgeKind | null;
  loadingLibrary?: boolean;
  /** Compact trigger variant when embedded inside the split dock header */
  triggerVariant?: 'tabbar' | 'dock-header';
  triggerLabel?: string;
  onSelectDocument: (doc: MapDocument, initialView: IdeKnowledgeKind) => void;
  onCloseSplit?: () => void;
  onRequestRefreshLibrary?: () => void;
}

export const IdeKnowledgeSplitPicker = memo(function IdeKnowledgeSplitPicker({
  snapshot,
  activeRelativePath,
  activeViewMode,
  loadingLibrary = false,
  triggerVariant = 'tabbar',
  triggerLabel,
  onSelectDocument,
  onCloseSplit,
  onRequestRefreshLibrary,
}: IdeKnowledgeSplitPickerProps) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<IdeKnowledgeKind>(readStoredKind);
  const [sortMode, setSortMode] =
    useState<IdeKnowledgeSortMode>(readStoredSort);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [activeIndex, setActiveIndex] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);

  const { docCount, mindmapCount } = useMemo(
    () => countKnowledgeByKind(snapshot),
    [snapshot],
  );

  // If user opens picker and chosen kind is empty while the other has items, auto-select the non-empty one
  useEffect(() => {
    if (!open || !snapshot) return;
    if (kind === 'doc' && docCount === 0 && mindmapCount > 0) {
      setKind('mindmap');
    } else if (kind === 'mindmap' && mindmapCount === 0 && docCount > 0) {
      setKind('doc');
    }
  }, [open, snapshot, kind, docCount, mindmapCount]);

  // Trigger lazy library hydration if snapshot is missing or empty
  const docTotal = docCount + mindmapCount;
  useEffect(() => {
    if (open && docTotal === 0 && onRequestRefreshLibrary) {
      onRequestRefreshLibrary();
    }
  }, [open, docTotal, onRequestRefreshLibrary]);

  // Compute viewport-clamped fixed coordinates so portal popover never clips
  useLayoutEffect(() => {
    if (!open) {
      setPopoverCoords(null);
      return;
    }
    const updatePosition = () => {
      const btn = triggerBtnRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const popW = Math.min(352, window.innerWidth - 20);
      const popMaxH = 460;
      const alignLeft = triggerVariant === 'dock-header';
      let left = alignLeft ? rect.left : rect.right - popW;
      left = Math.max(10, Math.min(window.innerWidth - popW - 10, left));
      let top = rect.bottom + 5;
      if (top + popMaxH > window.innerHeight - 12 && rect.top > 240) {
        top = Math.max(10, rect.top - Math.min(popMaxH, rect.top - 16));
      }
      setPopoverCoords({ top: Math.round(top), left: Math.round(left) });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [open, triggerVariant]);

  // Autofocus search input when popover opens
  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  // Close on outside click (checks both trigger wrapper and portaled popover)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const partitions = useMemo(
    () => buildIdeKnowledgePartitions(snapshot, kind, query, sortMode),
    [snapshot, kind, query, sortMode],
  );

  const isSearching = query.trim().length > 0;

  const visibleItems = useMemo(
    () => flattenVisibleKnowledgeItems(partitions, collapsed, isSearching),
    [partitions, collapsed, isSearching],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [kind, query, sortMode, open]);

  const handleChooseKind = useCallback((next: IdeKnowledgeKind) => {
    setKind(next);
    try {
      localStorage.setItem(KIND_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const handleChooseSort = useCallback((next: IdeKnowledgeSortMode) => {
    setSortMode(next);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const togglePartition = useCallback((path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handlePick = useCallback(
    (doc: MapDocument) => {
      setOpen(false);
      setQuery('');
      onSelectDocument(doc, kind);
    },
    [kind, onSelectDocument],
  );

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        return;
      }
      if (visibleItems.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % visibleItems.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex(
          (prev) => (prev - 1 + visibleItems.length) % visibleItems.length,
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const target = visibleItems[activeIndex] ?? visibleItems[0];
        if (target) handlePick(target);
      }
    },
    [activeIndex, handlePick, visibleItems],
  );

  // Keep active keyboard-focused item scrolled into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const item = visibleItems[activeIndex];
    if (!item) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-iks-path="${CSS.escape(item.relativePath)}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, visibleItems]);

  const activeItemPath = visibleItems[activeIndex]?.relativePath ?? null;

  const renderPartitionNode = (node: IdeKnowledgePartitionNode) => {
    const isCollapsed = !isSearching && collapsed.has(node.path);
    return (
      <div
        key={node.path}
        className="iks-partition"
        style={{ '--iks-depth': node.depth } as React.CSSProperties}
      >
        <button
          type="button"
          className="iks-partition-head"
          onClick={() => togglePartition(node.path)}
          aria-expanded={!isCollapsed}
        >
          <span className={`iks-chev${isCollapsed ? ' is-collapsed' : ''}`}>
            ▾
          </span>
          <svg
            className="iks-folder-ico"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.8l1.2 1.4h5.6A1.2 1.2 0 0 1 14 5.6v6.2a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
          </svg>
          <span className="iks-partition-name">
            {renderHighlightedText(node.name, query)}
          </span>
          <span className="iks-partition-count">{node.totalCount}</span>
        </button>

        {!isCollapsed && (
          <div className="iks-partition-body">
            {node.items.map((doc) => {
              const isCurrent = activeRelativePath === doc.relativePath;
              const isHighlighted = activeItemPath === doc.relativePath;
              return (
                <button
                  key={doc.relativePath}
                  type="button"
                  data-iks-path={doc.relativePath}
                  className={`iks-item${isCurrent ? ' is-current' : ''}${isHighlighted ? ' is-focused' : ''}`}
                  style={
                    {
                      '--iks-item-depth': node.depth + 1,
                    } as React.CSSProperties
                  }
                  title={`${doc.title} · ${doc.category || '未分类'}`}
                  onMouseEnter={() => {
                    const idx = visibleItems.findIndex(
                      (x) => x.relativePath === doc.relativePath,
                    );
                    if (idx >= 0) setActiveIndex(idx);
                  }}
                  onClick={() => handlePick(doc)}
                >
                  {kind === 'mindmap' ? (
                    <svg
                      className="iks-item-ico"
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle
                        cx="3.5"
                        cy="8"
                        r="1.8"
                        stroke="currentColor"
                        strokeWidth="1.3"
                      />
                      <circle
                        cx="12.5"
                        cy="4"
                        r="1.5"
                        stroke="currentColor"
                        strokeWidth="1.3"
                      />
                      <circle
                        cx="12.5"
                        cy="12"
                        r="1.5"
                        stroke="currentColor"
                        strokeWidth="1.3"
                      />
                      <path
                        d="M5.3 7.5C7.6 7.5 8 4 11 4M5.3 8.5C7.6 8.5 8 12 11 12"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      />
                    </svg>
                  ) : (
                    <svg
                      className="iks-item-ico"
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M3.5 2.5h6l3 3v8a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
                        stroke="currentColor"
                        strokeWidth="1.25"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M5.5 8h5M5.5 10.6h3.8"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                      />
                    </svg>
                  )}
                  <span className="iks-item-title">
                    {renderHighlightedText(doc.title, query)}
                  </span>
                  {isCurrent && (
                    <span className="iks-current-pill">
                      {activeViewMode === 'mindmap' ? '导图' : '已分屏'}
                    </span>
                  )}
                </button>
              );
            })}
            {node.children.map((child) => renderPartitionNode(child))}
          </div>
        )}
      </div>
    );
  };

  const isSplitOpen = Boolean(activeRelativePath);

  return (
    <div
      ref={rootRef}
      className={`iks-picker-wrap${triggerVariant === 'dock-header' ? ' is-dock-trigger' : ''}`}
    >
      <button
        ref={triggerBtnRef}
        type="button"
        className={
          triggerVariant === 'dock-header'
            ? `iks-dock-switch-btn${open ? ' is-open' : ''}`
            : `ide-tab-action iks-tabbar-btn${isSplitOpen || open ? ' is-active' : ''}`
        }
        aria-expanded={open}
        aria-haspopup="listbox"
        title="分屏展开知识库文档或思维导图（按分区浏览与搜索）"
        onClick={() => setOpen((v) => !v)}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2"
            y="2.5"
            width="12"
            height="11"
            rx="1.8"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <path d="M8.5 2.5v11" stroke="currentColor" strokeWidth="1.25" />
          <path
            d="M10.4 6h1.8M10.4 8.5h1.8"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </svg>
        <span className="iks-trigger-label">{triggerLabel || '知识分屏'}</span>
        <span className="iks-trigger-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open &&
        popoverCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className="iks-popover is-portal"
            style={{
              top: `${popoverCoords.top}px`,
              left: `${popoverCoords.left}px`,
            }}
            role="dialog"
            aria-label="选择知识库文档或思维导图分屏展开"
            onKeyDown={handleKeyDown}
          >
            {/* Search Bar */}
            <div className="iks-search-row">
              <svg
                className="iks-search-ico"
                width="12.5"
                height="12.5"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  cx="7.2"
                  cy="7.2"
                  r="4.7"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
                <path
                  d="M10.8 10.8L14 14"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
              <input
                ref={inputRef}
                type="text"
                className="iks-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  kind === 'doc'
                    ? '搜索知识库文档、分区或标签…'
                    : '搜索思维导图、分区或标签…'
                }
                aria-label="搜索知识库文件"
              />
              {query && (
                <button
                  type="button"
                  className="iks-search-clear"
                  aria-label="清空搜索"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </div>

            {/* Kind Switcher (Doc vs Mindmap) + Partition Order / Recent Sort */}
            <div className="iks-controls-row">
              <div
                className="iks-kind-seg"
                role="tablist"
                aria-label="内容类型"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={kind === 'doc'}
                  className={kind === 'doc' ? 'is-active' : ''}
                  onClick={() => handleChooseKind('doc')}
                >
                  <span>文档</span>
                  <em>{docCount}</em>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={kind === 'mindmap'}
                  className={kind === 'mindmap' ? 'is-active' : ''}
                  onClick={() => handleChooseKind('mindmap')}
                >
                  <span>导图</span>
                  <em>{mindmapCount}</em>
                </button>
              </div>

              <div className="iks-controls-right">
                <div
                  className="iks-sort-seg"
                  role="group"
                  aria-label="排序方式"
                >
                  <button
                    type="button"
                    className={sortMode === 'order' ? 'is-active' : ''}
                    title="按分区与文件序号自然排序"
                    onClick={() => handleChooseSort('order')}
                  >
                    分区序
                  </button>
                  <button
                    type="button"
                    className={sortMode === 'recent' ? 'is-active' : ''}
                    title="按最近更新时间排序"
                    onClick={() => handleChooseSort('recent')}
                  >
                    最近
                  </button>
                </div>
                {onRequestRefreshLibrary && (
                  <button
                    type="button"
                    className="iks-icon-btn"
                    title="重新扫描知识库文档与思维导图"
                    aria-label="刷新知识库列表"
                    disabled={loadingLibrary}
                    onClick={onRequestRefreshLibrary}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M13 8a5 5 0 1 1-1.35-3.42M13 3.2v2.6h-2.6"
                        stroke="currentColor"
                        strokeWidth="1.35"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            {/* Partitioned File Tree */}
            <div ref={listRef} className="iks-tree-scroll" role="listbox">
              {loadingLibrary && docTotal === 0 ? (
                <div className="iks-empty">正在索引知识库分区…</div>
              ) : !snapshot || docTotal === 0 ? (
                <div className="iks-empty">
                  <strong>未检测到知识库内容</strong>
                  <span>请先在「知识库」中配置根目录或新建文档与导图</span>
                </div>
              ) : partitions.length === 0 ? (
                <div className="iks-empty">
                  <strong>
                    {isSearching
                      ? `未找到匹配「${query.trim()}」的${kind === 'doc' ? '文档' : '导图'}`
                      : `暂无${kind === 'doc' ? '知识库文档' : '思维导图'}`}
                  </strong>
                  <span>可切换上方「文档 / 导图」标签或修改关键词</span>
                </div>
              ) : (
                partitions.map((root) => renderPartitionNode(root))
              )}
            </div>

            {/* Institutional Footer */}
            <div className="iks-popover-foot">
              <span className="iks-foot-hint">↑↓ 选择 · Enter 分屏展开</span>
              {isSplitOpen && onCloseSplit && (
                <button
                  type="button"
                  className="iks-foot-close"
                  onClick={() => {
                    setOpen(false);
                    onCloseSplit();
                  }}
                >
                  关闭分屏
                </button>
              )}
            </div>
          </div>,
          document.querySelector('.app-shell') ?? document.body,
        )}
    </div>
  );
});
