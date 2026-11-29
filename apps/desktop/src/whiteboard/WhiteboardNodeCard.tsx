import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatVideoTimestamp } from './whiteboard-geometry';
import {
  ENTITY_KIND_LABEL_ZH,
  WHITEBOARD_FIELD_TEMPLATES,
  WHITEBOARD_TONE_OPTIONS,
  type WhiteboardColorTone,
  type WhiteboardEntityKind,
  type WhiteboardEntityRef,
  type WhiteboardFieldRow,
  type WhiteboardNode,
  type WhiteboardNodeVisual,
  type WhiteboardSide,
} from './whiteboard-types';
import {
  IconBook,
  IconClose,
  IconDoc,
  IconEdit,
  IconLink,
  IconMindmap,
  IconPaper,
  IconPlus,
  IconTrash,
  IconVideo,
} from './WhiteboardIcons';

export interface WhiteboardLinkSuggestion {
  kind: WhiteboardEntityKind;
  targetRef: string;
  label: string;
  subtitle?: string;
  insertText: string;
  startSeconds?: number;
}

interface WhiteboardNodeCardProps {
  node: WhiteboardNode;
  selected: boolean;
  focusedPulse: boolean;
  autoFocusEdit?: boolean;
  suggestions: readonly WhiteboardLinkSuggestion[];
  onPointerDownNode: (e: React.PointerEvent, node: WhiteboardNode) => void;
  onSelectNode: (nodeId: string, additive: boolean) => void;
  onUpdateNode: (nodeId: string, patch: Partial<WhiteboardNode>) => void;
  onSyncNodeHeight: (nodeId: string, height: number) => void;
  onDeleteNode: (nodeId: string) => void;
  onStartConnect: (
    e: React.PointerEvent,
    nodeId: string,
    side: WhiteboardSide,
  ) => void;
  onEndConnect: (nodeId: string, side: WhiteboardSide) => void;
  onStartResize: (
    e: React.PointerEvent,
    node: WhiteboardNode,
    mode: 'proportional' | 'width',
  ) => void;
  onOpenEntityRef: (ref: WhiteboardEntityRef) => void;
}

const WIKILINK_TOKEN_RE = /\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]/g;

