import { cppLanguage } from '@codemirror/lang-cpp';
import { pythonLanguage } from '@codemirror/lang-python';
import {
  buildSourceAnchor,
  computeCellsSourceDigest,
  computeTextDigest,
  splitSourceLines,
} from '../domain/anchor-guard';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  type CodeLogicAnchorCellInput,
  type CodeLogicEdge,
  type CodeLogicGraphDocument,
  type CodeLogicGraphScope,
  type CodeLogicGroup,
  type CodeLogicLayoutDirection,
  type CodeLogicNode,
  type CodeLogicOwnerKind,
} from '../domain/types';
import { layoutLogicGraph } from './sugiyama-layout';

/* ==========================================================================
   Code Logic Graph — L0 Deterministic Static Analyzer (<30ms, Zero Token)
   Supports:
   - SQL: multi-CTE chains, FROM/JOIN source tables, Window/Aggregations, sqlResultVar
   - Python: real Lezer CST (classes, defs, branches, loops, try/except, sm_load/sm_save, plots)
   - C/C++: real Lezer CST (functions, structs/classes, call graph, control flow)
   - R: function defs, sm_load/sm_save, statistical models, ggplot/plot sinks
   - Cross-Cell Lineage: stitches sqlResultVar & sm_save -> sm_load shared bus edges
   ========================================================================== */

const GROUP_PALETTE = [
  '#2d7a5e',
  '#3b7ea1',
  '#4f66b8',
  '#b87025',
  '#7a5ca8',
  '#1b8a85',
];

function pickGroupColor(index: number): string {
  return GROUP_PALETTE[index % GROUP_PALETTE.length];
}

function makeLineOffsets(source: string): number[] {
  const offsets = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) offsets.push(i + 1);
  }
  return offsets;
}

function offsetToLine(offsets: readonly number[], pos: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

function findMatchingParen(source: string, openIdx: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  for (let i = openIdx; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (!inSingle && !inDouble && ch === '-' && next === '-') {
      inLineComment = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return source.length - 1;
}

function findMatchingBrace(source: string, openIdx: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = openIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (!inDouble && ch === "'" && source[i - 1] !== '\\') {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"' && source[i - 1] !== '\\') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return source.length - 1;
}

function dedupeStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const s = raw.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function extractSqlTableRefs(sql: string): string[] {
  const cleaned = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  const tables: string[] = [];
  const regex = /\b(?:FROM|JOIN)\s+([a-zA-Z_][\w.]*)/gi;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(cleaned)) !== null) {
    const name = match[1];
    if (name && !/^(select|lateral|unnest|values)$/i.test(name)) {
      tables.push(name);
    }
  }
  return dedupeStrings(tables);
}

function findSqlCodeLineForToken(
  lines: readonly string[],
  token: string,
): number {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fromJoinRe = new RegExp(`\\b(?:FROM|JOIN)\\s+${escaped}\\b`, 'i');
  const anyRe = new RegExp(`\\b${escaped}\\b`, 'i');
  let inBlockComment = false;
  let fallbackLine = -1;

  for (let i = 0; i < lines.length; i += 1) {
    let raw = lines[i];
    if (inBlockComment) {
      const endIdx = raw.indexOf('*/');
      if (endIdx < 0) continue;
      raw = raw.slice(endIdx + 2);
      inBlockComment = false;
    }
    const blockStart = raw.indexOf('/*');
    if (blockStart >= 0) {
      const blockEnd = raw.indexOf('*/', blockStart + 2);
      if (blockEnd < 0) {
        raw = raw.slice(0, blockStart);
        inBlockComment = true;
      } else {
        raw = `${raw.slice(0, blockStart)} ${raw.slice(blockEnd + 2)}`;
      }
    }
    const lineCommentIdx = raw.indexOf('--');
    const codeOnly = lineCommentIdx >= 0 ? raw.slice(0, lineCommentIdx) : raw;
    if (!codeOnly.trim()) continue;
    if (fromJoinRe.test(codeOnly)) return i + 1;
    if (fallbackLine < 0 && anyRe.test(codeOnly)) fallbackLine = i + 1;
  }
  return fallbackLine > 0 ? fallbackLine : 1;
}

function findFirstSqlStatementLine(
  lines: readonly string[],
  minLine = 1,
): number {
  const stmtRe = /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|WITH)\b/i;
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i += 1) {
    let raw = lines[i];
    if (inBlockComment) {
      const endIdx = raw.indexOf('*/');
      if (endIdx < 0) continue;
      raw = raw.slice(endIdx + 2);
      inBlockComment = false;
    }
    const blockStart = raw.indexOf('/*');
    if (blockStart >= 0) {
      const blockEnd = raw.indexOf('*/', blockStart + 2);
      if (blockEnd < 0) {
        raw = raw.slice(0, blockStart);
        inBlockComment = true;
      } else {
        raw = `${raw.slice(0, blockStart)} ${raw.slice(blockEnd + 2)}`;
      }
    }
    if (i + 1 < minLine) continue;
    const lineCommentIdx = raw.indexOf('--');
    const codeOnly = lineCommentIdx >= 0 ? raw.slice(0, lineCommentIdx) : raw;
    if (stmtRe.test(codeOnly)) return i + 1;
  }
  return Math.max(1, Math.min(lines.length, minLine));
}

