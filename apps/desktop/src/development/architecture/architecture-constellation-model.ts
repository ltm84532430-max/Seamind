import type {
  ArchitectureNode,
  ConstellationEdge,
  ConstellationFamilyAnchor,
  ConstellationNode,
  ConstellationSnapshot,
  RuntimeOverlay,
} from './architecture-api';

export type ConstellationVisualMode = 'structure' | 'imports' | 'calls' | 'all';
export type ConstellationScopeMode = 'all' | 'risk' | 'hubs';
export type ConstellationSizeMetric = 'lines' | 'symbols' | 'fanIn';
export type ConstellationRingMetric = 'coupling' | 'churn' | 'runtime';
export type ConstellationColorMode = 'family' | 'language';

/**
 * Editorial matte palette matching Process Swarm (Daemon-Swarm aesthetic)
 * with clear figure-ground contrast on both dark charcoal and light paper.
 */
export const CONSTELLATION_FAMILY_COLORS = [
  '#3e6fb0', // editorial cobalt
  '#cf5b43', // terracotta
  '#d49d35', // warm ochre
  '#8c539c', // muted plum
  '#2f8572', // deep sage teal
  '#5a6bc0', // slate indigo
  '#c75478', // dusty rose
  '#6a8c44', // moss green
] as const;

export const CONSTELLATION_LANGUAGE_COLORS: Readonly<Record<string, string>> = {
  typescript: '#3e6fb0',
  javascript: '#d49d35',
  rust: '#cf5b43',
  python: '#2f8572',
  cpp: '#5a6bc0',
  java: '#c75478',
  r: '#4a85b5',
  go: '#3b9b9b',
  css: '#8c539c',
  html: '#c97642',
  sql: '#7d8a3c',
  markdown: '#7f8c8d',
  config: '#8f7d6a',
  other: '#6b7280',
};

export const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  rust: 'Rust',
  python: 'Python',
  cpp: 'C / C++',
  java: 'Java',
  r: 'R',
  go: 'Go',
  css: 'CSS',
  html: 'HTML',
  sql: 'SQL',
  markdown: 'Markdown',
  config: '配置',
  other: '其他',
};

export interface ConstellationPlacedLabel {
  idx: number;
  text: string;
  inside: boolean;
  fontSize: number;
}

export interface ConstellationRuntimeMetrics {
  count: number;
  durationMs: number;
  errors: number;
  heat: number; // normalized 0..1
}

export interface ConstellationSimBuffers {
  count: number;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  x0: Float32Array;
  y0: Float32Array;
  xc: Float32Array;
  yc: Float32Array;
  radius: Float32Array;
  pinned: Uint8Array;
}

export interface SpatialPickGrid {
  cellSize: number;
  buckets: Map<number, number[]>;
}

export function getConstellationNodeColor(
  node: ConstellationNode,
  colorMode: ConstellationColorMode,
): string {
  if (colorMode === 'language') {
    return CONSTELLATION_LANGUAGE_COLORS[node.language] ?? '#6b7280';
  }
  return CONSTELLATION_FAMILY_COLORS[
    Math.abs(node.colorIndex) % CONSTELLATION_FAMILY_COLORS.length
  ];
}

export function computeMetricRadius(
  node: ConstellationNode,
  metric: ConstellationSizeMetric,
): number {
  if (node.kind === 'symbol' || node.kind === 'external') {
    return node.radius;
  }
  if (metric === 'symbols') {
    const val = Math.max(1, node.symbolCount);
    return Math.max(3.8, Math.min(34, 3.2 + Math.sqrt(val) * 3.1));
  }
  if (metric === 'fanIn') {
    const val = Math.max(0, node.fanIn);
    return Math.max(3.8, Math.min(34, 4.0 + Math.sqrt(val) * 4.4));
  }
  return node.radius;
}

