import { invoke } from '@tauri-apps/api/core';
import type { TerminalCodeLabLanguage } from '../../terminal-types';
import {
  buildSourceAnchor,
  computeCellsSourceDigest,
} from '../domain/anchor-guard';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  type CodeLogicAnchorCellInput,
  type CodeLogicColumnLink,
  type CodeLogicEdge,
  type CodeLogicEdgeKind,
  type CodeLogicGraphDocument,
  type CodeLogicGraphScope,
  type CodeLogicGroup,
  type CodeLogicLayoutDirection,
  type CodeLogicNode,
  type CodeLogicNodeKind,
  type CodeLogicOwnerKind,
} from '../domain/types';
import {
  applySmartDefaultGroupFolding,
  coalesceParallelEdges,
} from '../algorithms/cpg-view-projector';
import { layoutLogicGraphWithElk } from '../algorithms/elk-layout-adapter';
import {
  buildStaticCodeLogicGraph,
  type BuildStaticLogicGraphOptions,
} from '../algorithms/static-analyzer';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — Rust CPG Backend Bridge
   Invokes native Rust `development_analyze_code_cpg` (tree-sitter + sqlparser-rs)
   when running in Tauri desktop (<15ms), falling back cleanly to the in-browser
   static analyzer for web preview / Vitest / unsupported languages (R / C++),
   then applies smart phase folding and ELK obstacle-avoiding layout!
   ========================================================================== */

interface RustCpgCellInput {
  id: string;
  cellIndex: number;
  language: string;
  source: string;
  groupId?: string | null;
  groupTitle?: string | null;
  sqlResultVar?: string | null;
  sqlConnectionId?: string | null;
}

interface RustCpgDataContract {
  reads: string[];
  writes: string[];
  mutates: string[];
  columns?: string[];
}

interface RustCpgGroupOutput {
  id: string;
  title: string;
  subtitle?: string;
  color: string;
  suggestedCollapsed: boolean;
}

interface RustCpgNodeOutput {
  id: string;
  kind: string;
  groupId?: string;
  title: string;
  summary: string;
  language: string;
  cellId: string;
  cellIndex: number;
  startLine: number;
  endLine: number;
  symbolName?: string;
  evidence: string;
  inputs: string[];
  outputs: string[];
  mutates: string[];
  dataContract: RustCpgDataContract;
  columnLineage?: CodeLogicColumnLink[];
}

interface RustCpgEdgeOutput {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: string;
  label?: string;
  contractNote?: string;
  evidence: string;
  columnLinks?: CodeLogicColumnLink[];
}

export interface RustCpgAnalyzeResponse {
  engine: string;
  durationMs: number;
  groups: RustCpgGroupOutput[];
  nodes: RustCpgNodeOutput[];
  edges: RustCpgEdgeOutput[];
}

const VALID_NODE_KINDS: ReadonlySet<CodeLogicNodeKind> = new Set([
  'source',
  'cte',
  'function',
  'transform',
  'branch',
  'loop',
  'bus',
  'sink',
  'guard',
]);

const VALID_EDGE_KINDS: ReadonlySet<CodeLogicEdgeKind> = new Set([
  'data_flow',
  'control_flow',
  'call',
  'bus_transfer',
  'branch_true',
  'branch_false',
  'mutates',
  'loop_back',
  'exception_flow',
]);

const RUST_CPG_LANGUAGES = new Set([
  'python',
  'sql',
  'javascript',
  'typescript',
  'rust',
]);

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function filterScopedCells(
  cells: readonly CodeLogicAnchorCellInput[],
  scope: CodeLogicGraphScope,
  scopeGroupId?: string | null,
  scopeCellId?: string | null,
): Array<{ cell: CodeLogicAnchorCellInput; cellIndex: number }> {
  const indexed = cells.map((cell, i) => ({ cell, cellIndex: i + 1 }));
  if (scope === 'cell' && scopeCellId) {
    return indexed.filter((item) => item.cell.id === scopeCellId);
  }
  if (scope === 'group' && scopeGroupId) {
    return indexed.filter((item) => item.cell.groupId === scopeGroupId);
  }
  return indexed;
}

