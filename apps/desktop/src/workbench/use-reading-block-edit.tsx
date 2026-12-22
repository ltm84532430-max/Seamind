import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { ActiveDocument } from './active-document';
import {
  readPreviewBlockAtPoint,
  replaceMarkdownBlock,
} from './markdown-selection';
import { previewSourceBlockSelector } from './markdown-preview-source';

const interactive = [
  'a',
  'button',
  'input',
  'textarea',
  'select',
  'summary',
  '[role="button"]',
  '[contenteditable="true"]',
  'pre',
  'img',
  'svg',
  'audio',
  'video',
  'iframe',
  '.kb-article-code',
  '.katex',
  '.seamind-footnotes',
  '.seamind-inline-graph-host',
  '[data-seamind-card]',
  '[data-document-video]',
].join(',');

interface ReadingEdit {
  path: string;
  session: number;
  base: string;
  element: HTMLElement;
  host: HTMLElement;
  viewport: HTMLElement | null;
  block: NonNullable<ReturnType<typeof readPreviewBlockAtPoint>>;
  x: number;
  y: number;
}

// In a book, overlay the clicked fragment without adding a block to the column
// layout. In scroll mode the editor takes the block's place and grows with it.
function mountEditor(edit: ReadingEdit, input: HTMLTextAreaElement) {
  const { element, host, viewport, block, x, y } = edit;
  host.className = 'kb-reading-block-editor';
  if (viewport) {
    const bounds = viewport.getBoundingClientRect();
    const rect =
      Array.from(element.getClientRects()).find(
        (r) => r.left <= x && x <= r.right && r.top <= y && y <= r.bottom,
      ) ?? element.getBoundingClientRect();
    const width = Math.min(bounds.width, Math.max(200, rect.width));
    const left = Math.max(
      0,
      Math.min(rect.left - bounds.left, bounds.width - width),
    );
    const top = Math.max(0, rect.top - bounds.top);
    host.style.left = (left / bounds.width) * 100 + '%';
    host.style.width = (width / bounds.width) * 100 + '%';
    host.style.setProperty('--block-top', (top / bounds.height) * 100 + '%');
    viewport.append(host);
  } else {
    element.before(host);
    element.classList.add('kb-reading-block-hidden');
  }
  const fit = () => {
    const scrollTop = input.scrollTop;
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 2 + 'px';
    input.scrollTop = scrollTop;
  };
  fit();
  input.focus({ preventScroll: true });
  input.setSelectionRange(block.caret, block.caret);
  input.addEventListener('input', fit);
  return () => {
    input.removeEventListener('input', fit);
    element.classList.remove('kb-reading-block-hidden');
    host.remove();
  };
}

export function useReadingBlockEdit(
  enabled: boolean,
  doc: ActiveDocument,
  onChange: (source: string) => void,
) {
  const [edit, setEdit] = useState<ReadingEdit | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<string | null>(null);
  // A change from another pane or a history restore invalidates the source offsets.
  const active =
    enabled &&
    edit &&
    edit.path === doc.relativePath &&
    edit.session === doc.session &&
    latest.current === doc.source
      ? edit
      : null;

  useLayoutEffect(() => {
    if (!active || !input.current) return;
    return mountEditor(active, input.current);
  }, [active]);

  useLayoutEffect(() => {
    if (edit && (!active || !edit.host.isConnected)) setEdit(null);
    if (!edit) latest.current = null;
  });

  function start(event: MouseEvent<HTMLElement>) {
    const target = event.target;
    if (
      !enabled ||
      active ||
      event.defaultPrevented ||
      event.button !== 0 ||
      !(target instanceof Element) ||
      target.closest(interactive)
    )
      return;
    const root = target.closest<HTMLElement>('.markdown-rendered-preview');
    if (!root || !event.currentTarget.contains(root)) return;
    const viewport = root.closest<HTMLElement>('.kb-book-viewport');
    const prose = viewport
      ? root
      : root.querySelector<HTMLElement>('.markdown-rendered-prose');
    if (!prose || (!prose.contains(target) && target !== root)) return;

    const element =
      target.closest<HTMLElement>('table') ??
      target.closest<HTMLElement>(previewSourceBlockSelector) ??
      prose.querySelector<HTMLElement>(':scope > p:only-child');
    if (
      !element ||
      !prose.contains(element) ||
      !element.matches('p,h1,h2,h3,h4,h5,h6,li,blockquote,table')
    )
      return;
    const { clientX: x, clientY: y } = event;
    const block = readPreviewBlockAtPoint(root, element, doc.source, x, y);
    if (!block) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    latest.current = doc.source;
    setEdit({
      path: doc.relativePath,
      session: doc.session,
      base: doc.source,
      element,
      block,
      viewport,
      x,
      y,
      host: element.ownerDocument.createElement('div'),
    });
  }

  // Update the same document pool as source mode on every input, but keep the
  // preview stable so typing never replaces the focused node or repaginates it.
  const editor =
    active &&
    createPortal(
      <textarea
        ref={input}
        rows={1}
        aria-label="编辑当前 Markdown 段落"
        placeholder="输入 Markdown…"
        spellCheck={false}
        defaultValue={active.block.text}
        onChange={(event) => {
          const next = replaceMarkdownBlock(
            active.base,
            active.block,
            event.currentTarget.value,
          );
          latest.current = next;
          onChange(next);
        }}
        onBlur={() => setEdit(null)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const cancel = event.key === 'Escape';
          if (
            !cancel &&
            !(event.key === 'Enter' && (event.ctrlKey || event.metaKey))
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (cancel && latest.current !== active.base) onChange(active.base);
          setEdit(null);
        }}
      />,
      active.host,
    );

  return {
    start,
    editor,
    active: Boolean(active),
    previewSource: active?.base ?? doc.source,
  };
}
