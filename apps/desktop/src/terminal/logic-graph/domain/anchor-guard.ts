import type {
  CodeLogicAnchorCellInput,
  CodeLogicGraphDocument,
  CodeLogicNode,
  CodeLogicNodeDriftStatus,
  CodeSourceAnchor,
} from './types';

/* ==========================================================================
   Code Logic Graph — Source Anchor Validator & Fuzzy Drift Guard (Pure)
   ========================================================================== */

function normalizeForHash(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Deterministic fast 32-bit FNV-1a hex digest (zero external deps). */
export function computeTextDigest(raw: string): string {
  const text = normalizeForHash(raw);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function computeCellsSourceDigest(
  cells: readonly CodeLogicAnchorCellInput[],
): string {
  const joined = cells
    .map((c) => `${c.id}|${c.language}|${c.sqlResultVar ?? ''}|${c.source}`)
    .join('\n---CELL---\n');
  return computeTextDigest(joined);
}

export function splitSourceLines(source: string): string[] {
  return source.replace(/\r\n?/g, '\n').split('\n');
}

export function extractAnchorPreview(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): string {
  const s = Math.max(1, Math.min(lines.length, startLine));
  const e = Math.max(s, Math.min(lines.length, endLine));
  for (let ln = s; ln <= e; ln += 1) {
    const trimmed = (lines[ln - 1] ?? '').trim();
    if (trimmed) return trimmed.slice(0, 96);
  }
  return (lines[s - 1] ?? '').trim().slice(0, 96);
}

export function computeSnippetHash(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): string {
  const s = Math.max(1, Math.min(lines.length, startLine));
  const e = Math.max(s, Math.min(lines.length, endLine));
  const slice = lines.slice(s - 1, e).join('\n');
  return computeTextDigest(slice);
}

export function buildSourceAnchor(
  cell: CodeLogicAnchorCellInput,
  cellIndex: number,
  startLine: number,
  endLine: number,
  symbolName?: string,
): CodeSourceAnchor {
  const lines = splitSourceLines(cell.source);
  const total = Math.max(1, lines.length);
  const clampedStart = Math.max(1, Math.min(total, Math.floor(startLine)));
  const clampedEnd = Math.max(
    clampedStart,
    Math.min(total, Math.floor(endLine)),
  );
  return {
    cellId: cell.id,
    cellIndex,
    startLine: clampedStart,
    endLine: clampedEnd,
    symbolName: symbolName?.trim() || undefined,
    snippetHash: computeSnippetHash(lines, clampedStart, clampedEnd),
    anchorTextPreview: extractAnchorPreview(lines, clampedStart, clampedEnd),
  };
}

export interface NodeReanchorResult {
  anchor: CodeSourceAnchor;
  status: CodeLogicNodeDriftStatus;
}

interface PreparedCellIndex {
  cellById: Map<string, CodeLogicAnchorCellInput>;
  indexById: Map<string, number>;
  linesById: Map<string, string[]>;
}

function buildPreparedCellIndex(
  cells: readonly CodeLogicAnchorCellInput[],
): PreparedCellIndex {
  const cellById = new Map<string, CodeLogicAnchorCellInput>();
  const indexById = new Map<string, number>();
  const linesById = new Map<string, string[]>();
  for (let i = 0; i < cells.length; i += 1) {
    const c = cells[i];
    cellById.set(c.id, c);
    indexById.set(c.id, i + 1);
    linesById.set(c.id, splitSourceLines(c.source));
  }
  return { cellById, indexById, linesById };
}

/**
 * Validates a node's source anchor against live cells and attempts lossless
 * fuzzy re-anchoring if lines shifted up/down due to edits above the block.
 */
export function validateAndReanchorNode(
  node: CodeLogicNode,
  cells: readonly CodeLogicAnchorCellInput[],
  prepared?: PreparedCellIndex,
): NodeReanchorResult {
  const exactCell = prepared
    ? prepared.cellById.get(node.anchor.cellId)
    : cells.find((c) => c.id === node.anchor.cellId);
  const fallbackCell =
    exactCell ??
    (node.anchor.cellIndex >= 1 && node.anchor.cellIndex <= cells.length
      ? cells[node.anchor.cellIndex - 1]
      : null);

  if (!fallbackCell) {
    return { anchor: node.anchor, status: 'missing_cell' };
  }

  const liveCellIndex = prepared
    ? (prepared.indexById.get(fallbackCell.id) ?? node.anchor.cellIndex)
    : cells.indexOf(fallbackCell) + 1;
  const lines =
    prepared?.linesById.get(fallbackCell.id) ??
    splitSourceLines(fallbackCell.source);
  const total = Math.max(1, lines.length);
  const origStart = Math.max(1, Math.min(total, node.anchor.startLine));
  const origEnd = Math.max(origStart, Math.min(total, node.anchor.endLine));
  const spanLen = Math.max(0, origEnd - origStart);

  // 1. Exact span digest match -> synced!
  const currentHash = computeSnippetHash(lines, origStart, origEnd);
  if (
    fallbackCell.id === node.anchor.cellId &&
    node.anchor.snippetHash &&
    currentHash === node.anchor.snippetHash
  ) {
    return {
      anchor: {
        ...node.anchor,
        cellIndex: liveCellIndex,
        startLine: origStart,
        endLine: origEnd,
      },
      status: 'synced',
    };
  }

  // 2. Sliding-window exact snippetHash search (handles pure line shifts cleanly)
  if (node.anchor.snippetHash) {
    let bestLine = -1;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let s = 1; s + spanLen <= total; s += 1) {
      if (
        computeSnippetHash(lines, s, s + spanLen) === node.anchor.snippetHash
      ) {
        const dist = Math.abs(s - origStart);
        if (dist < bestDist) {
          bestDist = dist;
          bestLine = s;
          if (dist === 1) break;
        }
      }
    }
    if (bestLine > 0) {
      return {
        anchor: {
          ...node.anchor,
          cellId: fallbackCell.id,
          cellIndex: liveCellIndex,
          startLine: bestLine,
          endLine: bestLine + spanLen,
        },
        status: 'reanchored',
      };
    }
  }

  // 3. Fuzzy search by anchorTextPreview or pre-compiled symbolName RegExp within the same cell
  const normPreview = normalizeForHash(node.anchor.anchorTextPreview);
  const sym = node.anchor.symbolName?.trim();
  const symRe =
    sym && sym.length >= 2
      ? new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)
      : null;

  if (normPreview.length >= 6 || symRe) {
    let bestLine = -1;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let ln = 1; ln <= total; ln += 1) {
      const rawLine = lines[ln - 1] ?? '';
      const matched =
        (normPreview.length >= 6 &&
          normalizeForHash(rawLine).includes(normPreview)) ||
        Boolean(symRe && symRe.test(rawLine));
      if (matched) {
        const dist = Math.abs(ln - origStart);
        if (dist < bestDist) {
          bestDist = dist;
          bestLine = ln;
          if (dist === 0) break;
        }
      }
    }
    if (bestLine > 0) {
      const newEnd = Math.min(total, bestLine + spanLen);
      return {
        anchor: {
          ...node.anchor,
          cellId: fallbackCell.id,
          cellIndex: liveCellIndex,
          startLine: bestLine,
          endLine: newEnd,
        },
        status: bestLine === origStart ? 'drifted' : 'reanchored',
      };
    }
  }

  return {
    anchor: {
      ...node.anchor,
      cellId: fallbackCell.id,
      cellIndex: liveCellIndex,
      startLine: origStart,
      endLine: origEnd,
    },
    status: 'drifted',
  };
}

