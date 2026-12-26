import type { TerminalCodeLabLanguage } from '../../terminal-types';

/* ==========================================================================
   Code Logic Graph — Domain Layer (Pure Types & Invariants, zero React/DOM)
   ========================================================================== */

export type CodeLogicNodeKind =
  | 'source'
  | 'cte'
  | 'function'
  | 'transform'
  | 'branch'
  | 'loop'
  | 'bus'
  | 'sink'
  | 'guard';

export type CodeLogicEdgeKind =
  | 'data_flow'
  | 'control_flow'
  | 'call'
  | 'bus_transfer'
  | 'branch_true'
  | 'branch_false'
  | 'mutates'
  | 'loop_back'
  | 'exception_flow';

export type CodeLogicEvidenceSource =
  'static_ast' | 'static_inferred' | 'runtime_trace' | 'ai_semantic';

export type CodeLogicViewMode =
  'all' | 'dataflow' | 'control_flow' | 'call_graph' | 'runtime_trace';

export interface CodeLogicStatementTiming {
  startLine: number;
  endLine: number;
  durationMs: number;
  status: 'ok' | 'error';
}

export interface CodeLogicVarSnapshot {
  name: string;
  typeName: string;
  shape?: string;
  rows?: number;
  cols?: number;
  columns?: string[];
  nullCount?: number;
  memoryKb?: number;
  dtype?: string;
  preview?: string;
}

export interface CodeLogicCellRuntimeTelemetry {
  statementTimings: CodeLogicStatementTiming[];
  varSnapshots: CodeLogicVarSnapshot[];
  errorLine?: number | null;
  hotspots?: Array<{
    name: string;
    file: string;
    line: number;
    calls: number;
    selfMs: number;
    totalMs: number;
  }>;
}

export interface CodeLogicNodeRuntime {
  executed: boolean;
  selfMs: number;
  totalMs: number;
  /** 0..1 normalized heat intensity relative to slowest node in the graph */
  hotRatio: number;
  /** 0..100 percentage of total measured execution time */
  sharePct: number;
  errorLine?: number | null;
  varSnapshots?: CodeLogicVarSnapshot[];
}

export interface CodeLogicPoint {
  x: number;
  y: number;
}

export interface CodeLogicColumnLink {
  source: string;
  target: string;
  transform?: string;
}

export interface CodeLogicDataContract {
  reads: string[];
  writes: string[];
  mutates: string[];
  columns?: string[];
}

export type CodeLogicLayoutDirection = 'TB' | 'LR';

export type CodeLogicGraphScope = 'file' | 'group' | 'cell';

export type CodeLogicOwnerKind = 'file' | 'draft';

export type CodeLogicGenerator = 'static-ast' | 'agent-semantic' | 'hybrid';

export type CodeLogicNodeDriftStatus =
  'synced' | 'reanchored' | 'drifted' | 'missing_cell';

export interface CodeSourceAnchor {
  /** Stable CodeLabCell.id owning this code segment */
  cellId: string;
  /** 1-based display index of the cell at generation time */
  cellIndex: number;
  /** 1-based inclusive start line inside the cell */
  startLine: number;
  /** 1-based inclusive end line inside the cell */
  endLine: number;
  /** Optional AST symbol / CTE / shared bus variable identifier */
  symbolName?: string;
  /** Normalized content hash of [startLine..endLine] for drift detection */
  snippetHash: string;
  /** First non-empty source line preview (<= 96 chars) for fuzzy re-anchoring */
  anchorTextPreview: string;
}

export interface CodeLogicGroupBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CodeLogicGroup {
  id: string;
  title: string;
  subtitle?: string;
  color: string;
  collapsed?: boolean;
  /** True when collapsed automatically by smart complexity compaction */
  autoCollapsed?: boolean;
  bounds?: CodeLogicGroupBounds;
}

export interface CodeLogicNodeMetrics {
  complexityHint?: 'low' | 'medium' | 'high';
  riskNote?: string;
  executionStatus?: 'idle' | 'running' | 'success' | 'error';
  durationMs?: number;
}

export interface CodeLogicNode {
  id: string;
  kind: CodeLogicNodeKind;
  groupId?: string;
  title: string;
  summary: string;
  language: TerminalCodeLabLanguage | 'markdown';
  anchor: CodeSourceAnchor;
  inputs?: string[];
  outputs?: string[];
  /** Variables or data structures mutated in-place (e.g. world["col"] = ...) */
  mutates?: string[];
  /** Formal CPG v2 data contract */
  dataContract?: CodeLogicDataContract;
  /** SQL column-level lineage mappings */
  columnLineage?: CodeLogicColumnLink[];
  /** Provenance layer separating deterministic AST, runtime trace, and AI synthesis */
  evidence?: CodeLogicEvidenceSource;
  /** Live per-node runtime execution telemetry (latency heatmap & DataFrame snapshots) */
  runtime?: CodeLogicNodeRuntime;
  /** Runtime projection flag when this card represents a collapsed compound phase */
  isCollapsedPhase?: boolean;
  collapsedGroupId?: string;
  collapsedNodeCount?: number;
  collapsedNodeIds?: string[];
  metrics?: CodeLogicNodeMetrics;
  x: number;
  y: number;
  width: number;
  height: number;
  pinnedPosition?: boolean;
}

