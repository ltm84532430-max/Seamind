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
  | 'branch_false';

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
}

export interface CodeLogicViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CodeLogicGraphDocument {
  version: 1;
  ownerKind: CodeLogicOwnerKind;
  /** CodeLabSavedFile.id when ownerKind==='file', or tabId when ownerKind==='draft' */
  ownerId: string;
  scope: CodeLogicGraphScope;
  scopeGroupId?: string | null;
  scopeCellId?: string | null;
  title: string;
  generator: CodeLogicGenerator;
  direction: CodeLogicLayoutDirection;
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
  | 'codelab-right-sidebar';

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
};

export const DEFAULT_NODE_WIDTH = 264;
export const DEFAULT_NODE_HEIGHT = 110;
