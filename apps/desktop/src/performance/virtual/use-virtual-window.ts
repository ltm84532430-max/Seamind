import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type CSSProperties,
} from 'react';
import { HeightIndex } from './height-index';
import { latestFrame } from '../scheduler/interaction-scheduler';

export function useVirtualWindow<T extends { id: string | number }>(
  items: readonly T[],
  host: RefObject<HTMLElement | null>,
  estimate: number,
  gap = 0,
  stick?: RefObject<boolean>,
  enabled = true,
) {
  const list = useRef<HTMLElement | null>(null);
  const virtual = enabled && items.length >= 100;
  const heights = useRef(new Map<T['id'], number>());
  const ids = useMemo(
    () => (virtual ? items.map((i) => i.id) : []),
    [virtual, items],
  );
  const index = useMemo(() => {
    const tree = new HeightIndex(ids.length, estimate + gap);
    ids.forEach((id, i) => {
      const h = heights.current.get(id);
      if (h) tree.set(i, h + gap);
    });
    return tree;
  }, [ids, estimate, gap]);
  const [range, setRange] = useState({ start: 0, end: 16, top: 0, bottom: 0 });
  const start = virtual
    ? Math.min(range.start, Math.max(0, items.length - 1))
    : 0;
  const end = virtual
    ? Math.min(items.length, Math.max(start + 1, range.end))
    : items.length;
  useLayoutEffect(() => {
    if (!virtual) {
      heights.current.clear();
      return;
    }
    const root = host.current,
      container = list.current;
    if (!root || !container) return;
    const keys = new Set(ids);
    for (const key of heights.current.keys())
      if (!keys.has(key)) heights.current.delete(key);
    const original = root.style.overflowAnchor;
    root.style.overflowAnchor = 'none';
    const rows = Array.from(container.children);
    const update = () => {
      const h = root.clientHeight;
      if (!h) return;
      const total = index.offset(ids.length);
      const y = stick?.current ? Math.max(0, total - h) : root.scrollTop;
      let first = Math.min(ids.length - 1, index.at(Math.max(0, y - h)));
      let last = Math.min(ids.length, index.at(y + h * 2) + 1);
      // Preserve native focus, IME and text selections across the boundary.
      const selection = window.getSelection();
      const focused = document.activeElement;
      for (let i = 0; i < rows.length; i++) {
        if (
          rows[i].contains(focused) ||
          (selection &&
            !selection.isCollapsed &&
            (rows[i].contains(selection.anchorNode) ||
              rows[i].contains(selection.focusNode)))
        ) {
          first = Math.min(first, start + i);
          last = Math.max(last, start + i + 1);
        }
      }
      const top = index.offset(first),
        bottom = total - index.offset(last);
      setRange((prev) =>
        prev.start === first &&
        prev.end === last &&
        prev.top === top &&
        prev.bottom === bottom
          ? prev
          : { start: first, end: last, top, bottom },
      );
      if (stick?.current) root.scrollTop = root.scrollHeight;
    };
    const schedule = latestFrame<boolean>(update);
    const scroll = () => schedule.update(true);
    const positions = new Map(rows.map((row, i) => [row, start + i]));
    const observer = new ResizeObserver((entries) => {
      const anchor = index.at(root.scrollTop);
      let adjustment = 0;
      for (const entry of entries) {
        const i = positions.get(entry.target);
        const size = entry.borderBoxSize?.[0]?.blockSize;
        if (i === undefined || !size) continue;
        heights.current.set(ids[i], size);
        const delta = index.set(i, size + gap);
        if (i < anchor) adjustment += delta;
      }
      if (adjustment && !stick?.current) root.scrollTop += adjustment;
      scroll();
    });
    observer.observe(root);
    rows.forEach((row) => observer.observe(row));
    root.addEventListener('scroll', scroll, { passive: true });
    root.addEventListener('focusout', scroll);
    update();
    return () => {
      schedule.cancel();
      observer.disconnect();
      root.style.overflowAnchor = original;
      root.removeEventListener('scroll', scroll);
      root.removeEventListener('focusout', scroll);
    };
  }, [virtual, host, index, ids, start, end, gap, stick]);
  const style: CSSProperties | undefined = virtual
    ? { paddingTop: range.top, paddingBottom: range.bottom }
    : undefined;
  const ref = useMemo(
    () => (el: HTMLElement | null) => {
      list.current = el;
    },
    [],
  );
  return { ref, start, style, rows: virtual ? items.slice(start, end) : items };
}
