import { useSyncExternalStore } from 'react';
import { normalizeGraphPath } from './knowledge-graph-index';
import type {
  PrereqEdgeRelation,
  PrereqGalaxyDoc,
  PrereqGalaxyEdge,
  PrereqGalaxyFolder,
  PrereqGalaxyNode,
  PrereqGalaxyVault,
  PrereqNodeKind,
} from './prerequisite-galaxy-types';

export const PREREQ_GALAXY_STORAGE_KEY = 'seamind.knowledge.prereq-galaxies.v1';
export const SEAMIND_PREREQ_GALAXY_CHANGED_EVENT =
  'seamind:knowledge-prereq-galaxy-changed';
const PREREQ_GALAXY_SYNC_CHANNEL = 'seamind.knowledge.prereq-galaxies-sync.v1';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeDocPath(rawPath: string): string {
  return normalizeGraphPath(rawPath) ?? rawPath.replaceAll('\\', '/').trim();
}

/* ==========================================================================
   Pure DAG Validation, Lineage Tracing & Radial Galaxy Layout Algorithms
   ========================================================================== */

export function canNodeExpandPrerequisite(
  node: Pick<PrereqGalaxyNode, 'kind'>,
): boolean {
  return node.kind !== 'foundation';
}

/**
 * Checks whether adding a directed edge `sourceId -> targetId` would create a
 * cycle among all edges in the galaxy.
 */
export function wouldCreatePrereqCycle(
  galaxy: Pick<PrereqGalaxyDoc, 'edges'>,
  sourceId: string,
  targetId: string,
): boolean {
  if (sourceId === targetId) return true;
  const adjacency = new Map<string, string[]>();
  for (const edge of galaxy.edges) {
    const list = adjacency.get(edge.sourceId);
    if (list) list.push(edge.targetId);
    else adjacency.set(edge.sourceId, [edge.targetId]);
  }
  const visited = new Set<string>([targetId]);
  const queue: string[] = [targetId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === sourceId) return true;
    for (const next of adjacency.get(cur) ?? []) {
      if (next === sourceId) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export type PrereqEdgeValidationResult =
  { ok: true } | { ok: false; reason: string };

export function validatePrereqEdge(
  galaxy: Pick<PrereqGalaxyDoc, 'nodes' | 'edges'>,
  sourceId: string,
  targetId: string,
  relation: PrereqEdgeRelation,
): PrereqEdgeValidationResult {
  if (sourceId === targetId) {
    return { ok: false, reason: '节点不能指向自身。' };
  }
  const source = galaxy.nodes.find((n) => n.id === sourceId);
  const target = galaxy.nodes.find((n) => n.id === targetId);
  if (!source || !target) {
    return { ok: false, reason: '源节点或目标节点不存在。' };
  }
  if (relation === 'prerequisite' && !canNodeExpandPrerequisite(source)) {
    return {
      ok: false,
      reason: '「底层常识」为终结前置节点，不可继续向下扩展前置依赖。',
    };
  }
  if (
    galaxy.edges.some((e) => e.sourceId === sourceId && e.targetId === targetId)
  ) {
    return { ok: false, reason: '这两个节点之间已存在相同方向的连线。' };
  }
  if (wouldCreatePrereqCycle(galaxy, sourceId, targetId)) {
    return { ok: false, reason: '该连线会形成循环依赖（DAG 不允许成环）。' };
  }
  return { ok: true };
}

export interface PrereqLineage {
  /** Direct + transitive upstream prerequisite node IDs (everything needed before `nodeId`) */
  prerequisiteNodeIds: Set<string>;
  /** Direct + transitive downstream dependent/application node IDs */
  dependentNodeIds: Set<string>;
  /** Edge IDs belonging to either upstream prerequisite or downstream lineage */
  highlightedEdgeIds: Set<string>;
}

/**
 * Traces both the full prerequisite tree required by `nodeId` and the
 * downstream nodes that depend on or apply `nodeId`.
 */
export function collectPrereqLineage(
  galaxy: Pick<PrereqGalaxyDoc, 'nodes' | 'edges'>,
  nodeId: string,
): PrereqLineage {
  const prerequisiteNodeIds = new Set<string>();
  const dependentNodeIds = new Set<string>();
  const highlightedEdgeIds = new Set<string>();

  const outEdges = new Map<string, PrereqGalaxyEdge[]>();
  const inEdges = new Map<string, PrereqGalaxyEdge[]>();
  for (const edge of galaxy.edges) {
    const o = outEdges.get(edge.sourceId);
    if (o) o.push(edge);
    else outEdges.set(edge.sourceId, [edge]);
    const i = inEdges.get(edge.targetId);
    if (i) i.push(edge);
    else inEdges.set(edge.targetId, [edge]);
  }

  // Upstream prerequisites: follow outgoing `prerequisite` edges (and `branch` from root)
  const upQueue: string[] = [nodeId];
  const upSeen = new Set<string>([nodeId]);
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    for (const edge of outEdges.get(cur) ?? []) {
      if (edge.relation === 'prerequisite') {
        highlightedEdgeIds.add(edge.id);
        prerequisiteNodeIds.add(edge.targetId);
        if (!upSeen.has(edge.targetId)) {
          upSeen.add(edge.targetId);
          upQueue.push(edge.targetId);
        }
      }
    }
  }

  // Downstream dependents & applications:
  // 1) Incoming `prerequisite` edges (nodes that depend on `cur`)
  // 2) Outgoing `application` or `branch` edges (applications/branches extending from `cur`)
  const downQueue: string[] = [nodeId];
  const downSeen = new Set<string>([nodeId]);
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    for (const edge of inEdges.get(cur) ?? []) {
      if (edge.relation === 'prerequisite') {
        highlightedEdgeIds.add(edge.id);
        dependentNodeIds.add(edge.sourceId);
        if (!downSeen.has(edge.sourceId)) {
          downSeen.add(edge.sourceId);
          downQueue.push(edge.sourceId);
        }
      }
    }
    for (const edge of outEdges.get(cur) ?? []) {
      if (edge.relation === 'application' || edge.relation === 'branch') {
        highlightedEdgeIds.add(edge.id);
        dependentNodeIds.add(edge.targetId);
        if (!downSeen.has(edge.targetId)) {
          downSeen.add(edge.targetId);
          downQueue.push(edge.targetId);
        }
      }
    }
  }

  return { prerequisiteNodeIds, dependentNodeIds, highlightedEdgeIds };
}

