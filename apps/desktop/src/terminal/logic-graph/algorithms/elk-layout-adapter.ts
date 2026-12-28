import type {
  ElkExtendedEdge,
  ElkNode,
  LayoutOptions,
} from 'elkjs/lib/elk.bundled.js';
import {
  DEFAULT_NODE_WIDTH,
  type CodeLogicEdge,
  type CodeLogicGraphDocument,
  type CodeLogicGroup,
  type CodeLogicLayoutDirection,
  type CodeLogicNode,
  type CodeLogicPoint,
} from '../domain/types';
import {
  coalesceParallelEdges,
  foldCollapsedGroups,
} from './cpg-view-projector';
import {
  computeGroupBounds,
  estimateRenderedNodeHeight,
  layoutLogicGraph,
} from './sugiyama-layout';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — ELK.js Compound Layered Adapter
   Solves single-column 38% skyscraper collapse & wire-through-card collisions:
   - True compound hierarchy (`INCLUDE_CHILDREN`) with padded phase containers
   - Obstacle-avoiding orthogonal edge routing (`ORTHOGONAL`)
   - Balanced aspect-ratio compaction (`NETWORK_SIMPLEX` + `LEFT` compaction)
   - Runs off-main-thread in Vite Web Worker; falls back cleanly to in-process
     ELK in Vitest / Node environments so tests exercise identical math!
   ========================================================================== */

const ORIGIN_X = 48;
const ORIGIN_Y = 48;
const GROUP_PREFIX = '__elk_grp__:';

interface PendingWorkerJob {
  resolve: (node: ElkNode) => void;
  reject: (err: Error) => void;
}

let sharedWorker: Worker | null = null;
let workerFailed = false;
let jobCounter = 1;
const pendingJobs = new Map<number, PendingWorkerJob>();

function getElkWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  // Skip Web Worker in headless Node / Vitest test runners where module workers aren't served
  if (
    typeof process !== 'undefined' &&
    Boolean(
      (process as { env?: Record<string, string | undefined> }).env?.VITEST,
    )
  ) {
    return null;
  }
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(
      new URL('./elk-layout.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (
      event: MessageEvent<{ id: number; result?: ElkNode; error?: string }>,
    ) => {
      const { id, result, error } = event.data;
      const pending = pendingJobs.get(id);
      if (!pending) return;
      pendingJobs.delete(id);
      if (error || !result) {
        pending.reject(new Error(error || 'ELK worker returned empty layout'));
      } else {
        pending.resolve(result);
      }
    };
    worker.onerror = (ev) => {
      workerFailed = true;
      sharedWorker = null;
      const err = new Error(ev.message || 'ELK worker crashed');
      for (const job of pendingJobs.values()) job.reject(err);
      pendingJobs.clear();
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

let inlineElkPromise: Promise<{
  layout: (g: ElkNode) => Promise<ElkNode>;
}> | null = null;

async function runInlineElk(graph: ElkNode): Promise<ElkNode> {
  if (!inlineElkPromise) {
    inlineElkPromise = import('elkjs/lib/elk.bundled.js').then((mod) => {
      type ElkInstance = { layout: (g: ElkNode) => Promise<ElkNode> };
      type ElkCtorType = new () => ElkInstance;
      const modRecord = mod as unknown as {
        default?: ElkCtorType | { default?: ElkCtorType };
      };
      const def = modRecord.default;
      const ElkCtor = typeof def === 'function' ? def : def?.default;
      if (!ElkCtor) {
        throw new Error('ELK constructor unavailable');
      }
      return new ElkCtor();
    });
  }
  const elk = await inlineElkPromise;
  return await elk.layout(graph);
}

export async function runElkEngine(graph: ElkNode): Promise<ElkNode> {
  const worker = getElkWorker();
  if (worker) {
    try {
      return await new Promise<ElkNode>((resolve, reject) => {
        const id = jobCounter++;
        pendingJobs.set(id, { resolve, reject });
        worker.postMessage({ id, graph });
      });
    } catch {
      workerFailed = true;
      sharedWorker = null;
    }
  }

  return await runInlineElk(graph);
}

function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

function buildElkRootOptions(
  direction: CodeLogicLayoutDirection,
): LayoutOptions {
  const isLR = direction === 'LR';
  return {
    'elk.algorithm': 'layered',
    'elk.direction': isLR ? 'RIGHT' : 'DOWN',
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.aspectRatio': isLR ? '1.65' : '1.25',
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
    'elk.layered.compaction.postCompaction.strategy': 'LEFT',
    'elk.layered.spacing.nodeNodeBetweenLayers': isLR ? '68' : '54',
    'elk.spacing.nodeNode': isLR ? '26' : '32',
    'elk.spacing.edgeNode': '24',
    'elk.spacing.edgeEdge': '14',
    'elk.layered.spacing.edgeNodeBetweenLayers': '26',
    'elk.layered.spacing.edgeEdgeBetweenLayers': '14',
    'elk.spacing.componentComponent': '44',
    'elk.padding': '[top=24,left=24,bottom=24,right=24]',
    'elk.layered.mergeEdges': 'false',
    'elk.separateConnectedComponents': 'true',
  };
}

function buildElkGroupOptions(
  direction: CodeLogicLayoutDirection,
): LayoutOptions {
  const isLR = direction === 'LR';
  return {
    'elk.padding': '[top=46,left=20,bottom=22,right=20]',
    'elk.spacing.nodeNode': isLR ? '22' : '26',
    'elk.layered.spacing.nodeNodeBetweenLayers': isLR ? '56' : '46',
    'elk.spacing.edgeNode': '20',
    'elk.spacing.edgeEdge': '12',
  };
}

function estimateLabelSize(label: string | undefined): {
  width: number;
  height: number;
} {
  if (!label) return { width: 0, height: 0 };
  const clipped = label.slice(0, 22);
  return {
    width: Math.max(40, Math.round(clipped.length * 6.4 + 14)),
    height: 16,
  };
}

interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return !(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2);
}

/**
 * Picks an edge label anchor along the longest unobstructed segment of an ELK
 * orthogonal polyline, verifying against BOTH all node boxes AND placed labels.
 */
function pickObstacleFreeLabelPoint(
  pts: readonly CodeLogicPoint[],
  label: string | undefined,
  nodeRects: readonly Rect[],
  placedLabels: Rect[],
): CodeLogicPoint | undefined {
  if (!label || pts.length < 2) return undefined;
  const { width, height } = estimateLabelSize(label);
  const halfW = width / 2 + 2;
  const halfH = height / 2 + 2;

  // Rank polyline segments by length descending (prefer middle segments)
  const segments: Array<{
    a: CodeLogicPoint;
    b: CodeLogicPoint;
    len: number;
  }> = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len >= 12) segments.push({ a, b, len });
  }
  segments.sort((s1, s2) => s2.len - s1.len);

  const tSamples = [0.5, 0.35, 0.65, 0.25, 0.75];
  const offsets: ReadonlyArray<[number, number]> = [
    [0, 0],
    [0, -14],
    [0, 14],
    [22, 0],
    [-22, 0],
  ];

  for (const seg of segments) {
    for (const t of tSamples) {
      const bx = seg.a.x + (seg.b.x - seg.a.x) * t;
      const by = seg.a.y + (seg.b.y - seg.a.y) * t;
      for (const [ox, oy] of offsets) {
        const cx = r1(bx + ox);
        const cy = r1(by + oy);
        const box: Rect = {
          x1: cx - halfW,
          y1: cy - halfH,
          x2: cx + halfW,
          y2: cy + halfH,
        };
        const hitsNode = nodeRects.some((nr) => rectsOverlap(box, nr));
        if (hitsNode) continue;
        const hitsLabel = placedLabels.some((lr) => rectsOverlap(box, lr));
        if (hitsLabel) continue;
        placedLabels.push(box);
        return { x: cx, y: cy };
      }
    }
  }

  // Deterministic fallback at midpoint of longest segment
  const best = segments[0] ?? { a: pts[0], b: pts[pts.length - 1] };
  const fx = r1((best.a.x + best.b.x) / 2);
  const fy = r1((best.a.y + best.b.y) / 2);
  placedLabels.push({
    x1: fx - halfW,
    y1: fy - halfH,
    x2: fx + halfW,
    y2: fy + halfH,
  });
  return { x: fx, y: fy };
}

