import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { LearningTask } from './types';

export interface ActivePointerDrag {
  task: LearningTask;
  x: number;
  y: number;
  width: number;
  dropZone: string | null;
}

const DRAG_THRESHOLD_PX = 6;
const INTERACTIVE_SELECTOR =
  'input, select, textarea, .t-check, .t-card-ops, .t-card-date-badge, .t-card-time-btn, .t-card-subtask-meta, .t-card-branch, .workspace-menu, .workspace-menu-trigger';

export interface PointerDropContext {
  x: number;
  y: number;
  zoneEl: HTMLElement;
}

function findDropZoneAt(
  x: number,
  y: number,
): { id: string; el: HTMLElement } | null {
  const elements = document.elementsFromPoint(x, y);
  for (const el of elements) {
    const zone = el.closest<HTMLElement>('[data-drop-zone]');
    if (zone?.dataset.dropZone) return { id: zone.dataset.dropZone, el: zone };
  }
  return null;
}

/**
 * Tauri WebView2-safe Pointer Events drag-and-drop hook.
 * Avoids HTML5 draggable/drop interception when Tauri's native file dragDropEnabled is active,
 * preserves normal clicks/double-clicks below a 6px threshold, and eliminates dragleave flicker.
 */
export function useTaskPointerDrag(
  onDrop: (
    task: LearningTask,
    dropZone: string,
    ctx: PointerDropContext,
  ) => void,
) {
  const [activeDrag, setActiveDrag] = useState<ActivePointerDrag | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const pendingRef = useRef<{
    task: LearningTask;
    pointerId: number;
    startX: number;
    startY: number;
    width: number;
    started: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    const onClickCapture = (event: MouseEvent) => {
      if (!suppressNextClickRef.current) return;
      suppressNextClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('click', onClickCapture, true);
    return () => window.removeEventListener('click', onClickCapture, true);
  }, []);

  const cleanupDrag = useCallback(() => {
    pendingRef.current = null;
    setActiveDrag(null);
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
  }, []);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const pending = pendingRef.current;
      if (!pending || event.pointerId !== pending.pointerId) return;

      const dx = event.clientX - pending.startX;
      const dy = event.clientY - pending.startY;
      if (!pending.started) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        pending.started = true;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
      }

      event.preventDefault();
      const found = findDropZoneAt(event.clientX, event.clientY);
      setActiveDrag({
        task: pending.task,
        x: event.clientX,
        y: event.clientY,
        width: pending.width,
        dropZone: found?.id ?? null,
      });
    };

    const onPointerUp = (event: PointerEvent) => {
      const pending = pendingRef.current;
      if (!pending || event.pointerId !== pending.pointerId) return;

      if (pending.started) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 80);
        const found = findDropZoneAt(event.clientX, event.clientY);
        const droppedTask = pending.task;
        cleanupDrag();
        if (found) {
          onDropRef.current(droppedTask, found.id, {
            x: event.clientX,
            y: event.clientY,
            zoneEl: found.el,
          });
        }
      } else {
        cleanupDrag();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && pendingRef.current) {
        event.preventDefault();
        cleanupDrag();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    const cancel = () => {
      if (pendingRef.current) cleanupDrag();
    };
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKeyDown);
      cancel();
    };
  }, [cleanupDrag]);

  const beginCardDrag = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      task: LearningTask,
      disabled = false,
    ) => {
      if (disabled || event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(INTERACTIVE_SELECTOR)) return;

      const rect = event.currentTarget.getBoundingClientRect();
      pendingRef.current = {
        task,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        width: Math.min(280, Math.max(180, rect.width)),
        started: false,
      };
    },
    [],
  );

  const dragGhost = activeDrag ? (
    <div
      className="t-drag-ghost"
      aria-hidden="true"
      style={{
        left: activeDrag.x + 12,
        top: activeDrag.y - 18,
        width: activeDrag.width,
      }}
    >
      <span className="t-drag-ghost-title">{activeDrag.task.title}</span>
    </div>
  ) : null;

  return {
    activeDrag,
    draggingTaskId: activeDrag?.task.id ?? null,
    activeDropZone: activeDrag?.dropZone ?? null,
    beginCardDrag,
    dragGhost,
  };
}
