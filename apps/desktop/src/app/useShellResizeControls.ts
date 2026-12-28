import { useLayoutPreview } from '../performance/scheduler/interaction-scheduler';
import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { useTerminalDockStore } from '../stores/use-terminal-dock-store';
import { useWorkspaceStore } from '../stores/use-workspace-store';

export interface UseShellResizeControlsOptions {
  appShellRef: RefObject<HTMLDivElement | null>;
  readerSplitActive: boolean;
  isKnowledgeSurface: boolean;
  terminalSideWidth: number;
  setIsSplitDragging: (dragging: boolean) => void;
}

export function useShellResizeControls({
  appShellRef,
  readerSplitActive,
  isKnowledgeSurface,
  terminalSideWidth,
  setIsSplitDragging,
}: UseShellResizeControlsOptions) {
  const universalSplitRatio = useWorkspaceStore((s) => s.universalSplitRatio);
  const setUniversalSplitRatio = useWorkspaceStore(
    (s) => s.setUniversalSplitRatio,
  );
  const terminalHeight = useTerminalDockStore((s) => s.terminalHeight);
  const setTerminalHeight = useTerminalDockStore((s) => s.setTerminalHeight);
  const terminalWidth = useTerminalDockStore((s) => s.terminalWidth);
  const setTerminalWidth = useTerminalDockStore((s) => s.setTerminalWidth);

  const universalSplitDragRef = useRef<DOMRect | undefined>(undefined);
  const splitPreview = useLayoutPreview(appShellRef);
  const heightPreview = useLayoutPreview(appShellRef);
  const widthPreview = useLayoutPreview(appShellRef);
  const terminalResizeRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
  } | null>(null);
  const terminalWidthDragRef = useRef<{
    pointerId: number;
    x: number;
    width: number;
  } | null>(null);

  const universalSplitRatioRef = useRef(universalSplitRatio);
  universalSplitRatioRef.current = universalSplitRatio;
  const terminalHeightRef = useRef(terminalHeight);
  terminalHeightRef.current = terminalHeight;
  const terminalWidthRef = useRef(terminalWidth);
  terminalWidthRef.current = terminalWidth;

  useEffect(() => {
    const cancelStaleDrags = () => {
      if (universalSplitDragRef.current) {
        universalSplitDragRef.current = undefined;
        setIsSplitDragging(false);
        const committed = splitPreview.finish()?.value;
        if (committed !== undefined) {
          setUniversalSplitRatio(committed, true);
        }
      }
      if (terminalResizeRef.current) {
        terminalResizeRef.current = null;
        const committed = heightPreview.finish()?.value;
        if (committed !== undefined) {
          setTerminalHeight(committed, true);
        }
      }
      if (terminalWidthDragRef.current) {
        terminalWidthDragRef.current = null;
        const committed = widthPreview.finish()?.value;
        if (committed !== undefined) {
          setTerminalWidth(committed, true);
        }
      }
    };
    window.addEventListener('blur', cancelStaleDrags);
    return () => {
      window.removeEventListener('blur', cancelStaleDrags);
      cancelStaleDrags();
    };
  }, [
    heightPreview,
    setIsSplitDragging,
    setTerminalHeight,
    setTerminalWidth,
    setUniversalSplitRatio,
    splitPreview,
    widthPreview,
  ]);

  const onUniversalSplitPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    universalSplitDragRef.current =
      appShellRef.current?.getBoundingClientRect();
    setIsSplitDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onUniversalSplitPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!universalSplitDragRef.current) return;
    const bounds = universalSplitDragRef.current;
    if (!bounds) return;
    const availableWidth = Math.max(1, bounds.width - 4);
    const nextRatio = Math.min(
      0.8,
      Math.max(0.2, (event.clientX - bounds.left) / availableWidth),
    );
    splitPreview.update({ key: '--universal-split-ratio', value: nextRatio });
  };

  const onUniversalSplitPointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!universalSplitDragRef.current) return;
    universalSplitDragRef.current = undefined;
    setIsSplitDragging(false);
    setUniversalSplitRatio(
      splitPreview.finish()?.value ?? universalSplitRatio,
      true,
    );
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resetUniversalSplitRatio = () => {
    setUniversalSplitRatio(0.5, true);
  };

  const onUniversalSplitKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const key = event.key;
    if (key !== 'Home' && key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    event.preventDefault();
    if (key === 'Home') {
      resetUniversalSplitRatio();
      return;
    }
    const delta = key === 'ArrowRight' ? 0.02 : -0.02;
    setUniversalSplitRatio(universalSplitRatio + delta, true);
  };

  const clampTerminalHeight = (height: number) =>
    Math.round(Math.max(160, Math.min(window.innerHeight * 0.72, height)));

  const onTerminalResizePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    terminalResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: terminalHeight,
    };
  };

  const onTerminalResizePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = terminalResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    heightPreview.update({
      key: '--terminal-height',
      unit: 'px',
      value: clampTerminalHeight(
        drag.startHeight + drag.startY - event.clientY,
      ),
    });
  };

  const onTerminalResizePointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (terminalResizeRef.current?.pointerId !== event.pointerId) return;
    terminalResizeRef.current = null;
    setTerminalHeight(
      heightPreview.finish()?.value ?? clampTerminalHeight(terminalHeight),
      true,
    );
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onTerminalResizeKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const change =
      event.key === 'ArrowUp' ? 24 : event.key === 'ArrowDown' ? -24 : 0;
    if (event.key === 'Home') {
      event.preventDefault();
      setTerminalHeight(280, true);
    } else if (change !== 0) {
      event.preventDefault();
      setTerminalHeight(clampTerminalHeight(terminalHeight + change), true);
    }
  };

  const clampTerminalWidth = (width: number) => {
    const viewportMax = window.innerWidth * 0.62;
    const splitMax = readerSplitActive
      ? Math.min(viewportMax, window.innerWidth - 900)
      : isKnowledgeSurface
        ? Math.min(viewportMax, Math.max(360, window.innerWidth - 680))
        : viewportMax;
    return Math.round(Math.max(320, Math.min(splitMax, width)));
  };

  const onTerminalWidthPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    terminalWidthDragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      width: terminalSideWidth,
    };
  };

  const onTerminalWidthPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = terminalWidthDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    widthPreview.update({
      key: '--terminal-width',
      unit: 'px',
      value: clampTerminalWidth(drag.width + drag.x - event.clientX),
    });
  };

  const onTerminalWidthPointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (terminalWidthDragRef.current?.pointerId !== event.pointerId) return;
    terminalWidthDragRef.current = null;
    setTerminalWidth(widthPreview.finish()?.value ?? terminalWidth, true);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onTerminalWidthKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const delta =
      event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0;
    if (event.key !== 'Home' && !delta) return;
    event.preventDefault();
    const width = clampTerminalWidth(
      event.key === 'Home' ? 440 : terminalWidth + delta,
    );
    setTerminalWidth(width, true);
  };

  return {
    onUniversalSplitPointerDown,
    onUniversalSplitPointerMove,
    onUniversalSplitPointerUp,
    resetUniversalSplitRatio,
    onUniversalSplitKeyDown,
    onTerminalResizePointerDown,
    onTerminalResizePointerMove,
    onTerminalResizePointerUp,
    onTerminalResizeKeyDown,
    onTerminalWidthPointerDown,
    onTerminalWidthPointerMove,
    onTerminalWidthPointerUp,
    onTerminalWidthKeyDown,
  };
}