export function buildDocumentFromRustCpg(
  response: RustCpgAnalyzeResponse,
  args: {
    ownerKind: CodeLogicOwnerKind;
    ownerId: string;
    title: string;
    cells: readonly CodeLogicAnchorCellInput[];
    scope: CodeLogicGraphScope;
    scopeGroupId?: string | null;
    scopeCellId?: string | null;
    direction: CodeLogicLayoutDirection;
  },
): CodeLogicGraphDocument {
  const cellById = new Map<
    string,
    { cell: CodeLogicAnchorCellInput; cellIndex: number }
  >();
  args.cells.forEach((cell, idx) => {
    cellById.set(cell.id, { cell, cellIndex: idx + 1 });
  });

  const groups: CodeLogicGroup[] = response.groups.map((g) => ({
    id: g.id,
    title: g.title,
    subtitle: g.subtitle,
    color: g.color,
    collapsed: g.suggestedCollapsed ? true : undefined,
    autoCollapsed: g.suggestedCollapsed ? true : undefined,
  }));

  const nodes: CodeLogicNode[] = [];
  for (const rn of response.nodes) {
    const found = cellById.get(rn.cellId);
    if (!found) continue;
    const kind: CodeLogicNodeKind = VALID_NODE_KINDS.has(
      rn.kind as CodeLogicNodeKind,
    )
      ? (rn.kind as CodeLogicNodeKind)
      : 'transform';
    const anchor = buildSourceAnchor(
      found.cell,
      found.cellIndex,
      rn.startLine,
      rn.endLine,
      rn.symbolName,
    );
    nodes.push({
      id: rn.id,
      kind,
      groupId: rn.groupId,
      title: rn.title,
      summary: rn.summary,
      language: (rn.language || found.cell.language) as
        TerminalCodeLabLanguage | 'markdown',
      anchor,
      inputs: rn.inputs?.length ? rn.inputs : undefined,
      outputs: rn.outputs?.length ? rn.outputs : undefined,
      mutates: rn.mutates?.length ? rn.mutates : undefined,
      dataContract: rn.dataContract,
      columnLineage: rn.columnLineage?.length ? rn.columnLineage : undefined,
      evidence: 'static_ast',
      metrics: {
        executionStatus: found.cell.status ?? 'idle',
        durationMs: found.cell.durationMs,
      },
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    });
  }

  const validNodeIds = new Set(nodes.map((n) => n.id));
  const edges: CodeLogicEdge[] = [];
  for (const re of response.edges) {
    if (
      !validNodeIds.has(re.sourceNodeId) ||
      !validNodeIds.has(re.targetNodeId)
    ) {
      continue;
    }
    const kind: CodeLogicEdgeKind = VALID_EDGE_KINDS.has(
      re.kind as CodeLogicEdgeKind,
    )
      ? (re.kind as CodeLogicEdgeKind)
      : 'data_flow';
    edges.push({
      id: re.id,
      sourceNodeId: re.sourceNodeId,
      targetNodeId: re.targetNodeId,
      kind,
      label: re.label,
      contractNote: re.contractNote,
      evidence: 'static_ast',
      columnLinks: re.columnLinks?.length ? re.columnLinks : undefined,
    });
  }

  const scopedCells = filterScopedCells(
    args.cells,
    args.scope,
    args.scopeGroupId,
    args.scopeCellId,
  ).map((x) => x.cell);
  const now = Date.now();
  const baseDoc: CodeLogicGraphDocument = {
    version: 2,
    ownerKind: args.ownerKind,
    ownerId: args.ownerId,
    scope: args.scope,
    scopeGroupId: args.scope === 'group' ? (args.scopeGroupId ?? null) : null,
    scopeCellId: args.scope === 'cell' ? (args.scopeCellId ?? null) : null,
    title: args.title,
    generator: 'static-ast',
    direction: args.direction,
    layoutEngine: 'elk-layered',
    activeView: 'all',
    sourceDigest: computeCellsSourceDigest(scopedCells),
    groups,
    nodes,
    edges: coalesceParallelEdges(edges),
    viewport: { x: 24, y: 24, zoom: 1 },
    createdAt: now,
    updatedAt: now,
  };

  return applySmartDefaultGroupFolding(baseDoc);
}

/**
 * Unified async CPG analyzer: uses Rust `tree-sitter` + `sqlparser-rs` in Tauri
 * when all scoped code cells are supported by Rust CPG, falls back cleanly to
 * the JS static analyzer otherwise, then runs ELK obstacle-avoiding layout!
 */
export async function analyzeCodeLogicGraphAsync(
  args: BuildStaticLogicGraphOptions,
): Promise<CodeLogicGraphDocument> {
  const scope: CodeLogicGraphScope = args.scope ?? 'file';
  const direction: CodeLogicLayoutDirection = args.direction ?? 'LR';
  const scoped = filterScopedCells(
    args.cells,
    scope,
    args.scopeGroupId,
    args.scopeCellId,
  );
  const codeCells = scoped.filter(
    (item) => item.cell.kind === 'code' && item.cell.source.trim().length > 0,
  );

  const allRustSupported =
    codeCells.length > 0 &&
    codeCells.every((item) =>
      RUST_CPG_LANGUAGES.has(item.cell.language.toLowerCase()),
    );

  let doc: CodeLogicGraphDocument | null = null;

  if (isTauriRuntime() && allRustSupported) {
    try {
      const requestCells: RustCpgCellInput[] = codeCells.map(
        ({ cell, cellIndex }) => ({
          id: cell.id,
          cellIndex,
          language: cell.language,
          source: cell.source,
          groupId: cell.groupId ?? null,
          groupTitle: cell.groupTitle ?? null,
          sqlResultVar: cell.sqlResultVar ?? null,
          sqlConnectionId: cell.sqlConnectionId ?? null,
        }),
      );
      const response = await invoke<RustCpgAnalyzeResponse>(
        'development_analyze_code_cpg',
        { request: { cells: requestCells } },
      );
      if (
        response &&
        Array.isArray(response.nodes) &&
        response.nodes.length > 0
      ) {
        doc = buildDocumentFromRustCpg(response, {
          ownerKind: args.ownerKind,
          ownerId: args.ownerId,
          title: args.title,
          cells: args.cells,
          scope,
          scopeGroupId: args.scopeGroupId,
          scopeCellId: args.scopeCellId,
          direction,
        });
      }
    } catch {
      // Fall through cleanly to in-browser static analyzer
    }
  }

  if (!doc) {
    const fallback = buildStaticCodeLogicGraph({
      ...args,
      direction,
    });
    doc = applySmartDefaultGroupFolding({
      ...fallback,
      version: 2,
      edges: coalesceParallelEdges(fallback.edges),
    });
  }

  if (doc.nodes.length === 0) return doc;
  return await layoutLogicGraphWithElk(doc, {
    direction,
    preservePinned: false,
    foldCollapsed: false,
  });
}
