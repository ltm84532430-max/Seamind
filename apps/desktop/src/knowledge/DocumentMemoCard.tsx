import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { MapDocument } from '../library/library';
import { enhanceKnowledgePreviewHtml } from './knowledge-markdown';
import {
  countMemoChars,
  deleteDocumentMemo,
  saveDocumentMemo,
  useDocumentMemo,
} from './document-memo-store';
import './document-memo.css';

export type MemoCardMode = 'edit' | 'split' | 'preview';

export interface DocumentMemoCardProps {
  open: boolean;
  docPath: string;
  docTitle: string;
  documents?: readonly MapDocument[];
  renderPreview(markdown: string): { html: string; source: string };
  onOpenWikilink?(target: string): void;
  onClose(): void;
}

const EMPTY_DOCS: readonly MapDocument[] = [];

function formatUpdatedTime(ts: number | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${month}-${day} ${hh}:${mm}`;
}

export function DocumentMemoCard({
  open,
  docPath,
  docTitle,
  documents = EMPTY_DOCS,
  renderPreview,
  onOpenWikilink,
  onClose,
}: DocumentMemoCardProps) {
  const storedMemo = useDocumentMemo(docPath);
  const [draft, setDraft] = useState<string>(storedMemo?.content ?? '');
  const [mode, setMode] = useState<MemoCardMode>(() =>
    storedMemo && storedMemo.charCount > 0 ? 'preview' : 'edit',
  );
  const [expanded, setExpanded] = useState(false);
  const [offset, setOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [dragging, setDragging] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastDocPathRef = useRef(docPath);
  const wasOpenRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);

  // Sync draft when switching documents or receiving external updates (e.g. edited from Star Graph)
  useEffect(() => {
    const storedText = storedMemo?.content ?? '';
    if (lastDocPathRef.current !== docPath) {
      lastDocPathRef.current = docPath;
      setDraft(storedText);
      setMode(countMemoChars(storedText) > 0 ? 'preview' : 'edit');
      setOffset({ x: 0, y: 0 });
      return;
    }
    if (
      document.activeElement !== textareaRef.current &&
      storedText !== draft
    ) {
      setDraft(storedText);
    }
  }, [docPath, storedMemo?.content, draft]);

  // Reset sensible mode when re-opening card
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const storedText = storedMemo?.content ?? '';
      setDraft(storedText);
      const nextMode: MemoCardMode =
        countMemoChars(storedText) > 0 ? 'preview' : 'edit';
      setMode(nextMode);
      if (nextMode === 'edit') {
        window.requestAnimationFrame(() => textareaRef.current?.focus());
      }
    }
    wasOpenRef.current = open;
  }, [open, storedMemo?.content]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const charCount = useMemo(() => countMemoChars(draft), [draft]);

  const renderedHtml = useMemo(() => {
    if (!open || mode === 'edit') return '';
    if (charCount <= 0) return '';
    const base = renderPreview(draft);
    return enhanceKnowledgePreviewHtml(base.html, documents);
  }, [open, mode, charCount, renderPreview, draft, documents]);

  const handleDraftChange = useCallback(
    (nextText: string) => {
      setDraft(nextText);
      saveDocumentMemo(docPath, nextText, docTitle);
    },
    [docPath, docTitle],
  );

  const insertSnippet = useCallback(
    (prefix: string, suffix: string, placeholder: string) => {
      const el = textareaRef.current;
      if (!el) {
        handleDraftChange(`${draft}${prefix}${placeholder}${suffix}`);
        return;
      }
      const start = el.selectionStart ?? draft.length;
      const end = el.selectionEnd ?? draft.length;
      const selected = draft.slice(start, end) || placeholder;
      const next =
        draft.slice(0, start) + prefix + selected + suffix + draft.slice(end);
      handleDraftChange(next);
      window.requestAnimationFrame(() => {
        const inp = textareaRef.current;
        if (!inp) return;
        inp.focus();
        inp.setSelectionRange(
          start + prefix.length,
          start + prefix.length + selected.length,
        );
      });
    },
    [draft, handleDraftChange],
  );

  const handlePreviewClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const wikiEl = target?.closest<HTMLElement>('[data-knowledge-link]');
      if (wikiEl && onOpenWikilink) {
        event.preventDefault();
        const linkTarget = wikiEl.getAttribute('data-knowledge-link') ?? '';
        if (linkTarget) onOpenWikilink(linkTarget);
      }
    },
    [onOpenWikilink],
  );

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('button')) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: offset.x,
      baseY: offset.y,
    };
    setDragging(true);
  };

  const handleHeaderPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    setOffset({
      x: Math.max(-window.innerWidth + 180, Math.min(80, drag.baseX + dx)),
      y: Math.max(-40, Math.min(window.innerHeight - 160, drag.baseY + dy)),
    });
  };

  const finishDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
    dragRef.current = null;
    setDragging(false);
  };

  if (!open) return null;

  const isWide = expanded || mode === 'split';

  return (
    <aside
      className={`doc-memo-card${isWide ? ' is-wide' : ''}${dragging ? ' is-dragging' : ''}`}
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      role="dialog"
      aria-label={`文档小记：${docTitle}`}
    >
      <header
        className="doc-memo-head"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        <div className="doc-memo-head-left">
          <span className="doc-memo-pill">小记</span>
          <strong className="doc-memo-doc-title" title={docTitle}>
            {docTitle}
          </strong>
        </div>

        <div className="doc-memo-head-right">
          <div
            className="doc-memo-seg"
            role="tablist"
            aria-label="小记视图模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'edit'}
              className={mode === 'edit' ? 'is-active' : ''}
              onClick={() => {
                setMode('edit');
                window.requestAnimationFrame(() =>
                  textareaRef.current?.focus(),
                );
              }}
            >
              编写
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'split'}
              className={mode === 'split' ? 'is-active' : ''}
              onClick={() => setMode('split')}
            >
              分栏
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'preview'}
              className={mode === 'preview' ? 'is-active' : ''}
              onClick={() => setMode('preview')}
            >
              预览
            </button>
          </div>

          <button
            type="button"
            className="doc-memo-icon-btn"
            title={expanded ? '恢复标准卡片宽度' : '加宽小记卡片'}
            aria-label={expanded ? '恢复标准宽度' : '加宽卡片'}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? '⤡' : '⤢'}
          </button>
          <button
            type="button"
            className="doc-memo-icon-btn"
            title="收起小记卡片 (Esc)"
            aria-label="收起小记卡片"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>

      {(mode === 'edit' || mode === 'split') && (
        <div className="doc-memo-format-bar" aria-label="快捷数学与排版工具">
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="插入行内数学公式"
            onClick={() => insertSnippet('$', '$', 'E = mc^2')}
          >
            $公式$
          </button>
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="插入块级数学公式"
            onClick={() =>
              insertSnippet('\n$$\n', '\n$$\n', '\\int_a^b f(x)\\,dx')
            }
          >
            $$块公式$$
          </button>
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="加粗重点"
            onClick={() => insertSnippet('**', '**', '核心结论')}
          >
            B
          </button>
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="无序要点"
            onClick={() => insertSnippet('\n- ', '', '心得要点')}
          >
            • 列表
          </button>
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="摘录引用"
            onClick={() => insertSnippet('\n> ', '', '关键摘录')}
          >
            “ 引用
          </button>
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="行内代码"
            onClick={() => insertSnippet('`', '`', 'code')}
          >
            {'</>'}
          </button>
          <button
            type="button"
            className="doc-memo-fmt-btn"
            title="双链关联其他知识库文档"
            onClick={() => insertSnippet('[[', ']]', '关联文档')}
          >
            [[双链]]
          </button>
        </div>
      )}

      <div className={`doc-memo-body is-${mode}`}>
        {(mode === 'edit' || mode === 'split') && (
          <textarea
            ref={textareaRef}
            className="doc-memo-textarea"
            value={draft}
            spellCheck={false}
            placeholder={
              '写下读完这篇文档后的心得、质疑、推导或行动计划…\n支持完整 Markdown 与 KaTeX 数学公式（如 $\\nabla f(x)$ 或 $$A x = \\lambda x$$）以及 [[文档双链]]。'
            }
            aria-label="文档小记编写区"
            onChange={(event) => handleDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Tab') {
                event.preventDefault();
                insertSnippet('  ', '', '');
              }
            }}
          />
        )}

        {(mode === 'preview' || mode === 'split') && (
          <div
            className="doc-memo-preview-wrap"
            onDoubleClick={() => {
              if (mode === 'preview') {
                setMode('edit');
                window.requestAnimationFrame(() =>
                  textareaRef.current?.focus(),
                );
              }
            }}
          >
            {charCount > 0 ? (
              <div
                className="doc-memo-preview markdown-rendered-preview"
                onClick={handlePreviewClick}
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            ) : (
              <div className="doc-memo-empty-preview">
                <p>还没有为这篇文档写下阅读小记</p>
                <button
                  type="button"
                  className="doc-memo-start-btn"
                  onClick={() => {
                    setMode('edit');
                    window.requestAnimationFrame(() =>
                      textareaRef.current?.focus(),
                    );
                  }}
                >
                  开始记录心得
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="doc-memo-footer">
        <span className={`doc-memo-stat${charCount > 0 ? ' is-linked' : ''}`}>
          <i className="doc-memo-stat-dot" aria-hidden="true" />
          {charCount > 0
            ? `${charCount} 字 · 已在星图展示${storedMemo?.updatedAt ? ` · ${formatUpdatedTime(storedMemo.updatedAt)}` : ''}`
            : '0 字 · 写入内容后将自动展示在关系星图'}
        </span>

        <div className="doc-memo-footer-actions">
          {charCount > 0 && (
            <button
              type="button"
              className="doc-memo-foot-btn is-danger"
              title="清空小记并从星图移除"
              onClick={() => {
                setDraft('');
                deleteDocumentMemo(docPath);
                setMode('edit');
                window.requestAnimationFrame(() =>
                  textareaRef.current?.focus(),
                );
              }}
            >
              清空
            </button>
          )}
          <button
            type="button"
            className="doc-memo-foot-btn is-primary"
            onClick={onClose}
          >
            收起
          </button>
        </div>
      </footer>
    </aside>
  );
}
