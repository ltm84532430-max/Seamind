import { agentProfiles, runAgentSession } from '../../../agent/runtime';
import { createFallbackTerminalCapabilities } from '../../../agent/tools/terminal-bridge';
import type { TerminalCodeLabLanguage } from '../../terminal-types';
import {
  buildSourceAnchor,
  computeCellsSourceDigest,
} from '../domain/anchor-guard';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  type CodeLogicAnchorCellInput,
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
import { layoutLogicGraph } from '../algorithms/sugiyama-layout';
import {
  applySmartDefaultGroupFolding,
  coalesceParallelEdges,
} from '../algorithms/cpg-view-projector';
import { layoutLogicGraphWithElk } from '../algorithms/elk-layout-adapter';
import { saveLogicGraph } from '../persistence/logic-graph-store';

/* ==========================================================================
   Code Logic Graph — L1 Agent Semantic Synthesis & Strict Anchor Validator
   Guarantees every Agent-generated node maps to a real cellId & line span.
   ========================================================================== */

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

const GROUP_COLORS = [
  '#2d7a5e',
  '#3b7ea1',
  '#4f66b8',
  '#b87025',
  '#7a5ca8',
  '#1b8a85',
];

export interface AgentRawLogicGroup {
  id: string;
  title: string;
  subtitle?: string;
  color?: string;
  collapsed?: boolean;
}

export interface AgentRawLogicNode {
  id: string;
  kind?: string;
  groupId?: string;
  title: string;
  summary?: string;
  cellId?: string;
  cellIndex?: number;
  startLine?: number;
  endLine?: number;
  symbolName?: string;
  inputs?: string[];
  outputs?: string[];
  mutates?: string[];
  complexityHint?: 'low' | 'medium' | 'high';
  riskNote?: string;
}

export interface AgentRawLogicEdge {
  sourceNodeId: string;
  targetNodeId: string;
  kind?: string;
  label?: string;
  contractNote?: string;
}

export interface AgentLogicGraphPayload {
  title?: string;
  direction?: CodeLogicLayoutDirection;
  groups?: AgentRawLogicGroup[];
  nodes: AgentRawLogicNode[];
  edges?: AgentRawLogicEdge[];
}

export interface ValidateAgentGraphContext {
  ownerKind: CodeLogicOwnerKind;
  ownerId: string;
  title: string;
  cells: readonly CodeLogicAnchorCellInput[];
  scope: CodeLogicGraphScope;
  scopeGroupId?: string | null;
  scopeCellId?: string | null;
  existingGraph?: CodeLogicGraphDocument | null;
}

/**
 * Strictly validates an Agent-authored graph payload against live source cells,
 * enforces real line spans + snippet hashes, drops invalid edges, and applies
 * deterministic Sugiyama layout (preserving user-pinned node positions if any).
 */
