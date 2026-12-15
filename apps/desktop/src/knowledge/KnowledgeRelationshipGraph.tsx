import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { libraryApi } from '../library/library-api';
import type { KnowledgeDocumentLocation } from './knowledge-document-location';
import {
  attachDocumentMemosToIndex,
  normalizeGraphPath,
  queryGraph,
  type DocumentNode,
  type GraphFilters,
} from './knowledge-graph-index';
import {
  countMemoChars,
  deleteDocumentMemo,
  dispatchOpenDocumentMemo,
  saveDocumentMemo,
  useDocumentMemos,
} from './document-memo-store';
import {
  relationshipFileId,
  type RelationshipTarget,
} from './knowledge-relationship-model';
import {
  VaultGraphCanvas,
  type GraphColorGroup,
  type VisualGraphEdge,
} from './VaultGraphCanvas';
import {
  DEFAULT_GRAPH_FORCES,
  type GraphForceConfig,
} from './vault-graph-layout.worker';
import { useVaultGraph } from './vault-graph-store';
import type { InlineGraphConfig } from './inline-graph-config';
import './knowledge-relationship-graph.css';
import './document-memo.css';

function escapeFallbackHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderMemoFallbackHtml(markdown: string): string {
  const blocks = markdown.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return blocks
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (
        trimmed.startsWith('$$') &&
        trimmed.endsWith('$$') &&
        trimmed.length > 4
      ) {
        try {
          return katex.renderToString(trimmed.slice(2, -2).trim(), {
            displayMode: true,
            throwOnError: false,
          });
        } catch {
          return `<p>${escapeFallbackHtml(trimmed)}</p>`;
        }
      }
      let safe = escapeFallbackHtml(trimmed);
      safe = safe.replace(/\$([^$\n]+)\$/g, (_, tex: string) => {
        try {
          return katex.renderToString(tex.trim(), {
            displayMode: false,
            throwOnError: false,
          });
        } catch {
          return `$${tex}$`;
        }
      });
      safe = safe
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\n/g, '<br />');
      return `<p>${safe}</p>`;
    })
    .join('');
}

const GRAPH_PREFS_KEY = 'seamind.vault-graph.obsidian-prefs.v1';

const GROUP_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
];

interface PersistedGraphPrefs {
  includeTags: boolean;
  showMemos: boolean;
  existingFilesOnly: boolean;
  showOrphans: boolean;
  showArrows: boolean;
  textFadeThreshold: number;
  nodeSize: number;
  linkThickness: number;
  forces: GraphForceConfig;
  colorGroups: GraphColorGroup[];
}

const DEFAULT_PREFS: PersistedGraphPrefs = {
  includeTags: false,
  showMemos: true,
  existingFilesOnly: false,
  showOrphans: true,
  showArrows: false,
  textFadeThreshold: 0,
  nodeSize: 1,
  linkThickness: 1,
  forces: { ...DEFAULT_GRAPH_FORCES },
  colorGroups: [],
};

