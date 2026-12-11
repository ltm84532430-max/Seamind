import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { MapDocument } from '../library/library';
import {
  applySelectionMark,
  linkSelection,
  readMarkdownPreviewSelection,
  type MarkdownMark,
  type MarkdownPreviewSelection,
} from './markdown-selection';
import './markdown-selection.css';

const formatting: readonly {
  mark: MarkdownMark;
  name: string;
  glyph: string;
}[] = [
  { mark: 'highlight', name: '高亮', glyph: '高亮' },
  { mark: 'bold', name: '粗体', glyph: 'B' },
  { mark: 'italic', name: '斜体', glyph: 'I' },
  { mark: 'strike', name: '删除线', glyph: 'S' },
];

interface PositionedSelection {
  selection: MarkdownPreviewSelection;
  rect: DOMRect;
}

export default function MarkdownSelectionTools({
  rootRef,
  source,
  markup,
  paginated,
  documentPath,
  documents = [],
  onChange,
  onAddFootnote,
  onCreateNoteFromSelection,
}: {
  rootRef: RefObject<HTMLElement | null>;
  source: string;
  markup: object;
  paginated: boolean;
  documentPath?: string;
  documents?: readonly MapDocument[];
  onChange(base: string, source: string): void;
  onAddFootnote?: (source: string, offset: number, quote: string) => void;
  onCreateNoteFromSelection?: (
    selection: MarkdownPreviewSelection,
    title: string,
  ) => Promise<string | null>;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const creatingRef = useRef(false);
  const [popup, setPopup] = useState<PositionedSelection | null>(null);
  const [choosingLink, setChoosingLink] = useState(false);
  const [query, setQuery] = useState('');
  const [noteTitle, setNoteTitle] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    let frame = 0;
    setPopup(null);
    setChoosingLink(false);
    setNoteTitle(null);
    setCreateError('');
    const update = () => {
      const selection = doc.getSelection();
      if (!selection?.rangeCount) return false;
      const range = selection.getRangeAt(0);
      const match = readMarkdownPreviewSelection(root, range, source);
      if (!match) return false;
      setPopup({ selection: match, rect: range.getBoundingClientRect() });
      return true;
    };
    const showAfterSelection = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const onContextMenu = (event: MouseEvent) => {
      if (update()) event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey && !menuRef.current?.contains(doc.activeElement))
        showAfterSelection();
    };
    const dismissFromOutside = (event: Event) => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      )
        return;
      setPopup(null);
      setChoosingLink(false);
      setNoteTitle(null);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopup(null);
        setChoosingLink(false);
        setNoteTitle(null);
      }
    };
    root.addEventListener('pointerup', showAfterSelection);
    root.addEventListener('contextmenu', onContextMenu);
    doc.addEventListener('keyup', onKeyUp);
    doc.addEventListener('keydown', onEscape);
    doc.addEventListener('pointerdown', dismissFromOutside, true);
    root.addEventListener('scroll', dismissFromOutside);
    window.addEventListener('resize', dismissFromOutside);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener('pointerup', showAfterSelection);
      root.removeEventListener('contextmenu', onContextMenu);
      doc.removeEventListener('keyup', onKeyUp);
      doc.removeEventListener('keydown', onEscape);
      doc.removeEventListener('pointerdown', dismissFromOutside, true);
      root.removeEventListener('scroll', dismissFromOutside);
      window.removeEventListener('resize', dismissFromOutside);
    };
  }, [rootRef, markup, paginated, source]);

  useEffect(() => {
    if (choosingLink) searchRef.current?.focus();
  }, [choosingLink]);

  if (!popup) return null;
  const { selection, rect } = popup;
  const canCreate = Boolean(
    selection.linkable && selection.anchorBlock && onCreateNoteFromSelection,
  );
  const search = query.trim().toLowerCase();
  const candidates = documents.filter(
    (doc) =>
      doc.kind === 'doc' &&
      doc.relativePath !== documentPath &&
      !/[[\]|#\r\n]/.test(doc.relativePath) &&
      (!search ||
        doc.title.toLowerCase().includes(search) ||
        doc.relativePath.toLowerCase().includes(search)),
  );
  const width = choosingLink ? 312 : 264;
  const above = rect.top >= 110;
  const close = () => {
    setPopup(null);
    setChoosingLink(false);
    setNoteTitle(null);
    setCreateError('');
  };
  const updateSource = (next: string) => {
    if (next !== source) {
      onChange(source, next);
      rootRef.current?.ownerDocument.getSelection()?.removeAllRanges();
    }
    close();
  };
  const requestNewNote = async () => {
    if (!onCreateNoteFromSelection || creatingRef.current || noteTitle === null)
      return;
    creatingRef.current = true;
    setCreating(true);
    setCreateError('');
    try {
      const error = await onCreateNoteFromSelection(selection, noteTitle);
      if (error) setCreateError(error);
      else {
        rootRef.current?.ownerDocument.getSelection()?.removeAllRanges();
        close();
      }
    } catch {
      setCreateError('创建笔记失败，请重试。');
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      className="markdown-selection-tools"
      style={{
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        ...(above
          ? { bottom: window.innerHeight - rect.top + 8 }
          : { top: rect.bottom + 8 }),
      }}
      onPointerDown={(event) => {
        if (!choosingLink) event.preventDefault();
      }}
    >
      {noteTitle !== null ? (
        <form
          className="markdown-selection-link-picker markdown-selection-create-note"
          aria-label="新建关联笔记"
          aria-busy={creating}
          onSubmit={(event) => {
            event.preventDefault();
            void requestNewNote();
          }}
        >
          <label>
            笔记名称
            <input
              aria-label="新笔记名称"
              value={noteTitle}
              onChange={(event) => setNoteTitle(event.target.value)}
              autoFocus
              maxLength={100}
              required
              disabled={creating}
            />
          </label>
          {createError && <p role="alert">{createError}</p>}
          <div>
            <button
              type="button"
              disabled={creating}
              onClick={() => {
                setNoteTitle(null);
                setCreateError('');
              }}
            >
              返回
            </button>
            <button type="submit" disabled={creating || !noteTitle.trim()}>
              {creating ? '正在创建…' : '创建并打开'}
            </button>
          </div>
        </form>
      ) : choosingLink ? (
        <div className="markdown-selection-link-picker" aria-label="链接到文档">
          <input
            ref={searchRef}
            type="search"
            aria-label="搜索链接目标"
            placeholder="搜索文档标题或路径…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && candidates[0]) {
                event.preventDefault();
                updateSource(
                  linkSelection(selection, candidates[0].relativePath),
                );
              }
            }}
          />
          <div
            className="markdown-selection-link-results"
            style={{
              maxHeight: Math.max(
                60,
                Math.min(
                  250,
                  (above ? rect.top : window.innerHeight - rect.bottom) - 57,
                ),
              ),
            }}
          >
            {candidates.slice(0, 12).map((doc) => (
              <button
                type="button"
                key={doc.relativePath}
                onClick={() =>
                  updateSource(linkSelection(selection, doc.relativePath))
                }
              >
                <strong>{doc.title}</strong>
                <small>{doc.relativePath}</small>
              </button>
            ))}
            {candidates.length === 0 && <p>没有匹配的文档</p>}
          </div>
          {canCreate && (
            <button
              className="markdown-selection-create-trigger"
              type="button"
              onClick={() => {
                const name = (query.trim() || selection.text)
                  .replace(/[<>:"/\\|?*#[\]\r\n]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 100);
                setNoteTitle(name);
              }}
            >
              ＋ 新建笔记
            </button>
          )}
        </div>
      ) : (
        <div
          className="markdown-selection-actions"
          role="toolbar"
          aria-label="选区格式与链接"
        >
          {formatting.map(({ mark, name, glyph }) => (
            <button
              key={mark}
              type="button"
              data-mark={mark}
              aria-label={name}
              title={name}
              disabled={!selection.parts.length}
              aria-pressed={
                selection.parts.length > 0 &&
                selection.parts.every((part) => part.active[mark])
              }
              onClick={() => updateSource(applySelectionMark(selection, mark))}
            >
              {glyph}
            </button>
          ))}
          <button
            type="button"
            disabled={
              !selection.linkable || (candidates.length === 0 && !canCreate)
            }
            onClick={() => {
              setQuery('');
              setChoosingLink(true);
            }}
          >
            链接
          </button>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard
                .writeText(selection.text)
                .then(close, () => undefined);
            }}
          >
            复制
          </button>
          {onAddFootnote && (
            <button
              type="button"
              disabled={selection.footnoteOffset === undefined}
              onClick={() => {
                const offset = selection.footnoteOffset;
                if (offset === undefined) return;
                close();
                onAddFootnote(source, offset, selection.text);
                rootRef.current?.ownerDocument
                  .getSelection()
                  ?.removeAllRanges();
              }}
            >
              脚注
            </button>
          )}
        </div>
      )}
    </div>,
    rootRef.current?.closest('.app-shell') ?? document.body,
  );
}
