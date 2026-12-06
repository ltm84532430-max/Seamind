import { useMemo, useRef, useState } from 'react';
import {
  displayLabel,
  normalizeNavHref,
  normalizeTocHref,
  type FoliateTocItem,
} from './reader-state';

export interface FilteredTocNode {
  item: FoliateTocItem;
  key: string;
  label: string;
  children: FilteredTocNode[];
  matched: boolean;
}

export function collectExpandableTocKeys(
  items: readonly FoliateTocItem[],
  parentKey = '',
): string[] {
  const keys: string[] = [];
  items.forEach((item, index) => {
    const key = parentKey ? `${parentKey}.${index}` : String(index);
    const children = item.subitems ?? [];
    if (children.length > 0) {
      keys.push(key);
      keys.push(...collectExpandableTocKeys(children, key));
    }
  });
  return keys;
}

function findPathByPredicate(
  items: readonly FoliateTocItem[],
  predicate: (item: FoliateTocItem) => boolean,
  parentKey = '',
): string[] {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const key = parentKey ? `${parentKey}.${index}` : String(index);
    if (predicate(item)) {
      return [key];
    }
    const children = item.subitems ?? [];
    if (children.length > 0) {
      const childPath = findPathByPredicate(children, predicate, key);
      if (childPath.length > 0) {
        return [key, ...childPath];
      }
    }
  }
  return [];
}

export function findActiveTocPath(
  items: readonly FoliateTocItem[],
  activeId: number | null,
  activeHref: string,
): string[] {
  if (activeId !== null) {
    return findPathByPredicate(items, (item) => item.id === activeId);
  }
  if (!activeHref) return [];
  const exactHref = normalizeNavHref(activeHref);
  const exactMatch = findPathByPredicate(
    items,
    (item) => normalizeNavHref(item.href) === exactHref,
  );
  if (exactMatch.length > 0) return exactMatch;
  const baseHref = normalizeTocHref(activeHref);
  return findPathByPredicate(
    items,
    (item) => normalizeTocHref(item.href) === baseHref,
  );
}

export function filterTocTree(
  items: readonly FoliateTocItem[],
  rawQuery: string,
  parentKey = '',
): FilteredTocNode[] {
  const query = rawQuery.trim().toLocaleLowerCase();
  const result: FilteredTocNode[] = [];
  items.forEach((item, index) => {
    const key = parentKey ? `${parentKey}.${index}` : String(index);
    const label = displayLabel(item.label) || '未命名章节';
    const children = filterTocTree(item.subitems ?? [], query, key);
    const matched = !query || label.toLocaleLowerCase().includes(query);
    if (matched || children.length > 0) {
      result.push({ item, key, label, children, matched });
    }
  });
  return result;
}

export interface EpubTocPanelProps {
  toc: readonly FoliateTocItem[];
  activeId: number | null;
  activeHref: string;
  expanded: ReadonlySet<string>;
  pageLabels: ReadonlyMap<string, string>;
  onNavigate: (href: string) => void;
  onToggle: (key: string) => void;
  onSetExpanded: (next: Set<string>) => void;
}