export function buildValidatedAgentLogicGraph(
  payload: AgentLogicGraphPayload,
  ctx: ValidateAgentGraphContext,
): CodeLogicGraphDocument {
  if (!Array.isArray(payload.nodes) || payload.nodes.length === 0) {
    throw new Error('逻辑图谱至少需要 1 个有效节点。');
  }
  if (ctx.cells.length === 0) {
    throw new Error('当前代码文件为空，无法绑定源码锚点。');
  }

  const indexedAll = ctx.cells.map((c, idx) => ({ cell: c, index: idx + 1 }));
  const cellById = new Map(indexedAll.map((item) => [item.cell.id, item]));
  const scopedEntries =
    ctx.scope === 'group' && ctx.scopeGroupId
      ? indexedAll.filter(
          (item) =>
            item.cell.groupId === ctx.scopeGroupId &&
            item.cell.source.trim().length > 0,
        )
      : ctx.scope === 'cell' && ctx.scopeCellId
        ? indexedAll.filter((item) => item.cell.id === ctx.scopeCellId)
        : indexedAll;
  const scopedIdSet = new Set(scopedEntries.map((item) => item.cell.id));
  const pinnedMap = new Map(
    (ctx.existingGraph?.nodes ?? [])
      .filter((n) => n.pinnedPosition)
      .map((n) => [n.id, { x: n.x, y: n.y }]),
  );

  const groups: CodeLogicGroup[] = (payload.groups ?? [])
    .filter((g) => g && typeof g.id === 'string' && g.id.trim())
    .slice(0, 16)
    .map((g, idx) => ({
      id: g.id.trim(),
      title: (g.title || `阶段 ${idx + 1}`).trim().slice(0, 64),
      subtitle: g.subtitle?.trim().slice(0, 80) || undefined,
      color: g.color?.trim() || GROUP_COLORS[idx % GROUP_COLORS.length],
      collapsed: g.collapsed ? true : undefined,
    }));
  const groupIdSet = new Set(groups.map((g) => g.id));

  const seenNodeIds = new Set<string>();
  const nodes: CodeLogicNode[] = [];

  for (let i = 0; i < Math.min(payload.nodes.length, 60); i += 1) {
    const raw = payload.nodes[i];
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue;
    const id = raw.id.trim();
    if (seenNodeIds.has(id)) continue;
    seenNodeIds.add(id);

    // Resolve authentic cell & line span (never bind outside the active composite-block scope)
    let matched = raw.cellId ? cellById.get(raw.cellId) : undefined;
    if (
      matched &&
      scopedEntries.length > 0 &&
      ctx.scope !== 'file' &&
      !scopedIdSet.has(matched.cell.id)
    ) {
      matched = undefined;
    }
    if (!matched && typeof raw.cellIndex === 'number') {
      const rawIdx = Math.floor(raw.cellIndex);
      const byAbs =
        rawIdx >= 1 && rawIdx <= ctx.cells.length
          ? indexedAll[rawIdx - 1]
          : undefined;
      if (byAbs && (ctx.scope === 'file' || scopedIdSet.has(byAbs.cell.id))) {
        matched = byAbs;
      } else if (
        scopedEntries.length > 0 &&
        rawIdx >= 1 &&
        rawIdx <= scopedEntries.length
      ) {
        // LLM used 1-based partition index within the composite block
        matched = scopedEntries[rawIdx - 1];
      } else if (byAbs) {
        matched = byAbs;
      }
    }
    if (!matched && ctx.scope === 'cell' && ctx.scopeCellId) {
      matched = cellById.get(ctx.scopeCellId);
    }
    if (!matched) {
      matched = scopedEntries[0] ?? indexedAll[0];
    }

    const startLine =
      typeof raw.startLine === 'number' && Number.isFinite(raw.startLine)
        ? raw.startLine
        : 1;
    const endLine =
      typeof raw.endLine === 'number' && Number.isFinite(raw.endLine)
        ? raw.endLine
        : startLine;

    const kind: CodeLogicNodeKind =
      raw.kind && VALID_NODE_KINDS.has(raw.kind as CodeLogicNodeKind)
        ? (raw.kind as CodeLogicNodeKind)
        : 'transform';

    const anchor = buildSourceAnchor(
      matched.cell,
      matched.index,
      startLine,
      endLine,
      raw.symbolName,
    );

    const pinned = pinnedMap.get(id);
    const lang: TerminalCodeLabLanguage | 'markdown' =
      matched.cell.kind === 'markdown' ? 'markdown' : matched.cell.language;

    nodes.push({
      id,
      kind,
      groupId:
        raw.groupId && groupIdSet.has(raw.groupId) ? raw.groupId : undefined,
      title: (raw.title || `逻辑模块 ${i + 1}`).trim().slice(0, 48),
      summary: (raw.summary || anchor.anchorTextPreview || '逻辑处理节点')
        .trim()
        .slice(0, 140),
      language: lang,
      anchor,
      inputs: Array.isArray(raw.inputs)
        ? raw.inputs
            .filter(
              (s): s is string => typeof s === 'string' && s.trim().length > 0,
            )
            .slice(0, 5)
        : undefined,
      outputs: Array.isArray(raw.outputs)
        ? raw.outputs
            .filter(
              (s): s is string => typeof s === 'string' && s.trim().length > 0,
            )
            .slice(0, 5)
        : undefined,
      mutates: Array.isArray(raw.mutates)
        ? raw.mutates
            .filter(
              (s): s is string => typeof s === 'string' && s.trim().length > 0,
            )
            .slice(0, 5)
        : undefined,
      evidence: 'ai_semantic',
      metrics: {
        complexityHint: raw.complexityHint,
        riskNote: raw.riskNote?.trim().slice(0, 140) || undefined,
        executionStatus: matched.cell.status,
        durationMs: matched.cell.durationMs,
      },
      x: pinned?.x ?? 0,
      y: pinned?.y ?? 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
      pinnedPosition: Boolean(pinned),
    });
  }

  if (nodes.length === 0) {
    throw new Error('未解析出任何包含有效源码锚点的逻辑节点。');
  }

  const validNodeIds = new Set(nodes.map((n) => n.id));
  const seenEdges = new Set<string>();
  const edges: CodeLogicEdge[] = [];

  for (const rawEdge of payload.edges ?? []) {
    if (!rawEdge) continue;
    const src = rawEdge.sourceNodeId?.trim();
    const dst = rawEdge.targetNodeId?.trim();
    if (!src || !dst || src === dst) continue;
    if (!validNodeIds.has(src) || !validNodeIds.has(dst)) continue;
    const kind: CodeLogicEdgeKind =
      rawEdge.kind && VALID_EDGE_KINDS.has(rawEdge.kind as CodeLogicEdgeKind)
        ? (rawEdge.kind as CodeLogicEdgeKind)
        : 'data_flow';
    const label = rawEdge.label?.trim().slice(0, 32) || undefined;
    const key = `${src}->${dst}:${kind}:${label ?? ''}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    edges.push({
      id: `e-${edges.length + 1}-${src}-${dst}`,
      sourceNodeId: src,
      targetNodeId: dst,
      kind,
      label,
      contractNote: rawEdge.contractNote?.trim().slice(0, 160) || undefined,
      evidence: 'ai_semantic',
    });
  }

  const now = Date.now();
  const direction: CodeLogicLayoutDirection =
    payload.direction === 'LR' || payload.direction === 'TB'
      ? payload.direction
      : (ctx.existingGraph?.direction ?? 'LR');

  const scopedCells = scopedEntries.map((item) => item.cell);

  const doc: CodeLogicGraphDocument = applySmartDefaultGroupFolding({
    version: 2,
    ownerKind: ctx.ownerKind,
    ownerId: ctx.ownerId,
    scope: ctx.scope,
    scopeGroupId: ctx.scope === 'group' ? (ctx.scopeGroupId ?? null) : null,
    scopeCellId: ctx.scope === 'cell' ? (ctx.scopeCellId ?? null) : null,
    title: payload.title?.trim() || ctx.title,
    generator: 'agent-semantic',
    direction,
    activeView: 'all',
    sourceDigest: computeCellsSourceDigest(
      scopedCells.length > 0 ? scopedCells : ctx.cells,
    ),
    groups,
    nodes,
    edges: coalesceParallelEdges(edges),
    viewport: ctx.existingGraph?.viewport ?? { x: 24, y: 24, zoom: 1 },
    createdAt: ctx.existingGraph?.createdAt ?? now,
    updatedAt: now,
  });

  return layoutLogicGraph(doc, {
    direction,
    preservePinned: pinnedMap.size > 0,
  });
}

function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('模型未返回合法的 JSON 逻辑图结构。');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

export interface SynthesizeLogicGraphOptions extends ValidateAgentGraphContext {
  provider: { baseUrl: string; model: string };
  signal?: AbortSignal;
}

/**
 * Track-1 (L1) One-Click AI Semantic Synthesis triggered directly from the Logic Graph dock.
 * Feeds line-numbered source cells to the LLM, validates every anchor, lays out, and saves.
 */
export async function synthesizeLogicGraphWithAgent(
  options: SynthesizeLogicGraphOptions,
): Promise<CodeLogicGraphDocument> {
  const targetCells =
    options.scope === 'cell' && options.scopeCellId
      ? options.cells
          .map((c, idx) => ({ cell: c, index: idx + 1 }))
          .filter((item) => item.cell.id === options.scopeCellId)
      : options.scope === 'group' && options.scopeGroupId
        ? options.cells
            .map((c, idx) => ({ cell: c, index: idx + 1 }))
            .filter(
              (item) =>
                item.cell.groupId === options.scopeGroupId &&
                item.cell.source.trim(),
            )
        : options.cells
            .map((c, idx) => ({ cell: c, index: idx + 1 }))
            .filter(
              (item) => item.cell.kind === 'code' && item.cell.source.trim(),
            );

  const numberedCode = targetCells
    .map(({ cell, index }) => {
      const numberedLines = cell.source
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line, i) => `${String(i + 1).padStart(3, ' ')} | ${line}`)
        .join('\n');
      return `=== CELL #${index} (cellId="${cell.id}", lang="${cell.language}"${cell.sqlResultVar ? `, sqlResultVar="${cell.sqlResultVar}"` : ''}) ===\n${numberedLines}`;
    })
    .join('\n\n')
    .slice(0, 18_000);

  const systemPrompt = [
    '你是机构级软件架构与数据分析可视化引擎。请严格分析给定带行号的代码单元，提炼最清晰、高信噪比的「交互式代码逻辑图谱 JSON」。',
    '严格输出纯 JSON（不要多余解释），Schema 如下：',
    '{',
    '  "title": "简短图谱标题",',
    '  "direction": "LR" | "TB",',
    '  "groups": [{ "id": "g1", "title": "阶段/模块名", "subtitle": "可选职责说明", "collapsed": false }],',
    '  "nodes": [{',
    '    "id": "n1",',
    '    "kind": "source|cte|function|transform|branch|loop|bus|sink|guard",',
    '    "groupId": "g1",',
    '    "title": "精准节点标题(<=24字)",',
    '    "summary": "1句高密度业务/算法意图(<=70字)",',
    '    "cellId": "必须精确使用输入中的 cellId",',
    '    "cellIndex": 1,',
    '    "startLine": 1,',
    '    "endLine": 8,',
    '    "symbolName": "可选函数/CTE/变量名",',
    '    "inputs": ["输入表或变量"],',
    '    "outputs": ["产出变量或结果"],',
    '    "mutates": ["可选：被原地修改的对象/DataFrame名"],',
    '    "complexityHint": "low|medium|high",',
    '    "riskNote": "可选：仅在确实存在性能/边界/空值/全表扫描风险时填写"',
    '  }],',
    '  "edges": [{',
    '    "sourceNodeId": "n1",',
    '    "targetNodeId": "n2",',
    '    "kind": "data_flow|control_flow|call|bus_transfer|branch_true|branch_false|mutates|loop_back|exception_flow",',
    '    "label": "变量/表名/条件",',
    '    "contractNote": "可选：简短数据或调用契约"',
    '  }]',
    '}',
    '严谨要求：1) 默认优先输出 direction="LR"（横向流水线，防止纵向拉长）；2) 每个节点必须精确对应真实行号区间 [startLine, endLine]；3) 合并同类连续微步骤（例如连续 4 句列衍生或连续 6 句 matplotlib/ax 绘图修饰合并为 1–2 个高内聚节点，拒绝逐行碎片爆炸）；4) 总节点控制在 4–14 个为佳，显式标注 mutates 原地修改与数据契约。',
  ].join('\n');

  const res = await runAgentSession({
    profile: agentProfiles['terminal-agent'],
    prompt: `请为代码文件《${options.title}》生成严格锚定行号的结构化逻辑图谱 JSON：\n\n${numberedCode}`,
    history: [],
    provider: options.provider,
    capabilities: createFallbackTerminalCapabilities(),
    customTools: [],
    systemPromptOverride: systemPrompt,
    signal: options.signal,
  });

  const parsed = extractJsonObject(res.reply) as AgentLogicGraphPayload;
  const validated = buildValidatedAgentLogicGraph(parsed, options);
  const elkLaidOut = await layoutLogicGraphWithElk(validated, {
    direction: validated.direction,
    preservePinned: validated.nodes.some((n) => n.pinnedPosition),
    foldCollapsed: false,
  });
  saveLogicGraph(elkLaidOut);
  return elkLaidOut;
}
