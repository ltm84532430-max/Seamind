import {
  useRef,
  useEffect,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { CodeTemplate } from './templates';
import type { Topic } from './knowledge';
import { IconGrip } from './icons';
export type Item =
  { template: CodeTemplate } | { topic: Topic } | { id: string };
export type StartDrag = (
  e: ReactPointerEvent,
  item: Item,
  title: string,
) => void;
export function Handle({
  item,
  title,
  start,
}: {
  item: Item;
  title: string;
  start: StartDrag;
}) {
  return (
    <span
      className="es-handle"
      title="拖动到方案、画布或 Agent，模板也可拖入源码"
      onPointerDown={(e) => start(e, item, title)}
    >
      <IconGrip size={13} />
    </span>
  );
}
// WebView file drops can intercept HTML5 drag events. Use pointer coordinates for internal drags.
export function useStudioDrag(
  drop: (item: Item, el: Element, x: number, y: number) => void,
): StartDrag {
  const cleanup = useRef<() => void>(() => {});
  const handler = useRef(drop);
  handler.current = drop;
  useEffect(() => () => cleanup.current(), []);
  return (e, item, title) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanup.current();
    const origin = e.currentTarget;
    origin.setPointerCapture(e.pointerId);
    const ghost = document.createElement('div');
    ghost.className = 'es-ghost';
    ghost.textContent = title;
    let hover: Element | null = null;
    function move(ev: PointerEvent) {
      if (!ghost.isConnected) origin.closest('.ide-body')?.appendChild(ghost);
      ghost.style.left = ev.clientX + 14 + 'px';
      ghost.style.top = ev.clientY + 10 + 'px';
      const el =
        document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest('[data-es-drop],.cm-content') ?? null;
      if (hover !== el) {
        hover?.classList.remove('es-drop-hover');
        hover = el;
        hover?.classList.add('es-drop-hover');
      }
    }
    function cancel() {
      ghost.remove();
      hover?.classList.remove('es-drop-hover');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
    }
    function key(ev: KeyboardEvent) {
      if (ev.key === 'Escape') cancel();
    }
    function end(ev: PointerEvent) {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      cancel();
      if (el) handler.current(item, el, ev.clientX, ev.clientY);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    cleanup.current = cancel;
  };
}