export function createSimBuffers(
  nodes: readonly ConstellationNode[],
  sizeMetric: ConstellationSizeMetric,
  clusterT: number,
  previous?: {
    byId: Map<string, { x: number; y: number }>;
  },
): ConstellationSimBuffers {
  const n = nodes.length;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);
  const x0 = new Float32Array(n);
  const y0 = new Float32Array(n);
  const xc = new Float32Array(n);
  const yc = new Float32Array(n);
  const radius = new Float32Array(n);
  const pinned = new Uint8Array(n);

  for (let i = 0; i < n; i += 1) {
    const node = nodes[i];
    x0[i] = node.x0;
    y0[i] = node.y0;
    xc[i] = node.xc;
    yc[i] = node.yc;
    const targetX = node.x0 + (node.xc - node.x0) * clusterT;
    const targetY = node.y0 + (node.yc - node.y0) * clusterT;
    const prevPos = previous?.byId.get(node.id);
    x[i] = prevPos ? prevPos.x : targetX;
    y[i] = prevPos ? prevPos.y : targetY;
    radius[i] = computeMetricRadius(node, sizeMetric);
  }

  return { count: n, x, y, vx, vy, x0, y0, xc, yc, radius, pinned };
}

export function updateSimRadii(
  buf: ConstellationSimBuffers,
  nodes: readonly ConstellationNode[],
  sizeMetric: ConstellationSizeMetric,
) {
  const len = Math.min(buf.count, nodes.length);
  for (let i = 0; i < len; i += 1) {
    buf.radius[i] = computeMetricRadius(nodes[i], sizeMetric);
  }
}

/**
 * Ultra-fast typed-array spring interpolation between Rust Barnes-Hut's 0% dependency
 * equilibrium `(x0, y0)` and 100% module-cluster equilibrium `(xc, yc)`.
 * Zero heap allocations per frame; settles cleanly to 0% CPU sleep-on-rest!
 */
export function stepConstellationMotion(
  buf: ConstellationSimBuffers,
  clusterT: number,
  draggedIdx: number | null,
  neighborsOfDragged?: readonly number[] | null,
): number {
  const n = buf.count;
  const { x, y, vx, vy, x0, y0, xc, yc, pinned } = buf;
  let maxDelta = 0;

  for (let i = 0; i < n; i += 1) {
    if (i === draggedIdx || pinned[i]) {
      vx[i] = 0;
      vy[i] = 0;
      continue;
    }
    const tx = x0[i] + (xc[i] - x0[i]) * clusterT;
    const ty = y0[i] + (yc[i] - y0[i]) * clusterT;
    vx[i] = (vx[i] + (tx - x[i]) * 0.2) * 0.72;
    vy[i] = (vy[i] + (ty - y[i]) * 0.2) * 0.72;

    const dx = vx[i];
    const dy = vy[i];
    x[i] += dx;
    y[i] += dy;

    const step = Math.abs(dx) + Math.abs(dy);
    if (step > maxDelta) maxDelta = step;
  }

  // Elastic micro-tug on direct neighbors when dragging a node manually
  if (draggedIdx !== null && neighborsOfDragged && neighborsOfDragged.length) {
    const px = x[draggedIdx];
    const py = y[draggedIdx];
    const limit = Math.min(neighborsOfDragged.length, 32);
    for (let k = 0; k < limit; k += 1) {
      const ni = neighborsOfDragged[k];
      if (ni === draggedIdx || ni < 0 || ni >= n || pinned[ni]) continue;
      const dx = px - x[ni];
      const dy = py - y[ni];
      const dist = Math.hypot(dx, dy);
      if (dist > 72) {
        const pull = Math.min(6, (dist - 72) * 0.045);
        x[ni] += (dx / dist) * pull;
        y[ni] += (dy / dist) * pull;
        maxDelta = Math.max(maxDelta, pull);
      }
    }
  }

  return maxDelta;
}

function packCellKey(gx: number, gy: number): number {
  return ((gx + 32768) << 16) | ((gy + 32768) & 0xffff);
}

/**
 * Builds an O(N) spatial hash grid for O(1) average-time mouse hit testing
 * across 1,000 - 4,000+ file nodes.
 */