export interface CodeLogicEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: CodeLogicEdgeKind;
  label?: string;
  contractNote?: string;
  evidence?: CodeLogicEvidenceSource;
  /** All merged carrier variable names when parallel edges are coalesced */
  bundledCarriers?: string[];
  /** SQL column-level links flowing along this edge */
  columnLinks?: CodeLogicColumnLink[];
  /** Obstacle-avoiding orthogonal polyline coordinates produced by ELK.js */
  routedPoints?: CodeLogicPoint[];
  /** Collision-free edge label coordinate produced by layout/routing */
  labelPosition?: CodeLogicPoint;
  /** Live row cardinality funnel label (e.g. "18,944 → 152 行") */
  rowTransition?: string;
}

export interface CodeLogicViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CodeLogicGraphDocument {
  version: 1 | 2;
  ownerKind: CodeLogicOwnerKind;
  /** CodeLabSavedFile.id when ownerKind==='file', or tabId when ownerKind==='draft' */
  ownerId: string;
  scope: CodeLogicGraphScope;
  scopeGroupId?: string | null;
  scopeCellId?: string | null;
  title: string;
  generator: CodeLogicGenerator;
  direction: CodeLogicLayoutDirection;
  layoutEngine?: 'elk-layered' | 'sugiyama';
  activeView?: CodeLogicViewMode;
  sourceDigest: string;
  groups: CodeLogicGroup[];
  nodes: CodeLogicNode[];
  edges: CodeLogicEdge[];
  viewport: CodeLogicViewport;
  createdAt: number;
  updatedAt: number;
}

export interface CodeLogicAnchorCellInput {
  id: string;
  kind: 'code' | 'markdown';
  language: TerminalCodeLabLanguage;
  source: string;
  status?: 'idle' | 'running' | 'success' | 'error';
  durationMs?: number;
  groupId?: string;
  groupTitle?: string;
  sqlConnectionId?: string;
  sqlResultVar?: string;
  /** Live runtime telemetry from latest cell execution */
  runtimeTelemetry?: CodeLogicCellRuntimeTelemetry;
}

/**
 * Deterministic right-dock host slot priority:
 * 1. If App-level universal split already occupies the right side (Lab left + Secondary right),
 *    split that right column vertically and dock Logic Graph in the lower half.
 * 2. Else if TerminalWorkspace right knowledge/command drawer is open, split underneath it.
 * 3. Else if CodeLab right pinned-output panel is open, split underneath it.
 * 4. Else dock as CodeLab's dedicated resizable right sidebar.
 */
export type CodeLogicHostSlot =
  | 'app-secondary-bottom'
  | 'workspace-drawer-bottom'
  | 'codelab-focus-bottom'
  | 'codelab-pinned-bottom'
  | 'codelab-right-sidebar'
  | 'ide-right-sidebar';

export interface CodeLogicHostContext {
  universalSplitWithLabPrimary: boolean;
  workspaceDrawerOpen: boolean;
  codelabFocusModeOpen?: boolean;
  codelabPinnedOpen: boolean;
}

export function resolveLogicGraphHostSlot(
  ctx: CodeLogicHostContext,
): CodeLogicHostSlot {
  if (ctx.universalSplitWithLabPrimary) return 'app-secondary-bottom';
  if (ctx.workspaceDrawerOpen) return 'workspace-drawer-bottom';
  if (ctx.codelabFocusModeOpen) return 'codelab-focus-bottom';
  if (ctx.codelabPinnedOpen) return 'codelab-pinned-bottom';
  return 'codelab-right-sidebar';
}

export function makeLogicGraphOwnerKey(
  ownerKind: CodeLogicOwnerKind,
  ownerId: string,
): string {
  return `${ownerKind}:${ownerId}`;
}

/**
 * Builds a deterministic composite storage key binding a logic graph to its exact
 * file/draft owner and scope (whole file, composite analysis block, or single cell).
 */
