import { useEffect, useRef, type RefObject } from 'react';
import { previewSourceBlockRange } from './markdown-preview-source';

export type RelocateDocumentVideo = (
  from: number,
  to: number,
  url: string,
  title: string,
) => void;

const cardSelector = 'button[data-video-line]';

interface Drag {
  pointer: number;
  card: HTMLButtonElement;
  x: number;
  y: number;
  timer: number;
  active: boolean;
}

export function useDocumentVideoDrag(
  rootRef: RefObject<HTMLElement | null>,
  markup: object,
  paginated: boolean,
  relocate: RelocateDocumentVideo | undefined,
): void {
  const relocateRef = useRef(relocate);
  relocateRef.current = relocate;
  const enabled = Boolean(relocate);

  useEffect(() => {
    const root = rootRef.current;
    if (
      !root ||
      !enabled ||
      !root.querySelector(
        `${cardSelector}, .seamind-doc-video-host[data-video-line]`,
      )
    )
      return;
    let drag: Drag | undefined;
    let target:
      { block: Element; edge: 'before' | 'after'; line: number } | undefined;
    let scrollFrame = 0;
    let suppressClick = false;
    let suppressTimer = 0;

    const getContentRoot = (): HTMLElement =>
      root.querySelector<HTMLElement>(':scope > .markdown-rendered-prose') ??
      root;

    const clearTarget = () => {
      target?.block.removeAttribute('data-video-drop');
      target = undefined;
    };

    const findTarget = () => {
      clearTarget();
      if (!drag) return;
      const contentRoot = getContentRoot();
      const hit = root.ownerDocument.elementFromPoint(drag.x, drag.y);
      if (!hit || hit === contentRoot || !contentRoot.contains(hit)) return;
      let block: Element = hit;
      while (block.parentElement && block.parentElement !== contentRoot) {
        block = block.parentElement;
      }
      if (block.contains(drag.card)) return;
      const range = previewSourceBlockRange(block);
      if (!range) return;
      const bounds = block.getBoundingClientRect();
      const before = drag.y < bounds.top + bounds.height / 2;
      target = {
        block,
        edge: before ? 'before' : 'after',
        line: range[before ? 0 : 1],
      };
      target.block.setAttribute('data-video-drop', target.edge);
    };

    const scroll = () => {
      if (!drag?.active || paginated) return;
      const bounds = root.getBoundingClientRect();
      if (drag.x >= bounds.left && drag.x <= bounds.right) {
        const step =
          drag.y > bounds.bottom - 32 && drag.y <= bounds.bottom + 20
            ? 8
            : drag.y < bounds.top + 32 && drag.y >= bounds.top - 20
              ? -8
              : 0;
        if (step) {
          root.scrollTop += step;
          findTarget();
        }
      }
      scrollFrame = window.requestAnimationFrame(scroll);
    };

    const finish = () => {
      if (!drag) return;
      window.clearTimeout(drag.timer);
      window.cancelAnimationFrame(scrollFrame);
      clearTarget();
      drag.card.removeAttribute('data-video-dragging');
      root.classList.remove('is-document-video-dragging');
      if (root.hasPointerCapture(drag.pointer))
        root.releasePointerCapture(drag.pointer);
      drag = undefined;
    };

    const down = (event: PointerEvent) => {
      suppressClick = false;
      if (event.button !== 0 || !event.isPrimary || drag) return;
      const card =
        event.target instanceof Element
          ? event.target.closest<HTMLButtonElement>(cardSelector)
          : null;
      if (!card) return;
      const pending: Drag = {
        pointer: event.pointerId,
        card,
        x: event.clientX,
        y: event.clientY,
        active: false,
        timer: window.setTimeout(() => {
          if (drag !== pending || !card.isConnected) return;
          pending.active = true;
          try {
            root.setPointerCapture(pending.pointer);
          } catch {
            // Optional; window listeners still receive pointer events.
          }
          root.classList.add('is-document-video-dragging');
          card.setAttribute('data-video-dragging', '');
          scroll();
        }, 320),
      };
      drag = pending;
    };

    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 8)
          finish();
        return;
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      findTarget();
    };

    const release = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const { card, active } = drag;
      const drop = target;
      finish();
      if (!active) return;
      suppressClick = true;
      suppressTimer = window.setTimeout(() => {
        suppressClick = false;
      }, 0);
      if (!drop || !card.isConnected || event.type === 'pointercancel') return;
      relocateRef.current?.(
        Number(card.dataset.videoLine),
        drop.line,
        card.dataset.documentVideo ?? '',
        card.dataset.videoTitle ?? '文档视频',
      );
    };

    const click = (event: MouseEvent) => {
      if (!suppressClick || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const contextMenu = (event: MouseEvent) => {
      if (drag?.active) event.preventDefault();
    };

    root.addEventListener('pointerdown', down);
    root.addEventListener('click', click, true);
    root.addEventListener('contextmenu', contextMenu);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', finish);
    return () => {
      finish();
      window.clearTimeout(suppressTimer);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('click', click, true);
      root.removeEventListener('contextmenu', contextMenu);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', finish);
    };
  }, [enabled, markup, paginated, rootRef]);
}