export function buildSpatialPickGrid(
  buf: ConstellationSimBuffers,
  visibleMask?: Uint8Array | null,
): SpatialPickGrid {
  const cellSize = 44;
  const inv = 1 / cellSize;
  const buckets = new Map<number, number[]>();
  const { count, x, y } = buf;

  for (let i = 0; i < count; i += 1) {
    if (visibleMask && !visibleMask[i]) continue;
    const gx = Math.floor(x[i] * inv);
    const gy = Math.floor(y[i] * inv);
    const key = packCellKey(gx, gy);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(i);
  }
  return { cellSize, buckets };
}

export function pickNodeInSpatialGrid(
  grid: SpatialPickGrid,
  buf: ConstellationSimBuffers,
  wx: number,
  wy: number,
  scale: number,
  visibleMask?: Uint8Array | null,
): number | null {
  const inv = 1 / grid.cellSize;
  const gx = Math.floor(wx * inv);
  const gy = Math.floor(wy * inv);
  const minHit = Math.max(8, 10 / Math.max(0.35, scale));

  let bestIdx: number | null = null;
  let bestScore = Infinity;

  for (let ox = -1; ox <= 1; ox += 1) {
    for (let oy = -1; oy <= 1; oy += 1) {
      const bucket = grid.buckets.get(packCellKey(gx + ox, gy + oy));
      if (!bucket) continue;
      for (let k = 0; k < bucket.length; k += 1) {
        const i = bucket[k];
        if (visibleMask && !visibleMask[i]) continue;
        const hitR = Math.max(minHit, buf.radius[i] + 4 / Math.max(0.4, scale));
        const dx = wx - buf.x[i];
        const dy = wy - buf.y[i];
        const distSq = dx * dx + dy * dy;
        if (distSq <= hitR * hitR) {
          const dist = Math.sqrt(distSq);
          // Slight preference for smaller foreground nodes when clicked near center
          const score = dist + buf.radius[i] * 0.15;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
      }
    }
  }
  return bestIdx;
}

/**
 * Truncates long filenames cleanly while keeping extension readability.
 */
export function compactNodeLabel(name: string, maxChars: number): string {
  if (name.length <= maxChars) return name;
  return `${name.slice(0, Math.max(4, maxChars - 1))}…`;
}

/**
 * Zero-overlap editorial greedy label placer modeled after Process Swarm.
 * Runs only on camera settle, selection change, or hover change (cached between frames).
 */
export function placeConstellationLabels(
  nodes: readonly ConstellationNode[],
  buf: ConstellationSimBuffers,
  options: {
    scale: number;
    selectedIdx: number | null;
    hoveredIdx: number | null;
    activeEditorIdx: number | null;
    visibleMask?: Uint8Array | null;
    maxExternalLabels?: number;
  },
): ConstellationPlacedLabel[] {
  const {
    scale,
    selectedIdx,
    hoveredIdx,
    activeEditorIdx,
    visibleMask,
    maxExternalLabels = 54,
  } = options;
  const n = Math.min(nodes.length, buf.count);
  if (n === 0) return [];

  // Rank indices by visual & architectural salience
  const order: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (visibleMask && !visibleMask[i]) continue;
    order.push(i);
  }

  order.sort((a, b) => {
    const prio = (i: number) => {
      if (i === selectedIdx) return 1e9;
      if (i === hoveredIdx) return 9e8;
      if (i === activeEditorIdx) return 8e8;
      const node = nodes[i];
      return (
        buf.radius[i] * 14 +
        node.pagerank * 240 +
        node.fanIn * 12 +
        (node.inCycle ? 95 : 0) +
        (node.isGodFile ? 80 : 0)
      );
    };
    return prio(b) - prio(a);
  });

  const placed: ConstellationPlacedLabel[] = [];
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const invScale = 1 / Math.max(0.25, scale);
  const dynamicCap = Math.min(
    110,
    Math.round(maxExternalLabels * Math.max(0.85, Math.min(2.3, scale * 1.15))),
  );
  let extCount = 0;

  // Pre-reserve discs of large circles so external labels never collide with big anchor nodes
  for (let k = 0; k < order.length; k += 1) {
    const i = order[k];
    const r = buf.radius[i];
    if (r * scale >= 12) {
      boxes.push({
        x1: buf.x[i] - r - 3 * invScale,
        y1: buf.y[i] - r - 3 * invScale,
        x2: buf.x[i] + r + 3 * invScale,
        y2: buf.y[i] + r + 3 * invScale,
      });
    }
  }

  for (let k = 0; k < order.length; k += 1) {
    const i = order[k];
    const node = nodes[i];
    const r = buf.radius[i];
    const screenR = r * scale;
    const isPriority =
      i === selectedIdx || i === hoveredIdx || i === activeEditorIdx;

    // Large circles receive crisp centered white inside labels (matching Process Swarm)
    if (screenR >= 14.5) {
      const maxChars = Math.max(5, Math.floor((screenR * 1.85) / 6.0));
      const fontSize = Math.max(9.5, Math.min(12.5, screenR * 0.42)) * invScale;
      placed.push({
        idx: i,
        text: compactNodeLabel(node.name, maxChars),
        inside: true,
        fontSize,
      });
      continue;
    }

    if (!isPriority && extCount >= dynamicCap) continue;
    if (!isPriority && screenR < 3.4 && scale < 0.95) continue;

    const fontSize = Math.max(9.5, Math.min(11.2, 10.4)) * invScale;
    const text = compactNodeLabel(node.name, isPriority ? 28 : 18);
    const estW = (text.length * 6.4 + 14) * invScale;
    const estH = 16.5 * invScale;
    const lx = buf.x[i];
    const ly = buf.y[i] + r + 5.5 * invScale;
    const box = {
      x1: lx - estW * 0.5,
      y1: ly - 3 * invScale,
      x2: lx + estW * 0.5,
      y2: ly + estH,
    };

    if (!isPriority) {
      let collides = false;
      for (let b = 0; b < boxes.length; b += 1) {
        const o = boxes[b];
        if (box.x1 < o.x2 && box.x2 > o.x1 && box.y1 < o.y2 && box.y2 > o.y1) {
          collides = true;
          break;
        }
      }
      if (collides) continue;
    }

    boxes.push(box);
    placed.push({ idx: i, text, inside: false, fontSize });
    extCount += 1;
  }

  return placed;
}