/**
 * Computes each node's shortest topological hop depth from the central `root`
 * star (`root = 0`, direct 1-hop = `1`, 2-hop = `2`, ...).
 * Used to attenuate visual node size as hierarchy depth grows outward from the
 * subject center, and to assign concentric orbital rings during auto-layout.
 */
export function computePrereqNodeDepths(
  galaxy: Pick<PrereqGalaxyDoc, 'rootNodeId' | 'nodes' | 'edges'>,
): Map<string, number> {
  const depths = new Map<string, number>();
  if (galaxy.nodes.length === 0) return depths;

  const root =
    galaxy.nodes.find((n) => n.id === galaxy.rootNodeId) ?? galaxy.nodes[0]!;
  depths.set(root.id, 0);

  const directedAdj = new Map<string, string[]>();
  const undirectedAdj = new Map<string, string[]>();
  for (const edge of galaxy.edges) {
    const dList = directedAdj.get(edge.sourceId);
    if (dList) dList.push(edge.targetId);
    else directedAdj.set(edge.sourceId, [edge.targetId]);

    const uA = undirectedAdj.get(edge.sourceId);
    if (uA) uA.push(edge.targetId);
    else undirectedAdj.set(edge.sourceId, [edge.targetId]);

    const uB = undirectedAdj.get(edge.targetId);
    if (uB) uB.push(edge.sourceId);
    else undirectedAdj.set(edge.targetId, [edge.sourceId]);
  }

  // Pass 1: directed BFS from root along branch / prerequisite / application edges
  const queue: string[] = [root.id];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curDepth = depths.get(cur) ?? 0;
    for (const next of directedAdj.get(cur) ?? []) {
      if (!depths.has(next)) {
        depths.set(next, curDepth + 1);
        queue.push(next);
      }
    }
  }

  // Pass 2: undirected BFS for nodes connected via reverse prerequisite edges
  // (e.g., an upper theory linked upward from a foundation before linking to root)
  const undirQueue: string[] = [...depths.keys()];
  while (undirQueue.length > 0) {
    const cur = undirQueue.shift()!;
    const curDepth = depths.get(cur) ?? 0;
    for (const next of undirectedAdj.get(cur) ?? []) {
      if (!depths.has(next)) {
        depths.set(next, curDepth + 1);
        undirQueue.push(next);
      }
    }
  }

  // Pass 3: radial distance fallback for disconnected free nodes
  for (const node of galaxy.nodes) {
    if (!depths.has(node.id)) {
      const dist = Math.hypot(node.x - root.x, node.y - root.y);
      const fallbackDepth = Math.max(1, Math.min(4, Math.round(dist / 155)));
      depths.set(node.id, fallbackDepth);
    }
  }

  return depths;
}

/**
 * Computes the visual radius of a node based on its semantic kind and depth
 * from the center star. For nodes of the same type, deeper hierarchy levels
 * smoothly scale down while preserving a comfortable hit/readability floor.
 */
export function getPrereqNodeVisualRadius(
  kind: PrereqNodeKind,
  depth: number,
): number {
  if (kind === 'root') return 22;
  const baseByKind: Record<Exclude<PrereqNodeKind, 'root'>, number> = {
    theory: 15.5,
    foundation: 14.5,
    application: 15,
  };
  const d = Math.max(1, Math.floor(depth));
  const scale =
    d === 1
      ? 1
      : d === 2
        ? 0.8
        : d === 3
          ? 0.66
          : d === 4
            ? 0.56
            : Math.max(0.48, 0.56 - (d - 4) * 0.04);
  return Math.round(baseByKind[kind] * scale * 10) / 10;
}

/**
 * Computes a clean, non-overlapping radial galaxy layout centered on the root
 * subject: nodes sit on concentric orbital rings ordered by hop depth from the
 * center star (`depth 1`, `depth 2`, `depth 3+`), nudged toward their connected
 * anchor nodes for clean, untangled constellation curves.
 */