export function makeLogicGraphStorageKey(
  ownerKind: CodeLogicOwnerKind,
  ownerId: string,
  scope: CodeLogicGraphScope = 'file',
  scopeTargetId?: string | null,
): string {
  const base = makeLogicGraphOwnerKey(ownerKind, ownerId);
  if (scope === 'group' && scopeTargetId?.trim()) {
    return `${base}::group:${scopeTargetId.trim()}`;
  }
  if (scope === 'cell' && scopeTargetId?.trim()) {
    return `${base}::cell:${scopeTargetId.trim()}`;
  }
  return base;
}

export function parseLogicGraphOwnerKey(ownerKey: string): {
  ownerKind: CodeLogicOwnerKind;
  ownerId: string;
  ownerPrefix: string;
  scope: CodeLogicGraphScope;
  scopeTargetId: string | null;
} | null {
  const sepIdx = ownerKey.indexOf('::');
  const basePart = sepIdx >= 0 ? ownerKey.slice(0, sepIdx) : ownerKey;
  const suffix = sepIdx >= 0 ? ownerKey.slice(sepIdx + 2) : '';

  let ownerKind: CodeLogicOwnerKind;
  let ownerId: string;
  if (basePart.startsWith('file:')) {
    ownerKind = 'file';
    ownerId = basePart.slice(5).trim();
  } else if (basePart.startsWith('draft:')) {
    ownerKind = 'draft';
    ownerId = basePart.slice(6).trim();
  } else {
    return null;
  }
  if (!ownerId) return null;

  let scope: CodeLogicGraphScope = 'file';
  let scopeTargetId: string | null = null;
  if (suffix.startsWith('group:')) {
    scope = 'group';
    scopeTargetId = suffix.slice(6).trim() || null;
  } else if (suffix.startsWith('cell:')) {
    scope = 'cell';
    scopeTargetId = suffix.slice(5).trim() || null;
  }

  return {
    ownerKind,
    ownerId,
    ownerPrefix: `${ownerKind}:${ownerId}`,
    scope,
    scopeTargetId,
  };
}

export interface CodeLogicNodeKindMeta {
  label: string;
  shortBadge: string;
  color: string;
}

export const CODE_LOGIC_NODE_META: Record<
  CodeLogicNodeKind,
  CodeLogicNodeKindMeta
> = {
  source: { label: '数据源 / 输入', shortBadge: 'SRC', color: '#2b6a8c' },
  cte: { label: 'SQL CTE / 子查询', shortBadge: 'CTE', color: '#256f5b' },
  function: { label: '函数 / 模块', shortBadge: 'FN', color: '#3f579a' },
  transform: { label: '数据变换 / 计算', shortBadge: 'PROC', color: '#2a7562' },
  branch: { label: '条件分支', shortBadge: 'IF', color: '#9f6624' },
  loop: { label: '循环迭代', shortBadge: 'LOOP', color: '#8f5d24' },
  bus: { label: '跨语共享总线', shortBadge: 'BUS', color: '#1b7678' },
  sink: { label: '可视化 / 产出', shortBadge: 'OUT', color: '#67508f' },
  guard: { label: '异常防护边界', shortBadge: 'CHK', color: '#a6453e' },
};

export const CODE_LOGIC_EDGE_META: Record<
  CodeLogicEdgeKind,
  { label: string; dashed: boolean; color: string }
> = {
  data_flow: { label: '数据流', dashed: false, color: '#4d6575' },
  control_flow: { label: '执行顺序', dashed: true, color: '#7a8a96' },
  call: { label: '函数调用', dashed: false, color: '#475e96' },
  bus_transfer: { label: '共享总线', dashed: true, color: '#1e7878' },
  branch_true: { label: '条件成立', dashed: true, color: '#2c755f' },
  branch_false: { label: '条件回退', dashed: true, color: '#a6453e' },
  mutates: { label: '原地修改', dashed: false, color: '#b86820' },
  loop_back: { label: '循环回边', dashed: true, color: '#8f5d24' },
  exception_flow: { label: '异常跳转', dashed: true, color: '#a6453e' },
};

export const CODE_LOGIC_VIEW_META: Record<
  CodeLogicViewMode,
  { label: string; description: string }
> = {
  all: { label: '全景', description: '数据血缘、调用关系与控制流统一视角' },
  dataflow: {
    label: '数据血缘',
    description: '聚焦数据源、CTE、变量流转、原地修改与跨语总线',
  },
  control_flow: {
    label: '控制流',
    description: '聚焦条件分支、循环、守卫与顺序执行骨架',
  },
  call_graph: {
    label: '调用链',
    description: '聚焦函数/类定义、调用关系与外部 I/O 边界',
  },
  runtime_trace: {
    label: '运行态',
    description: '叠加实测行级耗时热力、异常路径定位与 DataFrame 行数快照',
  },
};

export const DEFAULT_NODE_WIDTH = 264;
export const DEFAULT_NODE_HEIGHT = 110;