function summarizeSqlFragment(sql: string): string {
  const traits: string[] = [];
  if (/\bOVER\s*\(/i.test(sql)) traits.push('窗口函数');
  if (/\bFILTER\s*\(/i.test(sql)) traits.push('条件聚合');
  if (/\bJOIN\b/i.test(sql)) traits.push('多表关联');
  if (/\bGROUP\s+BY\b/i.test(sql)) traits.push('分组聚合');
  if (/\bWHERE\b/i.test(sql)) traits.push('条件过滤');
  if (/\bORDER\s+BY\b/i.test(sql)) traits.push('排序输出');
  if (/\bUNION\b/i.test(sql)) traits.push('集合合并');
  if (traits.length === 0) return 'SQL 投影与数据提取';
  return traits.slice(0, 4).join(' · ');
}

interface CellAnalysisOutput {
  group: CodeLogicGroup;
  nodes: CodeLogicNode[];
  edges: CodeLogicEdge[];
  entryNodeIds: string[];
  exitNodeIds: string[];
  busProducers: Array<{ varName: string; nodeId: string }>;
  busConsumers: Array<{ varName: string; nodeId: string }>;
}

function analyzeSqlCell(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  groupColor: string,
): CellAnalysisOutput {
  const src = cell.source;
  const lines = splitSourceLines(src);
  const offsets = makeLineOffsets(src);
  const groupId = `grp-${cell.id}`;
  const nodes: CodeLogicNode[] = [];
  const edges: CodeLogicEdge[] = [];
  const busProducers: Array<{ varName: string; nodeId: string }> = [];
  const busConsumers: Array<{ varName: string; nodeId: string }> = [];

  const firstComment = lines
    .find((l) => l.trim().startsWith('--'))
    ?.replace(/^--\s*/, '')
    .trim();
  const group: CodeLogicGroup = {
    id: groupId,
    title: cell.groupTitle
      ? `格 ${cellIndex} · SQL · ${cell.groupTitle}`
      : `格 ${cellIndex} · SQL 查询管道`,
    subtitle: firstComment?.slice(0, 46),
    color: groupColor,
  };

  // Parse WITH cte_name AS ( ... ), cte2 AS ( ... )
  interface CteBlock {
    name: string;
    startLine: number;
    endLine: number;
    body: string;
    refs: string[];
    nodeId: string;
  }

  const ctes: CteBlock[] = [];
  let cursor = 0;
  const withMatch = /\bWITH\s+(?:RECURSIVE\s+)?/i.exec(src);
  if (withMatch) {
    cursor = withMatch.index + withMatch[0].length;
    while (cursor < src.length) {
      const rest = src.slice(cursor);
      const cteHead = /^\s*([a-zA-Z_]\w*)\s*(?:\([^)]*\))?\s+AS\s*\(/i.exec(
        rest,
      );
      if (!cteHead) break;
      const name = cteHead[1];
      const openIdx = cursor + cteHead[0].length - 1;
      const closeIdx = findMatchingParen(src, openIdx);
      const body = src.slice(openIdx + 1, closeIdx);
      const startLine = offsetToLine(offsets, cursor + cteHead[0].search(/\S/));
      const endLine = offsetToLine(offsets, closeIdx);
      ctes.push({
        name,
        startLine,
        endLine,
        body,
        refs: extractSqlTableRefs(body),
        nodeId: `n-${cell.id}-cte-${ctes.length + 1}`,
      });
      cursor = closeIdx + 1;
      const commaMatch = /^\s*,/.exec(src.slice(cursor));
      if (!commaMatch) break;
      cursor += commaMatch[0].length;
    }
  }

  const cteNames = new Set(ctes.map((c) => c.name.toLowerCase()));
  const mainSql = src.slice(cursor);
  const mainStartLine = Math.min(
    lines.length,
    findFirstSqlStatementLine(lines, offsetToLine(offsets, cursor)),
  );
  const mainEndLine = Math.max(mainStartLine, lines.length);
  const mainRefs = extractSqlTableRefs(mainSql);

  // Collect all physical source tables referenced across CTEs & main query
  const physicalTables = dedupeStrings(
    [...ctes.flatMap((c) => c.refs), ...mainRefs].filter(
      (tbl) => !cteNames.has(tbl.toLowerCase()),
    ),
  );

  const tableNodeIdByName = new Map<string, string>();
  physicalTables.slice(0, 6).forEach((tbl, tIdx) => {
    const id = `n-${cell.id}-tbl-${tIdx + 1}`;
    const lineIdx = findSqlCodeLineForToken(lines, tbl);
    tableNodeIdByName.set(tbl.toLowerCase(), id);
    nodes.push({
      id,
      kind: 'source',
      groupId,
      title: tbl,
      summary: '物理数据表 / 挂载源读取',
      language: 'sql',
      anchor: buildSourceAnchor(cell, cellIndex, lineIdx, lineIdx, tbl),
      outputs: [tbl],
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: 88,
    });
  });

  // Create CTE nodes and wire upstream dependencies
  const cteNodeIdByName = new Map<string, string>();
  for (const cte of ctes) {
    cteNodeIdByName.set(cte.name.toLowerCase(), cte.nodeId);
    nodes.push({
      id: cte.nodeId,
      kind: 'cte',
      groupId,
      title: `CTE · ${cte.name}`,
      summary: summarizeSqlFragment(cte.body),
      language: 'sql',
      anchor: buildSourceAnchor(
        cell,
        cellIndex,
        cte.startLine,
        cte.endLine,
        cte.name,
      ),
      inputs: cte.refs.slice(0, 4),
      outputs: [cte.name],
      metrics: {
        executionStatus: cell.status,
        durationMs: cell.durationMs,
      },
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    });

    for (const ref of cte.refs) {
      const refLower = ref.toLowerCase();
      const srcId =
        cteNodeIdByName.get(refLower) ?? tableNodeIdByName.get(refLower);
      if (srcId && srcId !== cte.nodeId) {
        edges.push({
          id: `e-${srcId}-${cte.nodeId}`,
          sourceNodeId: srcId,
          targetNodeId: cte.nodeId,
          kind: 'data_flow',
          label: ref,
        });
      }
    }
  }

  // Main SELECT / DML terminal node
  const mainNodeId = `n-${cell.id}-main`;
  const hasWhere = /\bWHERE\b/i.test(mainSql);
  const hasFilter = /\bFILTER\b/i.test(mainSql);
  const mainTitle =
    ctes.length > 0
      ? '主查询结果集聚合'
      : hasWhere || hasFilter
        ? '主查询筛选与投影'
        : 'SQL 查询输出';
  nodes.push({
    id: mainNodeId,
    kind: cell.sqlResultVar ? 'transform' : 'sink',
    groupId,
    title: mainTitle,
    summary: summarizeSqlFragment(mainSql),
    language: 'sql',
    anchor: buildSourceAnchor(cell, cellIndex, mainStartLine, mainEndLine),
    inputs: mainRefs.slice(0, 4),
    outputs: cell.sqlResultVar ? [cell.sqlResultVar] : ['ResultSet'],
    metrics: {
      executionStatus: cell.status,
      durationMs: cell.durationMs,
    },
    x: 0,
    y: 0,
    width: DEFAULT_NODE_WIDTH,
    height: DEFAULT_NODE_HEIGHT,
  });

  let linkedMain = false;
  for (const ref of mainRefs) {
    const refLower = ref.toLowerCase();
    const srcId =
      cteNodeIdByName.get(refLower) ?? tableNodeIdByName.get(refLower);
    if (srcId) {
      edges.push({
        id: `e-${srcId}-${mainNodeId}`,
        sourceNodeId: srcId,
        targetNodeId: mainNodeId,
        kind: 'data_flow',
        label: ref,
      });
      linkedMain = true;
    }
  }
  if (!linkedMain && ctes.length > 0) {
    const lastCte = ctes[ctes.length - 1];
    edges.push({
      id: `e-${lastCte.nodeId}-${mainNodeId}`,
      sourceNodeId: lastCte.nodeId,
      targetNodeId: mainNodeId,
      kind: 'data_flow',
      label: lastCte.name,
    });
  }

  const exitNodeIds = [mainNodeId];

  // Shared bus variable export (`sqlResultVar`)
  if (cell.sqlResultVar?.trim()) {
    const varName = cell.sqlResultVar.trim();
    const busId = `n-${cell.id}-bus-${varName}`;
    nodes.push({
      id: busId,
      kind: 'bus',
      groupId,
      title: `共享总线 · ${varName}`,
      summary: 'SQL 查询结果写入跨语言 Parquet 共享总线',
      language: 'sql',
      anchor: buildSourceAnchor(
        cell,
        cellIndex,
        mainStartLine,
        mainEndLine,
        varName,
      ),
      inputs: ['ResultSet'],
      outputs: [varName],
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: 88,
    });
    edges.push({
      id: `e-${mainNodeId}-${busId}`,
      sourceNodeId: mainNodeId,
      targetNodeId: busId,
      kind: 'bus_transfer',
      label: varName,
      contractNote: `SQL 格 ${cellIndex} 将结果集注册为共享表 ${varName}`,
    });
    busProducers.push({ varName, nodeId: busId });
    exitNodeIds.splice(0, exitNodeIds.length, busId);
  }

  const entryNodeIds =
    physicalTables.length > 0
      ? physicalTables
          .slice(0, 6)
          .map((t) => tableNodeIdByName.get(t.toLowerCase())!)
          .filter(Boolean)
      : ctes.length > 0
        ? [ctes[0].nodeId]
        : [mainNodeId];

  return {
    group,
    nodes,
    edges,
    entryNodeIds,
    exitNodeIds,
    busProducers,
    busConsumers,
  };
}

function analyzePythonCell(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  groupColor: string,
): CellAnalysisOutput {
  const src = cell.source;
  const lines = splitSourceLines(src);
  const offsets = makeLineOffsets(src);
  const tree = pythonLanguage.parser.parse(src);
  const groupId = `grp-${cell.id}`;
  const nodes: CodeLogicNode[] = [];
  const edges: CodeLogicEdge[] = [];
  const busProducers: Array<{ varName: string; nodeId: string }> = [];
  const busConsumers: Array<{ varName: string; nodeId: string }> = [];

  const firstComment = lines
    .find((l) => l.trim().startsWith('#'))
    ?.replace(/^#+\s*/, '')
    .trim();
  const group: CodeLogicGroup = {
    id: groupId,
    title: cell.groupTitle
      ? `格 ${cellIndex} · Python · ${cell.groupTitle}`
      : `格 ${cellIndex} · Python 逻辑模块`,
    subtitle: firstComment?.slice(0, 46),
    color: groupColor,
  };

  interface RawAstBlock {
    id: string;
    kind: CodeLogicNode['kind'];
    title: string;
    summary: string;
    startLine: number;
    endLine: number;
    symbolName?: string;
    codeSlice: string;
    inputs?: string[];
    outputs?: string[];
  }

  const blocks: RawAstBlock[] = [];
  const topCursor = tree.cursor();
  if (topCursor.firstChild()) {
    do {
      const typeName = topCursor.name;
      const from = topCursor.from;
      const to = topCursor.to;
      const startLine = offsetToLine(offsets, from);
      const endLine = offsetToLine(offsets, Math.max(from, to - 1));
      const slice = src.slice(from, to);

      if (typeName === 'FunctionDefinition' || typeName === 'ClassDefinition') {
        const nameMatch = /(?:def|class)\s+([a-zA-Z_]\w*)/.exec(slice);
        const sym =
          nameMatch?.[1] ?? (typeName === 'ClassDefinition' ? 'Class' : 'func');
        const paramMatch = /def\s+[a-zA-Z_]\w*\s*\(([^)]*)\)/.exec(slice);
        const params = paramMatch
          ? paramMatch[1]
              .split(',')
              .map((s) => s.split(':')[0].split('=')[0].trim())
              .filter(Boolean)
              .slice(0, 4)
          : [];
        blocks.push({
          id: `n-${cell.id}-fn-${blocks.length + 1}`,
          kind: 'function',
          title:
            typeName === 'ClassDefinition' ? `类 · ${sym}` : `函数 · ${sym}()`,
          summary:
            typeName === 'ClassDefinition'
              ? `定义类结构 ${sym}（L${startLine}-L${endLine}）`
              : params.length > 0
                ? `参数: ${params.join(', ')}`
                : `封装逻辑过程 ${sym}`,
          startLine,
          endLine,
          symbolName: sym,
          codeSlice: slice,
          inputs: params,
        });
      } else if (typeName === 'IfStatement') {
        const condLine = (lines[startLine - 1] ?? '').trim().slice(0, 52);
        blocks.push({
          id: `n-${cell.id}-if-${blocks.length + 1}`,
          kind: 'branch',
          title: '条件分支判断',
          summary: condLine || '条件路由控制',
          startLine,
          endLine,
          codeSlice: slice,
        });
      } else if (typeName === 'ForStatement' || typeName === 'WhileStatement') {
        const headLine = (lines[startLine - 1] ?? '').trim().slice(0, 52);
        blocks.push({
          id: `n-${cell.id}-loop-${blocks.length + 1}`,
          kind: 'loop',
          title: typeName === 'ForStatement' ? '循环迭代处理' : '条件循环',
          summary: headLine || '批量迭代逻辑',
          startLine,
          endLine,
          codeSlice: slice,
        });
      } else if (typeName === 'TryStatement') {
        blocks.push({
          id: `n-${cell.id}-try-${blocks.length + 1}`,
          kind: 'guard',
          title: '异常捕获与防护',
          summary: `try / except 容错边界（L${startLine}-L${endLine}）`,
          startLine,
          endLine,
          codeSlice: slice,
        });
      } else if (
        typeName === 'ExpressionStatement' ||
        typeName === 'AssignStatement'
      ) {
        // Detect sm_load / sm_save / plot / data read statements
        const loadMatch = /sm_load\(\s*['"]([^'"]+)['"]\s*\)/.exec(slice);
        const saveMatch = /sm_save\(\s*['"]([^'"]+)['"]/.exec(slice);
        const isPlot =
          /\b(plt\.|sns\.|px\.|go\.|subplots|plot\(|hist\(|bar\()/.test(slice);
        const isReadFile =
          /\b(read_csv|read_parquet|read_excel|read_sql|sm_sql)\s*\(/.test(
            slice,
          );

        if (loadMatch) {
          const varName = loadMatch[1];
          const id = `n-${cell.id}-load-${blocks.length + 1}`;
          blocks.push({
            id,
            kind: 'source',
            title: `读取总线 · ${varName}`,
            summary: `从跨语言共享总线加载 ${varName}`,
            startLine,
            endLine,
            symbolName: varName,
            codeSlice: slice,
            inputs: [varName],
          });
          busConsumers.push({ varName, nodeId: id });
        } else if (saveMatch) {
          const varName = saveMatch[1];
          const id = `n-${cell.id}-save-${blocks.length + 1}`;
          blocks.push({
            id,
            kind: 'bus',
            title: `写入总线 · ${varName}`,
            summary: `持久化中间结果到共享总线 ${varName}`,
            startLine,
            endLine,
            symbolName: varName,
            codeSlice: slice,
            outputs: [varName],
          });
          busProducers.push({ varName, nodeId: id });
        } else if (isReadFile) {
          blocks.push({
            id: `n-${cell.id}-src-${blocks.length + 1}`,
            kind: 'source',
            title: '外部数据加载',
            summary: (lines[startLine - 1] ?? '').trim().slice(0, 64),
            startLine,
            endLine,
            codeSlice: slice,
          });
        } else if (isPlot) {
          // Coalesce consecutive plot statements into one visualization sink
          const prev = blocks[blocks.length - 1];
          if (prev && prev.kind === 'sink') {
            prev.endLine = endLine;
            prev.codeSlice = `${prev.codeSlice}\n${slice}`;
          } else {
            blocks.push({
              id: `n-${cell.id}-plot-${blocks.length + 1}`,
              kind: 'sink',
              title: '图表绘制与呈现',
              summary: '可视化渲染与图表输出',
              startLine,
              endLine,
              codeSlice: slice,
            });
          }
        }
      }
    } while (topCursor.nextSibling());
  }

  // Fallback: if Python cell is pure sequential script with no defs/loops/special calls, create a clean transform node
  if (blocks.length === 0) {
    const nonEmptyStart = Math.max(
      1,
      lines.findIndex((l) => l.trim().length > 0) + 1,
    );
    blocks.push({
      id: `n-${cell.id}-proc-1`,
      kind: 'transform',
      title: firstComment?.slice(0, 26) || `Python 计算脚本`,
      summary: `顺序执行 ${lines.length} 行逻辑`,
      startLine: nonEmptyStart,
      endLine: Math.max(nonEmptyStart, lines.length),
      codeSlice: src,
    });
  }

  // Convert blocks to nodes
  const fnNodeByName = new Map<string, string>();
  for (const blk of blocks) {
    if (blk.kind === 'function' && blk.symbolName) {
      fnNodeByName.set(blk.symbolName, blk.id);
    }
    nodes.push({
      id: blk.id,
      kind: blk.kind,
      groupId,
      title: blk.title,
      summary: blk.summary,
      language: 'python',
      anchor: buildSourceAnchor(
        cell,
        cellIndex,
        blk.startLine,
        blk.endLine,
        blk.symbolName,
      ),
      inputs: blk.inputs,
      outputs: blk.outputs,
      metrics: {
        executionStatus: cell.status,
        durationMs: cell.durationMs,
      },
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    });
  }

  // Wire call edges & sequential flow edges inside cell
  const edgeKeys = new Set<string>();
  const addEdge = (e: CodeLogicEdge) => {
    const k = `${e.sourceNodeId}->${e.targetNodeId}:${e.kind}`;
    if (edgeKeys.has(k) || e.sourceNodeId === e.targetNodeId) return;
    edgeKeys.add(k);
    edges.push(e);
  };

  for (const blk of blocks) {
    for (const [fnName, targetId] of fnNodeByName.entries()) {
      if (targetId === blk.id) continue;
      if (new RegExp(`\\b${fnName}\\s*\\(`).test(blk.codeSlice)) {
        addEdge({
          id: `e-call-${blk.id}-${targetId}`,
          sourceNodeId: blk.id,
          targetNodeId: targetId,
          kind: 'call',
          label: `${fnName}()`,
        });
      }
    }
  }

  const nonFnBlocks = blocks.filter((b) => b.kind !== 'function');
  for (let i = 0; i < nonFnBlocks.length - 1; i += 1) {
    const cur = nonFnBlocks[i];
    const nxt = nonFnBlocks[i + 1];
    addEdge({
      id: `e-seq-${cur.id}-${nxt.id}`,
      sourceNodeId: cur.id,
      targetNodeId: nxt.id,
      kind:
        cur.kind === 'source' || nxt.kind === 'bus'
          ? 'data_flow'
          : 'control_flow',
    });
  }

  const entryNodeIds = [nodes[0].id];
  const exitNodeIds = [nodes[nodes.length - 1].id];

  return {
    group,
    nodes,
    edges,
    entryNodeIds,
    exitNodeIds,
    busProducers,
    busConsumers,
  };
}

function analyzeCppCell(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  groupColor: string,
): CellAnalysisOutput {
  const src = cell.source;
  const lines = splitSourceLines(src);
  const offsets = makeLineOffsets(src);
  const tree = cppLanguage.parser.parse(src);
  const groupId = `grp-${cell.id}`;
  const nodes: CodeLogicNode[] = [];
  const edges: CodeLogicEdge[] = [];

  const group: CodeLogicGroup = {
    id: groupId,
    title: `格 ${cellIndex} · ${cell.language === 'cpp' ? 'C++' : 'C'} 编译单元`,
    color: groupColor,
  };

  interface CppBlk {
    id: string;
    kind: CodeLogicNode['kind'];
    title: string;
    summary: string;
    startLine: number;
    endLine: number;
    symbolName?: string;
    codeSlice: string;
  }

  const blocks: CppBlk[] = [];
  const cursor = tree.cursor();
  if (cursor.firstChild()) {
    do {
      const t = cursor.name;
      const from = cursor.from;
      const to = cursor.to;
      const startLine = offsetToLine(offsets, from);
      const endLine = offsetToLine(offsets, Math.max(from, to - 1));
      const slice = src.slice(from, to);

      if (t === 'FunctionDefinition') {
        const fnMatch = /([a-zA-Z_]\w*)\s*\([^)]*\)\s*(?:const\s*)?\{/.exec(
          slice,
        );
        const name = fnMatch?.[1] ?? `fn_${blocks.length + 1}`;
        blocks.push({
          id: `n-${cell.id}-fn-${blocks.length + 1}`,
          kind: name === 'main' ? 'source' : 'function',
          title: name === 'main' ? '入口 · main()' : `函数 · ${name}()`,
          summary: (lines[startLine - 1] ?? '').trim().slice(0, 64),
          startLine,
          endLine,
          symbolName: name,
          codeSlice: slice,
        });
      } else if (t === 'StructSpecifier' || t === 'ClassSpecifier') {
        const stMatch = /(?:struct|class)\s+([a-zA-Z_]\w*)/.exec(slice);
        const name = stMatch?.[1] ?? 'Struct';
        blocks.push({
          id: `n-${cell.id}-type-${blocks.length + 1}`,
          kind: 'function',
          title: `结构 · ${name}`,
          summary: `数据结构定义（L${startLine}-L${endLine}）`,
          startLine,
          endLine,
          symbolName: name,
          codeSlice: slice,
        });
      }
    } while (cursor.nextSibling());
  }

  if (blocks.length === 0) {
    blocks.push({
      id: `n-${cell.id}-unit`,
      kind: 'transform',
      title: `${cell.language.toUpperCase()} 代码段`,
      summary: `${lines.length} 行源码逻辑`,
      startLine: 1,
      endLine: Math.max(1, lines.length),
      codeSlice: src,
    });
  }

  const bySym = new Map<string, string>();
  for (const b of blocks) {
    if (b.symbolName) bySym.set(b.symbolName, b.id);
    nodes.push({
      id: b.id,
      kind: b.kind,
      groupId,
      title: b.title,
      summary: b.summary,
      language: cell.language,
      anchor: buildSourceAnchor(
        cell,
        cellIndex,
        b.startLine,
        b.endLine,
        b.symbolName,
      ),
      metrics: { executionStatus: cell.status, durationMs: cell.durationMs },
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    });
  }

  const seen = new Set<string>();
  for (const b of blocks) {
    for (const [sym, targetId] of bySym.entries()) {
      if (targetId === b.id || sym === 'main') continue;
      if (new RegExp(`\\b${sym}\\s*\\(`).test(b.codeSlice)) {
        const k = `${b.id}->${targetId}`;
        if (!seen.has(k)) {
          seen.add(k);
          edges.push({
            id: `e-call-${b.id}-${targetId}`,
            sourceNodeId: b.id,
            targetNodeId: targetId,
            kind: 'call',
            label: `${sym}()`,
          });
        }
      }
    }
  }

  return {
    group,
    nodes,
    edges,
    entryNodeIds: [nodes[0].id],
    exitNodeIds: [nodes[nodes.length - 1].id],
    busProducers: [],
    busConsumers: [],
  };
}

function analyzeRCell(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  groupColor: string,
): CellAnalysisOutput {
  const src = cell.source;
  const lines = splitSourceLines(src);
  const offsets = makeLineOffsets(src);
  const groupId = `grp-${cell.id}`;
  const nodes: CodeLogicNode[] = [];
  const edges: CodeLogicEdge[] = [];
  const busProducers: Array<{ varName: string; nodeId: string }> = [];
  const busConsumers: Array<{ varName: string; nodeId: string }> = [];

  const group: CodeLogicGroup = {
    id: groupId,
    title: cell.groupTitle
      ? `格 ${cellIndex} · R · ${cell.groupTitle}`
      : `格 ${cellIndex} · R 统计与建模`,
    color: groupColor,
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const ln = i + 1;
    const loadM = /sm_load\(\s*['"]([^'"]+)['"]\s*\)/.exec(line);
    if (loadM) {
      const id = `n-${cell.id}-rload-${nodes.length + 1}`;
      nodes.push({
        id,
        kind: 'source',
        groupId,
        title: `读取总线 · ${loadM[1]}`,
        summary: `R 从共享总线加载数据集 ${loadM[1]}`,
        language: 'r',
        anchor: buildSourceAnchor(cell, cellIndex, ln, ln, loadM[1]),
        inputs: [loadM[1]],
        x: 0,
        y: 0,
        width: DEFAULT_NODE_WIDTH,
        height: 88,
      });
      busConsumers.push({ varName: loadM[1], nodeId: id });
      continue;
    }

    const saveM = /sm_save\(\s*['"]([^'"]+)['"]/.exec(line);
    if (saveM) {
      const id = `n-${cell.id}-rsave-${nodes.length + 1}`;
      nodes.push({
        id,
        kind: 'bus',
        groupId,
        title: `写入总线 · ${saveM[1]}`,
        summary: `将 R 计算结果写回共享总线 ${saveM[1]}`,
        language: 'r',
        anchor: buildSourceAnchor(cell, cellIndex, ln, ln, saveM[1]),
        outputs: [saveM[1]],
        x: 0,
        y: 0,
        width: DEFAULT_NODE_WIDTH,
        height: 88,
      });
      busProducers.push({ varName: saveM[1], nodeId: id });
      continue;
    }

    const fnM = /^\s*([a-zA-Z_.][\w.]*)\s*(?:<-|=)\s*function\s*\(/.exec(line);
    if (fnM) {
      const braceIdx = src.indexOf('{', offsets[i]);
      const closeIdx =
        braceIdx >= 0 ? findMatchingBrace(src, braceIdx) : offsets[i];
      const endLine = Math.max(ln, offsetToLine(offsets, closeIdx));
      nodes.push({
        id: `n-${cell.id}-rfn-${nodes.length + 1}`,
        kind: 'function',
        groupId,
        title: `函数 · ${fnM[1]}()`,
        summary: `R 统计函数定义（L${ln}-L${endLine}）`,
        language: 'r',
        anchor: buildSourceAnchor(cell, cellIndex, ln, endLine, fnM[1]),
        x: 0,
        y: 0,
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      });
      i = endLine - 1;
      continue;
    }

    if (/\b(lm|glm|arima|t\.test|cor|summary)\s*\(/.test(line)) {
      nodes.push({
        id: `n-${cell.id}-rmodel-${nodes.length + 1}`,
        kind: 'transform',
        title: '统计建模 / 摘要分析',
        summary: line.trim().slice(0, 64),
        language: 'r',
        anchor: buildSourceAnchor(cell, cellIndex, ln, ln),
        x: 0,
        y: 0,
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      });
      continue;
    }

    if (/\b(ggplot|plot)\s*\(/.test(line)) {
      const endLine = Math.min(lines.length, ln + 4);
      nodes.push({
        id: `n-${cell.id}-rplot-${nodes.length + 1}`,
        kind: 'sink',
        groupId,
        title: 'R 图形可视化输出',
        summary: line.trim().slice(0, 64),
        language: 'r',
        anchor: buildSourceAnchor(cell, cellIndex, ln, endLine),
        x: 0,
        y: 0,
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      });
    }
  }

  if (nodes.length === 0) {
    nodes.push({
      id: `n-${cell.id}-rproc-1`,
      kind: 'transform',
      groupId,
      title: 'R 脚本计算块',
      summary: `${lines.length} 行统计处理逻辑`,
      language: 'r',
      anchor: buildSourceAnchor(cell, cellIndex, 1, Math.max(1, lines.length)),
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    });
  }

  for (let idx = 0; idx < nodes.length - 1; idx += 1) {
    edges.push({
      id: `e-rseq-${nodes[idx].id}-${nodes[idx + 1].id}`,
      sourceNodeId: nodes[idx].id,
      targetNodeId: nodes[idx + 1].id,
      kind: 'data_flow',
    });
  }

  return {
    group,
    nodes,
    edges,
    entryNodeIds: [nodes[0].id],
    exitNodeIds: [nodes[nodes.length - 1].id],
    busProducers,
    busConsumers,
  };
}

function analyzeMarkdownConclusionCell(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  partitionIndex: number,
  groupColor: string,
): CellAnalysisOutput {
  const lines = splitSourceLines(cell.source);
  const headingLineIdx = lines.findIndex((l) => /^#{1,4}\s+/.test(l.trim()));
  const headingText =
    headingLineIdx >= 0
      ? lines[headingLineIdx].trim().replace(/^#{1,4}\s+/, '')
      : `分区 ${partitionIndex} · 分析结论`;
  const summaryLine =
    lines
      .find((l, i) => i !== headingLineIdx && l.trim().length > 2)
      ?.trim()
      .replace(/^[-*>\s]+/, '')
      .slice(0, 68) || '复合分析结论与指标归纳';
  const groupId = `grp-${cell.id}`;
  const nodeId = `n-${cell.id}-md`;

  return {
    group: {
      id: groupId,
      title: `分区 ${partitionIndex} · Markdown 结论`,
      subtitle: headingText.slice(0, 42),
      color: groupColor,
    },
    nodes: [
      {
        id: nodeId,
        kind: 'sink',
        groupId,
        title: headingText.slice(0, 34),
        summary: summaryLine,
        language: 'markdown',
        anchor: buildSourceAnchor(
          cell,
          cellIndex,
          Math.max(1, headingLineIdx + 1),
          Math.max(1, lines.length),
        ),
        x: 0,
        y: 0,
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      },
    ],
    edges: [],
    entryNodeIds: [nodeId],
    exitNodeIds: [nodeId],
    busProducers: [],
    busConsumers: [],
  };
}

export interface BuildStaticLogicGraphOptions {
  ownerKind: CodeLogicOwnerKind;
  ownerId: string;
  title: string;
  cells: readonly CodeLogicAnchorCellInput[];
  scope?: CodeLogicGraphScope;
  scopeGroupId?: string | null;
  scopeCellId?: string | null;
  direction?: CodeLogicLayoutDirection;
}

const CELL_AST_CACHE_MAX = 128;
const cellAstCache = new Map<string, CellAnalysisOutput>();

export function clearStaticAnalyzerCache(): void {
  cellAstCache.clear();
}

export function getStaticAnalyzerCacheSize(): number {
  return cellAstCache.size;
}

function makeCellCacheKey(
  cell: CodeLogicAnchorCellInput,
  scope: CodeLogicGraphScope,
  partitionIndex: number,
): string {
  const srcDigest = computeTextDigest(cell.source);
  return `${cell.id}|${cell.kind}|${cell.language}|${cell.sqlResultVar ?? ''}|${scope === 'group' ? `g:${partitionIndex}` : 'f'}|${srcDigest}`;
}

function cloneCellOutputWithContext(
  base: CellAnalysisOutput,
  cellIndex: number,
  color: string,
  overrideGroupTitle?: string,
): CellAnalysisOutput {
  return {
    group: {
      ...base.group,
      color,
      title: overrideGroupTitle ?? base.group.title,
    },
    nodes: base.nodes.map((n) => ({
      ...n,
      anchor: { ...n.anchor, cellIndex },
      inputs: n.inputs ? [...n.inputs] : undefined,
      outputs: n.outputs ? [...n.outputs] : undefined,
      metrics: n.metrics ? { ...n.metrics } : undefined,
    })),
    edges: base.edges.map((e) => ({ ...e })),
    entryNodeIds: [...base.entryNodeIds],
    exitNodeIds: [...base.exitNodeIds],
    busProducers: base.busProducers.map((p) => ({ ...p })),
    busConsumers: base.busConsumers.map((c) => ({ ...c })),
  };
}

function analyzeCellCached(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  partitionIndex: number,
  color: string,
  scope: CodeLogicGraphScope,
): CellAnalysisOutput {
  const key = makeCellCacheKey(cell, scope, partitionIndex);
  const overrideGroupTitle =
    scope === 'group' && cell.kind === 'code'
      ? `分区 ${partitionIndex} · ${cell.language.toUpperCase()} (格 ${cellIndex})`
      : undefined;

  const hit = cellAstCache.get(key);
  if (hit) {
    // Refresh LRU recency
    cellAstCache.delete(key);
    cellAstCache.set(key, hit);
    return cloneCellOutputWithContext(
      hit,
      cellIndex,
      color,
      overrideGroupTitle,
    );
  }

  let fresh: CellAnalysisOutput;
  if (cell.kind === 'markdown') {
    fresh = analyzeMarkdownConclusionCell(
      cell,
      cellIndex,
      partitionIndex,
      color,
    );
  } else if (cell.language === 'sql') {
    fresh = analyzeSqlCell(cell, cellIndex, color);
  } else if (cell.language === 'python') {
    fresh = analyzePythonCell(cell, cellIndex, color);
  } else if (cell.language === 'c' || cell.language === 'cpp') {
    fresh = analyzeCppCell(cell, cellIndex, color);
  } else {
    fresh = analyzeRCell(cell, cellIndex, color);
  }

  if (cellAstCache.size >= CELL_AST_CACHE_MAX) {
    const oldestKey = cellAstCache.keys().next().value;
    if (oldestKey !== undefined) cellAstCache.delete(oldestKey);
  }
  cellAstCache.set(key, fresh);
  return cloneCellOutputWithContext(
    fresh,
    cellIndex,
    color,
    overrideGroupTitle,
  );
}

/**
 * L0 Instant Static Logic Graph Builder (<10ms warm / <30ms cold, zero API cost).
 * Uses bounded per-cell LRU AST caching so editing 1 cell only re-parses that cell.
 */
export function buildStaticCodeLogicGraph(
  options: BuildStaticLogicGraphOptions,
): CodeLogicGraphDocument {
  const scope: CodeLogicGraphScope = options.scope ?? 'file';
  const direction: CodeLogicLayoutDirection = options.direction ?? 'TB';
  const indexedCells = options.cells.map((cell, idx) => ({
    cell,
    cellIndex: idx + 1,
  }));

  const targetCells =
    scope === 'cell' && options.scopeCellId
      ? indexedCells.filter((item) => item.cell.id === options.scopeCellId)
      : scope === 'group' && options.scopeGroupId
        ? indexedCells.filter(
            (item) =>
              item.cell.groupId === options.scopeGroupId &&
              item.cell.source.trim().length > 0,
          )
        : indexedCells.filter(
            (item) =>
              item.cell.kind === 'code' && item.cell.source.trim().length > 0,
          );

  const groups: CodeLogicGroup[] = [];
  const allNodes: CodeLogicNode[] = [];
  const allEdges: CodeLogicEdge[] = [];
  const producerByVar = new Map<string, string>();
  const allConsumers: Array<{ varName: string; nodeId: string }> = [];
  const cellOutputs: CellAnalysisOutput[] = [];

  targetCells.forEach(({ cell, cellIndex }, idx) => {
    const color = pickGroupColor(idx);
    const result = analyzeCellCached(cell, cellIndex, idx + 1, color, scope);

    groups.push(result.group);
    allNodes.push(...result.nodes);
    allEdges.push(...result.edges);
    for (const prod of result.busProducers) {
      producerByVar.set(prod.varName, prod.nodeId);
    }
    allConsumers.push(...result.busConsumers);
    cellOutputs.push(result);
  });

  // Cross-cell shared bus lineage edges (sqlResultVar / sm_save -> sm_load)
  const busLinkedTargetGroups = new Set<string>();
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  for (const consumer of allConsumers) {
    const prodNodeId = producerByVar.get(consumer.varName);
    if (prodNodeId && prodNodeId !== consumer.nodeId) {
      allEdges.push({
        id: `e-bus-${prodNodeId}-${consumer.nodeId}`,
        sourceNodeId: prodNodeId,
        targetNodeId: consumer.nodeId,
        kind: 'bus_transfer',
        label: consumer.varName,
        contractNote: `跨语言 Parquet 共享总线传递变量「${consumer.varName}」`,
      });
      const targetGrp = nodeById.get(consumer.nodeId)?.groupId;
      if (targetGrp) busLinkedTargetGroups.add(targetGrp);
    }
  }

  // Stitch sequential partitions within composite analysis blocks cleanly
  // Avoid wiring a bus output node misleadingly into an external physical DB table node
  for (let i = 0; i < cellOutputs.length - 1; i += 1) {
    const prevCell = targetCells[i]?.cell;
    const nextCell = targetCells[i + 1]?.cell;
    const prevOut = cellOutputs[i];
    const nextOut = cellOutputs[i + 1];
    const sameCompositeGroup =
      scope === 'group' ||
      (Boolean(prevCell?.groupId) && prevCell?.groupId === nextCell?.groupId);
    if (!sameCompositeGroup || busLinkedTargetGroups.has(nextOut.group.id)) {
      continue;
    }

    const prevExit = prevOut.exitNodeIds[0];
    let nextTarget = nextOut.entryNodeIds[0];
    const nextTargetNode = nextTarget ? nodeById.get(nextTarget) : undefined;
    if (nextCell?.kind !== 'markdown' && nextTargetNode?.kind === 'source') {
      // Connect sequential execution order to the first processing/CTE/transform stage instead of an external DB table
      const firstProc = nextOut.nodes.find(
        (n) =>
          n.kind === 'cte' ||
          n.kind === 'transform' ||
          n.kind === 'function' ||
          n.kind === 'branch',
      );
      if (firstProc) nextTarget = firstProc.id;
    }

    if (prevExit && nextTarget) {
      allEdges.push({
        id: `e-stage-${prevExit}-${nextTarget}`,
        sourceNodeId: prevExit,
        targetNodeId: nextTarget,
        kind: nextCell?.kind === 'markdown' ? 'data_flow' : 'control_flow',
        label: nextCell?.kind === 'markdown' ? '归纳结论' : `步骤 ${i + 2}`,
      });
    }
  }

  const now = Date.now();
  const baseDoc: CodeLogicGraphDocument = {
    version: 1,
    ownerKind: options.ownerKind,
    ownerId: options.ownerId,
    scope,
    scopeGroupId: scope === 'group' ? (options.scopeGroupId ?? null) : null,
    scopeCellId: scope === 'cell' ? (options.scopeCellId ?? null) : null,
    title: options.title,
    generator: 'static-ast',
    direction,
    sourceDigest: computeCellsSourceDigest(
      targetCells.map((item) => item.cell),
    ),
    groups,
    nodes: allNodes,
    edges: allEdges,
    viewport: { x: 24, y: 24, zoom: 1 },
    createdAt: now,
    updatedAt: now,
  };

  return layoutLogicGraph(baseDoc, { direction, preservePinned: false });
}
