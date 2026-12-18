import { useEffect, useRef, type RefObject } from 'react';
import { previewSourceBlockRange } from './markdown-preview-source';

export type RelocateDocumentHtml = (
  fromStart: number,
  fromEnd: number,
  toLine: number,
  assetId: string,
) => void;

const hostSelector = '.seamind-doc-html-host[data-seamind-card="html"]';
const handleBarSelector = '.kb-html-embed-bar';
const interactiveControlSelector = 'button, a, input, select, textarea';

interface DragState {
  pointer: number;
  host: HTMLElement;
  x: number;
  y: number;
  timer: number;
  active: boolean;
  ghost: HTMLDivElement | null;
}

/**
 * Drag-to-reorder hook for embedded local HTML cards inside `MarkdownPreview`.
 * Activates on either a 280ms long-press or a >6px pointer drag on the card
 * header bar (excluding interactive buttons), resolves top-level Markdown
 * blocks inside `.markdown-rendered-prose`, and renders drop-line feedback +
 * edge auto-scrolling.
 */
export function useDocumentHtmlDrag(
  rootRef: RefObject<HTMLElement | null>,
  markup: object,
  paginated: boolean,
  relocate: RelocateDocumentHtml | undefined,
): void {
  const relocateRef = useRef(relocate);
  relocateRef.current = relocate;
  const enabled = Boolean(relocate);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled || !root.querySelector(hostSelector)) return;
    let drag: DragState | undefined;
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

    const updateGhost = (state: DragState) => {
      if (!state.ghost) return;
      state.ghost.style.transform = `translate3d(${Math.round(state.x + 14)}px, ${Math.round(state.y + 14)}px, 0)`;
    };

    const createGhost = (state: DragState) => {
      const doc = root.ownerDocument;
      const ghost = doc.createElement('div');
      ghost.className = 'kb-html-drag-ghost';
      const title =
        state.host.dataset.seamindTitle ||
        state.host.dataset.seamindEntryPath ||
        '本地 HTML';
      ghost.textContent = `移动 HTML · ${title}`;
      doc.body.appendChild(ghost);
      state.ghost = ghost;
      updateGhost(state);
    };

    const findTarget = () => {
      clearTarget();
      if (!drag) return;
      const contentRoot = getContentRoot();
      const rootBounds = root.getBoundingClientRect();
      if (
        drag.x < rootBounds.left ||
        drag.x > rootBounds.right ||
        drag.y < rootBounds.top ||
        drag.y > rootBounds.bottom
      ) {
        return;
      }

      const hit = root.ownerDocument.elementFromPoint(drag.x, drag.y);
      if (hit && drag.host.contains(hit)) return;

      let block: Element | null = null;
      if (hit && hit !== contentRoot && contentRoot.contains(hit)) {
        let cursor: Element = hit;
        while (cursor.parentElement && cursor.parentElement !== contentRoot) {
          cursor = cursor.parentElement;
        }
        if (
          cursor.parentElement === contentRoot &&
          !cursor.contains(drag.host) &&
          previewSourceBlockRange(cursor)
        ) {
          block = cursor;
        }
      }

      // Fallback when hovering in vertical gaps/margins between paragraphs
      if (!block) {
        let bestBlock: Element | null = null;
        let bestDist = Infinity;
        for (const child of Array.from(contentRoot.children)) {
          if (child.contains(drag.host)) continue;
          if (!previewSourceBlockRange(child)) continue;
          const rect = child.getBoundingClientRect();
          if (rect.height <= 0) continue;
          const dist =
            drag.y < rect.top
              ? rect.top - drag.y
              : drag.y > rect.bottom
                ? drag.y - rect.bottom
                : 0;
          if (dist < bestDist) {
            bestDist = dist;
            bestBlock = child;
          }
        }
        if (bestBlock && bestDist <= 120) {
          block = bestBlock;
        }
      }

      if (!block) return;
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
          drag.y > bounds.bottom - 36 && drag.y <= bounds.bottom + 24
            ? 10
            : drag.y < bounds.top + 36 && drag.y >= bounds.top - 24
              ? -10
              : 0;
        if (step) {
          root.scrollTop += step;
          findTarget();
        }
      }
      scrollFrame = window.requestAnimationFrame(scroll);
    };

    const activate = (state: DragState) => {
      if (drag !== state || state.active || !state.host.isConnected) return;
      window.clearTimeout(state.timer);
      state.active = true;
      try {
        root.setPointerCapture(state.pointer);
      } catch {
        // Optional; window pointermove/pointerup listeners remain active.
      }
      root.classList.add('is-document-video-dragging');
      state.host.setAttribute('data-html-dragging', '');
      createGhost(state);
      findTarget();
      scroll();
    };

    const finish = () => {
      if (!drag) return;
      window.clearTimeout(drag.timer);
      window.cancelAnimationFrame(scrollFrame);
      clearTarget();
      drag.ghost?.remove();
      drag.ghost = null;
      drag.host.removeAttribute('data-html-dragging');
      root.classList.remove('is-document-video-dragging');
      try {
        if (root.hasPointerCapture(drag.pointer)) {
          root.releasePointerCapture(drag.pointer);
        }
      } catch {
        // Ignore if capture was already released.
      }
      drag = undefined;
    };

    const down = (event: PointerEvent) => {
      suppressClick = false;
      if (event.button !== 0 || !event.isPrimary || drag) return;
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(interactiveControlSelector)) return;
      const bar = event.target.closest<HTMLElement>(handleBarSelector);
      if (!bar) return;
      const host = bar.closest<HTMLElement>(hostSelector);
      if (!host) return;
      const range = previewSourceBlockRange(host);
      if (!range) return;

      event.preventDefault();
      const pending: DragState = {
        pointer: event.pointerId,
        host,
        x: event.clientX,
        y: event.clientY,
        active: false,
        ghost: null,
        timer: window.setTimeout(() => {
          activate(pending);
        }, 280),
      };
      drag = pending;
    };

    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) {
          drag.x = event.clientX;
          drag.y = event.clientY;
          activate(drag);
        }
        return;
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      updateGhost(drag);
      findTarget();
    };

    const release = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const { host, active } = drag;
      const drop = target;
      finish();
      if (!active) return;
      suppressClick = true;
      suppressTimer = window.setTimeout(() => {
        suppressClick = false;
      }, 0);
      if (!drop || !host.isConnected || event.type === 'pointercancel') return;
      const range = previewSourceBlockRange(host);
      if (!range) return;
      relocateRef.current?.(
        range[0],
        range[1],
        drop.line,
        host.dataset.seamindAssetId ?? '',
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
