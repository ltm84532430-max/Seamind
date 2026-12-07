import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Theme } from '../../../app/app-storage';
import type { ProviderSettings } from '../../../app/app-storage';
import {
  CODE_LOGIC_NODE_META,
  type CodeLogicGroup,
  type CodeLogicHostSlot,
  type CodeLogicNode,
  type CodeLogicNodeKind,
} from '../domain/types';
import { auditGraphDrift, splitSourceLines } from '../domain/anchor-guard';
import { exportLogicGraphImage } from '../algorithms/export-renderer';
import { buildStaticCodeLogicGraph } from '../algorithms/static-analyzer';
import {
  computeGroupBounds,
  layoutLogicGraph,
} from '../algorithms/sugiyama-layout';
import { synthesizeLogicGraphWithAgent } from '../application/agent-graph-synthesizer';
import {
  clearLocateCodeAnchor,
  closeLogicGraphDock,
  dispatchLocateCodeAnchor,
  openLogicGraphDock,
  setLogicGraphFocusedNode,
  toggleLogicGraphMaximized,
  useLogicGraphDockState,
} from '../application/logic-graph-bus';
import {
  deleteLogicGraph,
  getLogicGraphByOwnerKey,
  saveLogicGraph,
} from '../persistence/logic-graph-store';
import { CodeLogicGraphCanvas } from './CodeLogicGraphCanvas';
import './code-logic-graph.css';

export interface CodeLogicDockPanelProps {
  theme: Theme;
  hostSlot: CodeLogicHostSlot;
  provider?: ProviderSettings;
  embeddedInFocus?: boolean;
}

const FILTER_KINDS: ReadonlyArray<{
  id: CodeLogicNodeKind | 'all';
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'source', label: '数据源' },
  { id: 'cte', label: 'CTE' },
  { id: 'function', label: '函数' },
  { id: 'transform', label: '变换' },
  { id: 'branch', label: '分支' },
  { id: 'loop', label: '循环' },
  { id: 'bus', label: '总线' },
  { id: 'sink', label: '产出' },
];