function parseInlineEntityRefs(
  text: string,
  suggestions: readonly WhiteboardLinkSuggestion[],
): WhiteboardEntityRef[] {
  if (!text || !text.includes('[[')) return [];
  const results: WhiteboardEntityRef[] = [];
  const seen = new Set<string>();
  WIKILINK_TOKEN_RE.lastIndex = 0;
  let match = WIKILINK_TOKEN_RE.exec(text);
  while (match) {
    const rawTarget = match[1].trim();
    const alias = match[2]?.trim();
    let ref: WhiteboardEntityRef | null = null;
    if (rawTarget.startsWith('video:')) {
      const rest = rawTarget.slice('video:'.length).trim();
      const [videoId, secStr] = rest.split('#');
      const sec = secStr && /^\d+$/.test(secStr) ? Number(secStr) : 0;
      const found = suggestions.find(
        (s) => s.kind === 'video' && s.targetRef === videoId,
      );
      ref = {
        kind: 'video',
        targetRef: videoId.trim(),
        label: alias || found?.label || `视频 ${videoId.trim()}`,
        startSeconds: sec || found?.startSeconds || 0,
      };
    } else if (rawTarget.startsWith('ebook:')) {
      const bookPath = rawTarget.slice('ebook:'.length).trim();
      const found = suggestions.find(
        (s) => s.kind === 'ebook' && s.targetRef === bookPath,
      );
      ref = {
        kind: 'ebook',
        targetRef: bookPath,
        label: alias || found?.label || bookPath,
      };
    } else if (rawTarget.startsWith('paper:')) {
      const paperId = rawTarget.slice('paper:'.length).trim();
      const found = suggestions.find(
        (s) => s.kind === 'paper' && s.targetRef === paperId,
      );
      ref = {
        kind: 'paper',
        targetRef: paperId,
        label: alias || found?.label || paperId,
      };
    } else {
      const clean = rawTarget.split('#')[0].trim();
      const lower = clean.toLowerCase();
      const found = suggestions.find(
        (s) =>
          (s.kind === 'doc' || s.kind === 'mindmap') &&
          (s.targetRef.toLowerCase() === lower ||
            s.label.toLowerCase() === lower),
      );
      ref = {
        kind: found?.kind ?? 'doc',
        targetRef: found?.targetRef ?? clean,
        label: alias || found?.label || clean,
      };
    }
    if (ref && ref.targetRef) {
      const key = `${ref.kind}:${ref.targetRef}:${ref.startSeconds ?? 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push(ref);
      }
    }
    match = WIKILINK_TOKEN_RE.exec(text);
  }
  return results;
}

function renderEntityIcon(kind: WhiteboardEntityKind) {
  switch (kind) {
    case 'video':
      return <IconVideo size={13} />;
    case 'mindmap':
      return <IconMindmap size={13} />;
    case 'ebook':
      return <IconBook size={13} />;
    case 'paper':
      return <IconPaper size={13} />;
    default:
      return <IconDoc size={13} />;
  }
}

function detectOpenWikilinkQuery(value: string): string | null {
  const idx = value.lastIndexOf('[[');
  if (idx === -1) return null;
  const after = value.slice(idx + 2);
  if (after.includes(']]') || after.includes('\n')) return null;
  return after;
}

function applyWikilinkInsertion(value: string, insertText: string): string {
  const idx = value.lastIndexOf('[[');
  if (idx === -1) return `${value}[[${insertText}]]`;
  return `${value.slice(0, idx)}[[${insertText}]]`;
}

function createFieldRowId(): string {
  return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function WhiteboardNodeCard({
  node,
  selected,
  focusedPulse,
  autoFocusEdit = false,
  suggestions,
  onPointerDownNode,
  onSelectNode,
  onUpdateNode,
  onSyncNodeHeight,
  onDeleteNode,
  onStartConnect,
  onEndConnect,
  onStartResize,
  onOpenEntityRef,
}: WhiteboardNodeCardProps) {
  const [activeWikiTarget, setActiveWikiTarget] = useState<string | null>(null);
  const [wikiMenuIndex, setWikiMenuIndex] = useState(0);
  const [editingRefTitle, setEditingRefTitle] = useState(false);
  const scalerRef = useRef<HTMLDivElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldTitleRef = useRef<HTMLInputElement | null>(null);

  const visual: WhiteboardNodeVisual =
    node.visual ?? (node.type === 'field' ? 'box' : 'branch');
  const scale =
    node.type === 'group' ? 1 : Math.max(0.45, Math.min(3, node.scale ?? 1));
  const borderPad = visual === 'box' ? 3 : 0;
  const logicalWidth = Math.max(88, (node.width - borderPad) / scale);

  // Auto-focus newly created nodes so user can type immediately without extra click
  useLayoutEffect(() => {
    if (!autoFocusEdit) return;
    if (node.type === 'note' && noteInputRef.current) {
      noteInputRef.current.focus();
    } else if (node.type === 'field' && fieldTitleRef.current) {
      fieldTitleRef.current.focus();
    }
  }, [autoFocusEdit, node.type]);

  // Auto-grow single-input mindmap node textarea height smoothly (zero scrollbars)
  const combinedNoteValue =
    node.type === 'note'
      ? node.markdown && node.markdown.trim()
        ? node.title
          ? `${node.title}\n${node.markdown}`
          : node.markdown
        : node.title
      : '';

  useLayoutEffect(() => {
    const el = noteInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(22, el.scrollHeight)}px`;
  }, [combinedNoteValue, logicalWidth]);

  // Keep outer node box tightly hugging scaled content height (zero empty void & zero scrollbars)
  useLayoutEffect(() => {
    if (node.type === 'group') return;
    const el = scalerRef.current;
    if (!el) return;
    const syncHeight = () => {
      const needed = Math.ceil(el.offsetHeight * scale) + borderPad;
      if (Math.abs(needed - node.height) >= 2) {
        onSyncNodeHeight(node.id, needed);
      }
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    node.id,
    node.type,
    node.height,
    node.fields,
    node.title,
    node.markdown,
    visual,
    scale,
    borderPad,
    onSyncNodeHeight,
  ]);

  const activeWikiQuery = useMemo(() => {
    if (!activeWikiTarget) return null;
    if (activeWikiTarget === '__note__') {
      return detectOpenWikilinkQuery(combinedNoteValue);
    }
    const row = node.fields?.find((r) => r.id === activeWikiTarget);
    if (!row) return null;
    return detectOpenWikilinkQuery(row.value);
  }, [activeWikiTarget, combinedNoteValue, node.fields]);

  const filteredSuggestions = useMemo(() => {
    if (activeWikiQuery === null) return [];
    const q = activeWikiQuery.trim().toLowerCase();
    const matched = q
      ? suggestions.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.targetRef.toLowerCase().includes(q) ||
            (item.subtitle?.toLowerCase().includes(q) ?? false),
        )
      : suggestions;
    return matched.slice(0, 8);
  }, [activeWikiQuery, suggestions]);

  const noteInlineRefs = useMemo(
    () =>
      node.type === 'note'
        ? parseInlineEntityRefs(combinedNoteValue, suggestions)
        : [],
    [combinedNoteValue, node.type, suggestions],
  );

  const handleNoteTextChange = (next: string) => {
    // Store directly in title (clear legacy markdown field when edited as unified mindmap node)
    onUpdateNode(node.id, { title: next, markdown: '' });
  };

  const handleFieldChange = (
    rowId: string,
    keyOrValue: 'key' | 'value',
    next: string,
  ) => {
    const rows = node.fields ?? [];
    const updated: WhiteboardFieldRow[] = rows.map((row) =>
      row.id === rowId ? { ...row, [keyOrValue]: next } : row,
    );
    onUpdateNode(node.id, { fields: updated });
  };

  const handleAddFieldRow = () => {
    const rows = node.fields ?? [];
    onUpdateNode(node.id, {
      fields: [...rows, { id: createFieldRowId(), key: '', value: '' }],
    });
  };

  const handleDeleteFieldRow = (rowId: string) => {
    const rows = node.fields ?? [];
    onUpdateNode(node.id, {
      fields: rows.filter((row) => row.id !== rowId),
    });
  };

  const handleApplyTemplate = (templateId: string) => {
    const tpl = WHITEBOARD_FIELD_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    onUpdateNode(node.id, {
      title: node.title.trim() ? node.title : tpl.defaultTitle,
      tone: tpl.tone,
      fields: tpl.fields.map((f) => ({
        id: createFieldRowId(),
        key: f.key,
        value: f.value,
      })),
    });
  };

  const handlePickSuggestion = (
    targetId: string,
    suggestion: WhiteboardLinkSuggestion,
  ) => {
    if (targetId === '__note__') {
      handleNoteTextChange(
        applyWikilinkInsertion(combinedNoteValue, suggestion.insertText),
      );
    } else {
      const target = (node.fields ?? []).find((r) => r.id === targetId);
      if (target) {
        handleFieldChange(
          targetId,
          'value',
          applyWikilinkInsertion(target.value, suggestion.insertText),
        );
      }
    }
    setActiveWikiTarget(null);
    setWikiMenuIndex(0);
  };

  const sides: WhiteboardSide[] = ['top', 'right', 'bottom', 'left'];

  const renderWikiMenu = (targetId: string) => {
    if (
      activeWikiTarget !== targetId ||
      activeWikiQuery === null ||
      filteredSuggestions.length === 0
    ) {
      return null;
    }
    return (
      <div
        className="wb-wikilink-menu"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {filteredSuggestions.map((s, idx) => (
          <button
            key={`${s.kind}-${s.targetRef}`}
            type="button"
            className={`wb-wikilink-item${idx === wikiMenuIndex ? ' is-active' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault();
              handlePickSuggestion(targetId, s);
            }}
          >
            <span className="wb-link-chip-text">{s.label}</span>
            <span className="wb-wikilink-kind">
              {ENTITY_KIND_LABEL_ZH[s.kind]}
            </span>
          </button>
        ))}
      </div>
    );
  };

  const cardInner = (
    <>
      {/* 1. Group Frame: minimal dashed outline + clean corner label */}
      {node.type === 'group' && (
        <div
          className="wb-group-header"
          onPointerDown={(e) => onPointerDownNode(e, node)}
        >
          <input
            type="text"
            className="wb-group-title-input"
            value={node.title}
            aria-label="分组名称"
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => onUpdateNode(node.id, { title: e.target.value })}
          />
        </div>
      )}

      {/* 2. Mindmap Note Node: direct borderless inline text (underline branch / box / solid root) */}
      {node.type === 'note' && (
        <div
          className="wb-mm-note"
          onPointerDown={(e) => onPointerDownNode(e, node)}
        >
          <textarea
            ref={noteInputRef}
            className="wb-mm-note-input"
            rows={1}
            value={combinedNoteValue}
            aria-label="节点内容"
            onPointerDown={(e) => {
              if (selected) e.stopPropagation();
            }}
            onFocus={() => {
              setActiveWikiTarget('__note__');
              setWikiMenuIndex(0);
            }}
            onBlur={() => {
              setActiveWikiTarget((curr) =>
                curr === '__note__' ? null : curr,
              );
            }}
            onChange={(e) => {
              handleNoteTextChange(e.target.value);
              setActiveWikiTarget('__note__');
              setWikiMenuIndex(0);
            }}
            onKeyDown={(e) => {
              if (
                activeWikiTarget === '__note__' &&
                activeWikiQuery !== null &&
                filteredSuggestions.length > 0
              ) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setWikiMenuIndex((i) => (i + 1) % filteredSuggestions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setWikiMenuIndex(
                    (i) =>
                      (i - 1 + filteredSuggestions.length) %
                      filteredSuggestions.length,
                  );
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  const chosen =
                    filteredSuggestions[wikiMenuIndex] ??
                    filteredSuggestions[0];
                  if (chosen) handlePickSuggestion('__note__', chosen);
                  return;
                }
                if (e.key === 'Escape') {
                  setActiveWikiTarget(null);
                }
              }
            }}
          />
          {renderWikiMenu('__note__')}
          {noteInlineRefs.length > 0 && (
            <div
              className="wb-inline-chips"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {noteInlineRefs.map((ref) => {
                const ts = formatVideoTimestamp(ref.startSeconds);
                return (
                  <button
                    key={`${ref.kind}-${ref.targetRef}-${ref.startSeconds ?? 0}`}
                    type="button"
                    className="wb-link-chip"
                    title={`分屏打开 ${ref.label}`}
                    onClick={() => onOpenEntityRef(ref)}
                  >
                    <IconLink size={11} />
                    <span className="wb-link-chip-text">
                      {ref.label}
                      {ts ? ` ${ts}` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 3. Ref Node: sleek Image-1 link leaf ([icon] Title ↗) sitting on colored underline */}
      {node.type === 'ref' && node.entityRef && (
        <div
          className="wb-ref-leaf"
          onPointerDown={(e) => onPointerDownNode(e, node)}
        >
          <span className="wb-ref-leaf-icon">
            {renderEntityIcon(node.entityRef.kind)}
          </span>
          {editingRefTitle ? (
            <input
              type="text"
              className="wb-ref-leaf-input"
              value={node.title}
              autoFocus
              aria-label="编辑链接显示名称"
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => onUpdateNode(node.id, { title: e.target.value })}
              onBlur={() => setEditingRefTitle(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') {
                  setEditingRefTitle(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="wb-ref-leaf-link"
              title={
                node.entityRef.subtitle
                  ? `${node.entityRef.subtitle} · 点击分屏打开`
                  : '点击分屏打开'
              }
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (node.entityRef) onOpenEntityRef(node.entityRef);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditingRefTitle(true);
              }}
            >
              <span className="wb-ref-leaf-text">
                {node.title || node.entityRef.label}
              </span>
              {node.entityRef.kind === 'video' &&
                node.entityRef.startSeconds &&
                node.entityRef.startSeconds > 0 && (
                  <span className="wb-ref-leaf-ts">
                    {formatVideoTimestamp(node.entityRef.startSeconds)}
                  </span>
                )}
              <span className="wb-ref-leaf-ext" aria-hidden="true">
                ↗
              </span>
            </button>
          )}
        </div>
      )}

      {/* 4. Structured Field Box: tight bordered mindmap frame, direct inline Key : Value rows */}
      {node.type === 'field' && (
        <div
          className="wb-field-card"
          onPointerDown={(e) => onPointerDownNode(e, node)}
        >
          <div className="wb-field-head">
            <input
              ref={fieldTitleRef}
              type="text"
              className="wb-field-title-input"
              value={node.title}
              aria-label="卡片标题"
              onPointerDown={(e) => {
                if (selected) e.stopPropagation();
              }}
              onChange={(e) => onUpdateNode(node.id, { title: e.target.value })}
            />
          </div>
          <div
            className="wb-fields-list"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {(node.fields ?? []).map((row, idx) => {
              const rowRefs = parseInlineEntityRefs(row.value, suggestions);
              const isLast = idx === (node.fields?.length ?? 0) - 1;
              return (
                <div key={row.id} className="wb-field-row">
                  <input
                    type="text"
                    className="wb-field-key"
                    value={row.key}
                    aria-label="字段名"
                    onChange={(e) =>
                      handleFieldChange(row.id, 'key', e.target.value)
                    }
                  />
                  <span className="wb-field-sep" aria-hidden="true">
                    :
                  </span>
                  <div className="wb-field-val-wrap">
                    <input
                      type="text"
                      className="wb-field-value"
                      value={row.value}
                      aria-label="字段值"
                      onFocus={() => {
                        setActiveWikiTarget(row.id);
                        setWikiMenuIndex(0);
                      }}
                      onBlur={() => {
                        setActiveWikiTarget((curr) =>
                          curr === row.id ? null : curr,
                        );
                      }}
                      onChange={(e) => {
                        handleFieldChange(row.id, 'value', e.target.value);
                        setActiveWikiTarget(row.id);
                        setWikiMenuIndex(0);
                      }}
                      onKeyDown={(e) => {
                        const menuOpen =
                          activeWikiTarget === row.id &&
                          activeWikiQuery !== null &&
                          filteredSuggestions.length > 0;
                        if (menuOpen) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setWikiMenuIndex(
                              (i) => (i + 1) % filteredSuggestions.length,
                            );
                            return;
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setWikiMenuIndex(
                              (i) =>
                                (i - 1 + filteredSuggestions.length) %
                                filteredSuggestions.length,
                            );
                            return;
                          }
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            const chosen =
                              filteredSuggestions[wikiMenuIndex] ??
                              filteredSuggestions[0];
                            if (chosen) handlePickSuggestion(row.id, chosen);
                            return;
                          }
                          if (e.key === 'Escape') {
                            setActiveWikiTarget(null);
                            return;
                          }
                        }
                        if (e.key === 'Enter' && isLast) {
                          e.preventDefault();
                          handleAddFieldRow();
                        }
                      }}
                    />
                    {renderWikiMenu(row.id)}
                    {rowRefs.length > 0 && (
                      <div className="wb-inline-chips">
                        {rowRefs.map((ref) => {
                          const ts = formatVideoTimestamp(ref.startSeconds);
                          return (
                            <button
                              key={`${ref.kind}-${ref.targetRef}-${ref.startSeconds ?? 0}`}
                              type="button"
                              className="wb-link-chip"
                              title={`分屏打开 ${ref.label}`}
                              onClick={() => onOpenEntityRef(ref)}
                            >
                              <IconLink size={11} />
                              <span className="wb-link-chip-text">
                                {ref.label}
                                {ts ? ` ${ts}` : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="wb-field-row-del"
                    title="移除该字段"
                    onClick={() => handleDeleteFieldRow(row.id)}
                  >
                    <IconClose size={10} />
                  </button>
                </div>
              );
            })}
          </div>
          {selected && (
            <button
              type="button"
              className="wb-add-field-inline"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={handleAddFieldRow}
            >
              <IconPlus size={11} />
              <span>字段</span>
            </button>
          )}
        </div>
      )}
    </>
  );

  return (
    <div
      className={`wb-node type-${node.type} visual-${visual} tone-${node.tone}${selected ? ' is-selected' : ''}${focusedPulse ? ' is-focused-pulse' : ''}`}
      data-node-id={node.id}
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        zIndex: node.type === 'group' ? 1 : 10 + node.zIndex,
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelectNode(node.id, e.shiftKey || e.ctrlKey || e.metaKey);
      }}
    >
      {/* Minimal Floating Quickbar ABOVE selected node */}
      {selected && (
        <div
          className="wb-node-quickbar"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="wb-tone-row" title="分支色">
            {WHITEBOARD_TONE_OPTIONS.map((toneOpt) => (
              <button
                key={toneOpt.id}
                type="button"
                className={`wb-tone-dot${node.tone === toneOpt.id ? ' is-active' : ''}`}
                style={{ backgroundColor: toneOpt.swatch }}
                title={toneOpt.label}
                onClick={() =>
                  onUpdateNode(node.id, {
                    tone: toneOpt.id as WhiteboardColorTone,
                  })
                }
              />
            ))}
          </div>

          {node.type !== 'group' && node.type !== 'field' && (
            <div
              className="wb-visual-switch"
              role="group"
              aria-label="节点外观"
            >
              {(
                [
                  { id: 'branch', label: '枝' },
                  { id: 'box', label: '框' },
                  { id: 'root', label: '根' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`wb-visual-btn${visual === opt.id ? ' is-active' : ''}`}
                  title={
                    opt.id === 'branch'
                      ? '导图下划线分支节点'
                      : opt.id === 'box'
                        ? '描边方框节点'
                        : '中心主题实心框'
                  }
                  onClick={() => onUpdateNode(node.id, { visual: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {node.type === 'ref' && (
            <button
              type="button"
              className="wb-mini-btn"
              title="重命名链接"
              onClick={() => setEditingRefTitle(true)}
            >
              <IconEdit size={11} />
            </button>
          )}

          {node.type === 'field' && (
            <select
              className="wb-template-select"
              value=""
              aria-label="套用字段模板"
              onChange={(e) => {
                if (e.target.value) handleApplyTemplate(e.target.value);
              }}
            >
              <option value="">模板…</option>
              {WHITEBOARD_FIELD_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.label}
                </option>
              ))}
            </select>
          )}

          {node.type !== 'group' && Math.abs(scale - 1) >= 0.03 && (
            <button
              type="button"
              className="wb-scale-pill"
              title="重置 100%"
              onClick={() =>
                onUpdateNode(node.id, {
                  width: Math.round(node.width / scale),
                  height: Math.round(node.height / scale),
                  scale: 1,
                })
              }
            >
              {Math.round(scale * 100)}%
            </button>
          )}

          <button
            type="button"
            className="wb-mini-btn is-danger"
            title="删除"
            onClick={() => onDeleteNode(node.id)}
          >
            <IconTrash size={11} />
          </button>
        </div>
      )}

      {/* Node Body */}
      {node.type === 'group' ? (
        cardInner
      ) : (
        <div
          ref={scalerRef}
          className="wb-node-scaler"
          style={{
            width: logicalWidth,
            transform: scale === 1 ? undefined : `scale(${scale})`,
          }}
        >
          {cardInner}
        </div>
      )}

      {/* 4 Side Connection Anchors */}
      {node.type !== 'group' &&
        sides.map((side) => (
          <button
            key={side}
            type="button"
            className={`wb-anchor-dot wb-anchor-${side}`}
            title="拖拽连线或拉出子节点"
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartConnect(e, node.id, side);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              onEndConnect(node.id, side);
            }}
          />
        ))}

      {/* Right Edge Width Handle */}
      {selected && node.type !== 'group' && (
        <div
          className="wb-resize-handle-e"
          title="左右拖拽调整宽度"
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartResize(e, node, 'width');
          }}
        />
      )}

      {/* Bottom-Right Corner Proportional Scale Handle */}
      {selected && (
        <div
          className="wb-resize-handle"
          title={node.type === 'group' ? '调整分组大小' : '拖拽等比缩放'}
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartResize(e, node, 'proportional');
          }}
        />
      )}
    </div>
  );
}