export function EpubTocPanel({
  toc,
  activeId,
  activeHref,
  expanded,
  pageLabels,
  onNavigate,
  onToggle,
  onSetExpanded,
}: EpubTocPanelProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const [filterQuery, setFilterQuery] = useState('');

  const allExpandableKeys = useMemo(() => collectExpandableTocKeys(toc), [toc]);

  const activePath = useMemo(
    () => findActiveTocPath(toc, activeId, activeHref),
    [toc, activeId, activeHref],
  );

  const activeKey = activePath.length ? activePath[activePath.length - 1] : '';
  const activeAncestorKeys = useMemo(
    () => new Set(activePath.slice(0, -1)),
    [activePath],
  );

  const filteredNodes = useMemo(
    () => filterTocTree(toc, filterQuery),
    [toc, filterQuery],
  );

  const isFiltering = filterQuery.trim().length > 0;
  const allExpanded =
    allExpandableKeys.length > 0 &&
    allExpandableKeys.every((key) => expanded.has(key));

  const locateCurrentChapter = () => {
    if (!activeKey) return;
    if (isFiltering) setFilterQuery('');
    const ancestors = activePath.slice(0, -1);
    if (ancestors.some((key) => !expanded.has(key))) {
      const next = new Set(expanded);
      for (const key of ancestors) next.add(key);
      onSetExpanded(next);
    }
    window.requestAnimationFrame(() => {
      const container = navRef.current ?? document;
      container
        .querySelector<HTMLElement>(`[data-toc-key="${activeKey}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  if (toc.length === 0) {
    return <p className="epub-reader-toc-empty">这本书没有可用目录</p>;
  }

  return (
    <div className="epub-toc-panel">
      <div className="epub-toc-toolbar">
        <label className="epub-toc-filter">
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="7.2" cy="7.2" r="4.6" />
            <path d="m10.8 10.8 2.8 2.8" />
          </svg>
          <input
            type="text"
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            placeholder="筛选章节…"
            aria-label="筛选章节目录"
          />
          {isFiltering && (
            <button
              type="button"
              className="epub-toc-filter-clear"
              aria-label="清除章节筛选"
              onClick={() => setFilterQuery('')}
            >
              ×
            </button>
          )}
        </label>

        <div className="epub-toc-toolbar-actions">
          {activeKey && (
            <button
              type="button"
              className="epub-toc-tool-btn"
              title="定位到当前阅读章节"
              aria-label="定位到当前阅读章节"
              onClick={locateCurrentChapter}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="4.5" />
                <circle
                  cx="8"
                  cy="8"
                  r="1.3"
                  fill="currentColor"
                  stroke="none"
                />
                <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6" />
              </svg>
            </button>
          )}
          {allExpandableKeys.length > 0 && (
            <button
              type="button"
              className="epub-toc-tool-btn"
              title={allExpanded ? '全部收起章节' : '全部展开章节'}
              aria-label={allExpanded ? '全部收起章节' : '全部展开章节'}
              onClick={() =>
                onSetExpanded(
                  allExpanded ? new Set() : new Set(allExpandableKeys),
                )
              }
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {allExpanded ? (
                  <>
                    <path d="m4.5 6 3.5-3 3.5 3" />
                    <path d="m4.5 10 3.5 3 3.5-3" />
                  </>
                ) : (
                  <>
                    <path d="m4.5 4.8 3.5 2.7 3.5-2.7" />
                    <path d="m4.5 9.2 3.5 2.7 3.5-2.7" />
                  </>
                )}
              </svg>
            </button>
          )}
        </div>
      </div>

      {filteredNodes.length > 0 ? (
        <nav className="epub-toc-nav" aria-label="章节目录" ref={navRef}>
          <TocBranchList
            nodes={filteredNodes}
            depth={0}
            activeKey={activeKey}
            activeAncestorKeys={activeAncestorKeys}
            expanded={expanded}
            isFiltering={isFiltering}
            filterQuery={filterQuery.trim()}
            pageLabels={pageLabels}
            onNavigate={onNavigate}
            onToggle={onToggle}
          />
        </nav>
      ) : (
        <p className="epub-reader-toc-empty">没有找到匹配的章节</p>
      )}
    </div>
  );
}

function TocBranchList({
  nodes,
  depth,
  activeKey,
  activeAncestorKeys,
  expanded,
  isFiltering,
  filterQuery,
  pageLabels,
  onNavigate,
  onToggle,
}: {
  nodes: readonly FilteredTocNode[];
  depth: number;
  activeKey: string;
  activeAncestorKeys: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
  isFiltering: boolean;
  filterQuery: string;
  pageLabels: ReadonlyMap<string, string>;
  onNavigate: (href: string) => void;
  onToggle: (key: string) => void;
}) {
  return (
    <ul className="epub-reader-toc-list" data-toc-depth={depth}>
      {nodes.map((node) => {
        const hasChildren = node.children.length > 0;
        const isExpanded = isFiltering || expanded.has(node.key);
        const isCurrent = node.key === activeKey;
        const isAncestorActive = activeAncestorKeys.has(node.key);
        const pageLabel = pageLabels.get(normalizeNavHref(node.item.href));

        return (
          <li
            className={`epub-reader-toc-node${isCurrent ? ' is-current' : ''}${isAncestorActive ? ' is-ancestor-active' : ''}`}
            key={node.key}
            data-toc-key={node.key}
            data-toc-depth={depth}
          >
            <div className="epub-reader-toc-row">
              {hasChildren ? (
                <button
                  type="button"
                  className={`epub-reader-toc-expand${isExpanded ? ' is-expanded' : ''}`}
                  aria-label={`${isExpanded ? '收起' : '展开'}${node.label}`}
                  aria-expanded={isExpanded}
                  onClick={() => onToggle(node.key)}
                >
                  <svg
                    className="epub-toc-chevron"
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M6 3.5 10.5 8 6 12.5" />
                  </svg>
                </button>
              ) : (
                <span
                  className="epub-reader-toc-expand-placeholder"
                  aria-hidden="true"
                />
              )}

              <button
                type="button"
                className="epub-reader-toc-item"
                aria-current={isCurrent ? 'location' : undefined}
                onClick={() => onNavigate(node.item.href)}
                title={node.label}
              >
                <span className="epub-reader-toc-label">
                  {isFiltering && filterQuery
                    ? highlightMatch(node.label, filterQuery)
                    : node.label}
                </span>
                {pageLabel && (
                  <span className="epub-reader-toc-page">{pageLabel}</span>
                )}
              </button>
            </div>

            {hasChildren && isExpanded && (
              <TocBranchList
                nodes={node.children}
                depth={depth + 1}
                activeKey={activeKey}
                activeAncestorKeys={activeAncestorKeys}
                expanded={expanded}
                isFiltering={isFiltering}
                filterQuery={filterQuery}
                pageLabels={pageLabels}
                onNavigate={onNavigate}
                onToggle={onToggle}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function highlightMatch(text: string, query: string) {
  const lowerText = text.toLocaleLowerCase();
  const lowerQuery = query.toLocaleLowerCase();
  const index = lowerText.indexOf(lowerQuery);
  if (index === -1) return text;
  const end = index + query.length;
  return (
    <>
      {text.slice(0, index)}
      <mark className="epub-toc-match">{text.slice(index, end)}</mark>
      {text.slice(end)}
    </>
  );
}