export function computeRadialGalaxyLayout(
  galaxy: Pick<PrereqGalaxyDoc, 'rootNodeId' | 'nodes' | 'edges'>,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  if (galaxy.nodes.length === 0) return positions;

  const root =
    galaxy.nodes.find((n) => n.id === galaxy.rootNodeId) ?? galaxy.nodes[0]!;
  positions.set(root.id, { x: 0, y: 0 });

  const depths = computePrereqNodeDepths(galaxy);
  const byDepth = new Map<number, PrereqGalaxyNode[]>();
  for (const node of galaxy.nodes) {
    if (node.id === root.id) continue;
    const d = Math.max(1, depths.get(node.id) ?? 1);
    const bucket = byDepth.get(d);
    if (bucket) bucket.push(node);
    else byDepth.set(d, [node]);
  }

  const sortedDepths = [...byDepth.keys()].sort((a, b) => a - b);
  for (const depth of sortedDepths) {
    const items = byDepth.get(depth)!;
    const ringRadius =
      depth === 1
        ? Math.max(175, 138 + items.length * 12)
        : 175 + (depth - 1) * 145;

    if (depth === 1) {
      const step = (Math.PI * 2) / Math.max(1, items.length);
      items.forEach((node, idx) => {
        const angle = -Math.PI * 0.72 + idx * step;
        positions.set(node.id, {
          x: Math.round(Math.cos(angle) * ringRadius),
          y: Math.round(Math.sin(angle) * ringRadius),
        });
      });
      continue;
    }

    const angled = items.map((node, idx) => {
      const anchors = galaxy.edges
        .filter((e) => e.sourceId === node.id || e.targetId === node.id)
        .map((e) =>
          positions.get(e.sourceId === node.id ? e.targetId : e.sourceId),
        )
        .filter((p): p is { x: number; y: number } => Boolean(p));

      let baseAngle =
        -Math.PI * 0.65 + (idx / Math.max(1, items.length)) * Math.PI * 2;
      if (anchors.length > 0) {
        const cx = anchors.reduce((acc, p) => acc + p.x, 0) / anchors.length;
        const cy = anchors.reduce((acc, p) => acc + p.y, 0) / anchors.length;
        if (Math.hypot(cx, cy) > 8) {
          baseAngle = Math.atan2(cy, cx);
        }
      }
      return { node, angle: baseAngle };
    });

    angled.sort((a, b) => a.angle - b.angle);
    const minAngularGap = Math.max(
      0.26,
      Math.min(0.56, (Math.PI * 1.75) / Math.max(3, angled.length)),
    );
    for (let i = 1; i < angled.length; i += 1) {
      if (angled[i]!.angle - angled[i - 1]!.angle < minAngularGap) {
        angled[i]!.angle = angled[i - 1]!.angle + minAngularGap;
      }
    }
    for (const { node, angle } of angled) {
      positions.set(node.id, {
        x: Math.round(Math.cos(angle) * ringRadius),
        y: Math.round(Math.sin(angle) * ringRadius),
      });
    }
  }

  // Light pairwise separation relaxation to guarantee zero node overlap
  const keys = [...positions.keys()];
  const minDist = 110;
  for (let iter = 0; iter < 18; iter += 1) {
    for (let i = 0; i < keys.length; i += 1) {
      for (let j = i + 1; j < keys.length; j += 1) {
        const idA = keys[i]!;
        const idB = keys[j]!;
        const a = positions.get(idA)!;
        const b = positions.get(idB)!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist < minDist) {
          const push = (minDist - dist) * 0.52;
          const ux = dist > 0.01 ? dx / dist : Math.cos((i + j) * 1.7);
          const uy = dist > 0.01 ? dy / dist : Math.sin((i + j) * 1.7);
          if (idA !== root.id) {
            a.x = Math.round(a.x - ux * push);
            a.y = Math.round(a.y - uy * push);
          }
          if (idB !== root.id) {
            b.x = Math.round(b.x + ux * push);
            b.y = Math.round(b.y + uy * push);
          }
        }
      }
    }
  }

  return positions;
}

function pickNewChildPosition(
  galaxy: PrereqGalaxyDoc,
  anchor: PrereqGalaxyNode,
  kind: Exclude<PrereqNodeKind, 'root'>,
): { x: number; y: number } {
  const baseRadius =
    kind === 'foundation' ? 155 : kind === 'application' ? 165 : 150;
  const baseAngle =
    Math.hypot(anchor.x, anchor.y) > 12
      ? Math.atan2(anchor.y, anchor.x)
      : kind === 'foundation'
        ? Math.PI * 0.55
        : kind === 'application'
          ? -Math.PI * 0.35
          : -Math.PI * 0.1;

  for (let attempt = 0; attempt < 16; attempt += 1) {
    const spread =
      attempt === 0
        ? 0
        : (attempt % 2 === 1 ? 1 : -1) * Math.ceil(attempt / 2) * 0.42;
    const radius = baseRadius + Math.floor(attempt / 6) * 58;
    const angle = baseAngle + spread;
    const cx = Math.round(anchor.x + Math.cos(angle) * radius);
    const cy = Math.round(anchor.y + Math.sin(angle) * radius);
    const collides = galaxy.nodes.some(
      (n) => Math.hypot(n.x - cx, n.y - cy) < 88,
    );
    if (!collides) return { x: cx, y: cy };
  }
  return {
    x: Math.round(anchor.x + baseRadius),
    y: Math.round(anchor.y + 42),
  };
}

/* ==========================================================================
   Seed Vault & Persistence (localStorage + Cross-Window Sync)
   ========================================================================== */