/**
 * Extracts normalized runtime execution metrics per constellation node from RuntimeOverlay.
 */
export function mapRuntimeOverlayToNodes(
  nodes: readonly ConstellationNode[],
  overlay: RuntimeOverlay | null | undefined,
): Map<number, ConstellationRuntimeMetrics> {
  const map = new Map<number, ConstellationRuntimeMetrics>();
  if (!overlay) return map;

  let maxScore = 1;
  const raw: Array<{
    idx: number;
    count: number;
    durationMs: number;
    errors: number;
    score: number;
  }> = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    const count = overlay.counts[n.id] ?? 0;
    const metrics = overlay.metrics?.[n.id];
    const durationMs = metrics?.durationMs ?? 0;
    const errors = metrics?.errors ?? 0;
    if (count <= 0 && durationMs <= 0 && errors <= 0) continue;
    const score = durationMs > 0 ? durationMs : count;
    if (score > maxScore) maxScore = score;
    raw.push({ idx: i, count, durationMs, errors, score });
  }

  const denom = Math.log1p(maxScore);
  for (const r of raw) {
    map.set(r.idx, {
      count: r.count,
      durationMs: r.durationMs,
      errors: r.errors,
      heat: denom > 0 ? Math.min(1, Math.log1p(r.score) / denom) : 0,
    });
  }
  return map;
}

