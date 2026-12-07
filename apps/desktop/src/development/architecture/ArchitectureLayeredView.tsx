import { useCallback, useMemo, useState } from 'react';
import { developmentApi } from '../development-api';
import {
  analyzeCodeLogicGraphAsync,
  CODE_LOGIC_VIEW_META,
  getAvailableViewStats,
  type CodeLogicAnchorCellInput,
  type CodeLogicGraphDocument,
  type CodeLogicNode,
  type CodeLogicViewMode,
} from '../../terminal/logic-graph';
import { CodeLogicGraphCanvas } from '../../terminal/logic-graph/presentation/CodeLogicGraphCanvas';
import type { TerminalCodeLabLanguage } from '../../terminal/terminal-types';
import type {
  ArchitectureLink,
  ArchitectureNode,
  ArchitectureSlice,
  RuntimeOverlay,
} from './architecture-api';
import {
  analyzeArchitectureHealth,
  buildLayeredArchitectureDocument,
} from './architecture-health';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — P3 Layered ELK Architecture View
   - Unified ELK LR compound layered dependency map for repository slices
   - Live circular-dependency (Tarjan SCC) & high-fan-out health diagnostics
   - Seamless Macro (Repo) -> Micro (File CPG: Dataflow / CFG / Call Graph) drilldown
   ========================================================================== */

export interface ArchitectureLayeredViewProps {
  root: string;
  slice: ArchitectureSlice;
  links: readonly ArchitectureLink[];
  selected: string | null;
  overlay: RuntimeOverlay | null;
  onSelect: (node: ArchitectureNode) => void;
  onEnter: (node: ArchitectureNode) => void;
}

function detectCpgLangFromPath(path: string): TerminalCodeLabLanguage {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'py' || ext === 'pyi') return 'python';
  if (ext === 'sql') return 'sql';
  if (ext === 'r') return 'r';
  if (ext === 'c' || ext === 'h') return 'c';
  if (ext === 'cpp' || ext === 'cc' || ext === 'hpp') return 'cpp';
  // Rust CPG supports ts/tsx/js/rs directly as string language hints
  return (
    ext === 'ts' || ext === 'tsx' || ext === 'js' || ext === 'rs'
      ? ext
      : 'python'
  ) as TerminalCodeLabLanguage;
}

