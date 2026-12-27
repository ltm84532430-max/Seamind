import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { GalaxyIcon } from './PrereqGalaxyTools';
import type { MapDocument } from '../library/library';
import { libraryApi } from '../library/library-api';
import type { OpenKnowledgeDocuments } from './document-backlinks';
import { enhanceKnowledgePreviewHtml } from './knowledge-markdown';
import { normalizeGraphPath } from './knowledge-graph-index';
import { canNodeExpandPrerequisite } from './prerequisite-galaxy-store';
import {
  PREREQ_EDITABLE_KINDS,
  PREREQ_NODE_META,
  type PrereqGalaxyDoc,
  type PrereqGalaxyNode,
  type PrereqNodeKind,
} from './prerequisite-galaxy-types';

export interface PrereqNodeDrawerProps {
  galaxy: PrereqGalaxyDoc;
  node: PrereqGalaxyNode;
  rootPath: string | null;
  documents: readonly MapDocument[];
  openDocuments?: OpenKnowledgeDocuments;
  vaultSources?: ReadonlyMap<string, string>;
  renderMarkdownPreview: (markdown: string) => { html: string; source: string };
  onClose: () => void;
  onFocusNode: (nodeId: string) => void;
  onUpdateNode: (
    nodeId: string,
    patch: Partial<Pick<PrereqGalaxyNode, 'title' | 'summaryMarkdown'>>,
  ) => void;
  onChangeNodeKind: (
    nodeId: string,
    nextKind: Exclude<PrereqNodeKind, 'root'>,
  ) => void;
  onExpandChild: (
    parentId: string,
    kind: Exclude<PrereqNodeKind, 'root'>,
  ) => void;
  onAddUpperTheory: (supportNodeId: string) => void;
  onLinkSupportUpper: (supportNodeId: string, upperNodeId: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onBindDoc: (nodeId: string, docPath: string) => void;
  onUnbindDoc: (nodeId: string, docPath: string) => void;
  onOpenDocument: (docPath: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

type SummaryMode = 'preview' | 'edit' | 'split';

export function PrereqNodeDrawer({
  galaxy,
  node,
  rootPath,
  documents,
  openDocuments,
  vaultSources,
  renderMarkdownPreview,
  onClose,
  onFocusNode,
  onUpdateNode,
  onChangeNodeKind,
  onExpandChild,
  onAddUpperTheory,
  onLinkSupportUpper,
  onRemoveEdge,
  onBindDoc,
  onUnbindDoc,
  onOpenDocument,
  onDeleteNode,
}: PrereqNodeDrawerProps) {
  const [wide, setWide] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [summaryDraft, setSummaryDraft] = useState(node.summaryMarkdown);
  const [summaryMode, setSummaryMode] = useState<SummaryMode>(() =>
    node.summaryMarkdown.trim() ? 'preview' : 'edit',
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [docSearch, setDocSearch] = useState('');
  const [supportPickerOpen, setSupportPickerOpen] = useState(false);
  const [activeDocPath, setActiveDocPath] = useState<string | null>(
    () => node.boundDocPaths[0] ?? null,
  );
  const [loadedDocs, setLoadedDocs] = useState<Record<string, string>>({});
  const [loadingDocPath, setLoadingDocPath] = useState<string | null>(null);
  const summaryTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastNodeIdRef = useRef(node.id);

  // Sync local drafts when switching selected node
  useEffect(() => {
    if (lastNodeIdRef.current !== node.id) {
      lastNodeIdRef.current = node.id;
      setTitleDraft(node.title);
      setSummaryDraft(node.summaryMarkdown);
      setSummaryMode(node.summaryMarkdown.trim() ? 'preview' : 'edit');
      setPickerOpen(false);
      setSupportPickerOpen(false);
      setDocSearch('');
      setActiveDocPath(node.boundDocPaths[0] ?? null);
    } else {
      if (
        titleDraft !== node.title &&
        document.activeElement?.tagName !== 'INPUT'
      ) {
        setTitleDraft(node.title);
      }
      if (
        summaryDraft !== node.summaryMarkdown &&
        document.activeElement !== summaryTextareaRef.current
      ) {
        setSummaryDraft(node.summaryMarkdown);
      }
    }
  }, [
    node.id,
    node.title,
    node.summaryMarkdown,
    node.boundDocPaths,
    titleDraft,
    summaryDraft,
  ]);

  // Keep activeDocPath valid if user binds/unbinds docs
  useEffect(() => {
    if (activeDocPath && node.boundDocPaths.includes(activeDocPath)) return;
    setActiveDocPath(node.boundDocPaths[0] ?? null);
  }, [activeDocPath, node.boundDocPaths]);

  const docsByNormPath = useMemo(() => {
    const map = new Map<string, MapDocument>();
    for (const d of documents) {
      const norm = normalizeGraphPath(d.relativePath) ?? d.relativePath;
      map.set(norm, d);
    }
    return map;
  }, [documents]);

  // Resolve active bound document Markdown source (open draft > indexed cache > on-demand Tauri read)
  const activeDocSource = useMemo(() => {
    if (!activeDocPath) return null;
    if (openDocuments) {
      const direct = openDocuments[activeDocPath];
      if (direct?.source !== undefined) return direct.source;
      for (const [docKey, entry] of Object.entries(openDocuments)) {
        if ((normalizeGraphPath(docKey) ?? docKey) === activeDocPath) {
          return entry.source;
        }
      }
    }
    const cached = vaultSources?.get(activeDocPath);
    if (cached !== undefined) return cached;
    if (Object.hasOwn(loadedDocs, activeDocPath)) {
      return loadedDocs[activeDocPath]!;
    }
    return null;
  }, [activeDocPath, openDocuments, vaultSources, loadedDocs]);

  useEffect(() => {
    if (!activeDocPath || activeDocSource !== null || !rootPath) return;
    let cancelled = false;
    setLoadingDocPath(activeDocPath);
    void libraryApi
      .readGraphMarkdown({ rootPath, relativePaths: [activeDocPath] })
      .then((res) => {
        if (cancelled) return;
        const content = res[activeDocPath] ?? '';
        setLoadedDocs((prev) => ({ ...prev, [activeDocPath]: content }));
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedDocs((prev) => ({ ...prev, [activeDocPath]: '' }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDocPath((curr) => (curr === activeDocPath ? null : curr));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeDocPath, activeDocSource, rootPath]);

  const summaryHtml = useMemo(() => {
    if (summaryMode === 'edit' || !summaryDraft.trim()) return '';
    const base = renderMarkdownPreview(summaryDraft);
    return enhanceKnowledgePreviewHtml(base.html, documents);
  }, [summaryMode, summaryDraft, renderMarkdownPreview, documents]);

  const activeDocHtml = useMemo(() => {
    if (!activeDocSource || !activeDocSource.trim()) return '';
    const base = renderMarkdownPreview(activeDocSource);
    return enhanceKnowledgePreviewHtml(base.html, documents);
  }, [activeDocSource, renderMarkdownPreview, documents]);

  const nodeById = useMemo(
    () => new Map(galaxy.nodes.map((n) => [n.id, n])),
    [galaxy.nodes],
  );

  // Direct prerequisites & applications for this node
  const prereqLinks = useMemo(
    () =>
      galaxy.edges
        .filter((e) => e.sourceId === node.id && e.relation === 'prerequisite')
        .map((edge) => ({ edge, target: nodeById.get(edge.targetId) }))
        .filter(
          (
            item,
          ): item is { edge: typeof item.edge; target: PrereqGalaxyNode } =>
            Boolean(item.target),
        ),
    [galaxy.edges, node.id, nodeById],
  );

  const dependentLinks = useMemo(
    () =>
      galaxy.edges
        .filter(
          (e) =>
            (e.targetId === node.id && e.relation === 'prerequisite') ||
            (e.sourceId === node.id &&
              (e.relation === 'application' || e.relation === 'branch')),
        )
        .map((edge) => {
          const otherId =
            edge.sourceId === node.id ? edge.targetId : edge.sourceId;
          return { edge, other: nodeById.get(otherId) };
        })
        .filter(
          (item): item is { edge: typeof item.edge; other: PrereqGalaxyNode } =>
            Boolean(item.other),
        ),
    [galaxy.edges, node.id, nodeById],
  );

  const searchableDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    const boundSet = new Set(node.boundDocPaths);
    return documents
      .filter((d) => d.kind === 'doc')
      .filter((d) => {
        const norm = normalizeGraphPath(d.relativePath) ?? d.relativePath;
        if (boundSet.has(norm)) return false;
        if (!q) return true;
        return (
          d.title.toLowerCase().includes(q) ||
          d.relativePath.toLowerCase().includes(q) ||
          d.category.toLowerCase().includes(q)
        );
      })
      .slice(0, 24);
  }, [documents, docSearch, node.boundDocPaths]);

  const canExpandPrereq = canNodeExpandPrerequisite(node);

  const insertSummaryMath = (
    prefix: string,
    suffix: string,
    sample: string,
  ) => {
    const el = summaryTextareaRef.current;
    if (!el) {
      const next = `${summaryDraft}${prefix}${sample}${suffix}`;
      setSummaryDraft(next);
      onUpdateNode(node.id, { summaryMarkdown: next });
      return;
    }
    const start = el.selectionStart ?? summaryDraft.length;
    const end = el.selectionEnd ?? summaryDraft.length;
    const selected = summaryDraft.slice(start, end) || sample;
    const next =
      summaryDraft.slice(0, start) +
      prefix +
      selected +
      suffix +
      summaryDraft.slice(end);
    setSummaryDraft(next);
    onUpdateNode(node.id, { summaryMarkdown: next });
    window.requestAnimationFrame(() => {
      const inp = summaryTextareaRef.current;
      if (!inp) return;
      inp.focus();
      inp.setSelectionRange(
        start + prefix.length,
        start + prefix.length + selected.length,
      );
    });
  };

  const handlePreviewLinkClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const wikiEl = target?.closest<HTMLElement>('[data-knowledge-link]');
    if (!wikiEl) return;
    event.preventDefault();
    const linkTarget = wikiEl.getAttribute('data-knowledge-link') ?? '';
    if (!linkTarget) return;
    const matched = documents.find(
      (d) =>
        d.title.toLowerCase() === linkTarget.toLowerCase() ||
        d.relativePath.toLowerCase() === linkTarget.toLowerCase() ||
        d.relativePath.replace(/\.md$/i, '').toLowerCase() ===
          linkTarget.toLowerCase(),
    );
    if (matched) onOpenDocument(matched.relativePath);
  };

  return (
    <aside
      className={`pg-drawer${wide ? ' is-wide' : ''}`}
      aria-label={`节点知识面板：${node.title}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* 1. Header with editable title */}
      <header className="pg-drawer-head">
        <span className={`pg-kind-badge is-${node.kind}`}>
          {PREREQ_NODE_META[node.kind].shortLabel}
        </span>
        <input
          type="text"
          className="pg-drawer-title-input"
          value={titleDraft}
          aria-label="节点标题"
          onChange={(e) => {
            setTitleDraft(e.target.value);
            if (e.target.value.trim()) {
              onUpdateNode(node.id, { title: e.target.value });
            }
          }}
          onBlur={() => {
            if (!titleDraft.trim()) setTitleDraft(node.title);
          }}
        />
        <div className="pg-drawer-head-tools">
          <button
            type="button"
            className="pg-sb-icon-btn"
            title={wide ? '恢复标准面板宽度' : '加宽阅读面板'}
            aria-label={wide ? '恢复标准面板宽度' : '加宽阅读面板'}
            onClick={() => setWide((v) => !v)}
          >
            <GalaxyIcon name={wide ? 'narrow' : 'wide'} />
          </button>
          <button
            type="button"
            className="pg-sb-icon-btn"
            title="关闭节点面板"
            aria-label="关闭节点面板"
            onClick={onClose}
          >
            <GalaxyIcon name="close" />
          </button>
        </div>
      </header>

      <div className="pg-drawer-scroll">
        {/* 2. Node Semantic Kind & Terminal Foundation Guard */}
        <section className="pg-drawer-section">
          <div className="pg-section-head">
            <span>
              <GalaxyIcon name="type" />
              节点类型
            </span>
            {node.kind !== 'root' && (
              <button
                type="button"
                className="pg-text-danger-btn"
                onClick={() => onDeleteNode(node.id)}
              >
                删除节点
              </button>
            )}
          </div>

          {node.kind === 'root' ? (
            <div className="pg-root-banner">
              <strong>中心主题</strong>
              <span>从这里添加前置知识或延伸应用。</span>
            </div>
          ) : (
            <div
              className="pg-kind-switcher"
              role="group"
              aria-label="切换节点类型"
            >
              {PREREQ_EDITABLE_KINDS.map((k) => {
                const meta = PREREQ_NODE_META[k];
                const isSelected = node.kind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    className={`pg-kind-btn is-${k}${isSelected ? ' is-active' : ''}`}
                    aria-pressed={isSelected}
                    title={meta.description}
                    onClick={() => onChangeNodeKind(node.id, k)}
                  >
                    <i className={`pg-legend-dot is-${k}`} />
                    <span>{meta.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          )}

          {node.kind === 'foundation' && (
            <div className="pg-foundation-lock-note">
              常识是前置知识的最底层，可以支撑多个理论和应用。
            </div>
          )}
        </section>

        {/* 3. Prerequisite & Downstream Relations */}
        <section className="pg-drawer-section">
          <div className="pg-section-head">
            <span>
              <GalaxyIcon name="graph" />
              关联节点
            </span>
            <div className="pg-section-mini-actions">
              {node.kind === 'foundation' ? (
                <>
                  <button
                    type="button"
                    className="pg-mini-pill-btn is-theory"
                    title="基于此底层常识向上新建一个被它支撑的理论节点"
                    onClick={() => onAddUpperTheory(node.id)}
                  >
                    + 支撑理论
                  </button>
                  <button
                    type="button"
                    className="pg-mini-pill-btn is-foundation"
                    title="选择已有上层理论/应用节点建立反向支撑"
                    onClick={() => setSupportPickerOpen((v) => !v)}
                  >
                    {supportPickerOpen ? '收起关联' : '关联上层'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="pg-mini-pill-btn is-theory"
                    disabled={!canExpandPrereq}
                    title="新增前置理论节点"
                    onClick={() => onExpandChild(node.id, 'theory')}
                  >
                    + 理论
                  </button>
                  <button
                    type="button"
                    className="pg-mini-pill-btn is-foundation"
                    disabled={!canExpandPrereq}
                    title="新增底层常识前置（终结原子节点）"
                    onClick={() => onExpandChild(node.id, 'foundation')}
                  >
                    + 常识
                  </button>
                </>
              )}
              <button
                type="button"
                className="pg-mini-pill-btn is-application"
                title="新增下游应用节点"
                onClick={() => onExpandChild(node.id, 'application')}
              >
                + 应用
              </button>
            </div>
          </div>

          {supportPickerOpen && (
            <div className="pg-support-picker">
              <span className="pg-rel-label">
                点击上层理论/应用建立反向支撑
              </span>
              <div className="pg-support-picker-list">
                {galaxy.nodes
                  .filter((candidate) => {
                    if (
                      candidate.id === node.id ||
                      candidate.kind === 'foundation'
                    ) {
                      return false;
                    }
                    return !galaxy.edges.some(
                      (e) =>
                        e.sourceId === candidate.id && e.targetId === node.id,
                    );
                  })
                  .map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      className="pg-support-pick-btn"
                      onClick={() => onLinkSupportUpper(node.id, candidate.id)}
                    >
                      <i className={`pg-legend-dot is-${candidate.kind}`} />
                      <span>{candidate.title}</span>
                      <span className="pg-support-pick-add">+ 支撑</span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          <div className="pg-rel-block">
            <span className="pg-rel-label">
              需要前置 ({prereqLinks.length})
            </span>
            {prereqLinks.length > 0 ? (
              <div className="pg-rel-chips">
                {prereqLinks.map(({ edge, target }) => (
                  <span key={edge.id} className="pg-rel-chip">
                    <button
                      type="button"
                      className="pg-rel-chip-jump"
                      onClick={() => onFocusNode(target.id)}
                    >
                      <i className={`pg-legend-dot is-${target.kind}`} />
                      <span title={target.title}>{target.title}</span>
                    </button>
                    <button
                      type="button"
                      className="pg-rel-chip-del"
                      title="断开前置依赖"
                      onClick={() => onRemoveEdge(edge.id)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <span className="pg-rel-empty">
                {canExpandPrereq ? '暂无前置依赖' : '常识无需再添加前置'}
              </span>
            )}
          </div>

          <div className="pg-rel-block">
            <span className="pg-rel-label">
              支撑 / 应用 ({dependentLinks.length})
            </span>
            {dependentLinks.length > 0 ? (
              <div className="pg-rel-chips">
                {dependentLinks.map(({ edge, other }) => (
                  <span key={edge.id} className="pg-rel-chip">
                    <button
                      type="button"
                      className="pg-rel-chip-jump"
                      onClick={() => onFocusNode(other.id)}
                    >
                      <i className={`pg-legend-dot is-${other.kind}`} />
                      <span title={other.title}>{other.title}</span>
                    </button>
                    <button
                      type="button"
                      className="pg-rel-chip-del"
                      title="断开连线"
                      onClick={() => onRemoveEdge(edge.id)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <span className="pg-rel-empty">暂无下游衍生节点</span>
            )}
          </div>
        </section>

        {/* 4. Inline Definition & KaTeX Formula Summary */}
        <section className="pg-drawer-section">
          <div className="pg-section-head">
            <span>
              <GalaxyIcon name="pen" />
              定义与公式
            </span>
            <div className="pg-mini-seg" role="tablist" aria-label="摘要模式">
              <button
                type="button"
                role="tab"
                aria-selected={summaryMode === 'preview'}
                className={summaryMode === 'preview' ? 'is-active' : ''}
                onClick={() => setSummaryMode('preview')}
              >
                预览
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={summaryMode === 'edit'}
                className={summaryMode === 'edit' ? 'is-active' : ''}
                onClick={() => {
                  setSummaryMode('edit');
                  window.requestAnimationFrame(() =>
                    summaryTextareaRef.current?.focus(),
                  );
                }}
              >
                编写
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={summaryMode === 'split'}
                className={summaryMode === 'split' ? 'is-active' : ''}
                onClick={() => setSummaryMode('split')}
              >
                分栏
              </button>
            </div>
          </div>

          {(summaryMode === 'edit' || summaryMode === 'split') && (
            <div className="pg-summary-fmt-bar">
              <button
                type="button"
                className="pg-fmt-chip"
                onClick={() =>
                  insertSummaryMath(
                    '$',
                    '$',
                    'A\\mathbf{x} = \\lambda\\mathbf{x}',
                  )
                }
              >
                $公式$
              </button>
              <button
                type="button"
                className="pg-fmt-chip"
                onClick={() =>
                  insertSummaryMath(
                    '\n$$\n',
                    '\n$$\n',
                    '\\det(A - \\lambda I) = 0',
                  )
                }
              >
                $$块公式$$
              </button>
              <button
                type="button"
                className="pg-fmt-chip"
                onClick={() => insertSummaryMath('**', '**', '核心定义')}
              >
                加粗
              </button>
            </div>
          )}

          <div className={`pg-summary-box is-${summaryMode}`}>
            {(summaryMode === 'edit' || summaryMode === 'split') && (
              <textarea
                ref={summaryTextareaRef}
                className="pg-summary-textarea"
                rows={4}
                spellCheck={false}
                value={summaryDraft}
                placeholder="输入核心定义、定理或 KaTeX 公式（如 $E = mc^2$ 或 $$A=U\\Sigma V^T$$）…"
                onChange={(e) => {
                  setSummaryDraft(e.target.value);
                  onUpdateNode(node.id, { summaryMarkdown: e.target.value });
                }}
              />
            )}
            {(summaryMode === 'preview' || summaryMode === 'split') && (
              <div
                className="pg-summary-preview-wrap"
                onDoubleClick={() => {
                  if (summaryMode === 'preview') {
                    setSummaryMode('edit');
                    window.requestAnimationFrame(() =>
                      summaryTextareaRef.current?.focus(),
                    );
                  }
                }}
              >
                {summaryDraft.trim() ? (
                  <div
                    className="pg-md-preview markdown-rendered-preview"
                    onClick={handlePreviewLinkClick}
                    dangerouslySetInnerHTML={{ __html: summaryHtml }}
                  />
                ) : (
                  <div className="pg-empty-hint">
                    暂无定义摘要，点击「编写」或双击此处补充公式与要点。
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 5. Reverse-Bound Knowledge Base Documents & Live Preview */}
        <section className="pg-drawer-section is-docs">
          <div className="pg-section-head">
            <span>
              <GalaxyIcon name="doc" />
              绑定文档 · {node.boundDocPaths.length}
            </span>
            <button
              type="button"
              className={`pg-mini-pill-btn${pickerOpen ? ' is-active' : ''}`}
              onClick={() => setPickerOpen((v) => !v)}
            >
              {pickerOpen ? '收起选择' : '+ 绑定文档'}
            </button>
          </div>

          {pickerOpen && (
            <div className="pg-doc-picker">
              <input
                type="search"
                className="pg-input"
                placeholder="搜索知识库文档标题或路径…"
                value={docSearch}
                autoFocus
                onChange={(e) => setDocSearch(e.target.value)}
              />
              <div className="pg-doc-picker-list">
                {searchableDocs.length > 0 ? (
                  searchableDocs.map((doc) => {
                    const norm =
                      normalizeGraphPath(doc.relativePath) ?? doc.relativePath;
                    return (
                      <button
                        key={doc.relativePath}
                        type="button"
                        className="pg-doc-picker-item"
                        onClick={() => {
                          onBindDoc(node.id, norm);
                          setActiveDocPath(norm);
                          setDocSearch('');
                          setPickerOpen(false);
                          setSupportPickerOpen(false);
                        }}
                      >
                        <strong>{doc.title}</strong>
                        <small>{doc.relativePath}</small>
                      </button>
                    );
                  })
                ) : (
                  <div className="pg-empty-hint">没有可绑定的匹配文档</div>
                )}
              </div>
            </div>
          )}

          {node.boundDocPaths.length > 0 ? (
            <>
              <div className="pg-bound-doc-tabs">
                {node.boundDocPaths.map((path) => {
                  const meta = docsByNormPath.get(path);
                  const label =
                    meta?.title ??
                    path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
                  const isActive = activeDocPath === path;
                  return (
                    <div
                      key={path}
                      className={`pg-bound-doc-chip${isActive ? ' is-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="pg-bound-doc-select"
                        title={path}
                        onClick={() => setActiveDocPath(path)}
                      >
                        {label}
                      </button>
                      <button
                        type="button"
                        className="pg-bound-doc-unbind"
                        title="解除绑定（不删除原文档）"
                        onClick={() => onUnbindDoc(node.id, path)}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>

              {activeDocPath && (
                <div className="pg-doc-preview-card">
                  <div className="pg-doc-preview-bar">
                    <span className="pg-doc-preview-path" title={activeDocPath}>
                      {docsByNormPath.get(activeDocPath)?.title ??
                        activeDocPath}
                    </span>
                    <button
                      type="button"
                      className="pg-open-doc-btn"
                      onClick={() => onOpenDocument(activeDocPath)}
                    >
                      在知识库打开编辑 →
                    </button>
                  </div>

                  <div className="pg-doc-preview-body">
                    {loadingDocPath === activeDocPath &&
                    activeDocSource === null ? (
                      <div className="pg-empty-hint">正在加载文档内容…</div>
                    ) : activeDocSource && activeDocSource.trim() ? (
                      <div
                        className="pg-md-preview markdown-rendered-preview"
                        onClick={handlePreviewLinkClick}
                        dangerouslySetInnerHTML={{ __html: activeDocHtml }}
                      />
                    ) : (
                      <div className="pg-empty-hint">
                        该文档暂无正文内容，或文件路径已变更。
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="pg-empty-hint">
              绑定知识库文档后，可在这里直接阅读原文。
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