export function createSeedPrereqGalaxyVault(): PrereqGalaxyVault {
  const now = Date.now();
  const folderMath: PrereqGalaxyFolder = {
    id: 'pgf-math',
    name: '数学学科',
    createdAt: now,
  };
  const folderCs: PrereqGalaxyFolder = {
    id: 'pgf-cs',
    name: '计算机与算法',
    createdAt: now,
  };

  const linearAlgebraGalaxy: PrereqGalaxyDoc = {
    id: 'pg-linalg',
    folderId: folderMath.id,
    title: '线性代数',
    description:
      '以「线性代数」为核心主题，拆解矩阵、行列式、特征值与底层常识前置及工程应用。',
    rootNodeId: 'pgn-la-root',
    nodes: [
      {
        id: 'pgn-la-root',
        kind: 'root',
        title: '线性代数',
        summaryMarkdown:
          '研究向量空间、线性映射与矩阵分解的数学分支。\n\n核心对象：$A\\mathbf{x} = \\mathbf{b}$ 与线性变换 $T: V \\to W$。',
        boundDocPaths: [],
        x: 0,
        y: 0,
        pinned: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-matmul',
        kind: 'theory',
        title: '矩阵乘法与线性变换',
        summaryMarkdown:
          '矩阵乘法本质上是线性变换的复合：$(AB)_{ij} = \\sum_{k=1}^{n} A_{ik} B_{kj}$。\n\n不满足交换律，一般 $AB \\neq BA$。',
        boundDocPaths: [],
        x: -175,
        y: -55,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-det',
        kind: 'theory',
        title: '行列式',
        summaryMarkdown:
          '衡量线性变换对有向面积/体积的缩放倍率：$\\det(AB) = \\det(A)\\det(B)$。\n\n当且仅当 $\\det(A) \\neq 0$ 时矩阵 $A$ 可逆。',
        boundDocPaths: [],
        x: 15,
        y: 165,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-eigen',
        kind: 'theory',
        title: '特征值与特征向量',
        summaryMarkdown:
          '线性变换中保持方向不变的轴线：\n\n$$A\\mathbf{v} = \\lambda\\mathbf{v}, \\quad \\det(A - \\lambda I) = 0$$',
        boundDocPaths: [],
        x: 175,
        y: -45,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-arith',
        kind: 'foundation',
        title: '实数四则与分配律',
        summaryMarkdown:
          '最底层运算常识：$a(b+c)=ab+ac$，线性组合与矩阵逐元素点积的直接算术基础（终结前置）。',
        boundDocPaths: [],
        x: -290,
        y: 120,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-coord',
        kind: 'foundation',
        title: '平面与空间直角坐标系',
        summaryMarkdown:
          '用有序实数组 $(x, y, z)$ 唯一表示空间点的几何常识（终结前置）。',
        boundDocPaths: [],
        x: -95,
        y: 285,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-pca',
        kind: 'application',
        title: 'PCA 主成分降维',
        summaryMarkdown:
          '对样本协方差矩阵 $\\Sigma = \\frac{1}{n}X^TX$ 做特征值分解，保留最大特征值对应的主方向实现数据降维。',
        boundDocPaths: [],
        x: 315,
        y: -155,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pgn-la-ols',
        kind: 'application',
        title: '最小二乘线性回归',
        summaryMarkdown:
          '通过正交投影求解超定线性方程组，正规方程解为：\n\n$$\\hat{\\beta} = (X^T X)^{-1} X^T y$$',
        boundDocPaths: [],
        x: -215,
        y: -215,
        createdAt: now,
        updatedAt: now,
      },
    ],
    edges: [
      {
        id: 'pge-1',
        sourceId: 'pgn-la-root',
        targetId: 'pgn-la-matmul',
        relation: 'branch',
      },
      {
        id: 'pge-2',
        sourceId: 'pgn-la-root',
        targetId: 'pgn-la-det',
        relation: 'branch',
      },
      {
        id: 'pge-3',
        sourceId: 'pgn-la-root',
        targetId: 'pgn-la-eigen',
        relation: 'branch',
      },
      {
        id: 'pge-4',
        sourceId: 'pgn-la-matmul',
        targetId: 'pgn-la-arith',
        relation: 'prerequisite',
      },
      {
        id: 'pge-5',
        sourceId: 'pgn-la-matmul',
        targetId: 'pgn-la-coord',
        relation: 'prerequisite',
      },
      {
        id: 'pge-6',
        sourceId: 'pgn-la-det',
        targetId: 'pgn-la-coord',
        relation: 'prerequisite',
      },
      {
        id: 'pge-7',
        sourceId: 'pgn-la-eigen',
        targetId: 'pgn-la-det',
        relation: 'prerequisite',
      },
      {
        id: 'pge-8',
        sourceId: 'pgn-la-eigen',
        targetId: 'pgn-la-matmul',
        relation: 'prerequisite',
      },
      {
        id: 'pge-9',
        sourceId: 'pgn-la-eigen',
        targetId: 'pgn-la-pca',
        relation: 'application',
      },
      {
        id: 'pge-10',
        sourceId: 'pgn-la-matmul',
        targetId: 'pgn-la-ols',
        relation: 'application',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  return {
    version: 1,
    folders: [folderMath, folderCs],
    galaxies: [linearAlgebraGalaxy],
    activeGalaxyId: linearAlgebraGalaxy.id,
  };
}

let cachedVault: PrereqGalaxyVault | null = null;
let isSyncingFromPeer = false;
const listeners = new Set<() => void>();
let globalListenersAttached = false;

function readVaultFromStorage(): PrereqGalaxyVault | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PREREQ_GALAXY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PrereqGalaxyVault>;
    if (
      parsed &&
      Array.isArray(parsed.folders) &&
      parsed.folders.length > 0 &&
      Array.isArray(parsed.galaxies) &&
      parsed.galaxies.length > 0
    ) {
      const activeId =
        typeof parsed.activeGalaxyId === 'string' &&
        parsed.galaxies.some((g) => g.id === parsed.activeGalaxyId)
          ? parsed.activeGalaxyId
          : parsed.galaxies[0]!.id;
      return {
        version: 1,
        folders: parsed.folders,
        galaxies: parsed.galaxies,
        activeGalaxyId: activeId,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeVaultToStorage(vault: PrereqGalaxyVault): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREREQ_GALAXY_STORAGE_KEY, JSON.stringify(vault));
    }
  } catch {
    // ignore storage quota errors
  }
}

function emitVaultChanged(fromPeer = false): void {
  for (const listener of listeners) {
    listener();
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SEAMIND_PREREQ_GALAXY_CHANGED_EVENT));
    if (!fromPeer && typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel(PREREQ_GALAXY_SYNC_CHANNEL);
        ch.postMessage({ updatedAt: Date.now() });
        ch.close();
      } catch {
        // ignore broadcast errors
      }
    }
  }
}

function ensureSyncListeners(): void {
  if (globalListenersAttached || typeof window === 'undefined') return;
  globalListenersAttached = true;

  const reload = () => {
    isSyncingFromPeer = true;
    try {
      const next = readVaultFromStorage();
      if (next) {
        cachedVault = next;
        for (const listener of listeners) listener();
      }
    } finally {
      isSyncingFromPeer = false;
    }
  };

  window.addEventListener('storage', (event) => {
    if (event.key === PREREQ_GALAXY_STORAGE_KEY) reload();
  });

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(PREREQ_GALAXY_SYNC_CHANNEL);
      ch.onmessage = () => reload();
    } catch {
      // ignore broadcast errors
    }
  }
}