export interface ElkLayoutOptions {
  direction?: CodeLogicLayoutDirection;
  preservePinned?: boolean;
  /** When true, respects collapsed groups during layout by folding them first (default false on stored doc; canvas passes folded projection). */
  foldCollapsed?: boolean;
}

/**
 * Computes an institutional compound layered layout with obstacle-avoiding
 * orthogonal edge routing using ELK.js (in a Web Worker when available).
 * Falls back cleanly to deterministic Sugiyama layout if ELK throws.
 */
export async function layoutLogicGraphWithElk(
  doc: CodeLogicGraphDocument,
  options: ElkLayoutOptions = {},
): Promise<CodeLogicGraphDocument> {
  const direction = options.direction ?? doc.direction ?? 'LR';
  const preservePinned = options.preservePinned ?? false;
  const workingDoc = options.foldCollapsed ? foldCollapsedGroups(doc) : doc;

  if (workingDoc.nodes.length === 0) {
    return {
      ...workingDoc,
      direction,
      layoutEngine: 'elk-layered',
      groups: computeGroupBounds(workingDoc.groups, []),
    };
  }

  const normalizedNodes = workingDoc.nodes.map((n) => ({
    ...n,
    width: n.width || DEFAULT_NODE_WIDTH,
    height: estimateRenderedNodeHeight(n),
  }));
  const nodeById = new Map(normalizedNodes.map((n) => [n.id, n]));
  const coalescedEdges = coalesceParallelEdges(workingDoc.edges).filter(
    (e) =>
      e.sourceNodeId !== e.targetNodeId &&
      nodeById.has(e.sourceNodeId) &&
      nodeById.has(e.targetNodeId),
  );

  // Build hierarchical ELK graph
  const validGroupIds = new Set(
    workingDoc.groups.filter((g) => !g.collapsed).map((g) => g.id),
  );
  const membersByGroup = new Map<string, CodeLogicNode[]>();
  const topLevelNodes: CodeLogicNode[] = [];

  for (const n of normalizedNodes) {
    if (n.groupId && validGroupIds.has(n.groupId)) {
      let arr = membersByGroup.get(n.groupId);
      if (!arr) {
        arr = [];
        membersByGroup.set(n.groupId, arr);
      }
      arr.push(n);
    } else {
      topLevelNodes.push(n);
    }
  }

  const rootChildren: ElkNode[] = [];
  const groupElkIdByGroupId = new Map<string, string>();
  const groupLayoutOptions = buildElkGroupOptions(direction);

  for (const group of workingDoc.groups) {
    const members = membersByGroup.get(group.id);
    if (!members || members.length === 0) continue;
    const elkGroupId = `${GROUP_PREFIX}${group.id}`;
    groupElkIdByGroupId.set(group.id, elkGroupId);
    rootChildren.push({
      id: elkGroupId,
      layoutOptions: groupLayoutOptions,
      children: members.map((m) => ({
        id: m.id,
        width: m.width,
        height: m.height,
      })),
    });
  }

  for (const n of topLevelNodes) {
    rootChildren.push({
      id: n.id,
      width: n.width,
      height: n.height,
    });
  }

  const elkEdges: ElkExtendedEdge[] = coalescedEdges.map((edge) => ({
    id: edge.id,
    sources: [edge.sourceNodeId],
    targets: [edge.targetNodeId],
  }));

  const elkGraph: ElkNode = {
    id: 'root',
    layoutOptions: buildElkRootOptions(direction),
    children: rootChildren,
    edges: elkEdges,
  };

  try {
    const laidOut = await runElkEngine(elkGraph);

    // Collect world coordinates for compound containers and leaf nodes
    const containerOffset = new Map<string, CodeLogicPoint>();
    containerOffset.set('root', { x: ORIGIN_X, y: ORIGIN_Y });
    const groupBoundsById = new Map<
      string,
      { x: number; y: number; width: number; height: number }
    >();
    const nodePosById = new Map<string, CodeLogicPoint>();

    for (const child of laidOut.children ?? []) {
      const cx = ORIGIN_X + (child.x ?? 0);
      const cy = ORIGIN_Y + (child.y ?? 0);
      if (child.id.startsWith(GROUP_PREFIX)) {
        const realGroupId = child.id.slice(GROUP_PREFIX.length);
        containerOffset.set(child.id, { x: cx, y: cy });
        groupBoundsById.set(realGroupId, {
          x: Math.round(cx),
          y: Math.round(cy),
          width: Math.round(child.width ?? DEFAULT_NODE_WIDTH + 40),
          height: Math.round(child.height ?? 180),
        });
        for (const leaf of child.children ?? []) {
          nodePosById.set(leaf.id, {
            x: Math.round(cx + (leaf.x ?? 0)),
            y: Math.round(cy + (leaf.y ?? 0)),
          });
        }
      } else {
        nodePosById.set(child.id, {
          x: Math.round(cx),
          y: Math.round(cy),
        });
      }
    }

    const laidOutNodes: CodeLogicNode[] = normalizedNodes.map((n) => {
      if (preservePinned && n.pinnedPosition) return n;
      const pos = nodePosById.get(n.id);
      if (!pos) return n;
      return {
        ...n,
        x: pos.x,
        y: pos.y,
        pinnedPosition: false,
      };
    });

    const nodeRects: Rect[] = laidOutNodes.map((n) => ({
      x1: n.x - 4,
      y1: n.y - 4,
      x2: n.x + n.width + 4,
      y2: n.y + n.height + 4,
    }));

    // Collect ELK routed orthogonal sections (translating container-local -> world coords)
    const routedByEdgeId = new Map<string, CodeLogicPoint[]>();
    const collectEdgesFromContainer = (
      container: ElkNode,
      defaultOffset: CodeLogicPoint,
    ) => {
      for (const elkEdge of container.edges ?? []) {
        const refOffset =
          (elkEdge.container && containerOffset.get(elkEdge.container)) ||
          defaultOffset;
        const section = elkEdge.sections?.[0];
        if (!section) continue;
        const pts: CodeLogicPoint[] = [
          {
            x: r1(refOffset.x + section.startPoint.x),
            y: r1(refOffset.y + section.startPoint.y),
          },
          ...(section.bendPoints ?? []).map((bp) => ({
            x: r1(refOffset.x + bp.x),
            y: r1(refOffset.y + bp.y),
          })),
          {
            x: r1(refOffset.x + section.endPoint.x),
            y: r1(refOffset.y + section.endPoint.y),
          },
        ];
        routedByEdgeId.set(elkEdge.id, pts);
      }
      for (const ch of container.children ?? []) {
        const chOff = containerOffset.get(ch.id) ?? defaultOffset;
        collectEdgesFromContainer(ch, chOff);
      }
    };
    collectEdgesFromContainer(laidOut, { x: ORIGIN_X, y: ORIGIN_Y });

    const placedLabels: Rect[] = [];
    const laidOutEdges: CodeLogicEdge[] = coalescedEdges.map((edge) => {
      const pts = preservePinned ? undefined : routedByEdgeId.get(edge.id);
      const labelPosition = pts
        ? pickObstacleFreeLabelPoint(pts, edge.label, nodeRects, placedLabels)
        : undefined;
      return {
        ...edge,
        routedPoints: pts,
        labelPosition,
      };
    });

    // Compute snug group bounds (prefer ELK compound frame when not pinned, else recompute)
    const laidOutGroups: CodeLogicGroup[] = workingDoc.groups.map((g) => {
      if (!preservePinned) {
        const elkBounds = groupBoundsById.get(g.id);
        if (elkBounds) return { ...g, bounds: elkBounds };
      }
      return g;
    });
    const finalGroups = preservePinned
      ? computeGroupBounds(laidOutGroups, laidOutNodes)
      : laidOutGroups;

    return {
      ...workingDoc,
      direction,
      layoutEngine: 'elk-layered',
      groups: finalGroups,
      nodes: laidOutNodes,
      edges: laidOutEdges,
    };
  } catch {
    // Rock-solid fallback to deterministic Sugiyama layout
    return layoutLogicGraph(workingDoc, {
      direction,
      preservePinned,
    });
  }
}
