import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  computeBookPaginationMetrics,
  type BookPaginationMetrics,
  type DocBookPageLayout,
} from './markdown-book-pagination';

const sidebarChange = 'seamind:book-sidebar-layout';
const motionMs = 180;
const easing = 'cubic-bezier(0.2, 0, 0, 1)';

// The grid switches tracks once. Only the sidebar and the paper translate.
export function useBookSidebarMotion(
  host: RefObject<HTMLElement | null>,
  collapsed: boolean,
  dragging: boolean,
) {
  const previous = useRef({ collapsed, dragging });
  useLayoutEffect(() => {
    const toggle = collapsed !== previous.current.collapsed;
    const released = !dragging && previous.current.dragging;
    previous.current = { collapsed, dragging };
    const workspace = host.current;
    if (
      (!toggle && !released) ||
      !workspace?.querySelector('[data-book-active]')
    )
      return;
    const sidebar = workspace.querySelector<HTMLElement>(
      ':scope > :is(.knowledge-sidebar, .knowledge-rail)',
    );
    const duration =
      toggle &&
      typeof sidebar?.animate === 'function' &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ? motionMs
        : 0;
    const animation = duration
      ? sidebar?.animate(
          [{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }],
          { duration, easing },
        )
      : undefined;
    workspace.dispatchEvent(
      new CustomEvent(sidebarChange, { detail: { toggle, duration } }),
    );
    return () => animation?.cancel();
  }, [host, collapsed, dragging]);
}

const initialMetrics: BookPaginationMetrics = computeBookPaginationMetrics({
  stageWidth: 648,
  stageHeight: 540,
  requestedLayout: 'single',
});

export function useBookStage(
  stageRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  requestedLayout: DocBookPageLayout,
) {
  const [layout, setLayout] = useState({
    metrics: initialMetrics,
    revision: 0,
  });
  const committed = useRef(layout);
  const lastSize = useRef({ width: 0, height: 0 });
  const dirty = useRef(false);
  const invalidate = useRef<(() => void) | null>(null);
  const invalidateContent = useCallback(() => {
    dirty.current = true;
    invalidate.current?.();
  }, []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!enabled || !stage) return;
    const workspace = stage.closest('.knowledge-workspace');
    let timer = 0;
    let animation: Animation | undefined;
    let startOffset = 0;
    let settleAt = 0;
    let holdWidth = false;
    let center = 0;

    function commit() {
      if (!stage || workspace?.classList.contains('is-resizing')) return;
      if (animation?.playState === 'running') {
        animation.onfinish = () => schedule(0);
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 100 || rect.height <= 100) {
        // A hidden split pane can reopen at exactly its previous size.
        dirty.current = true;
        return;
      }
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      center = rect.left + rect.width / 2;
      const keep =
        holdWidth ||
        (w === lastSize.current.width && h === lastSize.current.height);
      lastSize.current = { width: w, height: h };
      holdWidth = false;
      const next = computeBookPaginationMetrics({
        stageWidth: w - 72,
        stageHeight: h - 20,
        requestedLayout,
      });
      const { metrics: old, revision } = committed.current;
      const same =
        old.effectiveLayout === next.effectiveLayout &&
        old.viewportHeight === next.viewportHeight &&
        (old.columnWidth === next.columnWidth ||
          (keep && old.columnWidth < next.columnWidth));
      if (same && !dirty.current) return;
      committed.current = {
        metrics: same ? old : next,
        revision: revision + Number(dirty.current),
      };
      dirty.current = false;
      setLayout(committed.current);
    }

    function schedule(delay: number) {
      window.clearTimeout(timer);
      if (workspace?.classList.contains('is-resizing')) return;
      timer = window.setTimeout(
        commit,
        Math.max(delay, settleAt - performance.now()),
      );
    }

    function onSidebar(event: Event) {
      const { toggle, duration } = (
        event as CustomEvent<{ toggle: boolean; duration: number }>
      ).detail;
      holdWidth = toggle;
      settleAt = performance.now() + duration;
      const sheet = stage?.querySelector<HTMLElement>('.kb-book-sheet');
      const progress = animation?.effect?.getComputedTiming().progress ?? 1;
      const from = center + startOffset * (1 - progress);
      if (animation) {
        animation.onfinish = null;
        animation.cancel();
        animation = undefined;
      }
      if (sheet && duration && center) {
        const rect = sheet.getBoundingClientRect();
        center = rect.left + rect.width / 2;
        startOffset = from - center;
        animation = sheet.animate(
          [
            { transform: 'translateX(' + startOffset + 'px)' },
            { transform: 'translateX(0)' },
          ],
          { duration, easing },
        );
      }
      schedule(0);
    }

    commit();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (workspace?.classList.contains('is-resizing')) return;
            const rect = stage.getBoundingClientRect();
            if (
              Math.floor(rect.width) === lastSize.current.width &&
              Math.floor(rect.height) === lastSize.current.height &&
              !holdWidth &&
              !dirty.current
            )
              return;
            schedule(holdWidth ? 0 : 90);
          });
    observer?.observe(stage);
    workspace?.addEventListener(sidebarChange, onSidebar);
    invalidate.current = () => schedule(48);
    return () => {
      observer?.disconnect();
      workspace?.removeEventListener(sidebarChange, onSidebar);
      window.clearTimeout(timer);
      if (animation) {
        animation.onfinish = null;
        animation.cancel();
      }
      invalidate.current = null;
    };
  }, [enabled, requestedLayout, stageRef]);

  return { layout, committed, invalidateContent };
}