function readGraphPrefs(): PersistedGraphPrefs {
  try {
    const raw = localStorage.getItem(GRAPH_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PersistedGraphPrefs>;
    return {
      includeTags: Boolean(parsed.includeTags),
      showMemos: parsed.showMemos !== false,
      existingFilesOnly: Boolean(parsed.existingFilesOnly),
      showOrphans: parsed.showOrphans !== false,
      showArrows: Boolean(parsed.showArrows),
      textFadeThreshold:
        typeof parsed.textFadeThreshold === 'number'
          ? parsed.textFadeThreshold
          : 0,
      nodeSize: typeof parsed.nodeSize === 'number' ? parsed.nodeSize : 1,
      linkThickness:
        typeof parsed.linkThickness === 'number' ? parsed.linkThickness : 1,
      forces: {
        ...DEFAULT_GRAPH_FORCES,
        ...(parsed.forces ?? {}),
      },
      colorGroups: Array.isArray(parsed.colorGroups)
        ? parsed.colorGroups.filter(
            (g): g is GraphColorGroup =>
              Boolean(g) &&
              typeof g.id === 'string' &&
              typeof g.query === 'string' &&
              typeof g.color === 'string',
          )
        : [],
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

interface GraphProps {
  active?: boolean;
  variant?: 'full' | 'sidebar';
  focusedPath?: string;
  onOpen(target: RelationshipTarget): void;
  renderMarkdownPreview?: (markdown: string) => {
    html: string;
    source: string;
  };
  inline?: InlineGraphConfig;
  inlineInstance?: string;
}

export function KnowledgeRelationshipGraph({
  active = true,
  variant = 'full',
  focusedPath,
  onOpen,
  renderMarkdownPreview,
  inline,
  inlineInstance,
}: GraphProps) {
  const isSidebar = variant === 'sidebar';
  const {
    index: baseIndex,
    sources,
    loading,
    failedPaths,
    plans,
    showAttachments,
    store,
  } = useVaultGraph();
  const memos = useDocumentMemos();
  const index = useMemo(
    () => attachDocumentMemosToIndex(baseIndex, memos),
    [baseIndex, memos],
  );

  const [prefs, setPrefs] = useState<PersistedGraphPrefs>(() =>
    readGraphPrefs(),
  );
  const [scope, setScope] = useState<'global' | 'local'>(
    inline?.scope ?? (isSidebar ? 'local' : 'global'),
  );
  const [depth, setDepth] = useState(inline?.depth ?? 1);
  const [showIncoming, setShowIncoming] = useState(
    inline ? inline.showIncoming : true,
  );
  const [showOutgoing, setShowOutgoing] = useState(
    inline ? inline.showOutgoing : true,
  );
  const [neighborLinks, setNeighborLinks] = useState(true);
  const [search, setSearch] = useState('');
  const [showPlans, setShowPlans] = useState(false);
  const [paused, setPaused] = useState(false);
  const [relayout, setRelayout] = useState(0);
  const [recenter, setRecenter] = useState(0);
  const [fitNonce, setFitNonce] = useState(0);
  const [centerPath, setCenterPath] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [edgeId, setEdgeId] = useState<string>();
  const [activeMemoPath, setActiveMemoPath] = useState<string | null>(null);
  const [memoDrawerEditing, setMemoDrawerEditing] = useState(false);
  const [memoDrawerDraft, setMemoDrawerDraft] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openSections, setOpenSections] = useState({
    filters: true,
    groups: false,
    display: true,
    forces: false,
  });
  const [contextMenu, setContextMenu] = useState<{
    node: DocumentNode;
    x: number;
    y: number;
  } | null>(null);
  const [notice, setNotice] = useState('');

  // Timelapse animation state
  const [timelapseActive, setTimelapseActive] = useState(false);
  const [timelapseCutoff, setTimelapseCutoff] = useState<number | null>(null);
  const timelapseRaf = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(GRAPH_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* best-effort persistence */
    }
  }, [prefs]);

  // In sidebar mode, always follow the currently focused document
  useEffect(() => {
    if (isSidebar) {
      setScope('local');
      setCenterPath(undefined);
    }
  }, [isSidebar, focusedPath]);

  // Dismiss right-click menu on outside click / Escape
  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const activePath = focusedPath ? normalizeGraphPath(focusedPath) : undefined;
  const activeId = activePath ? index.byPath.get(activePath)?.id : undefined;
  const configuredPath =
    inline && inline.center !== 'current'
      ? normalizeGraphPath(inline.center)
      : undefined;
  const center = index.byPath.get(
    centerPath ?? configuredPath ?? activePath ?? '',
  );
  const nodes = useMemo(() => [...index.nodes.values()], [index.nodes]);

  const direction: GraphFilters['direction'] =
    showIncoming && showOutgoing
      ? 'all'
      : showIncoming
        ? 'incoming'
        : 'outgoing';

  const view = useMemo(() => {
    if (scope === 'local' && !center) return { nodes: [], edges: [] };
    if (scope === 'local' && !showIncoming && !showOutgoing) {
      return { nodes: center ? [center] : [], edges: [] };
    }
    const showOrphans =
      inline?.showOrphans !== undefined
        ? inline.showOrphans
        : prefs.showOrphans;
    return queryGraph(
      index,
      {
        direction: scope === 'local' ? direction : 'all',
        search,
        orphans: showOrphans ? 'include' : 'hide',
        attachments: showAttachments,
        includeUnresolved: !prefs.existingFilesOnly,
        includeTags: prefs.includeTags,
        includeMemos: prefs.showMemos,
        neighborLinks,
      },
      scope === 'local' ? center?.id : activeId,
      scope === 'local' ? depth : undefined,
    );
  }, [
    index,
    scope,
    center,
    showIncoming,
    showOutgoing,
    inline?.showOrphans,
    prefs.showOrphans,
    prefs.existingFilesOnly,
    prefs.includeTags,
    prefs.showMemos,
    direction,
    search,
    showAttachments,
    neighborLinks,
    activeId,
    depth,
  ]);

  const cacheKey = inline
    ? `inline:${inlineInstance}`
    : isSidebar
      ? `sidebar:${center?.id ?? 'none'}`
      : scope === 'local'
        ? `local:${center?.id ?? 'none'}`
        : 'global';

  const cache = useMemo(
    () => store?.layout(cacheKey) ?? { points: new Map() },
    [store, cacheKey],
  );

  const visibleIds = useMemo(
    () => new Set(view.nodes.map(({ id }) => id)),
    [view.nodes],
  );

  const visualView = useMemo(() => {
    if (!showPlans || !plans.length) return view;
    const byOwner = new Map(
      nodes.map((node) => [relationshipFileId(node.path), node.id]),
    );
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    const edges: VisualGraphEdge[] = plans.flatMap((plan) => {
      const ancestor = planById.get(plan.parentId);
      const sourceId = byOwner.get(
        ancestor
          ? relationshipFileId(ancestor.target.path)
          : plan.parentId.split('/heading:', 1)[0],
      );
      const targetId = index.byPath.get(plan.target.path)?.id;
      if (
        !sourceId ||
        !targetId ||
        !visibleIds.has(sourceId) ||
        !visibleIds.has(targetId)
      )
        return [];
      return [
        {
          id: plan.id,
          sourceId,
          targetId,
          type: 'wikilink',
          weight: 1,
          occurrences: [],
          planTitle: plan.title,
        },
      ];
    });
    return { nodes: view.nodes, edges: [...view.edges, ...edges] };
  }, [index, nodes, plans, showPlans, view, visibleIds]);

  // Timelapse animation loop
  useEffect(() => {
    if (!timelapseActive) {
      cancelAnimationFrame(timelapseRaf.current);
      setTimelapseCutoff(null);
      return;
    }
    const timestamps = visualView.nodes
      .filter((n) => n.type !== 'tag' && n.modifiedAt > 0)
      .map((n) => n.modifiedAt)
      .sort((a, b) => a - b);
    if (timestamps.length < 2) {
      setTimelapseActive(false);
      return;
    }
    const minTs = timestamps[0];
    const maxTs = timestamps[timestamps.length - 1];
    const durationMs = 5200;
    const startTime = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      setTimelapseCutoff(minTs + (maxTs - minTs) * t);
      if (t < 1) {
        timelapseRaf.current = requestAnimationFrame(tick);
      } else {
        setTimelapseActive(false);
      }
    };
    timelapseRaf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(timelapseRaf.current);
  }, [timelapseActive, visualView.nodes]);

  const activeEdge: VisualGraphEdge | undefined = edgeId
    ? (visualView.edges.find((item) => item.id === edgeId) ??
      index.edges.find((item) => item.id === edgeId) ??
      index.memoEdges?.find((item) => item.id === edgeId))
    : undefined;

  const activeMemoRecord = activeMemoPath
    ? (memos.get(activeMemoPath) ?? null)
    : null;
  const activeMemoParent = activeMemoPath
    ? (index.byPath.get(activeMemoPath) ?? null)
    : null;
  const activeMemoHtml = useMemo(() => {
    if (!activeMemoRecord || memoDrawerEditing) return '';
    if (renderMarkdownPreview) {
      return renderMarkdownPreview(activeMemoRecord.content).html;
    }
    return renderMemoFallbackHtml(activeMemoRecord.content);
  }, [activeMemoRecord, memoDrawerEditing, renderMarkdownPreview]);

  useEffect(() => {
    if (activeMemoPath && !activeMemoRecord && !memoDrawerEditing) {
      setActiveMemoPath(null);
    }
  }, [activeMemoPath, activeMemoRecord, memoDrawerEditing]);

  function openMemoDrawer(docPath: string, startEditing = false) {
    const norm = normalizeGraphPath(docPath) ?? docPath;
    const rec = memos.get(norm);
    setActiveMemoPath(norm);
    setMemoDrawerDraft(rec?.content ?? '');
    setMemoDrawerEditing(startEditing);
    setEdgeId(undefined);
  }

  async function openSystemFile(node: DocumentNode, reveal: boolean) {
    try {
      await libraryApi.openGraphFile({ relativePath: node.path, reveal });
      setNotice('');
    } catch (error) {
      setNotice(String(error));
    }
  }

  function openNode(node: DocumentNode) {
    setSelectedId(node.id);
    if (node.type === 'memo') {
      openMemoDrawer(node.memoDocPath ?? node.path, false);
      return;
    }
    if (node.type === 'tag') {
      setSearch(`tag:${node.title}`);
      setSettingsOpen(true);
      return;
    }
    if (node.type === 'attachment') {
      void openSystemFile(node, false);
      return;
    }
    if (node.type === 'unresolved') {
      onOpen({ path: node.path });
      return;
    }
    if (scope === 'local' && center && node.id !== center.id) {
      const outgoing = index.outgoingIndex
        .get(center.id)
        ?.find((item) => item.targetId === node.id);
      const anchor = outgoing?.occurrences.find(
        (item) => item.heading || item.blockId,
      );
      if (anchor) {
        onOpen({
          path: node.path,
          location: {
            kind: 'anchor',
            anchor: anchor.blockId ? `^${anchor.blockId}` : anchor.heading!,
          },
        });
        return;
      }
      const citation = index.incomingIndex
        .get(center.id)
        ?.find((item) => item.sourceId === node.id)?.occurrences[0];
      if (citation) {
        onOpen({
          path: node.path,
          location: {
            kind: 'line',
            lineIndex: citation.line,
            context: citation.context,
          },
        });
        return;
      }
    }
    onOpen({ path: node.path });
  }

  function openFile(node: DocumentNode, location?: KnowledgeDocumentLocation) {
    setSelectedId(node.id);
    if (node.type === 'attachment') void openSystemFile(node, false);
    else onOpen({ path: node.path, location });
  }

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const addColorGroup = () => {
    const color =
      GROUP_PALETTE[prefs.colorGroups.length % GROUP_PALETTE.length];
    setPrefs((prev) => ({
      ...prev,
      colorGroups: [
        ...prev.colorGroups,
        {
          id: `grp-${Date.now().toString(36)}`,
          query: '',
          color,
        },
      ],
    }));
  };

  const updateColorGroup = (
    id: string,
    patch: Partial<Pick<GraphColorGroup, 'query' | 'color'>>,
  ) => {
    setPrefs((prev) => ({
      ...prev,
      colorGroups: prev.colorGroups.map((g) =>
        g.id === id ? { ...g, ...patch } : g,
      ),
    }));
  };

  const removeColorGroup = (id: string) => {
    setPrefs((prev) => ({
      ...prev,
      colorGroups: prev.colorGroups.filter((g) => g.id !== id),
    }));
  };

  const unresolvedCount = index.unresolvedNodes.size;
  const memoCount = index.memoNodes?.size ?? 0;
  const readScope = inline
    ? '正文关系图'
    : scope === 'local'
      ? '局部图谱'
      : '全局图谱';

  return (
    <section
      className={`vault-graph${inline ? ' is-inline' : ''}${isSidebar ? ' is-sidebar' : ''}`}
      aria-label={readScope}
    >
      <div className="vault-graph-workspace">
        <VaultGraphCanvas
          view={visualView}
          cache={cache}
          current={scope === 'local' ? center?.id : activeId}
          selected={selectedId}
          recenter={recenter}
          fitNonce={fitNonce}
          relayout={relayout}
          active={active}
          inline={Boolean(inline)}
          paused={paused}
          showEdges={true}
          showArrows={prefs.showArrows}
          nodeSize={prefs.nodeSize}
          linkThickness={prefs.linkThickness}
          textFadeThreshold={prefs.textFadeThreshold}
          forces={prefs.forces}
          colorGroups={prefs.colorGroups}
          timelapseCutoff={timelapseCutoff}
          sources={sources}
          onOpen={(node) => openNode(node)}
          onNodeMenu={(node, pos) => setContextMenu({ node, ...pos })}
          onEdge={(edge) => setEdgeId(edge.id)}
        />

        {/* Top-Left Minimal Floating HUD */}
        <div className="vault-graph-hud-left">
          {!inline && !isSidebar && (
            <div
              className="vault-graph-scope-pill"
              role="group"
              aria-label="图谱范围"
            >
              <button
                type="button"
                className={scope === 'global' ? 'is-active' : ''}
                onClick={() => {
                  setScope('global');
                  setEdgeId(undefined);
                }}
              >
                全局
              </button>
              <button
                type="button"
                className={scope === 'local' ? 'is-active' : ''}
                onClick={() => {
                  setScope('local');
                  setEdgeId(undefined);
                }}
              >
                局部
              </button>
            </div>
          )}
          <span className="vault-graph-stat-pill">
            {loading
              ? '索引中…'
              : `${visualView.nodes.length} 节点 · ${visualView.edges.length} 关系${memoCount > 0 && prefs.showMemos ? ` · ${memoCount} 小记` : ''}`}
            {scope === 'local' && center ? ` · ${center.title}` : ''}
          </span>
          {!inline &&
            !isSidebar &&
            unresolvedCount > 0 &&
            prefs.existingFilesOnly && (
              <button
                type="button"
                className="vault-graph-ghost-hint"
                title="显示未创建的幽灵节点"
                onClick={() =>
                  setPrefs((p) => ({ ...p, existingFilesOnly: false }))
                }
              >
                +{unresolvedCount} 未创建
              </button>
            )}
          {failedPaths.length > 0 && (
            <button
              type="button"
              className="vault-graph-ghost-hint"
              title={failedPaths.join('\n')}
              onClick={() => store?.retry()}
            >
              {failedPaths.length} 个读取失败 · 重试
            </button>
          )}
        </div>

        {/* Top-Right Compact Floating Icon Actions */}
        {!inline && (
          <div className="vault-graph-hud-right">
            {!isSidebar && (
              <button
                type="button"
                className={`vault-graph-icon-btn${timelapseActive ? ' is-active' : ''}`}
                title={timelapseActive ? '停止演化动画' : '播放知识演化动画'}
                aria-label="演化动画"
                onClick={() => setTimelapseActive((v) => !v)}
              >
                {timelapseActive ? '⏹' : '▶'}
              </button>
            )}
            <button
              type="button"
              className="vault-graph-icon-btn"
              title="定位当前文档"
              aria-label="定位当前文档"
              disabled={!activeId}
              onClick={() => {
                setCenterPath(undefined);
                setSelectedId(activeId);
                setRecenter((n) => n + 1);
              }}
            >
              ◎
            </button>
            <button
              type="button"
              className="vault-graph-icon-btn"
              title="重新舒展布局"
              aria-label="重新布局"
              onClick={() => {
                setPaused(false);
                setRelayout((n) => n + 1);
              }}
            >
              ↺
            </button>
            <button
              type="button"
              className={`vault-graph-icon-btn${settingsOpen ? ' is-active' : ''}`}
              title="图谱设置"
              aria-label="图谱设置"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((v) => !v)}
            >
              ⚙
            </button>
          </div>
        )}

        {/* Obsidian Floating 4-Section Settings Popover */}
        {settingsOpen && !inline && (
          <aside
            className="vault-graph-settings-panel"
            aria-label="图谱设置面板"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <header className="vault-graph-settings-head">
              <strong>{scope === 'local' ? '局部图谱设置' : '图谱设置'}</strong>
              <button
                type="button"
                className="vault-graph-close-btn"
                aria-label="关闭设置"
                onClick={() => setSettingsOpen(false)}
              >
                ×
              </button>
            </header>

            <div className="vault-graph-settings-scroll">
              {/* 1. Filters */}
              <section className="vault-graph-accordion">
                <button
                  type="button"
                  className="vault-graph-accordion-head"
                  aria-expanded={openSections.filters}
                  onClick={() => toggleSection('filters')}
                >
                  <span>{openSections.filters ? '▾' : '▸'} 筛选</span>
                </button>
                {openSections.filters && (
                  <div className="vault-graph-accordion-body">
                    <input
                      type="search"
                      className="vault-graph-query-input"
                      aria-label="图谱搜索"
                      placeholder="搜索或 path: / tag: / file: / -排除"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {scope === 'local' && (
                      <>
                        <label className="vault-graph-slider-row">
                          <span>深度</span>
                          <input
                            type="range"
                            min={1}
                            max={5}
                            step={1}
                            value={depth}
                            onChange={(e) => setDepth(e.target.valueAsNumber)}
                          />
                          <small>{depth}</small>
                        </label>
                        <label className="vault-graph-toggle-row">
                          <span>入链（反向链接）</span>
                          <input
                            type="checkbox"
                            checked={showIncoming}
                            onChange={(e) => setShowIncoming(e.target.checked)}
                          />
                        </label>
                        <label className="vault-graph-toggle-row">
                          <span>出链</span>
                          <input
                            type="checkbox"
                            checked={showOutgoing}
                            onChange={(e) => setShowOutgoing(e.target.checked)}
                          />
                        </label>
                        <label className="vault-graph-toggle-row">
                          <span>邻居间连线</span>
                          <input
                            type="checkbox"
                            checked={neighborLinks}
                            onChange={(e) => setNeighborLinks(e.target.checked)}
                          />
                        </label>
                      </>
                    )}
                    <label className="vault-graph-toggle-row">
                      <span>阅读小记（仅显示有字数）</span>
                      <input
                        type="checkbox"
                        checked={prefs.showMemos}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            showMemos: e.target.checked,
                          }))
                        }
                      />
                    </label>
                    <label className="vault-graph-toggle-row">
                      <span>标签（#Tag 节点）</span>
                      <input
                        type="checkbox"
                        checked={prefs.includeTags}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            includeTags: e.target.checked,
                          }))
                        }
                      />
                    </label>
                    <label className="vault-graph-toggle-row">
                      <span>附件</span>
                      <input
                        type="checkbox"
                        checked={showAttachments}
                        onChange={(e) =>
                          store?.setAttachments(e.target.checked)
                        }
                      />
                    </label>
                    <label className="vault-graph-toggle-row">
                      <span>仅已有文件（隐藏幽灵节点）</span>
                      <input
                        type="checkbox"
                        checked={prefs.existingFilesOnly}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            existingFilesOnly: e.target.checked,
                          }))
                        }
                      />
                    </label>
                    <label className="vault-graph-toggle-row">
                      <span>孤立文件</span>
                      <input
                        type="checkbox"
                        checked={prefs.showOrphans}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            showOrphans: e.target.checked,
                          }))
                        }
                      />
                    </label>
                    {plans.length > 0 && (
                      <label className="vault-graph-toggle-row">
                        <span>规划关系</span>
                        <input
                          type="checkbox"
                          checked={showPlans}
                          onChange={(e) => setShowPlans(e.target.checked)}
                        />
                      </label>
                    )}
                  </div>
                )}
              </section>

              {/* 2. Groups */}
              <section className="vault-graph-accordion">
                <button
                  type="button"
                  className="vault-graph-accordion-head"
                  aria-expanded={openSections.groups}
                  onClick={() => toggleSection('groups')}
                >
                  <span>
                    {openSections.groups ? '▾' : '▸'} 分组着色
                    {prefs.colorGroups.length > 0
                      ? ` (${prefs.colorGroups.length})`
                      : ''}
                  </span>
                </button>
                {openSections.groups && (
                  <div className="vault-graph-accordion-body">
                    {prefs.colorGroups.map((group) => (
                      <div className="vault-graph-group-row" key={group.id}>
                        <input
                          type="text"
                          className="vault-graph-group-query"
                          placeholder="path:目录 或 tag:#标签"
                          value={group.query}
                          onChange={(e) =>
                            updateColorGroup(group.id, {
                              query: e.target.value,
                            })
                          }
                        />
                        <input
                          type="color"
                          className="vault-graph-group-color"
                          aria-label="分组颜色"
                          value={group.color}
                          onChange={(e) =>
                            updateColorGroup(group.id, {
                              color: e.target.value,
                            })
                          }
                        />
                        <button
                          type="button"
                          className="vault-graph-group-remove"
                          title="删除分组"
                          onClick={() => removeColorGroup(group.id)}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="vault-graph-panel-btn"
                      onClick={addColorGroup}
                    >
                      + 新建分组
                    </button>
                  </div>
                )}
              </section>

              {/* 3. Display */}
              <section className="vault-graph-accordion">
                <button
                  type="button"
                  className="vault-graph-accordion-head"
                  aria-expanded={openSections.display}
                  onClick={() => toggleSection('display')}
                >
                  <span>{openSections.display ? '▾' : '▸'} 显示</span>
                </button>
                {openSections.display && (
                  <div className="vault-graph-accordion-body">
                    <label className="vault-graph-toggle-row">
                      <span>箭头</span>
                      <input
                        type="checkbox"
                        checked={prefs.showArrows}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            showArrows: e.target.checked,
                          }))
                        }
                      />
                    </label>
                    <label className="vault-graph-slider-row">
                      <span>文字淡出阈值</span>
                      <input
                        type="range"
                        min={-3}
                        max={3}
                        step={0.2}
                        value={prefs.textFadeThreshold}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            textFadeThreshold: e.target.valueAsNumber,
                          }))
                        }
                      />
                      <small>{prefs.textFadeThreshold.toFixed(1)}</small>
                    </label>
                    <label className="vault-graph-slider-row">
                      <span>节点大小</span>
                      <input
                        type="range"
                        min={0.5}
                        max={2.4}
                        step={0.1}
                        value={prefs.nodeSize}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            nodeSize: e.target.valueAsNumber,
                          }))
                        }
                      />
                      <small>{prefs.nodeSize.toFixed(1)}</small>
                    </label>
                    <label className="vault-graph-slider-row">
                      <span>连线粗细</span>
                      <input
                        type="range"
                        min={0.5}
                        max={4}
                        step={0.1}
                        value={prefs.linkThickness}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            linkThickness: e.target.valueAsNumber,
                          }))
                        }
                      />
                      <small>{prefs.linkThickness.toFixed(1)}</small>
                    </label>
                    <div className="vault-graph-panel-actions">
                      <button
                        type="button"
                        className="vault-graph-panel-btn"
                        onClick={() => setTimelapseActive((v) => !v)}
                      >
                        {timelapseActive ? '⏹ 停止动画' : '▶ 演化动画'}
                      </button>
                      <button
                        type="button"
                        className="vault-graph-panel-btn"
                        onClick={() => setFitNonce((n) => n + 1)}
                      >
                        适配全图
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* 4. Forces */}
              <section className="vault-graph-accordion">
                <button
                  type="button"
                  className="vault-graph-accordion-head"
                  aria-expanded={openSections.forces}
                  onClick={() => toggleSection('forces')}
                >
                  <span>{openSections.forces ? '▾' : '▸'} 力学</span>
                </button>
                {openSections.forces && (
                  <div className="vault-graph-accordion-body">
                    <label className="vault-graph-slider-row">
                      <span>向心力</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.04}
                        value={prefs.forces.centerForce}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            forces: {
                              ...p.forces,
                              centerForce: e.target.valueAsNumber,
                            },
                          }))
                        }
                      />
                      <small>{prefs.forces.centerForce.toFixed(2)}</small>
                    </label>
                    <label className="vault-graph-slider-row">
                      <span>排斥力</span>
                      <input
                        type="range"
                        min={1}
                        max={20}
                        step={0.5}
                        value={prefs.forces.repelForce}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            forces: {
                              ...p.forces,
                              repelForce: e.target.valueAsNumber,
                            },
                          }))
                        }
                      />
                      <small>{prefs.forces.repelForce.toFixed(1)}</small>
                    </label>
                    <label className="vault-graph-slider-row">
                      <span>连线拉力</span>
                      <input
                        type="range"
                        min={0.05}
                        max={1}
                        step={0.05}
                        value={prefs.forces.linkForce}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            forces: {
                              ...p.forces,
                              linkForce: e.target.valueAsNumber,
                            },
                          }))
                        }
                      />
                      <small>{prefs.forces.linkForce.toFixed(2)}</small>
                    </label>
                    <label className="vault-graph-slider-row">
                      <span>连线距离</span>
                      <input
                        type="range"
                        min={40}
                        max={320}
                        step={10}
                        value={prefs.forces.linkDistance}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            forces: {
                              ...p.forces,
                              linkDistance: e.target.valueAsNumber,
                            },
                          }))
                        }
                      />
                      <small>{prefs.forces.linkDistance}</small>
                    </label>
                    <div className="vault-graph-panel-actions">
                      <button
                        type="button"
                        className="vault-graph-panel-btn"
                        onClick={() => setPaused((v) => !v)}
                      >
                        {paused ? '继续物理' : '暂停物理'}
                      </button>
                      <button
                        type="button"
                        className="vault-graph-panel-btn"
                        onClick={() =>
                          setPrefs((p) => ({
                            ...p,
                            forces: { ...DEFAULT_GRAPH_FORCES },
                          }))
                        }
                      >
                        恢复默认
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </aside>
        )}

        {/* Click-on-Memo Rich Markdown & KaTeX Reader / Quick-Edit Drawer */}
        {activeMemoPath && (activeMemoRecord || memoDrawerEditing) && (
          <aside
            className="vault-graph-memo-drawer"
            aria-label="关系星图小记预览"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <header className="vault-graph-memo-head">
              <div className="vault-graph-memo-head-title">
                <span className="doc-memo-pill">小记</span>
                <strong
                  title={
                    activeMemoParent?.title ??
                    activeMemoRecord?.docTitle ??
                    activeMemoPath
                  }
                >
                  {activeMemoParent?.title ??
                    activeMemoRecord?.docTitle ??
                    activeMemoPath}
                </strong>
              </div>
              <div className="vault-graph-memo-head-tools">
                <button
                  type="button"
                  className="doc-memo-foot-btn"
                  onClick={() => {
                    if (memoDrawerEditing) {
                      setMemoDrawerEditing(false);
                      if (!memos.has(activeMemoPath)) {
                        setActiveMemoPath(null);
                      }
                    } else {
                      setMemoDrawerDraft(activeMemoRecord?.content ?? '');
                      setMemoDrawerEditing(true);
                    }
                  }}
                >
                  {memoDrawerEditing ? '预览' : '编辑'}
                </button>
                <button
                  type="button"
                  className="vault-graph-close-btn"
                  aria-label="关闭小记预览"
                  onClick={() => {
                    setMemoDrawerEditing(false);
                    setActiveMemoPath(null);
                  }}
                >
                  ×
                </button>
              </div>
            </header>

            <div className="vault-graph-memo-body">
              {memoDrawerEditing ? (
                <textarea
                  className="vault-graph-memo-editor"
                  value={memoDrawerDraft}
                  spellCheck={false}
                  autoFocus
                  placeholder="支持 Markdown 与 KaTeX 数学公式（清空后将自动从星图移除）…"
                  aria-label="在星图中编辑文档小记"
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setMemoDrawerDraft(nextVal);
                    saveDocumentMemo(
                      activeMemoPath,
                      nextVal,
                      activeMemoParent?.title ?? activeMemoRecord?.docTitle,
                    );
                  }}
                />
              ) : (
                <div
                  className="doc-memo-preview markdown-rendered-preview"
                  dangerouslySetInnerHTML={{ __html: activeMemoHtml }}
                />
              )}
            </div>

            <footer className="vault-graph-memo-foot">
              <span>
                {countMemoChars(
                  memoDrawerEditing
                    ? memoDrawerDraft
                    : (activeMemoRecord?.content ?? ''),
                )}{' '}
                字
              </span>
              <div className="vault-graph-memo-foot-actions">
                {activeMemoRecord && (
                  <button
                    type="button"
                    className="doc-memo-foot-btn is-danger"
                    onClick={() => {
                      deleteDocumentMemo(activeMemoPath);
                      setMemoDrawerEditing(false);
                      setActiveMemoPath(null);
                    }}
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  className="doc-memo-foot-btn"
                  onClick={() => {
                    const targetPath = activeMemoPath;
                    setMemoDrawerEditing(false);
                    setActiveMemoPath(null);
                    onOpen({ path: targetPath });
                    window.setTimeout(
                      () => dispatchOpenDocumentMemo(targetPath),
                      80,
                    );
                  }}
                >
                  打开文档与小记
                </button>
              </div>
            </footer>
          </aside>
        )}

        {/* Click-on-Edge Citation Inspector */}
        {activeEdge && (
          <aside className="vault-graph-edge-drawer" aria-label="关系引用详情">
            <header className="vault-graph-settings-head">
              <strong>引用详情</strong>
              <button
                type="button"
                className="vault-graph-close-btn"
                onClick={() => setEdgeId(undefined)}
              >
                ×
              </button>
            </header>
            {(() => {
              const source =
                index.nodes.get(activeEdge.sourceId) ??
                index.unresolvedNodes.get(activeEdge.sourceId) ??
                index.memoNodes?.get(activeEdge.sourceId);
              const target =
                index.nodes.get(activeEdge.targetId) ??
                index.unresolvedNodes.get(activeEdge.targetId) ??
                index.tagNodes.get(activeEdge.targetId) ??
                index.memoNodes?.get(activeEdge.targetId);
              if (!source || !target) return null;
              return (
                <div className="vault-graph-edge-body">
                  <p className="vault-graph-edge-title">
                    {source.title} → {target.title}
                  </p>
                  {(source.type === 'memo' || target.type === 'memo') && (
                    <button
                      type="button"
                      className="vault-graph-edge-occ"
                      onClick={() => {
                        const memoNode =
                          target.type === 'memo' ? target : source;
                        openMemoDrawer(memoNode.memoDocPath ?? memoNode.path);
                      }}
                    >
                      <small>文档绑定小记</small>
                      <span>点击查看已渲染的小记心得内容</span>
                    </button>
                  )}
                  {activeEdge.occurrences.map((item, ordinal) => (
                    <button
                      key={ordinal}
                      type="button"
                      className="vault-graph-edge-occ"
                      onClick={() =>
                        openFile(source, {
                          kind: 'line',
                          lineIndex: item.line,
                          context: item.context,
                        })
                      }
                    >
                      <small>第 {item.line + 1} 行</small>
                      <span>{item.context || item.raw}</span>
                    </button>
                  ))}
                </div>
              );
            })()}
          </aside>
        )}

        {/* Empty State */}
        {!loading && visualView.nodes.length === 0 && (
          <div className="vault-graph-empty">
            {scope === 'local' && !center
              ? '请先打开一篇文档以查看局部图谱。'
              : '当前筛选条件下没有可显示的节点。'}
          </div>
        )}

        {notice && (
          <div className="vault-graph-notice" role="status">
            {notice}
          </div>
        )}

        {/* Right-Click Node Context Menu */}
        {contextMenu && (
          <div
            className="vault-graph-context-menu"
            role="menu"
            style={{
              left: Math.min(contextMenu.x, window.innerWidth - 188),
              top: Math.min(contextMenu.y, window.innerHeight - 170),
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const node = contextMenu.node;
                setContextMenu(null);
                openNode(node);
              }}
            >
              {contextMenu.node.type === 'memo'
                ? '查看小记内容'
                : contextMenu.node.type === 'unresolved'
                  ? '创建并打开笔记'
                  : contextMenu.node.type === 'tag'
                    ? `按标签 ${contextMenu.node.title} 筛选`
                    : '打开笔记'}
            </button>
            {contextMenu.node.type === 'memo' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetPath =
                    contextMenu.node.memoDocPath ?? contextMenu.node.path;
                  setContextMenu(null);
                  onOpen({ path: targetPath });
                  window.setTimeout(
                    () => dispatchOpenDocumentMemo(targetPath),
                    80,
                  );
                }}
              >
                打开绑定文档与小记
              </button>
            )}
            {contextMenu.node.type !== 'tag' &&
              contextMenu.node.type !== 'unresolved' &&
              contextMenu.node.type !== 'memo' && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const node = contextMenu.node;
                    setContextMenu(null);
                    setScope('local');
                    setCenterPath(node.path);
                    setSelectedId(node.id);
                  }}
                >
                  设为局部图谱中心
                </button>
              )}
            {contextMenu.node.type !== 'tag' &&
              contextMenu.node.type !== 'unresolved' &&
              contextMenu.node.type !== 'memo' && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const node = contextMenu.node;
                    setContextMenu(null);
                    void openSystemFile(node, true);
                  }}
                >
                  在系统文件夹中显示
                </button>
              )}
          </div>
        )}
      </div>
    </section>
  );
}