export function loadPrereqGalaxyVault(): PrereqGalaxyVault {
  if (cachedVault) return cachedVault;
  const fromStorage = readVaultFromStorage();
  if (fromStorage) {
    cachedVault = fromStorage;
    return fromStorage;
  }
  const seeded = createSeedPrereqGalaxyVault();
  cachedVault = seeded;
  writeVaultToStorage(seeded);
  return seeded;
}

export function savePrereqGalaxyVault(vault: PrereqGalaxyVault): void {
  cachedVault = vault;
  writeVaultToStorage(vault);
  emitVaultChanged(isSyncingFromPeer);
}

export function subscribePrereqGalaxyVault(listener: () => void): () => void {
  ensureSyncListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePrereqGalaxyVault(): PrereqGalaxyVault {
  return useSyncExternalStore(
    subscribePrereqGalaxyVault,
    loadPrereqGalaxyVault,
    loadPrereqGalaxyVault,
  );
}

export function resetPrereqGalaxyVaultForTest(): void {
  cachedVault = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PREREQ_GALAXY_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/* ==========================================================================
   Folder & Galaxy Document CRUD
   ========================================================================== */

export function createPrereqFolder(name: string): PrereqGalaxyFolder {
  const vault = loadPrereqGalaxyVault();
  const folder: PrereqGalaxyFolder = {
    id: makeId('pgf'),
    name: name.trim() || '新建学科分组',
    createdAt: Date.now(),
  };
  savePrereqGalaxyVault({
    ...vault,
    folders: [...vault.folders, folder],
  });
  return folder;
}

export function renamePrereqFolder(folderId: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const vault = loadPrereqGalaxyVault();
  let changed = false;
  const folders = vault.folders.map((f) => {
    if (f.id === folderId) {
      changed = true;
      return { ...f, name: trimmed };
    }
    return f;
  });
  if (!changed) return false;
  savePrereqGalaxyVault({ ...vault, folders });
  return true;
}

export function deletePrereqFolder(folderId: string): boolean {
  const vault = loadPrereqGalaxyVault();
  if (vault.folders.length <= 1) return false;
  const remaining = vault.folders.filter((f) => f.id !== folderId);
  if (remaining.length === vault.folders.length) return false;
  const fallbackFolderId = remaining[0]!.id;
  const galaxies = vault.galaxies.map((g) =>
    g.folderId === folderId ? { ...g, folderId: fallbackFolderId } : g,
  );
  savePrereqGalaxyVault({
    ...vault,
    folders: remaining,
    galaxies,
  });
  return true;
}

export function createPrereqGalaxy(input: {
  title: string;
  folderId?: string;
  description?: string;
}): PrereqGalaxyDoc {
  const vault = loadPrereqGalaxyVault();
  const folderId =
    input.folderId && vault.folders.some((f) => f.id === input.folderId)
      ? input.folderId
      : vault.folders[0]!.id;
  const now = Date.now();
  const title = input.title.trim() || '新建知识前置星系';
  const rootId = makeId('pgn-root');
  const rootNode: PrereqGalaxyNode = {
    id: rootId,
    kind: 'root',
    title,
    summaryMarkdown: `以「${title}」为中心的知识前置星系。选中节点后可向外扩展理论、底层常识前置与应用节点。`,
    boundDocPaths: [],
    x: 0,
    y: 0,
    pinned: true,
    createdAt: now,
    updatedAt: now,
  };
  const doc: PrereqGalaxyDoc = {
    id: makeId('pg'),
    folderId,
    title,
    description: input.description?.trim() ?? '',
    rootNodeId: rootId,
    nodes: [rootNode],
    edges: [],
    createdAt: now,
    updatedAt: now,
  };
  savePrereqGalaxyVault({
    ...vault,
    galaxies: [doc, ...vault.galaxies],
    activeGalaxyId: doc.id,
  });
  return doc;
}

export function setActivePrereqGalaxy(galaxyId: string): void {
  const vault = loadPrereqGalaxyVault();
  if (vault.activeGalaxyId === galaxyId) return;
  if (!vault.galaxies.some((g) => g.id === galaxyId)) return;
  savePrereqGalaxyVault({ ...vault, activeGalaxyId: galaxyId });
}

export function updatePrereqGalaxy(
  galaxyId: string,
  updater: (prev: PrereqGalaxyDoc) => PrereqGalaxyDoc,
): PrereqGalaxyDoc | null {
  const vault = loadPrereqGalaxyVault();
  let updated: PrereqGalaxyDoc | null = null;
  const galaxies = vault.galaxies.map((g) => {
    if (g.id !== galaxyId) return g;
    updated = { ...updater(g), updatedAt: Date.now() };
    return updated;
  });
  if (!updated) return null;
  savePrereqGalaxyVault({ ...vault, galaxies });
  return updated;
}

export function renamePrereqGalaxy(galaxyId: string, title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return false;
  const updated = updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    title: trimmed,
    nodes: g.nodes.map((n) =>
      n.id === g.rootNodeId
        ? { ...n, title: trimmed, updatedAt: Date.now() }
        : n,
    ),
  }));
  return Boolean(updated);
}

