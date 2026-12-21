import { useMemo, useState, type ReactNode } from 'react';
import type { MapDocument } from '../library/library';
import type {
  BacklinkOccurrence,
  DocumentBacklink,
  IncomingUnlinkedMention,
  IncomingUnlinkedOccurrence,
} from './document-backlinks';
import type {
  OutgoingKnowledgeLink,
  UnlinkedKnowledgeMention,
} from './knowledge-markdown';
import type { OpenKnowledgeNoteOptions } from './use-knowledge-split';
import type { WhiteboardBacklink } from '../whiteboard/whiteboard-types';
import './knowledge-backlinks.css';
import { EditorFileReferences, type LinkedEditorFile } from './EditorFileLinks';

type SortMode = 'name-asc' | 'name-desc' | 'updated' | 'count';

function cleanReadableLine(text: string): string {
  return text
    .replace(/\s+\^[a-zA-Z0-9_-]+\s*$/, '')
    .replace(/^#{1,6}\s+/, '')
    .trim();
}

function renderLinkedSnippet(
  text: string,
  occurrence: BacklinkOccurrence,
): ReactNode {
  const cleaned = cleanReadableLine(text);
  if (!cleaned)
    return occurrence.kind === 'reference' ? occurrence.rawTarget : '打开引用';

  // Highlight wikilink occurrences cleanly without raw [[ ]] noise
  const tokenRe = /(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match = tokenRe.exec(cleaned);
  let matchedAny = false;
  let keyIdx = 0;

  while (match) {
    const start = match.index;
    if (start > lastIndex) {
      parts.push(cleaned.slice(lastIndex, start));
    }
    const rawTarget = match[2].trim();
    const alias = match[3]?.trim();
    const display =
      alias ||
      rawTarget.replaceAll('\\', '/').split('/').pop()?.replace(/\.md$/i, '') ||
      rawTarget;
    const isTarget =
      occurrence.kind === 'reference' &&
      (rawTarget.toLowerCase() === occurrence.rawTarget.toLowerCase() ||
        occurrence.rawTarget.toLowerCase().includes(rawTarget.toLowerCase()) ||
        rawTarget.toLowerCase().includes(occurrence.rawTarget.toLowerCase()));
    if (isTarget) {
      matchedAny = true;
      parts.push(
        <mark className="kb-bl-match" key={keyIdx++}>
          {display}
        </mark>,
      );
    } else {
      parts.push(
        <span className="kb-bl-other-link" key={keyIdx++}>
          {display}
        </span>,
      );
    }
    lastIndex = start + match[0].length;
    match = tokenRe.exec(cleaned);
  }
  if (lastIndex < cleaned.length) {
    parts.push(cleaned.slice(lastIndex));
  }
  return matchedAny || parts.length > 0 ? parts : cleaned;
}

function renderUnlinkedSnippet(text: string, term: string): ReactNode {
  const cleaned = cleanReadableLine(text);
  if (!cleaned || !term) return cleaned;
  const lower = cleaned.toLowerCase();
  const idx = lower.indexOf(term.toLowerCase());
  if (idx < 0) return cleaned;
  return (
    <>
      {cleaned.slice(0, idx)}
      <mark className="kb-bl-match">
        {cleaned.slice(idx, idx + term.length)}
      </mark>
      {cleaned.slice(idx + term.length)}
    </>
  );
}

export interface KnowledgeBacklinksPanelProps {
  editorFiles?: readonly LinkedEditorFile[];
  onOpenEditorFile?: (id: string) => void;
  variant: 'sidebar' | 'document';
  documentTitle: string;
  backlinks: readonly DocumentBacklink[];
  incomingUnlinkedMentions: readonly IncomingUnlinkedMention[];
  outgoingLinks?: readonly OutgoingKnowledgeLink[];
  outgoingUnlinkedMentions?: readonly UnlinkedKnowledgeMention[];
  whiteboardBacklinks: readonly WhiteboardBacklink[];
  loading: boolean;
  failed: number;
  onRetry: () => void;
  onOpenWikilink?: (target: string, options?: OpenKnowledgeNoteOptions) => void;
  onOpenWhiteboardBacklink?: (boardId: string, nodeId: string) => void;
  onLinkIncomingMention?: (
    sourceDoc: MapDocument,
    occurrence: IncomingUnlinkedOccurrence,
  ) => Promise<void>;
  onConvertOutgoingMention?: (mention: UnlinkedKnowledgeMention) => void;
  onJumpOutgoingLine?: (lineIndex: number) => void;
}

export function KnowledgeBacklinksPanel({
  editorFiles = [],
  onOpenEditorFile,
  variant,
  documentTitle,
  backlinks,
  incomingUnlinkedMentions,
  outgoingLinks = [],
  outgoingUnlinkedMentions = [],
  whiteboardBacklinks,
  loading,
  failed,
  onRetry,
  onOpenWikilink,
  onOpenWhiteboardBacklink,
  onLinkIncomingMention,
  onConvertOutgoingMention,
  onJumpOutgoingLine,
}: KnowledgeBacklinksPanelProps) {
  const [subTab, setSubTab] = useState<'backlinks' | 'outgoing'>('backlinks');
  const [docExpanded, setDocExpanded] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [sortBy, setSortBy] = useState<SortMode>('name-asc');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>(
    {},
  );
  const [linkedSectionOpen, setLinkedSectionOpen] = useState(true);
  const [unlinkedSectionOpen, setUnlinkedSectionOpen] = useState(false);
  const [whiteboardSectionOpen, setWhiteboardSectionOpen] = useState(true);
  const [linkingKey, setLinkingKey] = useState<string | null>(null);

  const normalizedQuery = query.trim().toLowerCase();

  const sortedBacklinks = useMemo(() => {
    const filtered = normalizedQuery
      ? backlinks.filter(
          (item) =>
            item.document.title.toLowerCase().includes(normalizedQuery) ||
            item.document.relativePath
              .toLowerCase()
              .includes(normalizedQuery) ||
            item.occurrences.some((occ) =>
              (occ.context ?? '').toLowerCase().includes(normalizedQuery),
            ),
        )
      : [...backlinks];
    filtered.sort((a, b) => {
      if (sortBy === 'name-desc')
        return b.document.title.localeCompare(a.document.title);
      if (sortBy === 'updated')
        return b.document.updatedAt - a.document.updatedAt;
      if (sortBy === 'count') return b.count - a.count;
      return a.document.title.localeCompare(b.document.title);
    });
    return filtered;
  }, [backlinks, normalizedQuery, sortBy]);

  const sortedIncomingUnlinked = useMemo(() => {
    const filtered = normalizedQuery
      ? incomingUnlinkedMentions.filter(
          (item) =>
            item.document.title.toLowerCase().includes(normalizedQuery) ||
            item.document.relativePath
              .toLowerCase()
              .includes(normalizedQuery) ||
            item.occurrences.some((occ) =>
              occ.lineText.toLowerCase().includes(normalizedQuery),
            ),
        )
      : [...incomingUnlinkedMentions];
    filtered.sort((a, b) => {
      if (sortBy === 'name-desc')
        return b.document.title.localeCompare(a.document.title);
      if (sortBy === 'updated')
        return b.document.updatedAt - a.document.updatedAt;
      if (sortBy === 'count') return b.count - a.count;
      return a.document.title.localeCompare(b.document.title);
    });
    return filtered;
  }, [incomingUnlinkedMentions, normalizedQuery, sortBy]);

  const noteMatches = useMemo(
    () => backlinks.reduce((sum, item) => sum + item.count, 0),
    [backlinks],
  );
  const totalLinkedMatches =
    noteMatches + whiteboardBacklinks.length + editorFiles.length;
  const totalUnlinkedMatches = useMemo(
    () => incomingUnlinkedMentions.reduce((sum, item) => sum + item.count, 0),
    [incomingUnlinkedMentions],
  );

  const allFileKeys = useMemo(
    () => [
      ...sortedBacklinks.map((b) => `l:${b.document.relativePath}`),
      ...sortedIncomingUnlinked.map((u) => `u:${u.document.relativePath}`),
    ],
    [sortedBacklinks, sortedIncomingUnlinked],
  );

  const allCollapsed =
    allFileKeys.length > 0 && allFileKeys.every((k) => collapsedFiles[k]);

  const toggleAllCollapse = () => {
    if (allCollapsed) {
      setCollapsedFiles({});
    } else {
      const next: Record<string, boolean> = {};
      for (const k of allFileKeys) next[k] = true;
      setCollapsedFiles(next);
    }
  };

  const toggleFile = (fileKey: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [fileKey]: !prev[fileKey] }));
  };

  const renderBacklinksBody = () => (
    <div className="kb-bl-body">
      <div className="kb-bl-toolbar">
        <button
          type="button"
          className="kb-bl-tool-btn"
          title={allCollapsed ? '全部展开' : '全部折叠'}
          onClick={toggleAllCollapse}
        >
          {allCollapsed ? '展开' : '折叠'}
        </button>
        <button
          type="button"
          className={`kb-bl-tool-btn${showContext ? ' is-active' : ''}`}
          aria-pressed={showContext}
          title="显示更多上下文"
          onClick={() => setShowContext((v) => !v)}
        >
          上下文
        </button>
        <button
          type="button"
          className={`kb-bl-tool-btn${searchOpen ? ' is-active' : ''}`}
          aria-pressed={searchOpen}
          title="筛选反向链接"
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setQuery('');
          }}
        >
          筛选
        </button>
        <select
          className="kb-bl-sort"
          aria-label="排序方式"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortMode)}
        >
          <option value="name-asc">名称 A-Z</option>
          <option value="name-desc">名称 Z-A</option>
          <option value="updated">最近修改</option>
          <option value="count">引用数</option>
        </select>
      </div>

      {searchOpen && (
        <div className="kb-bl-search-wrap">
          <input
            type="search"
            className="kb-bl-search-input"
            placeholder="过滤来源文件或引用内容…"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {onOpenEditorFile && (
        <EditorFileReferences
          links={editorFiles}
          query={normalizedQuery}
          onOpen={onOpenEditorFile}
        />
      )}
      {/* Section 1: Linked Mentions */}
      <section className="kb-bl-section">
        <button
          type="button"
          className="kb-bl-section-head"
          aria-expanded={linkedSectionOpen}
          onClick={() => setLinkedSectionOpen((v) => !v)}
        >
          <span className="kb-bl-chevron">{linkedSectionOpen ? '▾' : '▸'}</span>
          <span className="kb-bl-section-title">已链接的提及</span>
          <span className="kb-bl-badge">{noteMatches}</span>
        </button>
        {linkedSectionOpen && (
          <div className="kb-bl-section-list">
            {loading && (
              <p className="kb-bl-empty" role="status">
                正在索引反向链接…
              </p>
            )}
            {failed > 0 && (
              <button type="button" className="kb-bl-retry" onClick={onRetry}>
                {failed} 个文件读取失败 · 重试
              </button>
            )}
            {!loading &&
              failed === 0 &&
              sortedBacklinks.length === 0 &&
              whiteboardBacklinks.length === 0 && (
                <p className="kb-bl-empty">
                  {normalizedQuery
                    ? '没有匹配的反向链接。'
                    : '暂无其他笔记引用当前文档。'}
                </p>
              )}
            {sortedBacklinks.map(
              ({ document: linkedDoc, count, occurrences }) => {
                const fileKey = `l:${linkedDoc.relativePath}`;
                const isFolded = Boolean(collapsedFiles[fileKey]);
                return (
                  <div className="kb-bl-file-group" key={fileKey}>
                    <div className="kb-bl-file-header">
                      <button
                        type="button"
                        className="kb-bl-file-toggle"
                        aria-expanded={!isFolded}
                        onClick={() => toggleFile(fileKey)}
                      >
                        <span className="kb-bl-chevron">
                          {isFolded ? '▸' : '▾'}
                        </span>
                        <span
                          className="kb-bl-file-name"
                          title={linkedDoc.relativePath}
                        >
                          {linkedDoc.title}
                        </span>
                        <span className="kb-bl-file-count">{count}</span>
                      </button>
                      <button
                        type="button"
                        className="kb-bl-open-btn"
                        title="在右侧分栏打开"
                        onClick={() =>
                          onOpenWikilink?.(linkedDoc.relativePath, {
                            location: occurrences[0],
                            split: true,
                          })
                        }
                      >
                        分栏
                      </button>
                    </div>
                    {!isFolded && (
                      <div className="kb-bl-matches">
                        {occurrences.map((reference, ordinal) => {
                          const text =
                            showContext && reference.surroundingContext
                              ? reference.surroundingContext
                              : reference.context || '';
                          return (
                            <button
                              key={`${reference.lineIndex}-${ordinal}`}
                              type="button"
                              className="kb-bl-snippet"
                              title={`点击跳转到 ${linkedDoc.title} 第 ${reference.lineIndex + 1} 行（Ctrl/Alt+点击分栏）`}
                              onClick={(event) =>
                                onOpenWikilink?.(linkedDoc.relativePath, {
                                  location: reference,
                                  split:
                                    event.altKey ||
                                    event.ctrlKey ||
                                    event.metaKey,
                                })
                              }
                            >
                              <span className="kb-bl-snippet-text">
                                {renderLinkedSnippet(text, reference)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              },
            )}
          </div>
        )}
      </section>

      {/* Whiteboard Backlinks (Seamind native integration) */}
      {whiteboardBacklinks.length > 0 && (
        <section className="kb-bl-section">
          <button
            type="button"
            className="kb-bl-section-head"
            aria-expanded={whiteboardSectionOpen}
            onClick={() => setWhiteboardSectionOpen((v) => !v)}
          >
            <span className="kb-bl-chevron">
              {whiteboardSectionOpen ? '▾' : '▸'}
            </span>
            <span className="kb-bl-section-title">白板引用</span>
            <span className="kb-bl-badge">{whiteboardBacklinks.length}</span>
          </button>
          {whiteboardSectionOpen && (
            <div className="kb-bl-section-list">
              {whiteboardBacklinks.map((item) => (
                <button
                  key={`wb-${item.id}`}
                  type="button"
                  className="kb-bl-snippet kb-bl-wb-item"
                  title={`跳转到白板「${item.boardTitle}」`}
                  onClick={() =>
                    onOpenWhiteboardBacklink?.(item.boardId, item.nodeId)
                  }
                >
                  <strong>{item.boardTitle}</strong>
                  <span className="kb-bl-snippet-text">
                    {item.nodeTitle}
                    {item.fieldKey ? ` · ${item.fieldKey}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Section 2: Unlinked Mentions (Vault-wide incoming mentions!) */}
      <section className="kb-bl-section">
        <button
          type="button"
          className="kb-bl-section-head"
          aria-expanded={unlinkedSectionOpen}
          onClick={() => setUnlinkedSectionOpen((v) => !v)}
        >
          <span className="kb-bl-chevron">
            {unlinkedSectionOpen ? '▾' : '▸'}
          </span>
          <span className="kb-bl-section-title">未链接的提及</span>
          <span className="kb-bl-badge">{totalUnlinkedMatches}</span>
        </button>
        {unlinkedSectionOpen && (
          <div className="kb-bl-section-list">
            {sortedIncomingUnlinked.length === 0 ? (
              <p className="kb-bl-empty">
                知识库中暂无提及「{documentTitle}」但未加双链的段落。
              </p>
            ) : (
              sortedIncomingUnlinked.map(
                ({ document: srcDoc, count, occurrences }) => {
                  const fileKey = `u:${srcDoc.relativePath}`;
                  const isFolded = Boolean(collapsedFiles[fileKey]);
                  return (
                    <div className="kb-bl-file-group" key={fileKey}>
                      <div className="kb-bl-file-header">
                        <button
                          type="button"
                          className="kb-bl-file-toggle"
                          aria-expanded={!isFolded}
                          onClick={() => toggleFile(fileKey)}
                        >
                          <span className="kb-bl-chevron">
                            {isFolded ? '▸' : '▾'}
                          </span>
                          <span
                            className="kb-bl-file-name"
                            title={srcDoc.relativePath}
                          >
                            {srcDoc.title}
                          </span>
                          <span className="kb-bl-file-count">{count}</span>
                        </button>
                      </div>
                      {!isFolded && (
                        <div className="kb-bl-matches">
                          {occurrences.map((occ, idx) => {
                            const rowKey = `${srcDoc.relativePath}:${occ.lineIndex}:${occ.startCol}`;
                            const busy = linkingKey === rowKey;
                            const text = showContext
                              ? occ.surroundingContext
                              : occ.lineText;
                            return (
                              <div
                                className="kb-bl-unlinked-row"
                                key={`${rowKey}-${idx}`}
                              >
                                <button
                                  type="button"
                                  className="kb-bl-snippet"
                                  title={`跳转到 ${srcDoc.title} 第 ${occ.lineIndex + 1} 行`}
                                  onClick={(event) =>
                                    onOpenWikilink?.(srcDoc.relativePath, {
                                      location: {
                                        kind: 'line',
                                        lineIndex: occ.lineIndex,
                                        context: occ.lineText,
                                      },
                                      split:
                                        event.altKey ||
                                        event.ctrlKey ||
                                        event.metaKey,
                                    })
                                  }
                                >
                                  <span className="kb-bl-snippet-text">
                                    {renderUnlinkedSnippet(
                                      text,
                                      occ.matchedTerm,
                                    )}
                                  </span>
                                </button>
                                {onLinkIncomingMention && (
                                  <button
                                    type="button"
                                    className="kb-bl-link-btn"
                                    disabled={busy}
                                    title={`将「${occ.matchedTerm}」转为 [[${documentTitle}]]`}
                                    onClick={() => {
                                      setLinkingKey(rowKey);
                                      void onLinkIncomingMention(
                                        srcDoc,
                                        occ,
                                      ).finally(() => setLinkingKey(null));
                                    }}
                                  >
                                    {busy ? '…' : '链接'}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                },
              )
            )}
          </div>
        )}
      </section>
    </div>
  );

  const renderOutgoingBody = () => (
    <div className="kb-bl-body">
      {onOpenEditorFile && (
        <EditorFileReferences
          links={editorFiles}
          query=""
          onOpen={onOpenEditorFile}
        />
      )}
      <section className="kb-bl-section">
        <div className="kb-bl-section-head is-static">
          <span className="kb-bl-section-title">已链接的出链</span>
          <span className="kb-bl-badge">{outgoingLinks.length}</span>
        </div>
        <div className="kb-bl-section-list">
          {outgoingLinks.length === 0 ? (
            <p className="kb-bl-empty">
              在正文输入 [[笔记名]] 或选中文字点击「链接」即可建立出链。
            </p>
          ) : (
            outgoingLinks.map((link, idx) => (
              <div
                key={`${link.rawTarget}-${link.lineIndex}-${idx}`}
                className="kb-bl-outgoing-row"
              >
                <button
                  type="button"
                  className="kb-bl-outgoing-main"
                  title={
                    link.resolved
                      ? `${link.resolved.relativePath} · 第 ${link.lineIndex + 1} 行`
                      : `尚未创建 · 点击直接创建「${link.noteTarget}」`
                  }
                  onClick={(event) =>
                    onOpenWikilink?.(link.rawTarget, {
                      split: event.altKey || event.ctrlKey || event.metaKey,
                      allowCreate: !link.resolved,
                    })
                  }
                >
                  <span
                    className={`kb-bl-outgoing-dot${link.resolved ? '' : ' is-missing'}`}
                  />
                  <span className="kb-bl-outgoing-label">
                    {link.resolved?.title || link.displayLabel}
                  </span>
                  <span className="kb-bl-outgoing-meta">
                    {link.resolved ? `L${link.lineIndex + 1}` : '未创建'}
                  </span>
                </button>
                {link.resolved && (
                  <button
                    type="button"
                    className="kb-bl-open-btn"
                    title="分栏打开"
                    onClick={() =>
                      onOpenWikilink?.(link.rawTarget, {
                        split: true,
                        allowCreate: false,
                      })
                    }
                  >
                    分栏
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {outgoingUnlinkedMentions.length > 0 && (
        <section className="kb-bl-section">
          <div className="kb-bl-section-head is-static">
            <span className="kb-bl-section-title">正文未链接提及</span>
            <span className="kb-bl-badge">
              {outgoingUnlinkedMentions.length}
            </span>
          </div>
          <div className="kb-bl-section-list">
            {outgoingUnlinkedMentions.map((mention) => (
              <div
                key={`out-unlinked-${mention.document.relativePath}`}
                className="kb-bl-outgoing-row"
              >
                <button
                  type="button"
                  className="kb-bl-outgoing-main"
                  title={mention.lineText}
                  onClick={() => onJumpOutgoingLine?.(mention.lineIndex)}
                >
                  <span className="kb-bl-outgoing-label">
                    {mention.document.title}
                  </span>
                  <span className="kb-bl-outgoing-meta">
                    L{mention.lineIndex + 1}
                  </span>
                </button>
                {onConvertOutgoingMention && (
                  <button
                    type="button"
                    className="kb-bl-link-btn"
                    onClick={() => onConvertOutgoingMention(mention)}
                  >
                    链接
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  if (variant === 'document') {
    return (
      <section className="kb-doc-backlinks" aria-label="文档反向链接">
        <button
          type="button"
          className="kb-doc-backlinks-toggle"
          aria-expanded={docExpanded}
          onClick={() => setDocExpanded((v) => !v)}
        >
          <span className="kb-bl-chevron">{docExpanded ? '▾' : '▸'}</span>
          <span className="kb-doc-backlinks-title">反向链接</span>
          <span className="kb-bl-badge">{totalLinkedMatches}</span>
          {totalUnlinkedMatches > 0 && (
            <span className="kb-doc-backlinks-sub">
              · 未链接 {totalUnlinkedMatches}
            </span>
          )}
        </button>
        {docExpanded && renderBacklinksBody()}
      </section>
    );
  }

  return (
    <div className="kb-bl-sidebar">
      <div className="kb-bl-subtabs" role="tablist" aria-label="双链视图">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'backlinks'}
          className={`kb-bl-subtab${subTab === 'backlinks' ? ' is-active' : ''}`}
          onClick={() => setSubTab('backlinks')}
        >
          反向链接 <span>{totalLinkedMatches}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'outgoing'}
          className={`kb-bl-subtab${subTab === 'outgoing' ? ' is-active' : ''}`}
          onClick={() => setSubTab('outgoing')}
        >
          出链 <span>{outgoingLinks.length + editorFiles.length}</span>
        </button>
      </div>
      {subTab === 'backlinks' ? renderBacklinksBody() : renderOutgoingBody()}
    </div>
  );
}
