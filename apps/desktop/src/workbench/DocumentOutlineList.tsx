import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  collectActiveAncestorOutlineLines,
  type MarkdownHeading,
} from './markdown-outline';
import { renderOutlineMath } from './markdown-outline-math';
import './document-outline.css';

export type OutlineFrameworkItem = MarkdownHeading & {
  isHeading: boolean;
  headingIndex: number;
};

export interface DocumentOutlineListHandle {
  /** Updates the highlighted active chapter passively without touching main scroll or parent state. */
  setActiveLine(lineIndex: number): void;
}

interface DocumentOutlineListProps {
  items: readonly OutlineFrameworkItem[];
  path: string;
  initialActiveLine: number;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  isHoveringRef: RefObject<boolean>;
  onSelectItem(item: OutlineFrameworkItem): void;
}

const OUTLINE_AUTOSCROLL_DEBOUNCE_MS = 110;
const outlineModeKey = 'seamind.document-outline.mode';

interface OutlineBranch {
  item: OutlineFrameworkItem;
  children: OutlineBranch[];
}

function groupOutline(items: readonly OutlineFrameworkItem[]): OutlineBranch[] {
  const roots: OutlineBranch[] = [];
  const parents: OutlineBranch[] = [];
  for (const item of items) {
    while (parents.length && parents.at(-1)!.item.depth >= item.depth)
      parents.pop();
    const branch = { item, children: [] };
    (parents.at(-1)?.children ?? roots).push(branch);
    parents.push(branch);
  }
  return roots;
}

function filterOutline(
  branches: OutlineBranch[],
  query: string,
): OutlineBranch[] {
  if (!query) return branches;
  return branches.flatMap(({ item, children }) => {
    const matches = filterOutline(children, query);
    return matches.length || item.text.toLowerCase().includes(query)
      ? [{ item, children: matches }]
      : [];
  });
}

function branchLines(branches: readonly OutlineBranch[]): number[] {
  return branches.flatMap(({ item, children }) =>
    children.length ? [item.lineIndex, ...branchLines(children)] : [],
  );
}

function readOutlineMode(): 'tree' | 'list' {
  try {
    return localStorage.getItem(outlineModeKey) === 'list' ? 'list' : 'tree';
  } catch {
    return 'tree';
  }
}

