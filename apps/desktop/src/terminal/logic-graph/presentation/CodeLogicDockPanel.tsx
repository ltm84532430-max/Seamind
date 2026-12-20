import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Theme } from '../../../app/app-storage';
import type { ProviderSettings } from '../../../app/app-storage';
import {
  CODE_LOGIC_NODE_META,
  CODE_LOGIC_VIEW_META,
  type CodeLogicGroup,
  type CodeLogicHostSlot,
  type CodeLogicNode,
  type CodeLogicNodeKind,
  type CodeLogicViewMode,
} from '../domain/types';
import { auditGraphDrift, splitSourceLines } from '../domain/anchor-guard';
import { applyRuntimeTelemetryToGraph } from '../algorithms/cpg-runtime-overlay';
import { getAvailableViewStats } from '../algorithms/cpg-view-projector';
import { layoutLogicGraphWithElk } from '../algorithms/elk-layout-adapter';
import { exportLogicGraphImage } from '../algorithms/export-renderer';
import { computeGroupBounds } from '../algorithms/sugiyama-layout';
import { analyzeCodeLogicGraphAsync } from '../application/cpg-backend-bridge';
import { synthesizeLogicGraphWithAgent } from '../application/agent-graph-synthesizer';
import {
  clearLocateCodeAnchor,
  closeLogicGraphDock,
  dispatchLocateCodeAnchor,
  openLogicGraphDock,
  setLogicGraphDockPanelMode,
  setLogicGraphFocusedNode,
  toggleLogicGraphMaximized,
  useLogicGraphDockState,
} from '../application/logic-graph-bus';
import {
  deleteLogicGraph,
  getLogicGraphByOwnerKey,
  saveLogicGraph,
} from '../persistence/logic-graph-store';
import {
  readPreference,
  savePreference,
} from '../../step-through/tutor/presentation/layout';
import { StepThroughPanel } from '../../step-through/presentation/StepThroughPanel';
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

