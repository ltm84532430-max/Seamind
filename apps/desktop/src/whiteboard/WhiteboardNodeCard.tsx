import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  formatVideoTimestamp,
  normalizeWebEmbedUrl,
  webEmbedHostLabel,
} from './whiteboard-geometry';
import {
  isTauriDesktopRuntime,
  resolveExternalImageUrl,
} from '../browser/browser-api';
import { resolveNodeSizing } from './whiteboard-node-sizing';
import {
  ENTITY_KIND_LABEL_ZH,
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
  IconExpand,
  IconGlobe,
  IconLink,
  IconMindmap,
  IconPaper,
  IconRefresh,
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
  editRequest?: { id: number; target: 'title' | 'new-field' | 'memo-title' };
  onFinishEdit: () => void;
  childCount: number;
  onToggleCollapse: (nodeId: string) => void;
  onBeginEdit: () => void;
  suggestions: readonly WhiteboardLinkSuggestion[];
  onPointerDownNode: (e: React.PointerEvent, node: WhiteboardNode) => void;
  onSelectNode: (nodeId: string, additive: boolean) => void;
  onCreateChild?: (nodeId: string) => void;
  onCreateSibling?: (nodeId: string) => void;
  onDrillDown?: (nodeId: string) => void;
  onUpdateNode: (
    nodeId: string,
    patch: Partial<WhiteboardNode>,
    recordHistory?: boolean,
  ) => void;
  onSyncNodeSize: (nodeId: string, width: number, height: number) => void;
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
  webFullscreen?: boolean;
  onExpandWebNode?: (nodeId: string) => void;
  onOpenExternalUrl?: (url: string) => void;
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

function PixelTextarea({
  className,
  measureText,
  inputRef,
  value,
  placeholder,
  ...rest
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows'> & {
  className: string;
  measureText: string;
  inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  return (
    <div className="wb-pixel-sizer">
      <div className={`${className} wb-sizer-text`} aria-hidden="true">
        {measureText || '\u00a0'}
      </div>
      <textarea
        {...rest}
        ref={inputRef}
        className={className}
        rows={1}
        value={value}
        placeholder={placeholder}
      />
    </div>
  );
}

function videoCoverCandidates(ref: WhiteboardEntityRef): string[] {
  const urls: string[] = [];
  if (ref.thumbnailUrl?.trim()) urls.push(ref.thumbnailUrl.trim());
  const id = ref.targetRef.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    const hq = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const mq = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    if (!urls.includes(hq)) urls.push(hq);
    if (!urls.includes(mq)) urls.push(mq);
  }
  return urls;
}

function VideoRefCover({
  entityRef,
  title,
  onOpen,
}: {
  entityRef: WhiteboardEntityRef;
  title: string;
  onOpen: () => void;
}) {
  const candidates = useMemo(
    () => videoCoverCandidates(entityRef),
    [entityRef.targetRef, entityRef.thumbnailUrl],
  );
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [proxiedSrc, setProxiedSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setCandidateIdx(0);
    setProxiedSrc(null);
    setFailed(false);
  }, [candidates]);

  const currentUrl = candidates[candidateIdx] ?? '';
  const displaySrc = proxiedSrc ?? currentUrl;

  const handleError = () => {
    if (!proxiedSrc && currentUrl && isTauriDesktopRuntime()) {
      void resolveExternalImageUrl(currentUrl)
        .then((dataUrl) => {
          if (dataUrl) {
            setProxiedSrc(dataUrl);
          } else if (candidateIdx + 1 < candidates.length) {
            setCandidateIdx((idx) => idx + 1);
          } else {
            setFailed(true);
          }
        })
        .catch(() => {
          if (candidateIdx + 1 < candidates.length) {
            setCandidateIdx((idx) => idx + 1);
          } else {
            setFailed(true);
          }
        });
      return;
    }
    if (candidateIdx + 1 < candidates.length) {
      setProxiedSrc(null);
      setCandidateIdx((idx) => idx + 1);
    } else {
      setFailed(true);
    }
  };

  const ts =
    entityRef.startSeconds && entityRef.startSeconds > 0
      ? formatVideoTimestamp(entityRef.startSeconds)
      : '';

  return (
    <div className="wb-ref-video-cover">
      {displaySrc && !failed ? (
        <img
          src={displaySrc}
          alt={title}
          loading="lazy"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={handleError}
        />
      ) : (
        <div className="wb-ref-video-cover-fallback" aria-hidden="true">
          <IconVideo size={22} />
        </div>
      )}
      <button
        type="button"
        className="wb-ref-video-play"
        title="在播放器中打开视频"
        aria-label={`播放 ${title}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M5 3.2L13 8L5 12.8Z" fill="currentColor" />
        </svg>
      </button>
      {ts && <span className="wb-ref-video-ts">{ts}</span>}
    </div>
  );
}

export const WhiteboardNodeCard = memo(function WhiteboardNodeCard({
  node,
  selected,
  focusedPulse,
  autoFocusEdit = false,
  editRequest,
  onFinishEdit,
  childCount,
  onToggleCollapse,
  onBeginEdit,
  suggestions,
  onPointerDownNode,
  onSelectNode,
  onCreateChild,
  onCreateSibling,
  onDrillDown,
  onUpdateNode,
  onSyncNodeSize,
  onStartConnect,
  onEndConnect,
  onStartResize,
  onOpenEntityRef,
  webFullscreen = false,
  onExpandWebNode,
  onOpenExternalUrl,
}: WhiteboardNodeCardProps) {
  const [activeWikiTarget, setActiveWikiTarget] = useState<string | null>(null);
  const [wikiMenuIndex, setWikiMenuIndex] = useState(0);
  const [editingRefTitle, setEditingRefTitle] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [editingMemo, setEditingMemo] = useState(false);
  const [showMemoTitle, setShowMemoTitle] = useState(false);
  const [showEmptyFields, setShowEmptyFields] = useState(false);
  const [webUrlDraft, setWebUrlDraft] = useState(node.url ?? '');
  const [webUrlError, setWebUrlError] = useState<string | null>(null);
  const [webReloadNonce, setWebReloadNonce] = useState(0);
  const scalerRef = useRef<HTMLDivElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const memoTitleRef = useRef<HTMLTextAreaElement | null>(null);
  const memoBodyRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldTitleRef = useRef<HTMLTextAreaElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const refTitleRef = useRef<HTMLInputElement | null>(null);
  const groupTitleRef = useRef<HTMLInputElement | null>(null);
  const webUrlInputRef = useRef<HTMLInputElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWebUrlDraft(node.url ?? '');
    setWebUrlError(null);
  }, [node.url]);

  const visual: WhiteboardNodeVisual =
    node.visual ??
    (node.type === 'field' || node.type === 'memo' || node.type === 'web'
      ? 'box'
      : 'branch');
  const scale =
    node.type === 'group' || node.type === 'web'
      ? 1
      : Math.max(0.45, Math.min(3, node.scale ?? 1));
  const framed = visual === 'box' || visual === 'branch';
  const logicalWidth = Math.max(18, (node.width - (framed ? 2 : 0)) / scale);
  const hasMemoTitle =
    node.type === 'memo' && (Boolean(node.title) || showMemoTitle);
  const visibleFields = (node.fields ?? []).filter(
    (row) => showEmptyFields || row.key || row.value,
  );

  // Auto-focus newly created nodes so user can type immediately without extra click
  useLayoutEffect(() => {
    if (!autoFocusEdit) return;
    if (node.type === 'note' && noteInputRef.current) {
      setEditingNote(true);
      noteInputRef.current.focus();
    } else if (node.type === 'memo' && memoBodyRef.current) {
      setEditingMemo(true);
      memoBodyRef.current.focus();
    } else if (node.type === 'field' && fieldTitleRef.current) {
      fieldTitleRef.current.focus();
    } else if (node.type === 'web' && webUrlInputRef.current) {
      webUrlInputRef.current.focus();
      webUrlInputRef.current.select();
    }
  }, [autoFocusEdit, node.type]);

  useLayoutEffect(() => {
    if (!selected) {
      setEditingNote(false);
      setEditingMemo(false);
      if (!node.title.trim()) setShowMemoTitle(false);
    }
  }, [selected, node.title]);

  useLayoutEffect(() => {
    if (!editRequest) return;
    if (editRequest.target === 'new-field') setShowEmptyFields(true);
    if (editRequest.target === 'memo-title') setShowMemoTitle(true);
    if (node.type === 'ref') setEditingRefTitle(true);
    if (node.type === 'note') setEditingNote(true);
    if (node.type === 'memo') setEditingMemo(true);
    const frame = window.requestAnimationFrame(() => {
      const target =
        editRequest.target === 'new-field'
          ? scalerRef.current?.querySelector<HTMLTextAreaElement>(
              '.wb-field-row:last-child .wb-field-key',
            )
          : editRequest.target === 'memo-title'
            ? memoTitleRef.current
            : node.type === 'note'
              ? noteInputRef.current
              : node.type === 'memo'
                ? memoBodyRef.current
                : node.type === 'field'
                  ? fieldTitleRef.current
                  : node.type === 'ref'
                    ? refTitleRef.current
                    : node.type === 'web'
                      ? webUrlInputRef.current
                      : groupTitleRef.current;
      target?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editRequest, node.type]);

  // Auto-grow single-input mindmap node textarea height smoothly (zero scrollbars)
  const combinedNoteValue =
    node.type === 'note'
      ? node.markdown && node.markdown.trim()
        ? node.title
          ? `${node.title}\n${node.markdown}`
          : node.markdown
        : node.title
      : '';

  // Measure untransformed DOM text, then size the editor before measuring its wrapped height.
  // This shrinks as well as grows and uses the actual CJK/font metrics, not character counts.
  useLayoutEffect(() => {
    if (node.type === 'group' || node.type === 'web') return;
    const el = scalerRef.current;
    if (!el) return;
    const syncSize = () => {
      const measure = measureRef.current;
      if (!measure) return;
      const widths = (selector: string) =>
        [...measure.querySelectorAll<HTMLElement>(selector)].map(
          (item) => item.offsetWidth,
        );
      const layout = resolveNodeSizing(node, {
        title:
          measure.querySelector<HTMLElement>('[data-measure-title]')
            ?.offsetWidth ?? 0,
        keys: widths('[data-measure-key]'),
        values: widths('[data-measure-value]'),
        body:
          measure.querySelector<HTMLElement>('[data-measure-memo]')
            ?.offsetWidth ?? 0,
        refExtra:
          53 +
          (node.entityRef?.kind === 'video' &&
          (node.entityRef.startSeconds ?? 0) > 0
            ? (measure.querySelector<HTMLElement>('[data-measure-ref-time]')
                ?.offsetWidth ?? 0) + 12
            : 0),
      });
      el.style.width = `${layout.logicalWidth}px`;
      el.style.setProperty('--wb-field-key-width', `${layout.keyWidth}px`);
      rootRef.current?.setAttribute(
        'data-min-width',
        String(layout.minimumWidth),
      );
      const height = Math.ceil(el.offsetHeight * scale) + layout.borderY;
      onSyncNodeSize(node.id, layout.width, height);
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    const onFontsLoaded = () => syncSize();
    document.fonts?.addEventListener('loadingdone', onFontsLoaded);
    return () => {
      ro.disconnect();
      document.fonts?.removeEventListener('loadingdone', onFontsLoaded);
    };
  }, [
    node.id,
    node.type,
    node.height,
    node.width,
    node.autoSize,
    node.fields,
    node.title,
    node.markdown,
    visual,
    scale,
    logicalWidth,
    combinedNoteValue,
    hasMemoTitle,
    showEmptyFields,
    onSyncNodeSize,
  ]);

  const activeWikiQuery = useMemo(() => {
    if (!activeWikiTarget) return null;
    if (activeWikiTarget === '__note__') {
      return detectOpenWikilinkQuery(combinedNoteValue);
    }
    if (activeWikiTarget === '__memo_title__') {
      return detectOpenWikilinkQuery(node.title);
    }
    if (activeWikiTarget === '__memo_body__') {
      return detectOpenWikilinkQuery(node.markdown ?? '');
    }
    const row = node.fields?.find((r) => r.id === activeWikiTarget);
    if (!row) return null;
    return detectOpenWikilinkQuery(row.value);
  }, [
    activeWikiTarget,
    combinedNoteValue,
    node.fields,
    node.markdown,
    node.title,
  ]);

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

  const memoInlineRefs = useMemo(
    () =>
      node.type === 'memo'
        ? parseInlineEntityRefs(
            `${node.title}\n${node.markdown ?? ''}`,
            suggestions,
          )
        : [],
    [node.markdown, node.title, node.type, suggestions],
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
    setShowEmptyFields(true);
    const rows = node.fields ?? [];
    onUpdateNode(
      node.id,
      { fields: [...rows, { id: createFieldRowId(), key: '', value: '' }] },
      true,
    );
    window.requestAnimationFrame(() =>
      scalerRef.current
        ?.querySelector<HTMLTextAreaElement>(
          '.wb-field-row:last-child .wb-field-key',
        )
        ?.focus(),
    );
  };

  const handleDeleteFieldRow = (rowId: string) => {
    const rows = node.fields ?? [];
    onUpdateNode(
      node.id,
      { fields: rows.filter((row) => row.id !== rowId) },
      true,
    );
  };

  const handlePickSuggestion = (
    targetId: string,
    suggestion: WhiteboardLinkSuggestion,
  ) => {
    if (targetId === '__note__') {
      handleNoteTextChange(
        applyWikilinkInsertion(combinedNoteValue, suggestion.insertText),
      );
    } else if (targetId === '__memo_title__') {
      onUpdateNode(node.id, {
        title: applyWikilinkInsertion(node.title, suggestion.insertText),
      });
    } else if (targetId === '__memo_body__') {
      onUpdateNode(node.id, {
        markdown: applyWikilinkInsertion(
          node.markdown ?? '',
          suggestion.insertText,
        ),
      });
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

  const handleCommitWebUrl = (e?: React.FormEvent) => {
    e?.preventDefault();
    const normalized = normalizeWebEmbedUrl(webUrlDraft);
    if (!normalized) {
      setWebUrlError('请输入有效的 http(s) 网址');
      return;
    }
    setWebUrlError(null);
    setWebUrlDraft(normalized);
    const hostLabel = webEmbedHostLabel(normalized);
    onUpdateNode(
      node.id,
      {
        url: normalized,
        title:
          !node.title.trim() ||
          node.title === '嵌入网页' ||
          node.title === (node.url ? webEmbedHostLabel(node.url) : '')
            ? hostLabel
            : node.title,
      },
      true,
    );
    webUrlInputRef.current?.blur();
    onFinishEdit();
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
            ref={groupTitleRef}
            type="text"
            className="wb-group-title-input"
            value={node.title}
            aria-label="分组名称"
            onFocus={onBeginEdit}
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
          <PixelTextarea
            inputRef={noteInputRef}
            className="wb-mm-note-input"
            value={combinedNoteValue}
            measureText={combinedNoteValue || '主题'}
            placeholder="主题"
            readOnly={!editingNote}
            tabIndex={editingNote ? 0 : -1}
            aria-label="节点内容"
            onPointerDown={(e) => {
              if (selected) e.stopPropagation();
            }}
            onFocus={() => {
              onBeginEdit();
              setEditingNote(true);
              setActiveWikiTarget('__note__');
              setWikiMenuIndex(0);
            }}
            onBlur={() => {
              setEditingNote(false);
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
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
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
                  e.preventDefault();
                  setActiveWikiTarget(null);
                  return;
                }
              }
              if (e.key === 'Tab' && !e.shiftKey && onCreateChild) {
                e.preventDefault();
                e.stopPropagation();
                onCreateChild(node.id);
              } else if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                onCreateSibling
              ) {
                e.preventDefault();
                e.stopPropagation();
                onCreateSibling(node.id);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.currentTarget.blur();
                onFinishEdit();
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

      {/* 3. Ref Node: video cover card for video refs, sleek link leaf for other refs */}
      {node.type === 'ref' &&
        node.entityRef &&
        node.entityRef.kind === 'video' && (
          <div
            className="wb-ref-video-card"
            onPointerDown={(e) => onPointerDownNode(e, node)}
          >
            <VideoRefCover
              entityRef={node.entityRef}
              title={node.title || node.entityRef.label}
              onOpen={() => {
                if (node.entityRef) onOpenEntityRef(node.entityRef);
              }}
            />
            <div className="wb-ref-video-footer">
              <span className="wb-ref-leaf-icon">
                {renderEntityIcon(node.entityRef.kind)}
              </span>
              {editingRefTitle ? (
                <input
                  ref={refTitleRef}
                  type="text"
                  className="wb-ref-leaf-input"
                  value={node.title}
                  autoFocus
                  aria-label="编辑视频显示名称"
                  onFocus={onBeginEdit}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    onUpdateNode(node.id, { title: e.target.value })
                  }
                  onBlur={() => setEditingRefTitle(false)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter' || e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingRefTitle(false);
                      onFinishEdit();
                    }
                  }}
                />
              ) : (
                <div
                  className="wb-ref-video-meta"
                  title={
                    node.entityRef.subtitle
                      ? `${node.entityRef.subtitle} · 双击编辑名称`
                      : '双击编辑名称'
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingRefTitle(true);
                  }}
                >
                  <span className="wb-ref-video-title">
                    {node.title || node.entityRef.label}
                  </span>
                  {node.entityRef.subtitle && (
                    <span className="wb-ref-video-sub">
                      {node.entityRef.subtitle}
                    </span>
                  )}
                </div>
              )}
              <button
                type="button"
                className="wb-ref-open"
                title="打开视频"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (node.entityRef) onOpenEntityRef(node.entityRef);
                }}
              >
                ↗
              </button>
            </div>
          </div>
        )}
      {node.type === 'ref' &&
        node.entityRef &&
        node.entityRef.kind !== 'video' && (
          <div
            className="wb-ref-leaf"
            onPointerDown={(e) => onPointerDownNode(e, node)}
          >
            <span className="wb-ref-leaf-icon">
              {renderEntityIcon(node.entityRef.kind)}
            </span>
            {editingRefTitle ? (
              <input
                ref={refTitleRef}
                type="text"
                className="wb-ref-leaf-input"
                value={node.title}
                autoFocus
                aria-label="编辑链接显示名称"
                onFocus={onBeginEdit}
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) =>
                  onUpdateNode(node.id, { title: e.target.value })
                }
                onBlur={() => setEditingRefTitle(false)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setEditingRefTitle(false);
                    onFinishEdit();
                  }
                }}
              />
            ) : (
              <div
                className="wb-ref-leaf-link"
                title={
                  node.entityRef.subtitle
                    ? `${node.entityRef.subtitle} · 双击编辑名称`
                    : '双击编辑名称'
                }
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingRefTitle(true);
                }}
              >
                <span className="wb-ref-leaf-text">
                  {node.title || node.entityRef.label}
                </span>
                <button
                  type="button"
                  className="wb-ref-open"
                  title="打开引用资料"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (node.entityRef) onOpenEntityRef(node.entityRef);
                  }}
                >
                  ↗
                </button>
              </div>
            )}
          </div>
        )}

      {/* 4. Structured Field Box: tight bordered mindmap frame, direct inline Key : Value rows */}
      {node.type === 'field' && (
        <div
          className="wb-field-card"
          onPointerDown={(e) => onPointerDownNode(e, node)}
        >
          <div
            className={`wb-field-head${visibleFields.length ? '' : ' is-title-only'}`}
          >
            <PixelTextarea
              inputRef={fieldTitleRef}
              className="wb-field-title-input"
              value={node.title}
              measureText={node.title || '标题'}
              placeholder="标题"
              aria-label="卡片标题"
              onFocus={onBeginEdit}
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
            {visibleFields.map((row, idx) => {
              const rowRefs = parseInlineEntityRefs(row.value, suggestions);
              const isLast = idx === visibleFields.length - 1;
              return (
                <div
                  key={row.id}
                  data-field-id={row.id}
                  className="wb-field-row"
                >
                  <PixelTextarea
                    className="wb-field-key"
                    value={row.key}
                    measureText={row.key || '\u00a0'}
                    aria-label="字段名"
                    onFocus={onBeginEdit}
                    onChange={(e) =>
                      handleFieldChange(row.id, 'key', e.target.value)
                    }
                  />
                  <span className="wb-field-sep" aria-hidden="true">
                    :
                  </span>
                  <div className="wb-field-val-wrap">
                    <PixelTextarea
                      className="wb-field-value"
                      value={row.value}
                      measureText={row.value || '—'}
                      aria-label="字段值"
                      placeholder="—"
                      onFocus={() => {
                        onBeginEdit();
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
                        if (e.nativeEvent.isComposing || e.keyCode === 229)
                          return;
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
                        if (e.key === 'Enter' && !e.shiftKey && isLast) {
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
        </div>
      )}

      {/* 5. Memo / Remark Card: soft tinted callout with left accent bar, optional title + multiline body */}
      {node.type === 'memo' && (
        <div
          className="wb-memo-card"
          onPointerDown={(e) => onPointerDownNode(e, node)}
        >
          {hasMemoTitle && (
            <div className="wb-memo-head">
              <PixelTextarea
                inputRef={memoTitleRef}
                className="wb-memo-title-input"
                value={node.title}
                measureText={node.title || '标题'}
                placeholder="标题"
                readOnly={!editingMemo}
                tabIndex={editingMemo ? 0 : -1}
                aria-label="备注标题"
                onPointerDown={(e) => {
                  if (editingMemo) e.stopPropagation();
                }}
                onFocus={() => {
                  onBeginEdit();
                  setEditingMemo(true);
                  setActiveWikiTarget('__memo_title__');
                  setWikiMenuIndex(0);
                }}
                onBlur={() => {
                  setActiveWikiTarget((curr) =>
                    curr === '__memo_title__' ? null : curr,
                  );
                }}
                onChange={(e) => {
                  onUpdateNode(node.id, { title: e.target.value });
                  setActiveWikiTarget('__memo_title__');
                  setWikiMenuIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  const menuOpen =
                    activeWikiTarget === '__memo_title__' &&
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
                      if (chosen) {
                        handlePickSuggestion('__memo_title__', chosen);
                      }
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setActiveWikiTarget(null);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    memoBodyRef.current?.focus();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingMemo(false);
                    e.currentTarget.blur();
                    onFinishEdit();
                  }
                }}
              />
              {renderWikiMenu('__memo_title__')}
            </div>
          )}
          <div className="wb-memo-body">
            <PixelTextarea
              inputRef={memoBodyRef}
              className="wb-memo-body-input"
              value={node.markdown ?? ''}
              measureText={node.markdown || '备注'}
              placeholder="备注"
              readOnly={!editingMemo}
              tabIndex={editingMemo ? 0 : -1}
              aria-label="备注内容"
              onPointerDown={(e) => {
                if (editingMemo) e.stopPropagation();
              }}
              onFocus={() => {
                onBeginEdit();
                setEditingMemo(true);
                setActiveWikiTarget('__memo_body__');
                setWikiMenuIndex(0);
              }}
              onBlur={() => {
                setActiveWikiTarget((curr) =>
                  curr === '__memo_body__' ? null : curr,
                );
                window.requestAnimationFrame(() => {
                  if (!rootRef.current?.contains(document.activeElement)) {
                    setEditingMemo(false);
                  }
                });
              }}
              onChange={(e) => {
                onUpdateNode(node.id, { markdown: e.target.value });
                setActiveWikiTarget('__memo_body__');
                setWikiMenuIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                const menuOpen =
                  activeWikiTarget === '__memo_body__' &&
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
                    if (chosen) handlePickSuggestion('__memo_body__', chosen);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setActiveWikiTarget(null);
                    return;
                  }
                }
                if (
                  e.key === 'Escape' ||
                  ((e.ctrlKey || e.metaKey) && e.key === 'Enter')
                ) {
                  e.preventDefault();
                  setEditingMemo(false);
                  e.currentTarget.blur();
                  onFinishEdit();
                }
              }}
            />
            {renderWikiMenu('__memo_body__')}
            {memoInlineRefs.length > 0 && (
              <div
                className="wb-inline-chips"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {memoInlineRefs.map((ref) => {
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
        </div>
      )}
      {/* 5. Embedded Interactive Webpage Card */}
      {node.type === 'web' && (
        <div className="wb-web-card">
          <div
            className="wb-web-head"
            onPointerDown={(e) => onPointerDownNode(e, node)}
          >
            <span className="wb-web-icon" title="拖拽此栏移动网页卡片">
              <IconGlobe size={13} />
            </span>
            <form
              className="wb-web-url-form"
              onSubmit={handleCommitWebUrl}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                ref={webUrlInputRef}
                type="text"
                className="wb-web-url-input"
                value={webUrlDraft}
                placeholder="输入网址并按 Enter 加载，如 desmos.com/calculator"
                aria-label="嵌入网页地址"
                onFocus={onBeginEdit}
                onChange={(e) => {
                  setWebUrlDraft(e.target.value);
                  if (webUrlError) setWebUrlError(null);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setWebUrlDraft(node.url ?? '');
                    setWebUrlError(null);
                    e.currentTarget.blur();
                    onFinishEdit();
                  }
                }}
              />
            </form>
            <div
              className="wb-web-actions"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {node.url && (
                <button
                  type="button"
                  className="wb-web-action-btn"
                  title="刷新网页"
                  aria-label="刷新网页"
                  onClick={() => setWebReloadNonce((n) => n + 1)}
                >
                  <IconRefresh size={12} />
                </button>
              )}
              {node.url && onExpandWebNode && (
                <button
                  type="button"
                  className="wb-web-action-btn is-primary"
                  title="小全屏交互"
                  aria-label="小全屏交互"
                  onClick={() => onExpandWebNode(node.id)}
                >
                  <IconExpand size={12} />
                </button>
              )}
              {node.url && onOpenExternalUrl && (
                <button
                  type="button"
                  className="wb-web-action-btn"
                  title="在系统浏览器中打开"
                  aria-label="在系统浏览器中打开"
                  onClick={() => onOpenExternalUrl(node.url!)}
                >
                  ↗
                </button>
              )}
            </div>
          </div>
          <div
            className="wb-web-body"
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
          >
            {webFullscreen ? (
              <div className="wb-web-placeholder">
                <IconExpand size={18} />
                <span>正在小全屏中浏览</span>
                <small>{node.url ? webEmbedHostLabel(node.url) : ''}</small>
              </div>
            ) : node.url ? (
              <iframe
                key={`${node.url}-${webReloadNonce}`}
                src={node.url}
                title={node.title || webEmbedHostLabel(node.url)}
                className="wb-web-iframe"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-presentation"
                allow="fullscreen; clipboard-read; clipboard-write"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="wb-web-empty">
                <IconGlobe size={22} />
                <p>在上方地址栏粘贴任意可视化或交互网页链接</p>
                {webUrlError && (
                  <span className="wb-web-error">{webUrlError}</span>
                )}
                <button
                  type="button"
                  className="wb-web-load-btn"
                  onClick={() => handleCommitWebUrl()}
                >
                  加载网页
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );

  const isEditingCard = editingNote || editingMemo;

  return (
    <div
      ref={rootRef}
      className={`wb-node type-${node.type} visual-${visual} tone-${node.tone}${selected ? ' is-selected' : ''}${isEditingCard ? ' is-editing' : ''}${focusedPulse ? ' is-focused-pulse' : ''}`}
      data-node-id={node.id}
      style={{
        left: Math.round(node.x),
        top: Math.round(node.y),
        width: Math.round(node.width),
        height: Math.round(node.height),
        zIndex: node.type === 'group' ? 1 : 10 + node.zIndex,
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelectNode(node.id, e.shiftKey || e.ctrlKey || e.metaKey);
      }}
      onDoubleClick={(e) => {
        if (
          (node.type !== 'note' && node.type !== 'memo') ||
          (e.target as HTMLElement).closest('button')
        )
          return;
        e.stopPropagation();
        if (node.type === 'memo') {
          setEditingMemo(true);
          if ((e.target as HTMLElement).closest('.wb-memo-head')) {
            memoTitleRef.current?.focus();
          } else {
            memoBodyRef.current?.focus();
          }
          return;
        }
        setEditingNote(true);
        noteInputRef.current?.focus();
      }}
    >
      {/* Node Body */}
      {node.type === 'group' || node.type === 'web' ? (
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
          <div ref={measureRef} className="wb-node-measure" aria-hidden="true">
            <span
              data-measure-title
              className={
                node.type === 'note'
                  ? 'wb-mm-note-input'
                  : node.type === 'memo'
                    ? 'wb-memo-title-input'
                    : node.type === 'field'
                      ? 'wb-field-title-input'
                      : 'wb-ref-leaf-text'
              }
            >
              {node.type === 'note'
                ? combinedNoteValue || '主题'
                : node.type === 'memo'
                  ? hasMemoTitle
                    ? node.title || '标题'
                    : ''
                  : node.title || node.entityRef?.label || '主题'}
            </span>
            {node.type === 'memo' && (
              <span data-measure-memo className="wb-memo-body-input">
                {node.markdown || '备注'}
              </span>
            )}
            {visibleFields.map((row) => (
              <div key={row.id}>
                <span data-measure-key className="wb-field-key">
                  {row.key}
                </span>
                <span data-measure-value className="wb-field-value">
                  {row.value}
                </span>
              </div>
            ))}
            {node.entityRef?.kind === 'video' &&
              (node.entityRef.startSeconds ?? 0) > 0 && (
                <span className="wb-ref-leaf-ts" data-measure-ref-time>
                  {formatVideoTimestamp(node.entityRef.startSeconds)}
                </span>
              )}
          </div>
        </div>
      )}

      {/* Contextual Floating Node Toolbar */}
      {selected && !isEditingCard && node.type === 'memo' && (
        <div
          className="wb-node-toolbar"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              setEditingMemo(true);
              window.requestAnimationFrame(() => memoBodyRef.current?.focus());
            }}
          >
            编辑
          </button>
          {!hasMemoTitle && (
            <button
              type="button"
              onClick={() => {
                setShowMemoTitle(true);
                setEditingMemo(true);
                window.requestAnimationFrame(() =>
                  memoTitleRef.current?.focus(),
                );
              }}
            >
              + 标题
            </button>
          )}
          {onDrillDown && (
            <button
              type="button"
              className="wb-node-drill-action"
              onClick={() => onDrillDown(node.id)}
            >
              {node.childCanvas ? '进入子画布' : '下钻'}
            </button>
          )}
        </div>
      )}
      {node.type !== 'group' &&
        node.type !== 'web' &&
        (childCount > 0 ||
          (node.type !== 'memo' && Boolean(onCreateChild))) && (
          <button
            type="button"
            className={childCount > 0 ? 'wb-branch-toggle' : 'wb-branch-add'}
            title={
              childCount > 0
                ? node.collapsed
                  ? `展开 ${childCount} 个子主题`
                  : '折叠分支'
                : '添加子主题'
            }
            aria-expanded={childCount > 0 ? !node.collapsed : undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (childCount > 0) onToggleCollapse(node.id);
              else onCreateChild?.(node.id);
            }}
          >
            {childCount > 0 ? (node.collapsed ? childCount : '−') : '+'}
          </button>
        )}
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
          title={
            node.type === 'group'
              ? '调整分组大小'
              : node.type === 'web'
                ? '自由调整网页窗口大小'
                : '拖拽等比缩放'
          }
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartResize(e, node, 'proportional');
          }}
        />
      )}
    </div>
  );
});