export function duplicatePrereqGalaxy(
  galaxyId: string,
): PrereqGalaxyDoc | null {
  const vault = loadPrereqGalaxyVault();
  const src = vault.galaxies.find((g) => g.id === galaxyId);
  if (!src) return null;
  const now = Date.now();
  const idMap = new Map<string, string>();
  for (const node of src.nodes) {
    idMap.set(node.id, makeId('pgn'));
  }
  const copyTitle = `${src.title}（副本）`;
  const copyRootId = idMap.get(src.rootNodeId)!;
  const copy: PrereqGalaxyDoc = {
    ...src,
    id: makeId('pg'),
    title: copyTitle,
    rootNodeId: copyRootId,
    nodes: src.nodes.map((n) => ({
      ...n,
      id: idMap.get(n.id)!,
      title: n.id === src.rootNodeId ? copyTitle : n.title,
      boundDocPaths: [...n.boundDocPaths],
      createdAt: now,
      updatedAt: now,
    })),
    edges: src.edges.map((e) => ({
      ...e,
      id: makeId('pge'),
      sourceId: idMap.get(e.sourceId)!,
      targetId: idMap.get(e.targetId)!,
    })),
    createdAt: now,
    updatedAt: now,
  };
  savePrereqGalaxyVault({
    ...vault,
    galaxies: [copy, ...vault.galaxies],
    activeGalaxyId: copy.id,
  });
  return copy;
}

export function deletePrereqGalaxy(galaxyId: string): boolean {
  const vault = loadPrereqGalaxyVault();
  if (vault.galaxies.length <= 1) return false;
  const remaining = vault.galaxies.filter((g) => g.id !== galaxyId);
  if (remaining.length === vault.galaxies.length) return false;
  const activeGalaxyId =
    vault.activeGalaxyId === galaxyId ? remaining[0]!.id : vault.activeGalaxyId;
  savePrereqGalaxyVault({
    ...vault,
    galaxies: remaining,
    activeGalaxyId,
  });
  return true;
}

export function movePrereqGalaxy(
  galaxyId: string,
  targetFolderId: string,
): boolean {
  const vault = loadPrereqGalaxyVault();
  if (!vault.folders.some((f) => f.id === targetFolderId)) return false;
  let changed = false;
  const galaxies = vault.galaxies.map((g) => {
    if (g.id === galaxyId && g.folderId !== targetFolderId) {
      changed = true;
      return { ...g, folderId: targetFolderId, updatedAt: Date.now() };
    }
    return g;
  });
  if (!changed) return false;
  savePrereqGalaxyVault({ ...vault, galaxies });
  return true;
}

/* ==========================================================================
   Node, Edge & Reverse Document Binding Operations
   ========================================================================== */

export interface AddPrereqChildResult {
  ok: boolean;
  node?: PrereqGalaxyNode;
  edge?: PrereqGalaxyEdge;
  reason?: string;
}

/**
 * Expands a new node directly from `parentNodeId` with appropriate edge
 * semantics. Strictly rejects expanding prerequisite children from `foundation`.
 */
export function addPrereqChildNode(
  galaxyId: string,
  parentNodeId: string,
  kind: Exclude<PrereqNodeKind, 'root'>,
  title?: string,
  summaryMarkdown?: string,
): AddPrereqChildResult {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy) return { ok: false, reason: '未找到目标星系。' };
  const parent = galaxy.nodes.find((n) => n.id === parentNodeId);
  if (!parent) return { ok: false, reason: '未找到父节点。' };

  const relation: PrereqEdgeRelation =
    kind === 'application'
      ? 'application'
      : parent.kind === 'root'
        ? 'branch'
        : 'prerequisite';

  if (relation === 'prerequisite' && !canNodeExpandPrerequisite(parent)) {
    return {
      ok: false,
      reason: '「底层常识」为终结前置节点，不可继续向下扩展前置知识。',
    };
  }

  const pos = pickNewChildPosition(galaxy, parent, kind);
  const now = Date.now();
  const countOfKind = galaxy.nodes.filter((n) => n.kind === kind).length + 1;
  const defaultTitle =
    kind === 'theory'
      ? `理论节点 ${countOfKind}`
      : kind === 'foundation'
        ? `底层常识 ${countOfKind}`
        : `应用节点 ${countOfKind}`;

  const node: PrereqGalaxyNode = {
    id: makeId('pgn'),
    kind,
    title: title?.trim() || defaultTitle,
    summaryMarkdown: summaryMarkdown ?? '',
    boundDocPaths: [],
    x: pos.x,
    y: pos.y,
    createdAt: now,
    updatedAt: now,
  };
  const edge: PrereqGalaxyEdge = {
    id: makeId('pge'),
    sourceId: parent.id,
    targetId: node.id,
    relation,
  };

  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: [...g.nodes, node],
    edges: [...g.edges, edge],
  }));

  return { ok: true, node, edge };
}

/**
 * Reverse-expands a new upper `theory` node supported by an existing node
 * (especially useful from a bottom `foundation` bedrock node so one common-sense
 * concept can reverse-link upward to multiple upper theories).
 * Adds edge `upperTheory -> supportNode` with `relation: 'prerequisite'`.
 */
