import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

export const STAGE_MIN_ZOOM = 0.25;
export const STAGE_MAX_ZOOM = 2.5;

export interface StageSize {
  readonly w: number;
  readonly h: number;
}

export interface PendingScrollTarget {
  readonly left: number;
  readonly top: number;
}

export function clampStageZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(STAGE_MIN_ZOOM, Math.min(STAGE_MAX_ZOOM, zoom));
}

/**
 * Computes next zoom scale and scroll offsets so the world point under
 * `(cursorLocalX, cursorLocalY)` stays anchored under the cursor.
 */
export function computeWheelZoomViewport(args: {
  prevZoom: number;
  deltaY: number;
  ctrlKey: boolean;
  scrollLeft: number;
  scrollTop: number;
  cursorLocalX: number;
  cursorLocalY: number;
}): { zoom: number; scrollLeft: number; scrollTop: number } {
  const {
    prevZoom,
    deltaY,
    ctrlKey,
    scrollLeft,
    scrollTop,
    cursorLocalX,
    cursorLocalY,
  } = args;
  // Normalize large/small wheel deltas gently while remaining crisp for trackpad pinch
  const clampedDelta = Math.max(-240, Math.min(240, deltaY));
  const sensitivity = ctrlKey ? 0.0022 : 0.0018;
  const rawNext = prevZoom * Math.exp(-clampedDelta * sensitivity);
  const nextZoom = Math.round(clampStageZoom(rawNext) * 1000) / 1000;
  if (Math.abs(nextZoom - prevZoom) < 0.001) {
    return { zoom: prevZoom, scrollLeft, scrollTop };
  }
  const worldX = (scrollLeft + cursorLocalX) / prevZoom;
  const worldY = (scrollTop + cursorLocalY) / prevZoom;
  return {
    zoom: nextZoom,
    scrollLeft: Math.max(0, worldX * nextZoom - cursorLocalX),
    scrollTop: Math.max(0, worldY * nextZoom - cursorLocalY),
  };
}

/**
 * Computes a zoom factor (`STAGE_MIN_ZOOM..1`) that fits `content` cleanly inside `viewport`.
 */
export function computeFitStageZoom(
  viewport: StageSize,
  content: StageSize,
  padding = 16,
): number {
  if (viewport.w <= 0 || viewport.h <= 0 || content.w <= 0 || content.h <= 0) {
    return 1;
  }
  const usableW = Math.max(120, viewport.w - padding);
  const usableH = Math.max(120, viewport.h - padding);
  const ratio = Math.min(usableW / content.w, usableH / content.h, 1);
  return Math.round(clampStageZoom(ratio) * 1000) / 1000;
}

const INTERACTIVE_DRAG_IGNORE =
  'button, a, input, select, textarea, .st-zoom-hud, .st-view-menu';

export interface UseStageZoomPanOptions {
  shellRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  initialZoom?: number;
  onZoomChange?: (zoom: number) => void;
  /** Dependency key to re-sync observed content bounds when content structure updates. */
  contentKey?: unknown;
}

export interface StageZoomPanBinding {
  zoom: number;
  zoomRef: RefObject<number>;
  viewportSize: StageSize;
  contentSize: StageSize;
  isPanning: boolean;
  sizerStyle: CSSProperties;
  contentTransformStyle: CSSProperties;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  fitToView: () => void;
  handlePointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  handlePointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  handlePointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function useStageZoomPan({
  shellRef,
  scrollRef,
  contentRef,
  initialZoom = 1,
  onZoomChange,
  contentKey,
}: UseStageZoomPanOptions): StageZoomPanBinding {
  const [zoom, setZoomState] = useState<number>(() =>
    clampStageZoom(initialZoom),
  );
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  const [viewportSize, setViewportSize] = useState<StageSize>({ w: 0, h: 0 });
  const [contentSize, setContentSize] = useState<StageSize>({ w: 0, h: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const pendingScrollRef = useRef<PendingScrollTarget | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseScrollLeft: number;
    baseScrollTop: number;
    active: boolean;
  } | null>(null);

  const applyZoom = useCallback(
    (nextZoom: number, scrollTarget?: PendingScrollTarget | null) => {
      const clamped = clampStageZoom(nextZoom);
      if (scrollTarget) {
        pendingScrollRef.current = scrollTarget;
      }
      zoomRef.current = clamped;
      setZoomState(clamped);
      onZoomChangeRef.current?.(clamped);
    },
    [],
  );

  // Apply cursor-anchored scroll offsets synchronously right after sizer/transform updates
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    const scrollEl = scrollRef.current;
    if (!pending || !scrollEl) return;
    pendingScrollRef.current = null;
    scrollEl.scrollLeft = pending.left;
    scrollEl.scrollTop = pending.top;
  }, [zoom, scrollRef]);