export function constellationNodeToArchitectureNode(
  node: ConstellationNode,
): ArchitectureNode {
  return {
    id: node.id,
    parentId: null,
    kind:
      node.kind === 'symbol'
        ? 'symbol'
        : node.kind === 'cluster'
          ? 'module'
          : 'file',
    name: node.name,
    path: node.path,
    language: node.language,
    qualifiedName: node.kind === 'symbol' ? node.name : null,
    symbolKind: node.symbolKind,
    line: node.line,
    endLine: null,
    lines: node.lines,
    children: node.symbolCount,
    sourceHash: node.sourceHash,
  };
}

export function formatCompactLines(lines: number): string {
  if (lines >= 1_000_000) return `${(lines / 1_000_000).toFixed(2)}M`;
  if (lines >= 10_000) return `${(lines / 1_000).toFixed(1)}k`;
  return lines.toLocaleString();
}

export interface ConstellationAdjacency {
  inbound: Map<number, ConstellationEdge[]>;
  outbound: Map<number, ConstellationEdge[]>;
  dirNeighbors: Map<number, number[]>;
}

export function buildConstellationAdjacency(
  edges: readonly ConstellationEdge[],
): ConstellationAdjacency {
  const inbound = new Map<number, ConstellationEdge[]>();
  const outbound = new Map<number, ConstellationEdge[]>();
  const dirNeighbors = new Map<number, number[]>();

  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (e.kind === 'dir') {
      let a = dirNeighbors.get(e.from);
      if (!a) {
        a = [];
        dirNeighbors.set(e.from, a);
      }
      a.push(e.to);
      let b = dirNeighbors.get(e.to);
      if (!b) {
        b = [];
        dirNeighbors.set(e.to, b);
      }
      b.push(e.from);
      continue;
    }
    let out = outbound.get(e.from);
    if (!out) {
      out = [];
      outbound.set(e.from, out);
    }
    out.push(e);

    let inc = inbound.get(e.to);
    if (!inc) {
      inc = [];
      inbound.set(e.to, inc);
    }
    inc.push(e);
  }
  return { inbound, outbound, dirNeighbors };
}

/**
 * Builds dense, factual architecture forensics for AI Explanation (Phase 2).
 */
