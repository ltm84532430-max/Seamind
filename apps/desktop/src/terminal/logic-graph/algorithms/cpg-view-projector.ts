import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  type CodeLogicColumnLink,
  type CodeLogicEdge,
  type CodeLogicEdgeKind,
  type CodeLogicEvidenceSource,
  type CodeLogicGraphDocument,
  type CodeLogicGroup,
  type CodeLogicNode,
  type CodeLogicViewMode,
} from '../domain/types';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — CPG v2 View Projector, Phase Folding,
   Parallel Edge Coalescing & Blast Radius / Shared-Mutation Analyzer
   Pure functions (zero DOM/React/Tauri dependencies).
   ========================================================================== */

const EDGE_PRIORITY: Record<CodeLogicEdgeKind, number> = {
  bus_transfer: 90,
  mutates: 80,
  call: 70,
  data_flow: 60,
  branch_true: 50,
  branch_false: 50,
  exception_flow: 45,
  loop_back: 40,
  control_flow: 10,
};

function uniqueStrings(items: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Normalizes a persisted v1 or v2 document so every node/edge exposes consistent
 * CPG v2 defaults without mutating caller inputs.
 */
export function normalizeLogicGraphDocument(
  doc: CodeLogicGraphDocument,
): CodeLogicGraphDocument {
  const defaultEvidence: CodeLogicEvidenceSource =
    doc.generator === 'agent-semantic' ? 'ai_semantic' : 'static_ast';
  return {
    ...doc,
    version: doc.version === 2 ? 2 : 1,
    activeView: doc.activeView ?? 'all',
    nodes: doc.nodes.map((node) => ({
      ...node,
      evidence: node.evidence ?? defaultEvidence,
    })),
    edges: doc.edges.map((edge) => ({
      ...edge,
      evidence: edge.evidence ?? defaultEvidence,
    })),
  };
}

/**
 * Coalesces parallel edges sharing the exact same (sourceNodeId, targetNodeId)
 * into a single clean trunk edge carrying `bundledCarriers` & merged column links.
 * Eliminates visual wire spaghetti when 3–6 variables flow between the same two cards.
 */
export function coalesceParallelEdges(
  edges: readonly CodeLogicEdge[],
): CodeLogicEdge[] {
  const buckets = new Map<string, CodeLogicEdge[]>();
  const order: string[] = [];

  for (const edge of edges) {
    if (edge.sourceNodeId === edge.targetNodeId) continue;
    // Keep branch_true and branch_false distinct even if pointing to same merge node
    const semanticBucket =
      edge.kind === 'branch_true' || edge.kind === 'branch_false'
        ? `${edge.sourceNodeId}->${edge.targetNodeId}:${edge.kind}`
        : `${edge.sourceNodeId}->${edge.targetNodeId}`;
    let arr = buckets.get(semanticBucket);
    if (!arr) {
      arr = [];
      buckets.set(semanticBucket, arr);
      order.push(semanticBucket);
    }
    arr.push(edge);
  }

  const result: CodeLogicEdge[] = [];
  for (const key of order) {
    const list = buckets.get(key)!;
    if (list.length === 1) {
      const only = list[0];
      result.push(
        only.bundledCarriers || !only.label
          ? only
          : { ...only, bundledCarriers: [only.label] },
      );
      continue;
    }

    // Pick highest semantic priority edge as primary trunk
    const sorted = [...list].sort(
      (a, b) => (EDGE_PRIORITY[b.kind] ?? 0) - (EDGE_PRIORITY[a.kind] ?? 0),
    );
    const primary = sorted[0];

    const carriers: string[] = [];
    const notes: string[] = [];
    const colLinks: CodeLogicColumnLink[] = [];
    const seenCols = new Set<string>();

    for (const e of sorted) {
      if (e.bundledCarriers && e.bundledCarriers.length > 0) {
        carriers.push(...e.bundledCarriers);
      } else if (e.label?.trim()) {
        carriers.push(e.label.trim());
      }
      if (e.contractNote?.trim()) {
        notes.push(e.contractNote.trim());
      }
      if (e.columnLinks) {
        for (const cl of e.columnLinks) {
          const ck = `${cl.source}->${cl.target}`;
          if (!seenCols.has(ck)) {
            seenCols.add(ck);
            colLinks.push(cl);
          }
        }
      }
    }

    const uniqueCarriers = uniqueStrings(carriers);
    const label =
      uniqueCarriers.length === 0
        ? primary.label
        : uniqueCarriers.length === 1
          ? uniqueCarriers[0]
          : `${uniqueCarriers[0]} (+${uniqueCarriers.length - 1})`;

    result.push({
      ...primary,
      label,
      bundledCarriers: uniqueCarriers,
      contractNote:
        uniqueStrings(notes).slice(0, 3).join(' · ') || primary.contractNote,
      columnLinks: colLinks.length > 0 ? colLinks : primary.columnLinks,
    });
  }

  return result;
}

/**
 * Folds any `CodeLogicGroup` with `collapsed === true` into a single institutional
 * Compound Phase Super-Node, rewiring and coalescing all cross-boundary edges.
 */
export function foldCollapsedGroups(
  doc: CodeLogicGraphDocument,
): CodeLogicGraphDocument {
  const collapsedGroups = doc.groups.filter((g) => g.collapsed);
  if (collapsedGroups.length === 0) {
    return {
      ...doc,
      edges: coalesceParallelEdges(doc.edges),
    };
  }

  const collapsedGroupIds = new Set(collapsedGroups.map((g) => g.id));
  const membersByGroup = new Map<string, CodeLogicNode[]>();
  const nodeToSuperId = new Map<string, string>();

  for (const node of doc.nodes) {
    if (node.groupId && collapsedGroupIds.has(node.groupId)) {
      let arr = membersByGroup.get(node.groupId);
      if (!arr) {
        arr = [];
        membersByGroup.set(node.groupId, arr);
      }
      arr.push(node);
      nodeToSuperId.set(node.id, `__phase__:${node.groupId}`);
    }
  }

  const nextNodes: CodeLogicNode[] = [];
  const nextGroups: CodeLogicGroup[] = [];

  // Keep uncollapsed nodes
  for (const node of doc.nodes) {
    if (!nodeToSuperId.has(node.id)) {
      nextNodes.push(node);
    }
  }

  // Emit one super-node per collapsed group that actually has member nodes
  for (const group of doc.groups) {
    if (!group.collapsed) {
      nextGroups.push(group);
      continue;
    }
    const members = membersByGroup.get(group.id) ?? [];
    if (members.length === 0) continue;

    const memberIdSet = new Set(members.map((m) => m.id));
    const internalWrites = new Set<string>();
    const allInputs: string[] = [];
    const allOutputs: string[] = [];
    const allMutates: string[] = [];
    let minLine = Number.POSITIVE_INFINITY;
    let maxLine = 1;
    let totalDurationMs = 0;
    let hasDuration = false;
    let hasError = false;
    let allSuccess = true;

    for (const m of members) {
      minLine = Math.min(minLine, m.anchor.startLine);
      maxLine = Math.max(maxLine, m.anchor.endLine);
      for (const o of m.outputs ?? []) {
        internalWrites.add(o);
        allOutputs.push(o);
      }
      for (const i of m.inputs ?? []) {
        allInputs.push(i);
      }
      for (const mu of m.mutates ?? []) {
        allMutates.push(mu);
      }
      if (m.metrics?.executionStatus === 'error') hasError = true;
      if (m.metrics?.executionStatus !== 'success') allSuccess = false;
      if (typeof m.metrics?.durationMs === 'number') {
        totalDurationMs = Math.max(totalDurationMs, m.metrics.durationMs);
        hasDuration = true;
      }
    }

    const externalInputs = uniqueStrings(
      allInputs.filter((v) => !internalWrites.has(v)),
    ).slice(0, 5);
    const externalOutputs = uniqueStrings(allOutputs).slice(0, 5);
    const uniqueMutates = uniqueStrings(allMutates).slice(0, 4);

    // Choose dominant kind for visual rail color
    const dominantKind = members.every((m) => m.kind === 'sink')
      ? 'sink'
      : members.some((m) => m.kind === 'source')
        ? 'source'
        : members.some((m) => m.kind === 'cte')
          ? 'cte'
          : members[0].kind;

    const first = members[0];
    const titlesPreview = members
      .slice(0, 3)
      .map((m) => m.title)
      .join(' → ');
    const moreCount =
      members.length > 3
        ? ` 等 ${members.length} 步`
        : ` (${members.length} 步)`;

    // Check if there are external edges leaving this super-node to know if outputs matter
    const hasOutEdge = doc.edges.some(
      (e) =>
        memberIdSet.has(e.sourceNodeId) && !memberIdSet.has(e.targetNodeId),
    );

    const superNode: CodeLogicNode = {
      id: `__phase__:${group.id}`,
      kind: dominantKind,
      groupId: undefined,
      title: `${group.title}`,
      summary: `${titlesPreview}${moreCount}`,
      language: first.language,
      anchor: {
        cellId: first.anchor.cellId,
        cellIndex: first.anchor.cellIndex,
        startLine: Number.isFinite(minLine) ? minLine : first.anchor.startLine,
        endLine: Math.max(maxLine, first.anchor.endLine),
        symbolName: group.title,
        snippetHash: first.anchor.snippetHash,
        anchorTextPreview: group.subtitle || first.anchor.anchorTextPreview,
      },
      inputs: externalInputs,
      outputs: hasOutEdge || externalOutputs.length > 0 ? externalOutputs : [],
      mutates: uniqueMutates,
      evidence: first.evidence,
      isCollapsedPhase: true,
      collapsedGroupId: group.id,
      collapsedNodeCount: members.length,
      collapsedNodeIds: members.map((m) => m.id),
      metrics: {
        executionStatus: hasError
          ? 'error'
          : allSuccess && hasDuration
            ? 'success'
            : first.metrics?.executionStatus,
        durationMs: hasDuration ? totalDurationMs : undefined,
      },
      x: group.bounds?.x ?? first.x,
      y: group.bounds?.y ?? first.y,
      width: Math.max(DEFAULT_NODE_WIDTH + 16, 280),
      height: DEFAULT_NODE_HEIGHT + 24,
    };

    nextNodes.push(superNode);
  }

  // Rewire edges onto super-nodes and discard internal-only edges
  const rewiredEdges: CodeLogicEdge[] = [];
  for (const edge of doc.edges) {
    const src = nodeToSuperId.get(edge.sourceNodeId) ?? edge.sourceNodeId;
    const dst = nodeToSuperId.get(edge.targetNodeId) ?? edge.targetNodeId;
    if (src === dst) continue;
    rewiredEdges.push({
      ...edge,
      id:
        src !== edge.sourceNodeId || dst !== edge.targetNodeId
          ? `${edge.id}::folded:${src}->${dst}`
          : edge.id,
      sourceNodeId: src,
      targetNodeId: dst,
      routedPoints: undefined,
      labelPosition: undefined,
    });
  }

  return {
    ...doc,
    groups: nextGroups,
    nodes: nextNodes,
    edges: coalesceParallelEdges(rewiredEdges),
  };
}

/**
 * Applies smart default folding for dense graphs (>= 11 nodes across >= 2 groups)
 * so repetitive visualization/output/auxiliary phases start compact and readable
 * while keeping the primary ingestion/transformation stages expanded.
 */
export function applySmartDefaultGroupFolding(
  doc: CodeLogicGraphDocument,
): CodeLogicGraphDocument {
  if (doc.nodes.length < 11 || doc.groups.length < 2) return doc;
  // Respect existing user fold preferences if any group already set collapsed explicitly
  if (doc.groups.some((g) => g.collapsed !== undefined)) return doc;

  const membersByGroup = new Map<string, CodeLogicNode[]>();
  for (const n of doc.nodes) {
    if (!n.groupId) continue;
    let arr = membersByGroup.get(n.groupId);
    if (!arr) {
      arr = [];
      membersByGroup.set(n.groupId, arr);
    }
    arr.push(n);
  }

  let foldedCount = 0;
  const groups = doc.groups.map((group, idx) => {
    const members = membersByGroup.get(group.id) ?? [];
    if (members.length < 4) return group;
    const mostlySinks =
      members.filter((m) => m.kind === 'sink').length >=
      Math.ceil(members.length * 0.6);
    const titleLooksVisual =
      /绘|图|可视化|样式|输出|渲染|plot|chart|render|style/i.test(group.title);
    const isLargeLaterPhase = idx >= 2 && members.length >= 5;
    if (mostlySinks || titleLooksVisual || isLargeLaterPhase) {
      foldedCount += 1;
      return { ...group, collapsed: true, autoCollapsed: true };
    }
    return group;
  });

  if (foldedCount === 0) return doc;
  return { ...doc, groups };
}

export interface CpgViewProjectionStats {
  all: number;
  dataflow: number;
  control_flow: number;
  call_graph: number;
  runtime_trace: number;
}

export function getAvailableViewStats(
  doc: CodeLogicGraphDocument,
): CpgViewProjectionStats {
  const all = doc.nodes.length;
  const df = projectLogicGraphView(doc, 'dataflow').nodes.length;
  const cf = projectLogicGraphView(doc, 'control_flow').nodes.length;
  const cg = projectLogicGraphView(doc, 'call_graph').nodes.length;
  const rt = doc.nodes.filter((n) => Boolean(n.runtime)).length;
  return {
    all,
    dataflow: df,
    control_flow: cf,
    call_graph: cg,
    runtime_trace: rt,
  };
}

/**
 * Projects a unified CPG v2 graph into one of 4 engineering views:
 * - 'all': unified multi-layer graph
 * - 'dataflow': data sources, CTEs, transforms, mutations, DataBus, sinks
 * - 'control_flow': guards, branches, loops, execution order & exception paths
 * - 'call_graph': functions/classes, callers, call edges & I/O boundaries
 */
export function projectLogicGraphView(
  doc: CodeLogicGraphDocument,
  viewMode: CodeLogicViewMode,
): CodeLogicGraphDocument {
  if (viewMode === 'all') {
    return { ...doc, activeView: 'all' };
  }

  if (viewMode === 'runtime_trace') {
    // Keep all nodes so untaken/errored branches remain visibly dimmed against hot executed path
    return {
      ...doc,
      activeView: 'runtime_trace',
    };
  }

  if (viewMode === 'dataflow') {
    const dataEdgeKinds = new Set<CodeLogicEdgeKind>([
      'data_flow',
      'bus_transfer',
      'mutates',
    ]);
    const matchingEdges = doc.edges.filter((e) => dataEdgeKinds.has(e.kind));
    const connected = new Set<string>();
    for (const e of matchingEdges) {
      connected.add(e.sourceNodeId);
      connected.add(e.targetNodeId);
    }
    const matchingNodes = doc.nodes.filter(
      (n) =>
        connected.has(n.id) ||
        n.kind === 'source' ||
        n.kind === 'cte' ||
        n.kind === 'bus' ||
        n.kind === 'sink' ||
        (n.mutates && n.mutates.length > 0) ||
        (n.columnLineage && n.columnLineage.length > 0),
    );
    const keepIds = new Set(matchingNodes.map((n) => n.id));
    const keptEdges = matchingEdges.filter(
      (e) => keepIds.has(e.sourceNodeId) && keepIds.has(e.targetNodeId),
    );
    return {
      ...doc,
      activeView: 'dataflow',
      nodes: matchingNodes,
      edges: keptEdges,
      groups: doc.groups.filter((g) =>
        matchingNodes.some((n) => n.groupId === g.id),
      ),
    };
  }

  if (viewMode === 'control_flow') {
    const cfgEdgeKinds = new Set<CodeLogicEdgeKind>([
      'control_flow',
      'branch_true',
      'branch_false',
      'loop_back',
      'exception_flow',
    ]);
    const cfgEdges = doc.edges.filter((e) => cfgEdgeKinds.has(e.kind));
    const connected = new Set<string>();
    for (const e of cfgEdges) {
      connected.add(e.sourceNodeId);
      connected.add(e.targetNodeId);
    }
    const cfgNodes = doc.nodes.filter(
      (n) =>
        connected.has(n.id) ||
        n.kind === 'branch' ||
        n.kind === 'loop' ||
        n.kind === 'guard',
    );
    // If the script is purely linear dataflow with explicit sequential nodes, fall back to full sequence
    if (cfgNodes.length === 0) {
      return { ...doc, activeView: 'control_flow' };
    }
    const keepIds = new Set(cfgNodes.map((n) => n.id));
    return {
      ...doc,
      activeView: 'control_flow',
      nodes: cfgNodes,
      edges: doc.edges.filter(
        (e) => keepIds.has(e.sourceNodeId) && keepIds.has(e.targetNodeId),
      ),
      groups: doc.groups.filter((g) =>
        cfgNodes.some((n) => n.groupId === g.id),
      ),
    };
  }

  // viewMode === 'call_graph'
  const callEdges = doc.edges.filter(
    (e) => e.kind === 'call' || e.kind === 'bus_transfer',
  );
  const connected = new Set<string>();
  for (const e of callEdges) {
    connected.add(e.sourceNodeId);
    connected.add(e.targetNodeId);
  }
  const callNodes = doc.nodes.filter(
    (n) => connected.has(n.id) || n.kind === 'function' || n.kind === 'bus',
  );
  const keepIds = new Set(callNodes.map((n) => n.id));
  return {
    ...doc,
    activeView: 'call_graph',
    nodes: callNodes,
    edges: callEdges.filter(
      (e) => keepIds.has(e.sourceNodeId) && keepIds.has(e.targetNodeId),
    ),
    groups: doc.groups.filter((g) => callNodes.some((n) => n.groupId === g.id)),
  };
}

export interface SharedVariableMutatorGroup {
  variable: string;
  mutatorNodes: CodeLogicNode[];
  readerNodes: CodeLogicNode[];
}

export interface BlastRadiusReport {
  focusNodeId: string;
  upstreamByHop: Map<string, number>;
  downstreamByHop: Map<string, number>;
  directUpstream: CodeLogicNode[];
  indirectUpstream: CodeLogicNode[];
  directDownstream: CodeLogicNode[];
  indirectDownstream: CodeLogicNode[];
  sharedDataAudit: SharedVariableMutatorGroup[];
  totalAffectedCount: number;
}

function rootVarName(raw: string): string {
  return raw.split(['[', '.', '('][0])[0].split('.')[0].split('[')[0].trim();
}

/**
 * Computes multi-hop upstream provenance, downstream Blast Radius (Hop-1 vs Hop-2+),
 * and Shared-State Mutators ("which nodes modify the exact same data?").
 */
export function computeBlastRadius(
  focusNodeId: string,
  nodes: readonly CodeLogicNode[],
  edges: readonly CodeLogicEdge[],
): BlastRadiusReport {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const inAdj = new Map<string, string[]>();
  const outAdj = new Map<string, string[]>();

  for (const e of edges) {
    let ins = inAdj.get(e.targetNodeId);
    if (!ins) {
      ins = [];
      inAdj.set(e.targetNodeId, ins);
    }
    ins.push(e.sourceNodeId);

    let outs = outAdj.get(e.sourceNodeId);
    if (!outs) {
      outs = [];
      outAdj.set(e.sourceNodeId, outs);
    }
    outs.push(e.targetNodeId);
  }

  const bfsHops = (adj: Map<string, string[]>): Map<string, number> => {
    const hops = new Map<string, number>();
    const queue: Array<{ id: string; hop: number }> = [
      { id: focusNodeId, hop: 0 },
    ];
    const visited = new Set<string>([focusNodeId]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nxt of adj.get(cur.id) ?? []) {
        if (visited.has(nxt)) continue;
        visited.add(nxt);
        hops.set(nxt, cur.hop + 1);
        queue.push({ id: nxt, hop: cur.hop + 1 });
      }
    }
    return hops;
  };

  const upstreamByHop = bfsHops(inAdj);
  const downstreamByHop = bfsHops(outAdj);

  const directUpstream: CodeLogicNode[] = [];
  const indirectUpstream: CodeLogicNode[] = [];
  for (const [id, hop] of upstreamByHop) {
    const n = nodeById.get(id);
    if (!n) continue;
    if (hop === 1) directUpstream.push(n);
    else indirectUpstream.push(n);
  }

  const directDownstream: CodeLogicNode[] = [];
  const indirectDownstream: CodeLogicNode[] = [];
  for (const [id, hop] of downstreamByHop) {
    const n = nodeById.get(id);
    if (!n) continue;
    if (hop === 1) directDownstream.push(n);
    else indirectDownstream.push(n);
  }

  // Shared-data mutation audit: find all variables touched by focusNode and who else mutates/writes them
  const focusNode = nodeById.get(focusNodeId);
  const focusVars = new Set<string>();
  if (focusNode) {
    for (const v of [
      ...(focusNode.mutates ?? []),
      ...(focusNode.outputs ?? []),
      ...(focusNode.inputs ?? []),
      ...(focusNode.dataContract?.mutates ?? []),
      ...(focusNode.dataContract?.writes ?? []),
      ...(focusNode.dataContract?.reads ?? []),
    ]) {
      const r = rootVarName(v);
      if (r.length >= 2) focusVars.add(r);
    }
  }

  const sharedDataAudit: SharedVariableMutatorGroup[] = [];
  for (const variable of focusVars) {
    const mutators: CodeLogicNode[] = [];
    const readers: CodeLogicNode[] = [];
    for (const n of nodes) {
      const nMutates = [
        ...(n.mutates ?? []),
        ...(n.dataContract?.mutates ?? []),
        ...(n.outputs ?? []),
        ...(n.dataContract?.writes ?? []),
      ].map(rootVarName);
      const nReads = [
        ...(n.inputs ?? []),
        ...(n.dataContract?.reads ?? []),
      ].map(rootVarName);
      if (nMutates.includes(variable)) {
        mutators.push(n);
      } else if (nReads.includes(variable)) {
        readers.push(n);
      }
    }
    if (mutators.length >= 2 || (mutators.length >= 1 && readers.length >= 1)) {
      sharedDataAudit.push({
        variable,
        mutatorNodes: mutators,
        readerNodes: readers,
      });
    }
  }

  return {
    focusNodeId,
    upstreamByHop,
    downstreamByHop,
    directUpstream,
    indirectUpstream,
    directDownstream,
    indirectDownstream,
    sharedDataAudit,
    totalAffectedCount: downstreamByHop.size,
  };
}