export function addUpperTheoryForFoundation(
  galaxyId: string,
  supportNodeId: string,
  title?: string,
  summaryMarkdown?: string,
): AddPrereqChildResult {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy) return { ok: false, reason: '未找到目标星系。' };
  const supportNode = galaxy.nodes.find((n) => n.id === supportNodeId);
  if (!supportNode) return { ok: false, reason: '未找到底层支撑节点。' };

  const root = galaxy.nodes.find((n) => n.id === galaxy.rootNodeId);
  // Position the new upper theory slightly inward toward the center star from the foundation node
  const toRootX = (root?.x ?? 0) - supportNode.x;
  const toRootY = (root?.y ?? 0) - supportNode.y;
  const inwardAngle =
    Math.hypot(toRootX, toRootY) > 12
      ? Math.atan2(toRootY, toRootX)
      : -Math.PI / 2;

  let chosen = {
    x: Math.round(supportNode.x + Math.cos(inwardAngle) * 145),
    y: Math.round(supportNode.y + Math.sin(inwardAngle) * 145),
  };
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const sign = attempt % 2 === 0 ? 1 : -1;
    const spread = Math.ceil(attempt / 2) * 0.42 * sign;
    const rad = 145 + Math.floor(attempt / 4) * 32;
    const cx = Math.round(supportNode.x + Math.cos(inwardAngle + spread) * rad);
    const cy = Math.round(supportNode.y + Math.sin(inwardAngle + spread) * rad);
    const crowded = galaxy.nodes.some(
      (n) => Math.hypot(n.x - cx, n.y - cy) < 88,
    );
    if (!crowded) {
      chosen = { x: cx, y: cy };
      break;
    }
  }

  const now = Date.now();
  const countOfTheory =
    galaxy.nodes.filter((n) => n.kind === 'theory').length + 1;
  const node: PrereqGalaxyNode = {
    id: makeId('pgn'),
    kind: 'theory',
    title: title?.trim() || `上层理论 ${countOfTheory}`,
    summaryMarkdown: summaryMarkdown ?? '',
    boundDocPaths: [],
    x: chosen.x,
    y: chosen.y,
    createdAt: now,
    updatedAt: now,
  };
  // Semantic DAG direction: upperTheory --(prerequisite)--> supportNode
  const edge: PrereqGalaxyEdge = {
    id: makeId('pge'),
    sourceId: node.id,
    targetId: supportNode.id,
    relation: 'prerequisite',
  };

  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: [...g.nodes, node],
    edges: [...g.edges, edge],
  }));

  return { ok: true, node, edge };
}

/**
 * Reverse-links an existing bottom/foundation node upward to support an upper
 * theory or application node (`upperNodeId -> supportNodeId`, relation: `prerequisite`).
 */
export function linkFoundationSupportsNode(
  galaxyId: string,
  supportNodeId: string,
  upperNodeId: string,
): { ok: boolean; edge?: PrereqGalaxyEdge; reason?: string } {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy) return { ok: false, reason: '未找到星系。' };
  const upper = galaxy.nodes.find((n) => n.id === upperNodeId);
  if (!upper) return { ok: false, reason: '未找到目标上层节点。' };
  if (upper.kind === 'foundation') {
    return {
      ok: false,
      reason: '不能将底层常识作为被支撑的上层节点（底层常识无下级前置）。',
    };
  }
  return addPrereqEdge(galaxyId, upperNodeId, supportNodeId, 'prerequisite');
}

export function addFreePrereqNode(
  galaxyId: string,
  input: {
    kind: Exclude<PrereqNodeKind, 'root'>;
    title?: string;
    x: number;
    y: number;
    summaryMarkdown?: string;
  },
): PrereqGalaxyNode | null {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy) return null;
  const now = Date.now();
  const countOfKind =
    galaxy.nodes.filter((n) => n.kind === input.kind).length + 1;
  const defaultTitle =
    input.kind === 'theory'
      ? `理论节点 ${countOfKind}`
      : input.kind === 'foundation'
        ? `底层常识 ${countOfKind}`
        : `应用节点 ${countOfKind}`;
  const node: PrereqGalaxyNode = {
    id: makeId('pgn'),
    kind: input.kind,
    title: input.title?.trim() || defaultTitle,
    summaryMarkdown: input.summaryMarkdown ?? '',
    boundDocPaths: [],
    x: Math.round(input.x),
    y: Math.round(input.y),
    createdAt: now,
    updatedAt: now,
  };
  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: [...g.nodes, node],
  }));
  return node;
}

export function updatePrereqNode(
  galaxyId: string,
  nodeId: string,
  patch: Partial<Pick<PrereqGalaxyNode, 'title' | 'summaryMarkdown'>>,
): boolean {
  let changed = false;
  updatePrereqGalaxy(galaxyId, (g) => {
    const isRoot = nodeId === g.rootNodeId;
    const nextTitle =
      patch.title !== undefined ? patch.title.trim() || undefined : undefined;
    const nodes = g.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      changed = true;
      return {
        ...n,
        title: nextTitle ?? n.title,
        summaryMarkdown:
          patch.summaryMarkdown !== undefined
            ? patch.summaryMarkdown
            : n.summaryMarkdown,
        updatedAt: Date.now(),
      };
    });
    return {
      ...g,
      title: isRoot && nextTitle ? nextTitle : g.title,
      nodes,
    };
  });
  return changed;
}

/**
 * Changes an editable node's semantic kind (`theory` / `foundation` / `application`).
 * Converting a node to `foundation` automatically clears any outgoing
 * `prerequisite` edges so the terminal atomic invariant is always preserved.
 */
export function changePrereqNodeKind(
  galaxyId: string,
  nodeId: string,
  nextKind: Exclude<PrereqNodeKind, 'root'>,
): { ok: boolean; clearedPrereqEdges: number; reason?: string } {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy)
    return { ok: false, clearedPrereqEdges: 0, reason: '未找到星系。' };
  const target = galaxy.nodes.find((n) => n.id === nodeId);
  if (!target)
    return { ok: false, clearedPrereqEdges: 0, reason: '未找到节点。' };
  if (target.kind === 'root') {
    return {
      ok: false,
      clearedPrereqEdges: 0,
      reason: '中心主题星的类型不可修改。',
    };
  }

  let clearedPrereqEdges = 0;
  updatePrereqGalaxy(galaxyId, (g) => {
    const nextEdges =
      nextKind === 'foundation'
        ? g.edges.filter((e) => {
            if (e.sourceId === nodeId && e.relation === 'prerequisite') {
              clearedPrereqEdges += 1;
              return false;
            }
            return true;
          })
        : g.edges;
    return {
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === nodeId ? { ...n, kind: nextKind, updatedAt: Date.now() } : n,
      ),
      edges: nextEdges,
    };
  });
  return { ok: true, clearedPrereqEdges };
}

