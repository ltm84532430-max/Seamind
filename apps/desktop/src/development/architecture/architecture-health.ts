import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  type CodeLogicEdge,
  type CodeLogicGraphDocument,
  type CodeLogicGroup,
  type CodeLogicNode,
  type CodeLogicNodeKind,
} from '../../terminal/logic-graph/domain/types';
import type {
  ArchitectureLink,
  ArchitectureNode,
  ArchitectureSlice,
  RuntimeOverlay,
} from './architecture-api';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — P3 Architecture Health Diagnostics
   - Tarjan Strongly Connected Components (SCC) circular dependency detection
   - Fan-in / Fan-out hotspot & God-module audit
   - Adapter converting ArchitectureSlice + RuntimeOverlay into CPG v2 ELK graph
   ========================================================================== */

export interface ArchitectureHealthReport {
  cycles: string[][];
  cycleNodeIds: Set<string>;
  cycleEdgeKeys: Set<string>;
  fanInById: Map<string, number>;
  fanOutById: Map<string, number>;
  godModuleIds: Set<string>;
  hubNodeIds: Set<string>;
}

export function edgePairKey(source: string, target: string): string {
  return `${source}->${target}`;
}

/**
 * Deterministic Tarjan SCC circular dependency detector + fan-in/fan-out audit.
 */
export function analyzeArchitectureHealth(
  nodes: readonly ArchitectureNode[],
  links: readonly ArchitectureLink[],
): ArchitectureHealthReport {
  const validIds = new Set(nodes.map((n) => n.id));
  const adj = new Map<string, string[]>();
  const fanInById = new Map<string, number>();
  const fanOutById = new Map<string, number>();

  for (const n of nodes) {
    adj.set(n.id, []);
    fanInById.set(n.id, 0);
    fanOutById.set(n.id, 0);
  }

  for (const link of links) {
    if (!validIds.has(link.source) || !validIds.has(link.target)) continue;
    const list = adj.get(link.source)!;
    if (!list.includes(link.target)) {
      list.push(link.target);
      fanOutById.set(link.source, (fanOutById.get(link.source) ?? 0) + 1);
      fanInById.set(link.target, (fanInById.get(link.target) ?? 0) + 1);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const cycleNodeIds = new Set<string>();

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);

      const isSelfLoop =
        scc.length === 1 && (adj.get(scc[0]) ?? []).includes(scc[0]);
      if (scc.length >= 2 || isSelfLoop) {
        cycles.push(scc);
        for (const id of scc) cycleNodeIds.add(id);
      }
    }
  };

  for (const n of nodes) {
    if (!indices.has(n.id)) strongConnect(n.id);
  }

  const cycleEdgeKeys = new Set<string>();
  for (const scc of cycles) {
    const memberSet = new Set(scc);
    for (const src of scc) {
      for (const dst of adj.get(src) ?? []) {
        if (memberSet.has(dst)) {
          cycleEdgeKeys.add(edgePairKey(src, dst));
        }
      }
    }
  }

  const godModuleIds = new Set<string>();
  const hubNodeIds = new Set<string>();
  for (const n of nodes) {
    const fo = fanOutById.get(n.id) ?? 0;
    const fi = fanInById.get(n.id) ?? 0;
    if (fo >= 6) godModuleIds.add(n.id);
    if (fi >= 6) hubNodeIds.add(n.id);
  }

  return {
    cycles,
    cycleNodeIds,
    cycleEdgeKeys,
    fanInById,
    fanOutById,
    godModuleIds,
    hubNodeIds,
  };
}

function mapArchKindToLogicKind(
  node: ArchitectureNode,
  isCycle: boolean,
): CodeLogicNodeKind {
  if (isCycle) return 'guard';
  if (node.kind === 'module' || node.kind === 'project') return 'bus';
  if (node.kind === 'symbol') return 'function';
  return 'transform';
}

function mapLanguage(lang: string | null): CodeLogicNode['language'] {
  const lower = (lang ?? '').toLowerCase();
  if (lower.includes('python')) return 'python';
  if (lower.includes('sql')) return 'sql';
  if (lower === 'r') return 'r';
  if (lower.includes('c++') || lower === 'cpp') return 'cpp';
  return 'python';
}

/**
 * Converts a Development Architecture slice + visible links + runtime overlay into
 * a unified CPG v2 CodeLogicGraphDocument ready for ELK.js layered layout.
 */
