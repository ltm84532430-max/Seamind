import { useCallback, useMemo, useRef, useState } from 'react';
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
  { id: 'transform', label: '处理' },
  { id: 'branch', label: '分支' },
  { id: 'bus', label: '总线' },
  { id: 'sink', label: '产出' },
];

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
  const [cursorFollow, setCursorFollow] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const rawDoc = useMemo(() => {
    if (!dock.open || !dock.ownerKey) return null;
    // Reading dock.revision ensures immediate re-read on store updates
    void dock.revision;
    return getLogicGraphByOwnerKey(dock.ownerKey);
  }, [dock.open, dock.ownerKey, dock.revision]);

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
      saveLogicGraph(rebuilt);
      setAiError(null);
    },
    [
      doc?.direction,
      dock.cells,
      dock.ownerId,
      dock.ownerKind,
      dock.ownerKey,
      dock.scope,
      dock.scopeCellId,
      dock.scopeGroupId,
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

  if (!dock.open || !dock.ownerKey) return null;

  const scopeLabel =
    dock.scope === 'group'
      ? '复合区块'
      : dock.scope === 'cell'
        ? '单格详情'
        : '整份文件';
  const slotLabel =
    hostSlot === 'codelab-right-sidebar' ? '右侧停靠' : '右侧下窗';

  return (
    <aside
      className={`lg-dock-panel is-slot-${hostSlot}${embeddedInFocus ? ' is-embedded-focus' : ''}${dock.maximized ? ' is-maximized' : ''}`}
      aria-label="代码逻辑交互图谱面板"
    >
      {/* Top Bar */}
      <header className="lg-dock-header">
        <div className="lg-dock-title-group">
          <span className="lg-dock-badge" aria-hidden="true">
            LG
          </span>
          <div className="lg-dock-title-col">
            <div className="lg-dock-title-row">
              <strong className="lg-dock-title" title={dock.title}>
                {dock.title || '代码逻辑图'}
              </strong>
              <span className="lg-dock-scope-tag">{scopeLabel}</span>
              <span className="lg-dock-slot-tag">{slotLabel}</span>
              {doc && (
                <span
                  className={`lg-dock-gen-tag${doc.generator === 'agent-semantic' ? ' is-ai' : ''}`}
                >
                  {doc.generator === 'agent-semantic'
                    ? 'AI 语义图'
                    : 'L0 静态图'}
                </span>
              )}
            </div>
            {doc && (
              <div className="lg-dock-meta-row">
                <span>{doc.nodes.length} 模块</span>
                <span>·</span>
                <span>{doc.edges.length} 链路</span>
                <span>·</span>
                <span>单击节点精准定位源码行</span>
              </div>
            )}
          </div>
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
              onClick={() => void handleSynthesizeWithAi()}
            >
              AI 精绘
            </button>
          )}
          <button
            type="button"
            className="lg-tool-btn"
            title="L0 轨道：毫秒级本地静态 AST / SQL 骨架刷新"
            onClick={() => handleRebuildStatic()}
          >
            静态刷新
          </button>
          <button
            type="button"
            className="lg-tool-btn"
            title="切换纵向 (TB) / 横向 (LR) 分层排版"
            onClick={handleToggleDirection}
          >
            {doc?.direction === 'LR' ? '横向 LR' : '纵向 TB'}
          </button>
          <button
            type="button"
            className="lg-tool-btn"
            title="导出高清 2.5x PNG 图片"
            onClick={() => void handleExport('png')}
          >
            PNG
          </button>
          <button
            type="button"
            className="lg-tool-btn"
            title="导出无损矢量 SVG"
            onClick={() => void handleExport('svg')}
          >
            SVG
          </button>
          <button
            type="button"
            className={`lg-tool-btn${dock.maximized ? ' is-active' : ''}`}
            title={dock.maximized ? '还原停靠尺寸' : '临时放大全览图谱'}
            onClick={toggleLogicGraphMaximized}
          >
            {dock.maximized ? '还原' : '放大'}
          </button>
          <button
            type="button"
            className="lg-tool-btn is-danger-ghost"
            title="仅删除此逻辑图可视化（绝不影响代码文件）"
            onClick={() => setConfirmDeleteOpen((v) => !v)}
          >
            删图
          </button>
          {!embeddedInFocus && (
            <button
              type="button"
              className="lg-tool-btn"
              aria-label="收起逻辑图面板"
              title="收起逻辑图（保留绑定数据）"
              onClick={closeLogicGraphDock}
            >
              ×
            </button>
          )}
        </div>
      </header>

      {/* Filter & Search Bar */}
      <div className="lg-filter-bar">
        <input
          type="search"
          className="lg-search-input"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="筛选节点、符号、变量或表名…"
          aria-label="筛选代码逻辑图节点"
        />
        <div
          className="lg-filter-pills"
          role="group"
          aria-label="按节点类型筛选"
        >
          {FILTER_KINDS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`lg-filter-pill${kindFilter === item.id ? ' is-active' : ''}`}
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
        <label
          className="lg-follow-toggle"
          title="左侧编辑光标移动时自动高亮所属逻辑节点"
        >
          <input
            type="checkbox"
            checked={cursorFollow}
            onChange={(e) => setCursorFollow(e.target.checked)}
          />
          <span>光标跟随</span>
        </label>
      </div>

      {/* Non-destructive Delete Confirmation Strip */}
      {confirmDeleteOpen && (
        <div
          className="lg-confirm-bar"
          role="alertdialog"
          aria-label="确认删除逻辑图"
        >
          <span>
            确认删除当前绑定逻辑图？
            <strong>仅清除可视化数据，绝不会修改或删除任何源代码文件。</strong>
          </span>
          <div className="lg-confirm-actions">
            <button
              type="button"
              className="lg-tool-btn is-danger"
              onClick={handleConfirmDeleteGraph}
            >
              确认仅删图谱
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

      {/* Drift / Status / Error Banner */}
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

      {driftAudit && driftAudit.isStale && !aiBusy && (
        <div className="lg-status-strip is-drift" role="status">
          <span>
            检测到源码已变更
            {driftAudit.driftedCount > 0
              ? `（${driftAudit.driftedCount} 个模块内容变化`
              : '（代码行有变动'}
            {driftAudit.reanchoredCount > 0
              ? ` · ${driftAudit.reanchoredCount} 个已自动重锚定`
              : ''}
            ）
          </span>
          <div className="lg-strip-actions">
            <button
              type="button"
              className="lg-strip-btn"
              onClick={() => handleRebuildStatic()}
            >
              静态同步
            </button>
            <button
              type="button"
              className="lg-strip-btn is-accent"
              onClick={() => void handleSynthesizeWithAi()}
            >
              AI 增量精绘
            </button>
          </div>
        </div>
      )}

      {/* Canvas Area */}
      <div className="lg-dock-canvas-wrap">
        {aiBusy && (
          <div className="lg-ai-overlay" role="status">
            <span className="lg-ai-spinner" aria-hidden="true" />
            <span>Agent 正在深度解析代码逻辑与源码行锚点…</span>
          </div>
        )}
        {doc && doc.nodes.length > 0 ? (
          <CodeLogicGraphCanvas
            doc={doc}
            nodeDriftById={driftAudit?.nodeDriftById ?? {}}
            selectedNodeId={dock.focusedNodeId}
            cursorCellId={dock.activeCursorCellId}
            cursorLine={dock.activeCursorLine}
            cursorFollow={cursorFollow}
            searchQuery={searchQuery}
            kindFilter={kindFilter}
            onSelectNode={setLogicGraphFocusedNode}
            onLocateNode={handleLocateNode}
            onHoverNode={handleHoverNode}
            onLocateGroup={handleLocateGroup}
            onClearLocate={handleClearLocate}
            onCommitNodePosition={handleCommitNodePosition}
            onAutoLayout={handleAutoLayout}
          />
        ) : (
          <div className="lg-empty-state">
            <p>当前代码文件暂无可视化逻辑节点。</p>
            <div className="lg-empty-actions">
              <button
                type="button"
                className="lg-tool-btn is-primary"
                onClick={() => handleRebuildStatic('file')}
              >
                L0 静态秒绘整份文件
              </button>
              <button
                type="button"
                className="lg-tool-btn"
                onClick={() => void handleSynthesizeWithAi()}
              >
                L1 AI 深度语义生成
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
