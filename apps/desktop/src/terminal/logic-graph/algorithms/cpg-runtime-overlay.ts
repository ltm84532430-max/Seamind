import type {
  CodeLogicAnchorCellInput,
  CodeLogicEdge,
  CodeLogicGraphDocument,
  CodeLogicNode,
  CodeLogicNodeRuntime,
  CodeLogicVarSnapshot,
} from '../domain/types';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — P2 Runtime Telemetry & Heatmap Overlay
   Maps Python kernel statement timings, error lines, and DataFrame snapshots
   onto static/AI CPG nodes & edges (latency heatbars + row-drop funnel labels).
   ========================================================================== */

function rootIdentifier(raw: string): string {
  return raw.split('[')[0].split('.')[0].split('(')[0].trim();
}

function formatRowCount(n: number): string {
  return n.toLocaleString('en-US');
}

function formatMsCompact(ms: number): string {
  if (ms < 0.1) return '<0.1ms';
  if (ms < 10) return `${ms.toFixed(1)}ms`;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export { formatMsCompact };

/**
 * Overlays live per-statement timings, error lines, and DataFrame/variable
 * snapshots onto a CodeLogicGraphDocument without mutating persisted coordinates.
 */
export function applyRuntimeTelemetryToGraph(
  doc: CodeLogicGraphDocument,
  cells: readonly CodeLogicAnchorCellInput[],
): CodeLogicGraphDocument {
  if (doc.nodes.length === 0 || cells.length === 0) return doc;

  const cellById = new Map(cells.map((c) => [c.id, c]));
  let anyTelemetry = false;

  // Build global variable snapshot lookup from all executed cells
  const globalSnapByVar = new Map<string, CodeLogicVarSnapshot>();
  for (const cell of cells) {
    const snaps = cell.runtimeTelemetry?.varSnapshots;
    if (!snaps) continue;
    for (const snap of snaps) {
      globalSnapByVar.set(snap.name, snap);
    }
  }

  // Pass 1: Compute per-node raw timing, execution status, error line, and variable snapshots
  const rawRuntimeByNodeId = new Map<
    string,
    {
      executed: boolean;
      selfMs: number;
      errorLine: number | null;
      varSnapshots: CodeLogicVarSnapshot[];
    }
  >();

  let maxSelfMs = 0;
  let totalGraphMs = 0;

  for (const node of doc.nodes) {
    const cell = cellById.get(node.anchor.cellId);
    const tel = cell?.runtimeTelemetry;

    // Collect variable snapshots matching node outputs / mutations / symbolName
    const varCandidates = new Set<string>();
    for (const v of [
      ...(node.outputs ?? []),
      ...(node.mutates ?? []),
      ...(node.dataContract?.writes ?? []),
      ...(node.dataContract?.mutates ?? []),
      ...(node.anchor.symbolName ? [node.anchor.symbolName] : []),
    ]) {
      const r = rootIdentifier(v);
      if (r) varCandidates.add(r);
    }
    const matchedSnaps: CodeLogicVarSnapshot[] = [];
    const seenSnapNames = new Set<string>();
    const cellSnaps = tel?.varSnapshots ?? [];
    for (const snap of cellSnaps) {
      if (varCandidates.has(snap.name) && !seenSnapNames.has(snap.name)) {
        seenSnapNames.add(snap.name);
        matchedSnaps.push(snap);
      }
    }
    for (const cand of varCandidates) {
      if (seenSnapNames.has(cand)) continue;
      const gSnap = globalSnapByVar.get(cand);
      if (gSnap) {
        seenSnapNames.add(cand);
        matchedSnaps.push(gSnap);
      }
    }

    if (
      tel &&
      (tel.statementTimings.length > 0 || tel.varSnapshots.length > 0)
    ) {
      anyTelemetry = true;
      let selfMs = 0;
      let hitAny = false;
      let hitError = false;
      for (const st of tel.statementTimings) {
        const overlaps =
          st.endLine >= node.anchor.startLine &&
          st.startLine <= node.anchor.endLine;
        if (!overlaps) continue;
        hitAny = true;
        selfMs += Math.max(0, st.durationMs);
        if (st.status === 'error') hitError = true;
      }
      const errLine =
        typeof tel.errorLine === 'number' &&
        tel.errorLine >= node.anchor.startLine &&
        tel.errorLine <= node.anchor.endLine
          ? tel.errorLine
          : hitError
            ? node.anchor.startLine
            : null;
      if (hitAny || matchedSnaps.length > 0 || errLine !== null) {
        maxSelfMs = Math.max(maxSelfMs, selfMs);
        totalGraphMs += selfMs;
        rawRuntimeByNodeId.set(node.id, {
          executed: hitAny || errLine !== null,
          selfMs: Math.round(selfMs * 100) / 100,
          errorLine: errLine,
          varSnapshots: matchedSnaps.slice(0, 4),
        });
      } else if (tel.statementTimings.length > 0) {
        // Cell ran, but this node's lines never executed (untaken branch or after error!)
        rawRuntimeByNodeId.set(node.id, {
          executed: false,
          selfMs: 0,
          errorLine: null,
          varSnapshots: [],
        });
      }
    } else if (cell && (cell.status === 'success' || cell.status === 'error')) {
      // Fallback cell-level telemetry for SQL / R / C++ or pre-P2 cached runs
      if (typeof cell.durationMs === 'number' || matchedSnaps.length > 0) {
        anyTelemetry = true;
        const ms = cell.durationMs ?? 0;
        rawRuntimeByNodeId.set(node.id, {
          executed: true,
          selfMs: ms,
          errorLine: cell.status === 'error' ? node.anchor.startLine : null,
          varSnapshots: matchedSnaps.slice(0, 4),
        });
      }
    }
  }

  if (!anyTelemetry) return doc;

  // Pass 2: Normalize heat ratios and build enriched nodes
  const nextNodes: CodeLogicNode[] = doc.nodes.map((node) => {
    const raw = rawRuntimeByNodeId.get(node.id);
    if (!raw) return node;
    const hotRatio =
      maxSelfMs > 0 ? Math.min(1, Math.max(0, raw.selfMs / maxSelfMs)) : 0;
    const sharePct =
      totalGraphMs > 0
        ? Math.round((raw.selfMs / totalGraphMs) * 1000) / 10
        : 0;
    const runtime: CodeLogicNodeRuntime = {
      executed: raw.executed,
      selfMs: raw.selfMs,
      totalMs: raw.selfMs,
      hotRatio,
      sharePct,
      errorLine: raw.errorLine,
      varSnapshots: raw.varSnapshots.length > 0 ? raw.varSnapshots : undefined,
    };
    return {
      ...node,
      runtime,
      metrics: {
        ...node.metrics,
        executionStatus: raw.errorLine
          ? 'error'
          : raw.executed
            ? 'success'
            : node.metrics?.executionStatus,
        durationMs: raw.executed ? raw.selfMs : node.metrics?.durationMs,
      },
    };
  });

  // Pass 3: Compute DataFrame / collection row-drop funnel labels across dataflow edges
  const nodeById = new Map(nextNodes.map((n) => [n.id, n]));
  const primaryRows = (node: CodeLogicNode | undefined): number | null => {
    const snaps = node?.runtime?.varSnapshots;
    if (!snaps || snaps.length === 0) return null;
    const withRows = snaps.find((s) => typeof s.rows === 'number');
    return withRows && typeof withRows.rows === 'number' ? withRows.rows : null;
  };

  const nextEdges: CodeLogicEdge[] = doc.edges.map((edge) => {
    if (
      edge.kind !== 'data_flow' &&
      edge.kind !== 'mutates' &&
      edge.kind !== 'bus_transfer'
    ) {
      return edge;
    }
    const srcRows = primaryRows(nodeById.get(edge.sourceNodeId));
    const dstRows = primaryRows(nodeById.get(edge.targetNodeId));
    if (srcRows !== null && dstRows !== null && srcRows !== dstRows) {
      return {
        ...edge,
        rowTransition: `${formatRowCount(srcRows)} → ${formatRowCount(dstRows)} 行`,
      };
    }
    return edge;
  });

  return {
    ...doc,
    nodes: nextNodes,
    edges: nextEdges,
  };
}