export function deletePrereqNode(galaxyId: string, nodeId: string): boolean {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy || galaxy.rootNodeId === nodeId) return false;
  if (!galaxy.nodes.some((n) => n.id === nodeId)) return false;

  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: g.nodes.filter((n) => n.id !== nodeId),
    edges: g.edges.filter(
      (e) => e.sourceId !== nodeId && e.targetId !== nodeId,
    ),
  }));
  return true;
}

export function addPrereqEdge(
  galaxyId: string,
  sourceId: string,
  targetId: string,
  relation: PrereqEdgeRelation = 'prerequisite',
): { ok: boolean; edge?: PrereqGalaxyEdge; reason?: string } {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy) return { ok: false, reason: '未找到星系。' };

  const validation = validatePrereqEdge(galaxy, sourceId, targetId, relation);
  if (!validation.ok) return validation;

  const edge: PrereqGalaxyEdge = {
    id: makeId('pge'),
    sourceId,
    targetId,
    relation,
  };
  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    edges: [...g.edges, edge],
  }));
  return { ok: true, edge };
}

export function removePrereqEdge(galaxyId: string, edgeId: string): boolean {
  let removed = false;
  updatePrereqGalaxy(galaxyId, (g) => {
    const next = g.edges.filter((e) => e.id !== edgeId);
    removed = next.length !== g.edges.length;
    return removed ? { ...g, edges: next } : g;
  });
  return removed;
}

export function movePrereqNodePosition(
  galaxyId: string,
  nodeId: string,
  x: number,
  y: number,
): void {
  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: g.nodes.map((n) =>
      n.id === nodeId
        ? { ...n, x: Math.round(x), y: Math.round(y), pinned: true }
        : n,
    ),
  }));
}

export function applyAutoLayoutToGalaxy(galaxyId: string): boolean {
  const vault = loadPrereqGalaxyVault();
  const galaxy = vault.galaxies.find((g) => g.id === galaxyId);
  if (!galaxy) return false;
  const positions = computeRadialGalaxyLayout(galaxy);
  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: g.nodes.map((n) => {
      const pos = positions.get(n.id);
      return pos ? { ...n, x: pos.x, y: pos.y } : n;
    }),
  }));
  return true;
}

export function bindDocToPrereqNode(
  galaxyId: string,
  nodeId: string,
  rawDocPath: string,
): boolean {
  const docPath = normalizeDocPath(rawDocPath);
  if (!docPath) return false;
  let bound = false;
  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: g.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      if (n.boundDocPaths.includes(docPath)) return n;
      bound = true;
      return {
        ...n,
        boundDocPaths: [...n.boundDocPaths, docPath],
        updatedAt: Date.now(),
      };
    }),
  }));
  return bound;
}

export function unbindDocFromPrereqNode(
  galaxyId: string,
  nodeId: string,
  rawDocPath: string,
): boolean {
  const docPath = normalizeDocPath(rawDocPath);
  if (!docPath) return false;
  let unbound = false;
  updatePrereqGalaxy(galaxyId, (g) => ({
    ...g,
    nodes: g.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const next = n.boundDocPaths.filter((p) => p !== docPath);
      if (next.length === n.boundDocPaths.length) return n;
      unbound = true;
      return {
        ...n,
        boundDocPaths: next,
        updatedAt: Date.now(),
      };
    }),
  }));
  return unbound;
}

/**
 * Keeps reverse-bound Knowledge Base document paths intact across all galaxies
 * when a document is renamed or moved across folders.
 */
export function migratePrereqBoundDocPath(
  oldRawPath: string,
  nextRawPath: string,
): boolean {
  const oldPath = normalizeDocPath(oldRawPath);
  const nextPath = normalizeDocPath(nextRawPath);
  if (!oldPath || !nextPath || oldPath === nextPath) return false;

  const vault = loadPrereqGalaxyVault();
  let changed = false;
  const galaxies = vault.galaxies.map((g) => {
    let galaxyChanged = false;
    const nodes = g.nodes.map((n) => {
      if (!n.boundDocPaths.includes(oldPath)) return n;
      galaxyChanged = true;
      changed = true;
      const replaced = n.boundDocPaths.map((p) =>
        p === oldPath ? nextPath : p,
      );
      return {
        ...n,
        boundDocPaths: [...new Set(replaced)],
        updatedAt: Date.now(),
      };
    });
    return galaxyChanged ? { ...g, nodes, updatedAt: Date.now() } : g;
  });

  if (!changed) return false;
  savePrereqGalaxyVault({ ...vault, galaxies });
  return true;
}

export function exportPrereqGalaxyVaultJson(): string {
  return JSON.stringify(loadPrereqGalaxyVault(), null, 2);
}

export function importPrereqGalaxyVaultJson(
  rawJson: string,
): { ok: true; count: number } | { ok: false; reason: string } {
  try {
    const parsed = JSON.parse(rawJson) as Partial<PrereqGalaxyVault>;
    if (
      !parsed ||
      !Array.isArray(parsed.folders) ||
      parsed.folders.length === 0 ||
      !Array.isArray(parsed.galaxies) ||
      parsed.galaxies.length === 0
    ) {
      return { ok: false, reason: 'JSON 结构无效，缺少 folders 或 galaxies。' };
    }
    const activeGalaxyId =
      typeof parsed.activeGalaxyId === 'string' &&
      parsed.galaxies.some((g) => g.id === parsed.activeGalaxyId)
        ? parsed.activeGalaxyId
        : parsed.galaxies[0]!.id;
    savePrereqGalaxyVault({
      version: 1,
      folders: parsed.folders,
      galaxies: parsed.galaxies,
      activeGalaxyId,
    });
    return { ok: true, count: parsed.galaxies.length };
  } catch {
    return { ok: false, reason: '无法解析 JSON 文本，请检查格式。' };
  }
}