  // Track viewport and unscaled content sizes (zoom transform does not affect content's offset size)
  useLayoutEffect(() => {
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl) return;

    const measure = () => {
      const vw = scrollEl.clientWidth;
      const vh = scrollEl.clientHeight;
      setViewportSize((prev) =>
        prev.w === vw && prev.h === vh ? prev : { w: vw, h: vh },
      );

      const cw = Math.max(contentEl.scrollWidth, contentEl.offsetWidth);
      const ch = Math.max(contentEl.scrollHeight, contentEl.offsetHeight);
      setContentSize((prev) =>
        prev.w === cw && prev.h === ch ? prev : { w: cw, h: ch },
      );
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [scrollRef, contentRef, contentKey]);

  // Ctrl + Wheel (or macOS Cmd + Wheel / trackpad pinch) zooms centered at cursor; plain wheel scrolls normally
  useEffect(() => {
    const shell = shellRef.current;
    const scrollEl = scrollRef.current;
    if (!shell || !scrollEl) return;

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();

      const rect = scrollEl.getBoundingClientRect();
      const cursorLocalX = Math.max(
        0,
        Math.min(rect.width, event.clientX - rect.left),
      );
      const cursorLocalY = Math.max(
        0,
        Math.min(rect.height, event.clientY - rect.top),
      );

      const next = computeWheelZoomViewport({
        prevZoom: zoomRef.current,
        deltaY: event.deltaY,
        ctrlKey: event.ctrlKey,
        scrollLeft: scrollEl.scrollLeft,
        scrollTop: scrollEl.scrollTop,
        cursorLocalX,
        cursorLocalY,
      });

      if (next.zoom !== zoomRef.current) {
        applyZoom(next.zoom, { left: next.scrollLeft, top: next.scrollTop });
      }
    };

    shell.addEventListener('wheel', onWheel, { passive: false });
    return () => shell.removeEventListener('wheel', onWheel);
  }, [shellRef, scrollRef, applyZoom]);

  const zoomAtCenter = useCallback(
    (factor: number) => {
      const scrollEl = scrollRef.current;
      const prevZoom = zoomRef.current;
      const nextZoom =
        Math.round(clampStageZoom(prevZoom * factor) * 100) / 100;
      if (!scrollEl || Math.abs(nextZoom - prevZoom) < 0.005) return;
      const cx = scrollEl.clientWidth * 0.5;
      const cy = scrollEl.clientHeight * 0.5;
      const worldX = (scrollEl.scrollLeft + cx) / prevZoom;
      const worldY = (scrollEl.scrollTop + cy) / prevZoom;
      applyZoom(nextZoom, {
        left: Math.max(0, worldX * nextZoom - cx),
        top: Math.max(0, worldY * nextZoom - cy),
      });
    },
    [scrollRef, applyZoom],
  );

  const zoomIn = useCallback(() => zoomAtCenter(1.18), [zoomAtCenter]);
  const zoomOut = useCallback(() => zoomAtCenter(1 / 1.18), [zoomAtCenter]);

  const resetZoom = useCallback(() => {
    applyZoom(1, { left: 0, top: 0 });
  }, [applyZoom]);