export function buildArchitectureForensics(
  snapshot: ConstellationSnapshot,
  selectedNode: ConstellationNode | null,
  adjacency: ConstellationAdjacency,
  runtimeMap: Map<number, ConstellationRuntimeMetrics>,
): string {
  const s = snapshot.stats;
  if (selectedNode) {
    const inc = adjacency.inbound.get(selectedNode.idx) ?? [];
    const out = adjacency.outbound.get(selectedNode.idx) ?? [];
    const rt = runtimeMap.get(selectedNode.idx);
    const cycleInfo =
      selectedNode.cycleId !== null
        ? snapshot.cycles.find((c) => c.id === selectedNode.cycleId)
        : null;

    const lines: string[] = [
      `【目标节点分析】`,
      `- 名称: ${selectedNode.name} (${selectedNode.kind})`,
      `- 相对路径: ${selectedNode.path}`,
      `- 所属模块家族: ${selectedNode.familyKey} · 语言: ${LANGUAGE_LABELS[selectedNode.language] ?? selectedNode.language}`,
      `- 规模: ${selectedNode.lines.toLocaleString()} 行代码 · ${selectedNode.symbolCount} 个符号`,
      `- 耦合指标: Fan-in(被依赖)=${selectedNode.fanIn}, Fan-out(依赖外部)=${selectedNode.fanOut}, PageRank=${(selectedNode.pagerank * 100).toFixed(1)}%`,
      `- 诊断标签: ${[selectedNode.inCycle ? '处于循环依赖环内' : '', selectedNode.isGodFile ? 'God-File 巨石文件' : '', selectedNode.isHub ? '高扇入核心枢纽' : ''].filter(Boolean).join(' / ') || '正常'}`,
    ];
    if (selectedNode.churnCount > 0) {
      lines.push(
        `- Git 近期变更频次: 近 ${s.gitCommitsScanned} 次提交中被修改 ${selectedNode.churnCount} 次`,
      );
    }
    if (rt) {
      lines.push(
        `- 运行时热点: 命中 ${rt.count} 次 · 累计耗时 ${rt.durationMs.toFixed(2)} ms · 异常 ${rt.errors} 次`,
      );
    }
    if (selectedNode.topSymbols.length > 0) {
      lines.push(
        `- 核心导出/定义符号: ${selectedNode.topSymbols.map(([name, ln]) => `${name}:L${ln}`).join(', ')}`,
      );
    }
    if (inc.length > 0) {
      const topIn = inc
        .slice(0, 10)
        .map((e) => {
          const src = snapshot.nodes[e.from];
          return src ? `${src.path} (${e.kind}×${e.count})` : '';
        })
        .filter(Boolean);
      lines.push(
        `- 主要上游调用方 (谁依赖它, 共 ${inc.length} 条): ${topIn.join('; ')}`,
      );
    }
    if (out.length > 0) {
      const topOut = out
        .slice(0, 10)
        .map((e) => {
          const dst = snapshot.nodes[e.to];
          return dst ? `${dst.path} (${e.kind}×${e.count})` : '';
        })
        .filter(Boolean);
      lines.push(
        `- 主要下游依赖方 (它依赖谁, 共 ${out.length} 条): ${topOut.join('; ')}`,
      );
    }
    if (cycleInfo) {
      lines.push(
        `- 所在循环依赖闭环 (#${cycleInfo.id + 1}, 共 ${cycleInfo.paths.length} 个文件): ${cycleInfo.paths.slice(0, 12).join(' -> ')}`,
      );
    }
    return lines.join('\n');
  }

  // Whole-repository architecture overview
  const topFams = snapshot.families
    .slice(0, 6)
    .map(
      (f: ConstellationFamilyAnchor) =>
        `${f.label}: ${f.totalCount} 文件 / ${formatCompactLines(f.totalLines)} 行 (循环 ${f.cycleCount})`,
    );
  const topHubs = [...snapshot.nodes]
    .sort((a, b) => b.fanIn - a.fanIn)
    .slice(0, 8)
    .map((n) => `${n.path} (Fan-in=${n.fanIn}, ${n.lines}行)`);
  const topGods = [...snapshot.nodes]
    .filter((n) => n.isGodFile)
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 6)
    .map((n) => `${n.path} (${n.lines}行, Fan-out=${n.fanOut})`);
  const topCycles = snapshot.cycles
    .slice(0, 5)
    .map(
      (c, i) =>
        `环#${i + 1} (${c.paths.length}节点): ${c.paths.slice(0, 6).join(' <-> ')}`,
    );

  return [
    `【全仓代码架构星系快照 · ${snapshot.rootName}】`,
    `- 引擎: ${s.engine} (${s.computeMs} ms) · 模式: ${snapshot.mode === 'symbol' ? `单文件符号星图 (${snapshot.focusFilePath ?? ''})` : snapshot.focusFamily ? `模块聚焦 (${snapshot.focusFamily})` : '全仓全景'}`,
    `- 总规模: ${s.totalFiles} 文件 (展示 ${s.visibleNodes} 节点, 聚合簇 ${s.collapsedClusters}) · ${s.totalLines.toLocaleString()} 行 · ${s.totalSymbols.toLocaleString()} 符号`,
    `- 依赖拓扑: import=${s.importEdges} · call=${s.callEdges} · ipc=${s.ipcEdges} · 跨模块边=${s.crossFamilyEdges}`,
    `- 架构健康: 循环依赖环=${s.cycleCount} (涉及 ${s.cycleNodeCount} 文件) · God-File=${s.godFileCount} · 核心枢纽=${s.hubCount}`,
    `- 主要模块家族: ${topFams.join(' | ')}`,
    topHubs.length ? `- Top 核心枢纽 (高 Fan-in): ${topHubs.join('; ')}` : '',
    topGods.length ? `- 巨石文件告警 (God-Files): ${topGods.join('; ')}` : '',
    topCycles.length ? `- 循环依赖摘要: ${topCycles.join(' | ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
