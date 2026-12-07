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
  filteredItems: readonly OutlineFrameworkItem[];
  filterText: string;
  initialActiveLine: number;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  isHoveringRef: RefObject<boolean>;
  onSelectItem(item: OutlineFrameworkItem): void;
}

const OUTLINE_AUTOSCROLL_DEBOUNCE_MS = 110;

const DocumentOutlineList = memo(
  forwardRef<DocumentOutlineListHandle, DocumentOutlineListProps>(
    function DocumentOutlineList(
      {
        items,
        filteredItems,
        filterText,
        initialActiveLine,
        scrollContainerRef,
        isHoveringRef,
        onSelectItem,
      },
      ref,
    ) {
      const [trackedLine, setTrackedLine] = useState<number>(initialActiveLine);
      const scrollTimerRef = useRef<number | null>(null);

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
          const activeEl = listEl.querySelector<HTMLElement>(
            `[data-outline-line="${activeLineIndex}"]`,
          );
          if (!activeEl) return;
          const listRect = listEl.getBoundingClientRect();
          const itemRect = activeEl.getBoundingClientRect();
          const pad = 28;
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
      }, [activeLineIndex, filterText, isHoveringRef, scrollContainerRef]);

      if (filteredItems.length === 0) {
        return (
          <p className="workbench-outline-empty">
            {filterText.trim()
              ? '未找到匹配的章节大纲项。'
              : '使用 # 编写各级标题或列表项后，文档框架会自动生成在此处。'}
          </p>
        );
      }

      return (
        <>
          {filteredItems.map((item, index) => {
            const isActive = item.lineIndex === activeLineIndex;
            const isAncestor =
              !isActive && activeAncestorLines.has(item.lineIndex);
            return (
              <button
                type="button"
                key={`${item.lineIndex}-${index}`}
                data-outline-line={item.lineIndex}
                aria-current={isActive ? 'location' : undefined}
                className={`workbench-outline-item${isActive ? ' is-active' : ''}${isAncestor ? ' is-ancestor' : ''}`}
                style={{
                  paddingLeft: `${8 + Math.max(0, item.depth - 1) * 11}px`,
                }}
                title={`${item.text}（第 ${item.lineIndex + 1} 行 · 点击定位）`}
                onClick={() => onSelectItem(item)}
              >
                <span
                  className={`workbench-outline-level-tag is-depth-${item.depth}`}
                >
                  {item.isHeading ? `H${item.depth}` : '•'}
                </span>
                <span className="workbench-outline-text">{item.text}</span>
                <span className="workbench-outline-line">
                  L{item.lineIndex + 1}
                </span>
              </button>
            );
          })}
        </>
      );
    },
  ),
);

export default DocumentOutlineList;