const DocumentOutlineList = memo(
  forwardRef<DocumentOutlineListHandle, DocumentOutlineListProps>(
    function DocumentOutlineList(
      {
        items,
        path,
        initialActiveLine,
        scrollContainerRef,
        isHoveringRef,
        onSelectItem,
      },
      ref,
    ) {
      const [trackedLine, setTrackedLine] = useState<number>(initialActiveLine);
      const [mode, setMode] = useState(readOutlineMode);
      const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
      const [filterText, setFilterText] = useState('');
      const [searchOpen, setSearchOpen] = useState(false);
      const filterRef = useRef<HTMLInputElement>(null);
      const scrollTimerRef = useRef<number | null>(null);
      const query = filterText.trim().toLowerCase();
      const tree = useMemo(() => groupOutline(items), [items]);
      const titleParts = useMemo(
        () =>
          new Map(
            items.map((item) => [
              item.lineIndex,
              renderOutlineMath(item.inlineSource),
            ]),
          ),
        [items],
      );
      const filteredTree = useMemo(
        () => filterOutline(tree, query),
        [query, tree],
      );
      const filteredItems = query
        ? items.filter((item) => item.text.toLowerCase().includes(query))
        : items;
      const collapsibleLines = useMemo(() => branchLines(tree), [tree]);
      const allCollapsed =
        collapsibleLines.length > 0 &&
        collapsibleLines.every((line) => collapsed.has(line));

      useEffect(() => {
        if (searchOpen) filterRef.current?.focus();
      }, [searchOpen]);

      useEffect(() => {
        setCollapsed(new Set());
        setFilterText('');
      }, [path]);

      const toggleMode = () => {
        const next = mode === 'tree' ? 'list' : 'tree';
        setMode(next);
        try {
          localStorage.setItem(outlineModeKey, next);
        } catch {
          /* best-effort; ignore */
        }
      };

      useImperativeHandle(
        ref,
        () => ({
          setActiveLine(lineIndex: number) {
            setTrackedLine((prev) => (prev === lineIndex ? prev : lineIndex));
          },
        }),
        [],
      );

      const activeLineIndex = useMemo(() => {
        if (items.length === 0) return -1;
        if (
          trackedLine >= 0 &&
          items.some((item) => item.lineIndex === trackedLine)
        ) {
          return trackedLine;
        }
        return items[0].lineIndex;
      }, [items, trackedLine]);

      const activeAncestorLines = useMemo(
        () => collectActiveAncestorOutlineLines(items, activeLineIndex),
        [items, activeLineIndex],
      );

      // Keep the active TOC item inside the outline rail's own viewport without ever
      // calling scrollIntoView() or causing layout/scroll contention while the user scrolls.
      useEffect(() => {
        if (scrollTimerRef.current !== null) {
          window.clearTimeout(scrollTimerRef.current);
          scrollTimerRef.current = null;
        }
        if (activeLineIndex < 0) return;

        scrollTimerRef.current = window.setTimeout(() => {
          scrollTimerRef.current = null;
          if (isHoveringRef.current) return;
          const listEl = scrollContainerRef.current;
          if (!listEl) return;
          const activeEl =
            listEl.querySelector<HTMLElement>(
              `[data-outline-line="${activeLineIndex}"]`,
            ) ??
            Array.from(
              listEl.querySelectorAll<HTMLElement>(
                '[data-outline-line].is-ancestor',
              ),
            ).at(-1);
          if (!activeEl) return;
          const listRect = listEl.getBoundingClientRect();
          const itemRect = activeEl.getBoundingClientRect();
          const pad = 48;
          if (
            itemRect.top < listRect.top + pad ||
            itemRect.bottom > listRect.bottom - pad
          ) {
            const targetTop = Math.max(
              0,
              listEl.scrollTop +
                (itemRect.top - listRect.top) -
                Math.round(listEl.clientHeight * 0.32),
            );
            listEl.scrollTo({ top: targetTop, behavior: 'smooth' });
          }
        }, OUTLINE_AUTOSCROLL_DEBOUNCE_MS);

        return () => {
          if (scrollTimerRef.current !== null) {
            window.clearTimeout(scrollTimerRef.current);
            scrollTimerRef.current = null;
          }
        };
      }, [
        activeLineIndex,
        filterText,
        mode,
        isHoveringRef,
        scrollContainerRef,
        collapsed,
      ]);

      const renderItem = (item: OutlineFrameworkItem) => {
        const isActive = item.lineIndex === activeLineIndex;
        const isAncestor = !isActive && activeAncestorLines.has(item.lineIndex);
        return (
          <button
            type="button"
            key={item.lineIndex}
            data-outline-line={item.lineIndex}
            aria-current={isActive ? 'location' : undefined}
            className={`workbench-outline-item${isActive ? ' is-active' : ''}${isAncestor ? ' is-ancestor' : ''}`}
            title={`${item.text}（第 ${item.lineIndex + 1} 行 · 点击定位）`}
            onClick={() => onSelectItem(item)}
          >
            <span className="workbench-outline-text">
              {titleParts
                .get(item.lineIndex)
                ?.map((part, index) =>
                  'text' in part ? (
                    part.text
                  ) : (
                    <span
                      key={index}
                      className="document-outline-math"
                      dangerouslySetInnerHTML={{ __html: part.mathHtml }}
                    />
                  ),
                ) ?? item.text}
            </span>
          </button>
        );
      };
      const renderTree = (branches: OutlineBranch[]) => (
        <ul className="document-outline-branches">
          {branches.map(({ item, children }) => {
            const open = Boolean(query) || !collapsed.has(item.lineIndex);
            return (
              <li key={item.lineIndex}>
                <div className="document-outline-row">
                  {children.length > 0 ? (
                    <button
                      type="button"
                      className="document-outline-disclosure"
                      aria-label={`${open ? '折叠' : '展开'} ${item.text}`}
                      aria-expanded={open}
                      disabled={Boolean(query)}
                      onClick={() =>
                        setCollapsed((current) => {
                          const next = new Set(current);
                          if (open) next.add(item.lineIndex);
                          else next.delete(item.lineIndex);
                          return next;
                        })
                      }
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M6 4l4 4-4 4" />
                      </svg>
                    </button>
                  ) : (
                    <span className="document-outline-disclosure" />
                  )}
                  {renderItem(item)}
                </div>
                {open && children.length > 0 && renderTree(children)}
              </li>
            );
          })}
        </ul>
      );

      const breadcrumb = path.split(/[/\\]/).filter(Boolean);
      return (
        <>
          <div className="document-outline-toolbar">
            <button
              type="button"
              aria-label="筛选大纲"
              aria-expanded={searchOpen}
              onClick={() => {
                setSearchOpen(!searchOpen);
                if (searchOpen) setFilterText('');
              }}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="8.5" cy="8.5" r="4.5" />
                <path d="m12 12 4 4" />
              </svg>
            </button>
            <button
              type="button"
              aria-pressed={mode === 'list'}
              aria-label="紧凑列表模式"
              title={mode === 'tree' ? '切换到紧凑列表' : '切换到章节树'}
              onClick={toggleMode}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 5h12M4 10h12M4 15h12" />
              </svg>
            </button>
            <button
              type="button"
              aria-label={allCollapsed ? '展开全部章节' : '折叠全部章节'}
              disabled={mode !== 'tree' || !!query || !collapsibleLines.length}
              onClick={() =>
                setCollapsed(
                  allCollapsed ? new Set() : new Set(collapsibleLines),
                )
              }
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path
                  d={
                    allCollapsed ? 'm6 7 4 4 4-4' : 'm6 10 4-4 4 4m-8 4 4-4 4 4'
                  }
                />
              </svg>
            </button>
          </div>
          {searchOpen && (
            <div className="workbench-outline-filter">
              <input
                ref={filterRef}
                type="search"
                value={filterText}
                onChange={(event) => setFilterText(event.target.value)}
                aria-label="筛选文档章节大纲"
                placeholder="筛选章节大纲…"
              />
            </div>
          )}
          <div className="document-outline-breadcrumb" title={path}>
            {breadcrumb.slice(-3).map((segment, index) => (
              <span key={index}>{segment.replace(/\.md$/i, '')}</span>
            ))}
            <strong>大纲</strong>
          </div>
          {filteredItems.length ? (
            mode === 'tree' ? (
              renderTree(filteredTree)
            ) : (
              <div className="document-outline-flat">
                {filteredItems.map(renderItem)}
              </div>
            )
          ) : (
            <p className="workbench-outline-empty">
              {query ? '未找到匹配的章节。' : '暂无章节标题。'}
            </p>
          )}
        </>
      );
    },
  ),
);

export default DocumentOutlineList;