function IconSparkle() {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">
      <path
        d="M7 1.4l1.2 3.4 3.4 1.2-3.4 1.2L7 10.6 5.8 7.2 2.4 6l3.4-1.2L7 1.4z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconFilter() {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">
      <path
        d="M1.8 3h10.4L8.4 7.4v3.4l-2.8 1.2V7.4L1.8 3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconMoreDots() {
  return (
    <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
      <circle cx="3" cy="7" r="1.15" fill="currentColor" />
      <circle cx="7" cy="7" r="1.15" fill="currentColor" />
      <circle cx="11" cy="7" r="1.15" fill="currentColor" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
      <path
        d="M3.5 3.5l7 7M10.5 3.5l-7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconSync() {
  return (
    <svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">
      <path
        d="M11.4 6.2A4.6 4.6 0 0 0 3.2 4.3M2.6 7.8a4.6 4.6 0 0 0 8.2 1.9M11.5 2.8v3.4H8.1M2.5 11.2V7.8h3.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BlueprintEmptyIllustration() {
  return (
    <svg
      className="lg-empty-schematic"
      viewBox="0 0 132 76"
      width="132"
      height="76"
      aria-hidden="true"
    >
      <rect
        x="8"
        y="10"
        width="38"
        height="20"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.45"
      />
      <line
        x1="10"
        y1="10"
        x2="10"
        y2="30"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeOpacity="0.65"
      />
      <line
        x1="16"
        y1="18"
        x2="38"
        y2="18"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.45"
      />
      <line
        x1="16"
        y1="23"
        x2="31"
        y2="23"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.28"
      />

      <rect
        x="48"
        y="44"
        width="38"
        height="20"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.55"
      />
      <line
        x1="50"
        y1="44"
        x2="50"
        y2="64"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeOpacity="0.75"
      />
      <line
        x1="56"
        y1="52"
        x2="78"
        y2="52"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.45"
      />
      <line
        x1="56"
        y1="57"
        x2="72"
        y2="57"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.28"
      />

      <rect
        x="86"
        y="10"
        width="38"
        height="20"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.45"
      />
      <line
        x1="88"
        y1="10"
        x2="88"
        y2="30"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeOpacity="0.65"
      />
      <line
        x1="94"
        y1="18"
        x2="116"
        y2="18"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.45"
      />
      <line
        x1="94"
        y1="23"
        x2="108"
        y2="23"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.28"
      />

      <path
        d="M27 30v7h34v7M105 30v7H73v7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeDasharray="3 2.5"
        strokeOpacity="0.5"
      />
      <circle cx="27" cy="30" r="2" fill="currentColor" fillOpacity="0.6" />
      <circle cx="105" cy="30" r="2" fill="currentColor" fillOpacity="0.6" />
      <circle cx="61" cy="44" r="2" fill="currentColor" fillOpacity="0.6" />
      <circle cx="73" cy="44" r="2" fill="currentColor" fillOpacity="0.6" />
    </svg>
  );
}

export function CodeLogicDockPanel({
  theme,
  hostSlot,
  provider,
  embeddedInFocus = false,
}: CodeLogicDockPanelProps) {
  const dock = useLogicGraphDockState();
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<CodeLogicNodeKind | 'all'>(
    'all',
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [cursorFollow, setCursorFollow] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && moreMenuRef.current?.contains(target)) return;
      setMoreMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);

  const rawDoc = useMemo(() => {
    if ((!dock.open && !embeddedInFocus) || !dock.ownerKey) return null;
    // Reading dock.revision ensures immediate re-read on store updates
    void dock.revision;
    return getLogicGraphByOwnerKey(dock.ownerKey);
  }, [dock.open, dock.ownerKey, dock.revision, embeddedInFocus]);

  // Always pass full dock.cells to auditGraphDrift so live notebook cellIndex (e.g. C5) stays exact!
  const driftAudit = useMemo(() => {
    if (!rawDoc) return null;
    if (dock.cells.length === 0) {
      return {
        healedGraph: rawDoc,
        nodeDriftById: {},
        syncedCount: rawDoc.nodes.length,
        reanchoredCount: 0,
        driftedCount: 0,
        missingCount: 0,
        isStale: false,
      };
    }
    return auditGraphDrift(rawDoc, dock.cells);
  }, [rawDoc, dock.cells]);

  const doc = driftAudit?.healedGraph ?? null;
  const hasGraph = Boolean(doc && doc.nodes.length > 0);

  // Scoped cell & line telemetry for the institutional empty blueprint launchpad
  const scopeStats = useMemo(() => {
    const scoped =
      dock.scope === 'cell' && dock.scopeCellId
        ? dock.cells.filter((c) => c.id === dock.scopeCellId)
        : dock.scope === 'group' && dock.scopeGroupId
          ? dock.cells.filter(
              (c) =>
                c.groupId === dock.scopeGroupId && c.source.trim().length > 0,
            )
          : dock.cells.filter(
              (c) => c.kind === 'code' && c.source.trim().length > 0,
            );
    const totalLines = scoped.reduce(
      (sum, c) => sum + splitSourceLines(c.source).length,
      0,
    );
    return { cellCount: scoped.length, totalLines };
  }, [dock.cells, dock.scope, dock.scopeCellId, dock.scopeGroupId]);

  // Only show node-kind filter chips that actually exist in the current graph
  const visibleFilterKinds = useMemo(() => {
    if (!doc || doc.nodes.length === 0) return FILTER_KINDS.slice(0, 1);
    const present = new Set<CodeLogicNodeKind>();
    for (const node of doc.nodes) present.add(node.kind);
    return FILTER_KINDS.filter(
      (item) => item.id === 'all' || present.has(item.id),
    );
  }, [doc]);

  const activeKindFilter: CodeLogicNodeKind | 'all' =
    kindFilter === 'all' ||
    visibleFilterKinds.some((item) => item.id === kindFilter)
      ? kindFilter
      : 'all';

  const hasActiveFilter =
    searchQuery.trim().length > 0 || activeKindFilter !== 'all';

  const handleRebuildStatic = useCallback(
    (nextScope?: 'file' | 'group' | 'cell') => {
      if (!dock.ownerKey || dock.cells.length === 0) return;
      const scope = nextScope ?? dock.scope;
      const rebuilt = buildStaticCodeLogicGraph({
        ownerKind: dock.ownerKind,
        ownerId: dock.ownerId,
        title: dock.title || '代码文件',
        cells: dock.cells,
        scope,
        scopeGroupId: scope === 'group' ? dock.scopeGroupId : null,
        scopeCellId: scope === 'cell' ? dock.scopeCellId : null,
        direction: doc?.direction ?? 'TB',
      });
      if (rebuilt.nodes.length === 0) {
        setExportNotice('当前代码仅含导入/配置或为空，无可绘制的执行节点');
        window.setTimeout(() => setExportNotice(null), 2400);
        return;
      }
      if (!dock.open) {
        openLogicGraphDock({
          ownerKind: dock.ownerKind,
          ownerId: dock.ownerId,
          tabId: dock.tabId,
          title: dock.title || '代码文件',
          cells: dock.cells,
          scope,
          scopeGroupId: scope === 'group' ? dock.scopeGroupId : null,
          scopeCellId: scope === 'cell' ? dock.scopeCellId : null,
          forceStaticRebuild: true,
        });
      } else {
        saveLogicGraph(rebuilt);
      }
      setAiError(null);
    },
    [
      doc?.direction,
      dock.cells,
      dock.open,
      dock.ownerId,
      dock.ownerKind,
      dock.ownerKey,
      dock.scope,
      dock.scopeCellId,
      dock.scopeGroupId,
      dock.tabId,
      dock.title,
    ],
  );

  const handleSynthesizeWithAi = useCallback(async () => {
    if (!dock.ownerKey || dock.cells.length === 0 || aiBusy) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusy(true);
    setAiError(null);
    try {
      await synthesizeLogicGraphWithAgent({
        ownerKind: dock.ownerKind,
        ownerId: dock.ownerId,
        title: dock.title || '代码文件',
        cells: dock.cells,
        scope: dock.scope,
        scopeGroupId: dock.scopeGroupId,
        scopeCellId: dock.scopeCellId,
        existingGraph: doc,
        provider: {
          baseUrl: provider?.baseUrl || 'https://api.openai.com/v1',
          model: provider?.model || 'gpt-4o-mini',
        },
        signal: controller.signal,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setAiError(
          err instanceof Error ? err.message : 'AI 语义逻辑图生成失败。',
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setAiBusy(false);
      }
    }
  }, [
    aiBusy,
    doc,
    dock.cells,
    dock.ownerId,
    dock.ownerKind,
    dock.ownerKey,
    dock.scope,
    dock.scopeCellId,
    dock.scopeGroupId,
    dock.title,
    provider?.baseUrl,
    provider?.model,
  ]);

  const handleToggleDirection = useCallback(() => {
    if (!doc) return;
    const nextDir = doc.direction === 'TB' ? 'LR' : 'TB';
    const nextDoc = layoutLogicGraph(doc, {
      direction: nextDir,
      preservePinned: false,
    });
    saveLogicGraph(nextDoc);
  }, [doc]);

  const handleAutoLayout = useCallback(() => {
    if (!doc) return;
    const nextDoc = layoutLogicGraph(doc, {
      direction: doc.direction,
      preservePinned: false,
    });
    saveLogicGraph(nextDoc);
  }, [doc]);

  const handleCommitNodePosition = useCallback(
    (nodeId: string, x: number, y: number) => {
      if (!doc) return;
      const nextNodes = doc.nodes.map((n) =>
        n.id === nodeId ? { ...n, x, y, pinnedPosition: true } : n,
      );
      saveLogicGraph({
        ...doc,
        nodes: nextNodes,
        groups: computeGroupBounds(doc.groups, nextNodes),
      });
    },
    [doc],
  );

  const handleLocateNode = useCallback(
    (node: CodeLogicNode, focusEditor: boolean) => {
      if (!dock.ownerPrefix) return;
      dispatchLocateCodeAnchor({
        tabId: dock.tabId,
        ownerPrefix: dock.ownerPrefix,
        cellId: node.anchor.cellId,
        startLine: node.anchor.startLine,
        endLine: node.anchor.endLine,
        focusEditor,
        label: node.title,
        kind: node.kind,
        mode: 'selected',
        scroll: true,
      });
    },
    [dock.ownerPrefix, dock.tabId],
  );

  const handleHoverNode = useCallback(
    (node: CodeLogicNode | null) => {
      if (!dock.ownerPrefix) return;
      if (!node) {
        clearLocateCodeAnchor(dock.tabId, dock.ownerPrefix, 'hover');
        return;
      }
      dispatchLocateCodeAnchor({
        tabId: dock.tabId,
        ownerPrefix: dock.ownerPrefix,
        cellId: node.anchor.cellId,
        startLine: node.anchor.startLine,
        endLine: node.anchor.endLine,
        focusEditor: false,
        label: node.title,
        kind: node.kind,
        mode: 'hover',
        scroll: false,
      });
    },
    [dock.ownerPrefix, dock.tabId],
  );

  const handleClearLocate = useCallback(() => {
    if (!dock.ownerPrefix) return;
    clearLocateCodeAnchor(dock.tabId, dock.ownerPrefix, 'all');
  }, [dock.ownerPrefix, dock.tabId]);

  const handleLocateGroup = useCallback(
    (group: CodeLogicGroup, groupNodes: CodeLogicNode[]) => {
      if (!dock.ownerPrefix || groupNodes.length === 0) return;
      const cellId = groupNodes[0].anchor.cellId;
      const liveCell = dock.cells.find((c) => c.id === cellId);
      let startLine = Number.POSITIVE_INFINITY;
      let endLine = 1;
      for (const n of groupNodes) {
        if (n.anchor.cellId !== cellId) continue;
        startLine = Math.min(startLine, n.anchor.startLine);
        endLine = Math.max(endLine, n.anchor.endLine);
      }
      if (liveCell) {
        const totalLines = Math.max(
          1,
          splitSourceLines(liveCell.source).length,
        );
        startLine = 1;
        endLine = totalLines;
      } else if (!Number.isFinite(startLine)) {
        startLine = 1;
      }
      dispatchLocateCodeAnchor({
        tabId: dock.tabId,
        ownerPrefix: dock.ownerPrefix,
        cellId,
        startLine,
        endLine,
        focusEditor: false,
        label: group.title,
        kind: 'group',
        mode: 'selected',
        scroll: true,
      });
    },
    [dock.cells, dock.ownerPrefix, dock.tabId],
  );

  const handleConfirmDeleteGraph = useCallback(() => {
    if (!dock.ownerKey) return;
    setConfirmDeleteOpen(false);
    // Non-destructive: deletes ONLY the visualization sidecar; source file untouched
    deleteLogicGraph(dock.ownerKey);
  }, [dock.ownerKey]);

  const handleExport = useCallback(
    async (format: 'png' | 'svg') => {
      if (!doc) return;
      try {
        await exportLogicGraphImage(doc, format, theme);
        setExportNotice(`已导出高清 ${format.toUpperCase()}`);
        window.setTimeout(() => setExportNotice(null), 1800);
      } catch {
        setExportNotice('导出失败');
        window.setTimeout(() => setExportNotice(null), 1800);
      }
    },
    [doc, theme],
  );

  if (!embeddedInFocus && (!dock.open || !dock.ownerKey)) return null;

  const scopeLabel =
    dock.scope === 'group' ? '区块' : dock.scope === 'cell' ? '单格' : '';
  const driftTooltip =
    driftAudit && driftAudit.isStale
      ? `检测到源码已变更（${
          driftAudit.driftedCount > 0
            ? `${driftAudit.driftedCount} 个节点变化`
            : '代码行有变动'
        }${
          driftAudit.reanchoredCount > 0
            ? ` · ${driftAudit.reanchoredCount} 个已自动校准`
            : ''
        }），点击立即静态同步`
      : '';

  return (
    <aside
      className={`lg-dock-panel is-slot-${hostSlot}${embeddedInFocus ? ' is-embedded-focus' : ''}${dock.maximized ? ' is-maximized' : ''}`}
      aria-label="代码逻辑交互图谱面板"
    >
      {/* Institutional Single-Row Precision Toolbar */}
      <header className="lg-dock-header">
        <div className="lg-dock-title-group">
          {!embeddedInFocus && (
            <strong className="lg-dock-title" title={dock.title}>
              {dock.title || '代码逻辑图'}
            </strong>
          )}
          {!embeddedInFocus && scopeLabel && (
            <span className="lg-dock-scope-tag">{scopeLabel}</span>
          )}
          {hasGraph && doc && (
            <>
              <span
                className={`lg-dock-gen-tag${doc.generator === 'agent-semantic' ? ' is-ai' : ''}`}
              >
                {doc.generator === 'agent-semantic' ? 'AI 语义' : 'AST'}
              </span>
              <span
                className="lg-dock-count"
                title="单击节点精准定位并框选源码行"
              >
                {doc.nodes.length} 节点
                {doc.edges.length > 0 ? ` · ${doc.edges.length} 链路` : ''}
              </span>
            </>
          )}
          {!hasGraph && (
            <span className="lg-dock-count">
              未绘制
              {scopeStats.cellCount > 0
                ? ` · ${scopeStats.totalLines} 行代码`
                : ''}
            </span>
          )}
          {hasGraph && driftAudit && driftAudit.isStale && !aiBusy && (
            <button
              type="button"
              className="lg-drift-pill"
              title={driftTooltip}
              onClick={() => handleRebuildStatic()}
            >
              <IconSync />
              <span>同步变更</span>
            </button>
          )}
        </div>

        <div className="lg-dock-actions">
          {aiBusy ? (
            <button
              type="button"
              className="lg-tool-btn is-danger"
              onClick={() => abortRef.current?.abort()}
            >
              停止 AI
            </button>
          ) : (
            <button
              type="button"
              className="lg-tool-btn is-primary"
              title="L1 轨道：调用 Agent 深度提炼模块分层、业务意图、数据契约与风险注记"
              disabled={scopeStats.cellCount === 0}
              onClick={() => void handleSynthesizeWithAi()}
            >
              <IconSparkle />
              <span>AI 精绘</span>
            </button>
          )}

          {hasGraph && (
            <button
              type="button"
              className={`lg-tool-btn${filterOpen || hasActiveFilter ? ' is-active' : ''}`}
              title="展开或收起节点搜索与类型筛选"
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen((v) => !v)}
            >
              <IconFilter />
              <span>筛选</span>
              {hasActiveFilter && (
                <span className="lg-filter-active-dot" aria-hidden="true" />
              )}
            </button>
          )}

          {hasGraph && (
            <div className="lg-more-wrap" ref={moreMenuRef}>
              <button
                type="button"
                className={`lg-tool-btn is-icon${moreMenuOpen ? ' is-active' : ''}`}
                title="更多操作（AST 静态刷新、排版方向、导出、删除）"
                aria-label="更多逻辑图操作"
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((v) => !v)}
              >
                <IconMoreDots />
              </button>

              {moreMenuOpen && (
                <div className="lg-more-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleRebuildStatic();
                    }}
                  >
                    <span>AST 静态重绘</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleToggleDirection();
                    }}
                  >
                    <span>
                      排版方向：
                      {doc?.direction === 'LR' ? '横向 LR' : '纵向 TB'}
                    </span>
                    <span className="lg-menu-hint">切换</span>
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={cursorFollow}
                    className="lg-menu-item"
                    onClick={() => setCursorFollow((v) => !v)}
                  >
                    <span>光标跟随定位</span>
                    <span className="lg-menu-check">
                      {cursorFollow ? '✓' : ''}
                    </span>
                  </button>
                  <div className="lg-menu-sep" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleExport('png');
                    }}
                  >
                    <span>导出高清 PNG</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleExport('svg');
                    }}
                  >
                    <span>导出矢量 SVG</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      toggleLogicGraphMaximized();
                    }}
                  >
                    <span>
                      {dock.maximized ? '还原停靠尺寸' : '全屏放大全览'}
                    </span>
                  </button>
                  <div className="lg-menu-sep" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item is-danger"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmDeleteOpen(true);
                    }}
                  >
                    <span>仅删除此逻辑图</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {!embeddedInFocus && (
            <button
              type="button"
              className="lg-tool-btn is-icon"
              aria-label="收起逻辑图面板"
              title="收起逻辑图（保留绑定数据）"
              onClick={closeLogicGraphDock}
            >
              <IconClose />
            </button>
          )}
        </div>
      </header>

      {/* Collapsible Filter & Search Drawer (only shown on demand when graph exists) */}
      {hasGraph && (filterOpen || hasActiveFilter) && (
        <div className="lg-filter-bar">
          <div className="lg-search-wrap">
            <input
              type="search"
              className="lg-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索节点、符号、变量或表名…"
              aria-label="筛选代码逻辑图节点"
            />
            {hasActiveFilter && (
              <button
                type="button"
                className="lg-search-clear"
                title="清空筛选条件"
                onClick={() => {
                  setSearchQuery('');
                  setKindFilter('all');
                }}
              >
                重置
              </button>
            )}
          </div>
          {visibleFilterKinds.length > 1 && (
            <div
              className="lg-filter-pills"
              role="group"
              aria-label="按节点类型筛选"
            >
              {visibleFilterKinds.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`lg-filter-pill${activeKindFilter === item.id ? ' is-active' : ''}`}
                  onClick={() => setKindFilter(item.id)}
                >
                  {item.id !== 'all' && (
                    <span
                      className="lg-filter-dot"
                      style={{
                        backgroundColor: CODE_LOGIC_NODE_META[item.id].color,
                      }}
                    />
                  )}
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Non-destructive Delete Confirmation Strip */}
      {confirmDeleteOpen && (
        <div
          className="lg-confirm-bar"
          role="alertdialog"
          aria-label="确认删除逻辑图"
        >
          <span>
            确认清除当前逻辑图？
            <strong>仅删除可视化侧栏数据，不影响任何源码文件。</strong>
          </span>
          <div className="lg-confirm-actions">
            <button
              type="button"
              className="lg-tool-btn is-danger"
              onClick={handleConfirmDeleteGraph}
            >
              确认清除
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              onClick={() => setConfirmDeleteOpen(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Error / Status Toast Strip */}
      {aiError && (
        <div className="lg-status-strip is-error" role="alert">
          <span>AI 精绘失败：{aiError}</span>
          <button
            type="button"
            className="lg-strip-btn"
            onClick={() => setAiError(null)}
          >
            关闭
          </button>
        </div>
      )}

      {exportNotice && (
        <div className="lg-status-strip is-info" role="status">
          <span>{exportNotice}</span>
        </div>
      )}

      {/* Canvas Area */}
      <div className="lg-dock-canvas-wrap">
        {aiBusy && (
          <div className="lg-ai-overlay" role="status">
            <span className="lg-ai-spinner" aria-hidden="true" />
            <span>正在解析代码逻辑分层、变量血缘与源码行锚点…</span>
          </div>
        )}
        {hasGraph && doc ? (
          <CodeLogicGraphCanvas
            doc={doc}
            nodeDriftById={driftAudit?.nodeDriftById ?? {}}
            selectedNodeId={dock.focusedNodeId}
            cursorCellId={dock.activeCursorCellId}
            cursorLine={dock.activeCursorLine}
            cursorFollow={cursorFollow}
            searchQuery={searchQuery}
            kindFilter={activeKindFilter}
            onSelectNode={setLogicGraphFocusedNode}
            onLocateNode={handleLocateNode}
            onHoverNode={handleHoverNode}
            onLocateGroup={handleLocateGroup}
            onClearLocate={handleClearLocate}
            onCommitNodePosition={handleCommitNodePosition}
            onAutoLayout={handleAutoLayout}
          />
        ) : (
          <div className="lg-empty-blueprint">
            <div className="lg-empty-card">
              <BlueprintEmptyIllustration />
              <div className="lg-empty-heading">尚未绘制代码逻辑图</div>
              <p className="lg-empty-desc">
                {scopeStats.cellCount > 0
                  ? `当前作用域包含 ${scopeStats.cellCount} 个代码单元（共 ${scopeStats.totalLines} 行），点击下方按需构建变量血缘与阶段依赖图谱。`
                  : '当前范围暂无可执行代码，编写代码后即可生成逻辑图谱。'}
              </p>
              <div className="lg-empty-actions">
                <button
                  type="button"
                  className="lg-tool-btn is-primary"
                  disabled={scopeStats.cellCount === 0 || aiBusy}
                  onClick={() => void handleSynthesizeWithAi()}
                >
                  <IconSparkle />
                  <span>AI 深度精绘</span>
                </button>
                <button
                  type="button"
                  className="lg-tool-btn"
                  disabled={scopeStats.cellCount === 0}
                  onClick={() => handleRebuildStatic()}
                >
                  <IconSync />
                  <span>AST 静态解析</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