export interface GraphDriftAudit {
  healedGraph: CodeLogicGraphDocument;
  nodeDriftById: Record<string, CodeLogicNodeDriftStatus>;
  syncedCount: number;
  reanchoredCount: number;
  driftedCount: number;
  missingCount: number;
  isStale: boolean;
}

export function auditGraphDrift(
  graph: CodeLogicGraphDocument,
  cells: readonly CodeLogicAnchorCellInput[],
): GraphDriftAudit {
  const nodeDriftById: Record<string, CodeLogicNodeDriftStatus> = {};
  let syncedCount = 0;
  let reanchoredCount = 0;
  let driftedCount = 0;
  let missingCount = 0;

  const prepared = buildPreparedCellIndex(cells);
  const healedNodes = graph.nodes.map((node) => {
    const res = validateAndReanchorNode(node, cells, prepared);
    nodeDriftById[node.id] = res.status;
    if (res.status === 'synced') syncedCount += 1;
    else if (res.status === 'reanchored') reanchoredCount += 1;
    else if (res.status === 'drifted') driftedCount += 1;
    else missingCount += 1;

    const liveCell = prepared.cellById.get(res.anchor.cellId);
    return {
      ...node,
      anchor: res.anchor,
      metrics: {
        ...node.metrics,
        executionStatus: liveCell?.status ?? node.metrics?.executionStatus,
        durationMs: liveCell?.durationMs ?? node.metrics?.durationMs,
      },
    };
  });

  // Compute live digest against the graph's own scope subset so composite-block
  // and single-cell graphs never show false-positive drift when unrelated cells exist.
  const digestCells =
    graph.scope === 'group' && graph.scopeGroupId
      ? cells.filter(
          (c) => c.groupId === graph.scopeGroupId && c.source.trim().length > 0,
        )
      : graph.scope === 'cell' && graph.scopeCellId
        ? cells.filter((c) => c.id === graph.scopeCellId)
        : cells.filter((c) => c.kind === 'code' && c.source.trim().length > 0);
  const liveDigest = computeCellsSourceDigest(
    digestCells.length > 0 ? digestCells : cells,
  );
  const isStale =
    driftedCount > 0 ||
    missingCount > 0 ||
    (Boolean(graph.sourceDigest) && graph.sourceDigest !== liveDigest);

  return {
    healedGraph: {
      ...graph,
      nodes: healedNodes,
    },
    nodeDriftById,
    syncedCount,
    reanchoredCount,
    driftedCount,
    missingCount,
    isStale,
  };
}