function IconSettingsGear() {
  return (
    <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
      <circle
        cx="7"
        cy="7"
        r="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M7 1.8v1.4M7 10.8v1.4M1.8 7h1.4M10.8 7h1.4M3.3 3.3l1 1M9.7 9.7l1 1M10.7 3.3l-1 1M4.3 9.7l-1 1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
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
  const [tutorOpen, setTutorOpen] = useState(
    () => readPreference('open', 0) === 1,
  );
  const changeTutor = useCallback((open: boolean) => {
    setTutorOpen(open);
    savePreference('open', open ? 1 : 0);
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<CodeLogicNodeKind | 'all'>(
    'all',
  );
  const [activeView, setActiveView] = useState<CodeLogicViewMode>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [cursorFollow, setCursorFollow] = useState(true);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showEdgeLabels, setShowEdgeLabels] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [staticBusy, setStaticBusy] = useState(false);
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
  const runtimeEnrichedDoc = useMemo(
    () => (doc ? applyRuntimeTelemetryToGraph(doc, dock.cells) : null),
    [doc, dock.cells],
  );
  const viewStats = useMemo(
    () =>
      runtimeEnrichedDoc ? getAvailableViewStats(runtimeEnrichedDoc) : null,
    [runtimeEnrichedDoc],
  );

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
    async (nextScope?: 'file' | 'group' | 'cell') => {
      if (!dock.ownerKey || dock.cells.length === 0 || staticBusy) return;
      const scope = nextScope ?? dock.scope;
      setStaticBusy(true);
      try {
        const rebuilt = await analyzeCodeLogicGraphAsync({
          ownerKind: dock.ownerKind,
          ownerId: dock.ownerId,
          title: dock.title || '代码文件',
          cells: dock.cells,
          scope,
          scopeGroupId: scope === 'group' ? dock.scopeGroupId : null,
          scopeCellId: scope === 'cell' ? dock.scopeCellId : null,
          direction: doc?.direction ?? 'LR',
        });
        if (rebuilt.nodes.length === 0) {
          setExportNotice('当前代码仅含导入/配置或为空，无可绘制的执行节点');
          window.setTimeout(() => setExportNotice(null), 2400);
          return;
        }
        saveLogicGraph(rebuilt);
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
          });
        }
        setActiveView('all');
        setAiError(null);
      } finally {
        setStaticBusy(false);
      }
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
      staticBusy,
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

  const handleToggleDirection = useCallback(async () => {
    if (!doc) return;
    const nextDir = doc.direction === 'TB' ? 'LR' : 'TB';
    const nextDoc = await layoutLogicGraphWithElk(doc, {
      direction: nextDir,
      preservePinned: false,
      foldCollapsed: false,
    });
    saveLogicGraph(nextDoc);
  }, [doc]);

  const handleAutoLayout = useCallback(async () => {
    if (!doc) return;
    const nextDoc = await layoutLogicGraphWithElk(doc, {
      direction: doc.direction,
      preservePinned: false,
      foldCollapsed: false,
    });
    saveLogicGraph(nextDoc);
  }, [doc]);

  const handleToggleGroupCollapse = useCallback(
    (groupId: string) => {
      if (!doc) return;
      const nextGroups = doc.groups.map((g) =>
        g.id === groupId
          ? { ...g, collapsed: !g.collapsed, autoCollapsed: false }
          : g,
      );
      saveLogicGraph({ ...doc, groups: nextGroups });
    },
    [doc],
  );

  const handleToggleAllGroupsCollapsed = useCallback(
    (collapse: boolean) => {
      if (!doc) return;
      const counts = new Map<string, number>();
      for (const n of doc.nodes) {
        if (n.groupId) counts.set(n.groupId, (counts.get(n.groupId) ?? 0) + 1);
      }
      const nextGroups = doc.groups.map((g) =>
        (counts.get(g.id) ?? 0) >= 2
          ? { ...g, collapsed: collapse, autoCollapsed: false }
          : g,
      );
      saveLogicGraph({ ...doc, groups: nextGroups });
    },
    [doc],
  );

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
    async (format: 'png' | 'svg' | 'mermaid') => {
      if (!doc) return;
      try {
        await exportLogicGraphImage(doc, format, theme);
        setExportNotice(
          format === 'mermaid'
            ? '已导出 Mermaid (.mmd)'
            : `已导出高清 ${format.toUpperCase()}`,
        );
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

  const isStepThroughMode = dock.panelMode === 'step-through';

  return (
    <aside
      className={`lg-dock-panel is-slot-${hostSlot}${embeddedInFocus ? ' is-embedded-focus' : ''}${dock.maximized ? ' is-maximized' : ''}`}
      aria-label="代码可视化面板"
    >
      {/* Institutional Single-Row Precision Toolbar */}
      <header className="lg-dock-header">
        <div className="lg-dock-title-group">
          <div
            className="lg-mode-switch"
            role="tablist"
            aria-label="代码可视化形态切换"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isStepThroughMode}
              className={`lg-mode-switch-btn${!isStepThroughMode ? ' is-active' : ''}`}
              onClick={() => setLogicGraphDockPanelMode('logic-graph')}
            >
              逻辑图
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isStepThroughMode}
              className={`lg-mode-switch-btn${isStepThroughMode ? ' is-active' : ''}`}
              onClick={() => setLogicGraphDockPanelMode('step-through')}
            >
              分步执行
            </button>
          </div>

          {!embeddedInFocus && (
            <strong className="lg-dock-title" title={dock.title}>
              {dock.title || (isStepThroughMode ? '分步执行' : '代码逻辑图')}
            </strong>
          )}
          {!isStepThroughMode && !embeddedInFocus && scopeLabel && (
            <span className="lg-dock-scope-tag">{scopeLabel}</span>
          )}
          {!isStepThroughMode && hasGraph && doc && (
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
          {!isStepThroughMode && !hasGraph && (
            <span className="lg-dock-count">
              未绘制
              {scopeStats.cellCount > 0
                ? ` · ${scopeStats.totalLines} 行代码`
                : ''}
            </span>
          )}
          {!isStepThroughMode &&
            hasGraph &&
            driftAudit &&
            driftAudit.isStale &&
            !aiBusy && (
              <button
                type="button"
                className="lg-drift-pill"
                title={driftTooltip}
                onClick={() => void handleRebuildStatic()}
              >
                <IconSync />
                <span>同步变更</span>
              </button>
            )}
        </div>

        <div className="lg-dock-actions">
          {isStepThroughMode ? (
            <>
              <button
                type="button"
                className={'lg-tool-btn' + (tutorOpen ? ' is-active' : '')}
                aria-label="Agent 算法助教"
                aria-expanded={tutorOpen}
                onClick={() => changeTutor(!tutorOpen)}
                title="打开或收起算法助教"
              >
                <IconSparkle /> Agent 助教
              </button>
              <button
                type="button"
                className="lg-tool-btn"
                title={dock.maximized ? '还原停靠尺寸' : '全屏放大全览'}
                onClick={toggleLogicGraphMaximized}
              >
                <span>{dock.maximized ? '还原' : '全屏'}</span>
              </button>
            </>
          ) : aiBusy ? (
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

          {!isStepThroughMode && hasGraph && (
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

          {!isStepThroughMode && hasGraph && (
            <div className="lg-more-wrap" ref={moreMenuRef}>
              <button
                type="button"
                className={`lg-tool-btn is-icon${moreMenuOpen ? ' is-active' : ''}`}
                title="逻辑图设置（排版方向、显示偏好、重绘、导出与清理）"
                aria-label="逻辑图设置"
                aria-haspopup="dialog"
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((v) => !v)}
              >
                <IconSettingsGear />
              </button>

              {moreMenuOpen && (
                <div
                  className="lg-more-menu lg-settings-popover"
                  role="dialog"
                  aria-label="代码逻辑图设置"
                >
                  <div className="lg-settings-head">排版与显示</div>
                  <div className="lg-settings-row">
                    <span>布局方向</span>
                    <div className="lg-settings-seg">
                      <button
                        type="button"
                        className={doc?.direction === 'LR' ? 'is-active' : ''}
                        onClick={() => {
                          if (doc?.direction !== 'LR') {
                            void handleToggleDirection();
                          }
                        }}
                      >
                        横向 LR
                      </button>
                      <button
                        type="button"
                        className={doc?.direction === 'TB' ? 'is-active' : ''}
                        onClick={() => {
                          if (doc?.direction !== 'TB') {
                            void handleToggleDirection();
                          }
                        }}
                      >
                        纵向 TB
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={cursorFollow}
                    className="lg-menu-item"
                    onClick={() => setCursorFollow((v) => !v)}
                  >
                    <span>光标跟随定位</span>
                    <span className="lg-menu-check">
                      {cursorFollow ? '开' : '关'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showMinimap}
                    className="lg-menu-item"
                    onClick={() => setShowMinimap((v) => !v)}
                  >
                    <span>显示右下角小地图</span>
                    <span className="lg-menu-check">
                      {showMinimap ? '开' : '关'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showEdgeLabels}
                    className="lg-menu-item"
                    onClick={() => setShowEdgeLabels((v) => !v)}
                  >
                    <span>显示链路变量标签</span>
                    <span className="lg-menu-check">
                      {showEdgeLabels ? '开' : '关'}
                    </span>
                  </button>

                  <div className="lg-menu-sep" role="separator" />
                  <div className="lg-settings-head">图谱维护与导出</div>
                  <button
                    type="button"
                    role="menuitem"
                    className="lg-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleRebuildStatic();
                    }}
                  >
                    <span>CPG 静态重绘</span>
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
                  <div className="lg-export-grid">
                    <button
                      type="button"
                      className="lg-export-chip"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleExport('png');
                      }}
                    >
                      PNG
                    </button>
                    <button
                      type="button"
                      className="lg-export-chip"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleExport('svg');
                      }}
                    >
                      SVG
                    </button>
                    <button
                      type="button"
                      className="lg-export-chip"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleExport('mermaid');
                      }}
                    >
                      Mermaid
                    </button>
                  </div>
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

      {/* Step-Through Mode (Visualization #2) vs Logic Graph Mode (Visualization #1) */}
      {isStepThroughMode ? (
        <StepThroughPanel
          key={dock.tabId + ':' + dock.ownerKey}
          provider={provider}
          tutorOpen={tutorOpen}
          onTutorOpen={changeTutor}
          maximized={dock.maximized}
          tabId={dock.tabId}
          ownerPrefix={dock.ownerPrefix}
          cells={dock.cells}
          activeCursorCellId={dock.activeCursorCellId}
          scopeCellId={dock.scopeCellId}
        />
      ) : (
        <>
          {/* CPG v2 Multi-View Projection Bar (clean responsive 5-view strip, zero right-edge clipping) */}
          {hasGraph && doc && viewStats && (
            <div
              className="lg-view-bar"
              role="tablist"
              aria-label="代码逻辑多视图投影"
            >
              {(
                [
                  'all',
                  'dataflow',
                  'control_flow',
                  'call_graph',
                  'runtime_trace',
                ] as const
              ).map((mode) => {
                const count = viewStats[mode];
                if (mode !== 'all' && count === 0) return null;
                const meta = CODE_LOGIC_VIEW_META[mode];
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={activeView === mode}
                    title={meta.description}
                    className={`lg-view-tab${activeView === mode ? ' is-active' : ''}${mode === 'runtime_trace' ? ' is-runtime-tab' : ''}`}
                    onClick={() => setActiveView(mode)}
                  >
                    <span>{meta.label}</span>
                    <span className="lg-view-count">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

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
                            backgroundColor:
                              CODE_LOGIC_NODE_META[item.id].color,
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
                cells={dock.cells}
                viewMode={activeView}
                showMinimap={showMinimap}
                showEdgeLabels={showEdgeLabels}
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
                onToggleGroupCollapse={handleToggleGroupCollapse}
                onToggleAllGroupsCollapsed={handleToggleAllGroupsCollapsed}
                onClearLocate={handleClearLocate}
                onCommitNodePosition={handleCommitNodePosition}
                onAutoLayout={() => void handleAutoLayout()}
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
                      disabled={scopeStats.cellCount === 0 || staticBusy}
                      onClick={() => void handleRebuildStatic()}
                    >
                      <IconSync />
                      <span>{staticBusy ? '正在解析…' : 'CPG 静态解析'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