export function ArchitectureLayeredView({
  root,
  slice,
  links,
  selected,
  overlay,
  onSelect,
  onEnter,
}: ArchitectureLayeredViewProps) {
  const [onlyCycles, setOnlyCycles] = useState(false);
  const [microCpg, setMicroCpg] = useState<{
    filePath: string;
    fileName: string;
    doc: CodeLogicGraphDocument;
    cells: CodeLogicAnchorCellInput[];
    viewMode: CodeLogicViewMode;
    selectedNodeId: string | null;
  } | null>(null);
  const [microLoading, setMicroLoading] = useState(false);
  const [microError, setMicroError] = useState<string | null>(null);

  const archNodeById = useMemo(
    () => new Map(slice.nodes.map((n) => [n.id, n])),
    [slice.nodes],
  );

  const health = useMemo(
    () => analyzeArchitectureHealth(slice.nodes, links),
    [links, slice.nodes],
  );

  const macroDoc = useMemo(() => {
    const base = buildLayeredArchitectureDocument(
      slice,
      links,
      overlay,
      health,
    );
    if (!onlyCycles || health.cycleNodeIds.size === 0) return base;
    const filteredNodes = base.nodes.filter((n) =>
      health.cycleNodeIds.has(n.id),
    );
    const keep = new Set(filteredNodes.map((n) => n.id));
    return {
      ...base,
      nodes: filteredNodes,
      edges: base.edges.filter(
        (e) => keep.has(e.sourceNodeId) && keep.has(e.targetNodeId),
      ),
      groups: base.groups.filter((g) =>
        filteredNodes.some((n) => n.groupId === g.id),
      ),
    };
  }, [health, links, onlyCycles, overlay, slice]);

  const selectedArchNode = selected
    ? (archNodeById.get(selected) ?? null)
    : null;
  const canDrillMicroCpg = Boolean(
    selectedArchNode &&
    (selectedArchNode.kind === 'file' || selectedArchNode.kind === 'symbol') &&
    selectedArchNode.path,
  );

  const handleDrillMicroCpg = useCallback(
    async (target: ArchitectureNode) => {
      if (!root || !target.path || microLoading) return;
      setMicroLoading(true);
      setMicroError(null);
      try {
        const source = await developmentApi.readFile(root, target.path);
        const lang = detectCpgLangFromPath(target.path);
        const cells: CodeLogicAnchorCellInput[] = [
          {
            id: target.path,
            kind: 'code',
            language: lang,
            source,
            groupTitle: target.name,
          },
        ];
        const doc = await analyzeCodeLogicGraphAsync({
          ownerKind: 'file',
          ownerId: `arch-micro:${target.path}`,
          title: `${target.name} · 内部 CPG 逻辑图`,
          cells,
          scope: 'file',
          direction: 'LR',
        });
        if (doc.nodes.length === 0) {
          setMicroError(
            `未从 ${target.name} 提取到可绘制的函数/控制流/数据流节点。`,
          );
          return;
        }
        setMicroCpg({
          filePath: target.path,
          fileName: target.name,
          doc,
          cells,
          viewMode: 'all',
          selectedNodeId: null,
        });
      } catch (err) {
        setMicroError(
          err instanceof Error ? err.message : '读取源码或构建内部 CPG 失败。',
        );
      } finally {
        setMicroLoading(false);
      }
    },
    [microLoading, root],
  );

  const handleSelectMacroNode = useCallback(
    (nodeId: string | null) => {
      if (!nodeId) return;
      const archNode = archNodeById.get(nodeId);
      if (archNode) onSelect(archNode);
    },
    [archNodeById, onSelect],
  );

  const handleLocateMacroNode = useCallback(
    (node: CodeLogicNode, focusEditor: boolean) => {
      const archNode = archNodeById.get(node.id);
      if (!archNode) return;
      onSelect(archNode);
      if (focusEditor) {
        if (archNode.children > 0) {
          onEnter(archNode);
        } else if (archNode.kind === 'file' && archNode.path) {
          void handleDrillMicroCpg(archNode);
        }
      }
    },
    [archNodeById, handleDrillMicroCpg, onEnter, onSelect],
  );

  if (microCpg) {
    const viewStats = getAvailableViewStats(microCpg.doc);
    return (
      <div className="architecture-layered-host">
        <div className="architecture-health-strip">
          <button
            type="button"
            className="arch-health-btn"
            onClick={() => setMicroCpg(null)}
          >
            ← 返回分层架构图
          </button>
          <strong className="arch-micro-title">{microCpg.fileName}</strong>
          <span className="arch-health-meta">{microCpg.filePath}</span>
          <div className="arch-micro-views" role="tablist">
            {(['all', 'dataflow', 'control_flow', 'call_graph'] as const).map(
              (mode) => {
                const count = viewStats[mode];
                if (mode !== 'all' && count === 0) return null;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={microCpg.viewMode === mode}
                    className={`arch-health-btn${microCpg.viewMode === mode ? ' is-active' : ''}`}
                    onClick={() =>
                      setMicroCpg((prev) =>
                        prev ? { ...prev, viewMode: mode } : prev,
                      )
                    }
                  >
                    {CODE_LOGIC_VIEW_META[mode].label} ({count})
                  </button>
                );
              },
            )}
          </div>
        </div>
        <div className="architecture-layered-canvas">
          <CodeLogicGraphCanvas
            doc={microCpg.doc}
            cells={microCpg.cells}
            viewMode={microCpg.viewMode}
            nodeDriftById={{}}
            selectedNodeId={microCpg.selectedNodeId}
            cursorCellId={null}
            cursorLine={null}
            cursorFollow={false}
            searchQuery=""
            kindFilter="all"
            onSelectNode={(id) =>
              setMicroCpg((prev) =>
                prev ? { ...prev, selectedNodeId: id } : prev,
              )
            }
            onLocateNode={(node) =>
              setMicroCpg((prev) =>
                prev ? { ...prev, selectedNodeId: node.id } : prev,
              )
            }
            onCommitNodePosition={() => undefined}
            onAutoLayout={() => undefined}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="architecture-layered-host">
      <div className="architecture-health-strip" role="status">
        {health.cycles.length > 0 ? (
          <button
            type="button"
            className={`arch-health-pill is-danger${onlyCycles ? ' is-active' : ''}`}
            onClick={() => setOnlyCycles((v) => !v)}
            title="点击仅筛选显示循环依赖环路节点"
          >
            发现 {health.cycles.length} 处循环依赖 ({health.cycleNodeIds.size}{' '}
            节点)
          </button>
        ) : (
          <span className="arch-health-pill is-ok">0 循环依赖 · 分层健康</span>
        )}
        {health.godModuleIds.size > 0 && (
          <span
            className="arch-health-pill is-warn"
            title="出度 >= 6 的高耦合模块"
          >
            高扇出模块 {health.godModuleIds.size}
          </span>
        )}
        <span className="arch-health-meta">
          {slice.nodes.length} 节点 · {macroDoc.edges.length} 依赖 ·
          双击下钻目录/文件
        </span>
        {canDrillMicroCpg && selectedArchNode && (
          <button
            type="button"
            className="arch-health-btn is-primary"
            disabled={microLoading}
            onClick={() => void handleDrillMicroCpg(selectedArchNode)}
            title="调用 Rust tree-sitter CPG 解析该文件内部数据流、控制流与调用链"
          >
            {microLoading
              ? '正在解析 CPG…'
              : `下钻 ${selectedArchNode.name} 内部 CPG ↗`}
          </button>
        )}
      </div>

      {microError && (
        <div className="arch-health-error" role="alert">
          <span>{microError}</span>
          <button type="button" onClick={() => setMicroError(null)}>
            关闭
          </button>
        </div>
      )}

      <div className="architecture-layered-canvas">
        <CodeLogicGraphCanvas
          doc={macroDoc}
          nodeDriftById={{}}
          selectedNodeId={selected}
          cursorCellId={null}
          cursorLine={null}
          cursorFollow={false}
          searchQuery=""
          kindFilter="all"
          onSelectNode={handleSelectMacroNode}
          onLocateNode={handleLocateMacroNode}
          onCommitNodePosition={() => undefined}
          onAutoLayout={() => undefined}
        />
      </div>
    </div>
  );
}