export function buildLayeredArchitectureDocument(
  slice: ArchitectureSlice,
  links: readonly ArchitectureLink[],
  overlay: RuntimeOverlay | null,
  health: ArchitectureHealthReport,
): CodeLogicGraphDocument {
  const archNodes = slice.nodes;
  const validIds = new Set(archNodes.map((n) => n.id));

  // Bucket into clean groups by kind / top-level language
  const groupPalette = ['#2b6a8c', '#256f5b', '#3f579a', '#8f5d24', '#67508f'];
  const groupsMap = new Map<string, CodeLogicGroup>();
  const ensureGroup = (key: string, title: string, subtitle?: string) => {
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        id: key,
        title,
        subtitle,
        color: groupPalette[groupsMap.size % groupPalette.length],
      });
    }
    return key;
  };

  let maxDuration = 0;
  let totalDuration = 0;
  if (overlay?.metrics) {
    for (const n of archNodes) {
      const ms = overlay.metrics[n.id]?.durationMs ?? 0;
      maxDuration = Math.max(maxDuration, ms);
      totalDuration += ms;
    }
  }

  const nodes: CodeLogicNode[] = archNodes.map((n, idx) => {
    const isCycle = health.cycleNodeIds.has(n.id);
    const isGod = health.godModuleIds.has(n.id);
    const fi = health.fanInById.get(n.id) ?? 0;
    const fo = health.fanOutById.get(n.id) ?? 0;
    const grpKey =
      n.kind === 'module'
        ? ensureGroup('arch-modules', '模块目录层', '按子目录聚合依赖边界')
        : n.kind === 'symbol'
          ? ensureGroup(
              'arch-symbols',
              `${slice.focus.name} · 内部符号`,
              '函数、类与导出实体',
            )
          : ensureGroup(
              `arch-lang-${n.language || 'other'}`,
              n.language ? `${n.language} 源文件` : '代码文件',
              `${slice.focus.path || slice.focus.name}`,
            );

    const hits = overlay?.counts[n.id] ?? 0;
    const rtMetrics = overlay?.metrics?.[n.id];
    const selfMs = rtMetrics?.durationMs ?? 0;
    const hasRt = hits > 0 || selfMs > 0 || (rtMetrics?.errors ?? 0) > 0;

    const riskParts: string[] = [];
    if (isCycle) riskParts.push('参与循环依赖环路');
    if (isGod) riskParts.push(`高扇出上帝模块（依赖 ${fo} 个下游）`);

    const summaryParts = [
      n.path || n.qualifiedName || n.name,
      `${n.lines} 行`,
      n.children > 0 ? `${n.children} 子项` : '',
    ].filter(Boolean);

    return {
      id: n.id,
      kind: mapArchKindToLogicKind(n, isCycle),
      groupId: grpKey,
      title: n.name,
      summary: summaryParts.join(' · '),
      language: mapLanguage(n.language),
      anchor: {
        cellId: n.path || n.id,
        cellIndex: idx + 1,
        startLine: n.line ?? 1,
        endLine: n.endLine ?? Math.max(1, n.lines),
        symbolName: n.qualifiedName ?? n.name,
        snippetHash: n.sourceHash ?? n.id,
        anchorTextPreview: n.path || n.name,
      },
      inputs: fi > 0 ? [`扇入 ${fi}`] : undefined,
      outputs: fo > 0 ? [`扇出 ${fo}`] : undefined,
      evidence: 'static_ast',
      runtime: hasRt
        ? {
            executed: hits > 0 || selfMs > 0,
            selfMs: Math.round(selfMs * 100) / 100,
            totalMs: Math.round(selfMs * 100) / 100,
            hotRatio:
              maxDuration > 0
                ? Math.min(1, selfMs / maxDuration)
                : hits > 0
                  ? 0.35
                  : 0,
            sharePct:
              totalDuration > 0
                ? Math.round((selfMs / totalDuration) * 1000) / 10
                : 0,
            errorLine: (rtMetrics?.errors ?? 0) > 0 ? (n.line ?? 1) : null,
          }
        : undefined,
      metrics: {
        riskNote: riskParts.length > 0 ? riskParts.join(' · ') : undefined,
        executionStatus:
          (rtMetrics?.errors ?? 0) > 0 ? 'error' : hasRt ? 'success' : 'idle',
        durationMs: selfMs > 0 ? selfMs : undefined,
      },
      x: 0,
      y: 0,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    };
  });

  const edges: CodeLogicEdge[] = [];
  for (let i = 0; i < links.length; i += 1) {
    const l = links[i];
    if (
      !validIds.has(l.source) ||
      !validIds.has(l.target) ||
      l.source === l.target
    ) {
      continue;
    }
    const isCycleEdge = health.cycleEdgeKeys.has(
      edgePairKey(l.source, l.target),
    );
    edges.push({
      id: `arch-e-${i}-${l.source}-${l.target}`,
      sourceNodeId: l.source,
      targetNodeId: l.target,
      kind: isCycleEdge
        ? 'exception_flow'
        : l.kind === 'call'
          ? 'call'
          : 'data_flow',
      label: isCycleEdge
        ? `循环依赖 (${l.count})`
        : l.count > 1
          ? `${l.kind === 'call' ? '调用' : '导入'} ×${l.count}`
          : l.kind === 'call'
            ? '调用'
            : '导入',
      contractNote: isCycleEdge
        ? `检测到循环依赖：${l.source} ↔ ${l.target}`
        : `${l.kind === 'call' ? '静态调用' : '模块导入'}（${l.quality} · ${l.count} 处）`,
      evidence: l.quality === 'inferred' ? 'static_inferred' : 'static_ast',
    });
  }

  const now = Date.now();
  return {
    version: 2,
    ownerKind: 'file',
    ownerId: `arch:${slice.focus.id}`,
    scope: 'file',
    title: `${slice.focus.name} · 架构依赖分层图`,
    generator: 'static-ast',
    direction: 'LR',
    activeView: 'all',
    sourceDigest: slice.focus.sourceHash ?? slice.focus.id,
    groups: Array.from(groupsMap.values()),
    nodes,
    edges,
    viewport: { x: 24, y: 24, zoom: 1 },
    createdAt: now,
    updatedAt: now,
  };
}