  const fitToView = useCallback(() => {
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl) {
      applyZoom(1, { left: 0, top: 0 });
      return;
    }
    const vw = scrollEl.clientWidth;
    const vh = scrollEl.clientHeight;
    const cw = Math.max(contentEl.scrollWidth, contentEl.offsetWidth);
    const ch = Math.max(contentEl.scrollHeight, contentEl.offsetHeight);
    const nextZoom = computeFitStageZoom({ w: vw, h: vh }, { w: cw, h: ch });
    applyZoom(nextZoom, { left: 0, top: 0 });
  }, [scrollRef, contentRef, applyZoom]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 && event.button !== 1) return;
      if (!event.isPrimary || panRef.current) return;
      const scrollEl = scrollRef.current;
      if (!scrollEl) return;
      if (
        event.button === 0 &&
        event.target instanceof Element &&
        event.target.closest(INTERACTIVE_DRAG_IGNORE)
      ) {
        return;
      }
      if (event.button === 1) {
        event.preventDefault();
      }
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        baseScrollLeft: scrollEl.scrollLeft,
        baseScrollTop: scrollEl.scrollTop,
        active: false,
      };
    },
    [scrollRef],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const pan = panRef.current;
      const scrollEl = scrollRef.current;
      if (!pan || pan.pointerId !== event.pointerId || !scrollEl) return;
      const dx = event.clientX - pan.startX;
      const dy = event.clientY - pan.startY;
      if (!pan.active) {
        if (Math.hypot(dx, dy) < 5) return;
        pan.active = true;
        setIsPanning(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Optional
        }
      }
      scrollEl.scrollLeft = pan.baseScrollLeft - dx;
      scrollEl.scrollTop = pan.baseScrollTop - dy;
    },
    [scrollRef],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const pan = panRef.current;
      if (!pan || pan.pointerId !== event.pointerId) return;
      panRef.current = null;
      if (pan.active) {
        setIsPanning(false);
      }
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore
      }
    },
    [],
  );

  const scaledW =
    contentSize.w > 0 ? Math.ceil(contentSize.w * zoom) : undefined;
  const scaledH =
    contentSize.h > 0 ? Math.ceil(contentSize.h * zoom) : undefined;

  const sizerStyle: CSSProperties =
    scaledW !== undefined && scaledH !== undefined
      ? { width: `${scaledW}px`, height: `${scaledH}px` }
      : { width: '100%', height: '100%' };

  const contentTransformStyle: CSSProperties = {
    transform: zoom === 1 ? 'none' : `scale(${zoom})`,
    transformOrigin: '0 0',
  };

  return {
    zoom,
    zoomRef,
    viewportSize,
    contentSize,
    isPanning,
    sizerStyle,
    contentTransformStyle,
    zoomIn,
    zoomOut,
    resetZoom,
    fitToView,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
  };
}

export interface StageZoomHudProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFitToView: () => void;
}

export function StageZoomHud({
  zoom,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFitToView,
}: StageZoomHudProps) {
  const percent = Math.round(zoom * 100);
  return (
    <div
      className="st-zoom-hud"
      role="toolbar"
      aria-label="视图缩放控制（按住 Ctrl + 滚轮缩放）"
    >
      <span className="st-zoom-hint">Ctrl + 滚轮缩放</span>
      <div className="st-zoom-pill">
        <button
          type="button"
          className="st-zoom-btn"
          title="缩小视图 (Ctrl + 下滚)"
          aria-label="缩小视图"
          onClick={onZoomOut}
          disabled={zoom <= STAGE_MIN_ZOOM + 0.005}
        >
          −
        </button>
        <button
          type="button"
          className="st-zoom-readout"
          title="点击重置为 100% 原比例"
          onClick={onResetZoom}
        >
          {percent}%
        </button>
        <button
          type="button"
          className="st-zoom-btn"
          title="放大视图 (Ctrl + 上滚)"
          aria-label="放大视图"
          onClick={onZoomIn}
          disabled={zoom >= STAGE_MAX_ZOOM - 0.005}
        >
          +
        </button>
        <button
          type="button"
          className="st-zoom-fit-btn"
          title="自动缩放以完整显示当前所有结构"
          onClick={onFitToView}
        >
          适应
        </button>
      </div>
    </div>
  );
}
