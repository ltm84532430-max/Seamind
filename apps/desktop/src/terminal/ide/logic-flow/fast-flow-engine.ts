// Fast, deterministic, zero-IPC single-file control-flow & structure visualizer
// built exclusively for the IDE Logic Flow panel (100% isolated from Jupyter/CodeLab).
//
// Features:
// - Reuses the statement tree of the IDE overview.
// - First-class compound containers for loops (`while`/`for`), functions (`def`/`fn`/`function`), and classes
// - Semantic node shapes: capsule (start/output/return/exit), hexagon (decision `if`/`elif`),
//   cylinder (data/IO/storage), card (assignment/call/statement)
// - Deterministic top-down (`TB`, default) and left-right (`LR`) nested layout with zero ELK lag
// - Crisp rounded-elbow orthogonal edge routing (`rx = 8`) with centered pill edge labels

import { parseFlowStatements, type ParsedStmt } from './flow-statements';

export type FlowNodeShape = 'capsule' | 'hexagon' | 'card' | 'cylinder';

export type FlowNodeKind =
  | 'entry'
  | 'stmt'
  | 'assign'
  | 'branch'
  | 'loop'
  | 'function'
  | 'output'
  | 'data'
  | 'return'
  | 'jump';

export type FlowEdgeKind =
  'next' | 'true' | 'false' | 'loop_back' | 'break' | 'return';

export type FlowDirection = 'TB' | 'LR';

export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  shape: FlowNodeShape;
  label: string;
  detail?: string;
  /** Optional parent compound container id (e.g. loop or function frame). */
  containerId?: string;
  /** True when this node is the first inner statement of a compound container (renders `↳` indicator). */
  isContainerEntry?: boolean;
  startLine: number;
  endLine: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowContainer {
  id: string;
  kind: 'loop' | 'function' | 'class';
  title: string;
  badge?: string;
  startLine: number;
  endLine: number;
  collapsed: boolean;
  childNodeIds: string[];
  /** Entry child node id (receives the subtle Stately `↳` initial marker). */
  entryNodeId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowEdge {
  id: string;
  sourceId: string;
  targetId: string;
  kind: FlowEdgeKind;
  label?: string;
  /** Source line responsible for this edge (e.g., `break` line, `if` line, loop header). */
  startLine: number;
  endLine: number;
}

export interface RoutedFlowEdge {
  edge: FlowEdge;
  pathD: string;
  labelX: number;
  labelY: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export interface IdeFlowGraph {
  structureHash: string;
  direction: FlowDirection;
  language: string;
  title: string;
  nodes: FlowNode[];
  containers: FlowContainer[];
  edges: FlowEdge[];
  bounds: { width: number; height: number };
  parseDurationMs: number;
}

// ── Control-Flow Graph Builder + Compound Containers + Deterministic Layout ─

function measureTextUnits(text: string): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    units += text.charCodeAt(i) > 127 ? 1.75 : 1.0;
  }
  return units;
}

function estimateNodeSize(
  label: string,
  shape: FlowNodeShape,
  startLine = 1,
  endLine = 1,
): { width: number; height: number } {
  // Compact, crisp institutional Flowchart proportions (accounts for line tag & shape insets)
  const charUnits = measureTextUnits(label);
  const lineTagPx = startLine === endLine ? (startLine >= 100 ? 32 : 24) : 44;
  const basePad =
    shape === 'hexagon'
      ? 72
      : shape === 'capsule'
        ? 46
        : shape === 'cylinder'
          ? 48
          : 42;
  const minW = shape === 'hexagon' ? 152 : 118;
  const width = Math.max(
    minW,
    Math.min(316, Math.round(charUnits * 7.6 + lineTagPx + basePad)),
  );
  const height = shape === 'hexagon' ? 42 : shape === 'cylinder' ? 46 : 36;
  return { width, height };
}

interface BuildFlowOptions {
  statements?: ParsedStmt[];
  source: string;
  language: string;
  title: string;
  direction?: FlowDirection;
  collapsedContainerIds?: ReadonlySet<string>;
}

/**
 * Computes a fast deterministic hash of control-flow structure so text-only edits
 * can preserve user drag offsets and viewport without jitter.
 */
function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function buildIdeFlowGraph(opts: BuildFlowOptions): IdeFlowGraph {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const direction: FlowDirection = opts.direction ?? 'TB';
  const collapsedSet = opts.collapsedContainerIds ?? new Set<string>();
  const parsed =
    opts.statements ?? parseFlowStatements(opts.source, opts.language);

  const nodes: FlowNode[] = [];
  const containers: FlowContainer[] = [];
  const edges: FlowEdge[] = [];
  let nodeSeq = 0;
  let edgeSeq = 0;
  let containerSeq = 0;

  const addNode = (
    kind: FlowNodeKind,
    shape: FlowNodeShape,
    label: string,
    startLine: number,
    endLine: number,
    containerId?: string,
  ): FlowNode => {
    const { width, height } = estimateNodeSize(
      label,
      shape,
      startLine,
      endLine,
    );
    const node: FlowNode = {
      id: `n${++nodeSeq}`,
      kind,
      shape,
      label,
      startLine,
      endLine,
      containerId,
      x: 0,
      y: 0,
      width,
      height,
    };
    nodes.push(node);
    return node;
  };

  const addEdge = (
    sourceId: string,
    targetId: string,
    kind: FlowEdgeKind,
    startLine: number,
    endLine: number,
    label?: string,
  ) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    edges.push({
      id: `e${++edgeSeq}`,
      sourceId,
      targetId,
      kind,
      label,
      startLine,
      endLine,
    });
  };

  interface ExitRef {
    nodeId: string;
    kind: FlowEdgeKind;
    label?: string;
    line: number;
  }

  interface BuildBlockResult {
    entryId: string | null;
    exits: ExitRef[];
    breaks: ExitRef[];
  }

  const buildSeq = (
    stmts: ParsedStmt[],
    containerId?: string,
    loopHead?: string,
  ): BuildBlockResult => {
    let entryId: string | null = null;
    let pendingExits: ExitRef[] = [];
    const breaks: ExitRef[] = [];

    for (const st of stmts) {
      let curRes: BuildBlockResult;

      if (st.type === 'simple') {
        const n = addNode(
          st.kind,
          st.shape,
          st.label,
          st.startLine,
          st.endLine,
          containerId,
        );
        const isBreak = st.kind === 'jump' && /^break\b/.test(st.label);
        const isRet = st.kind === 'return';
        if (loopHead && st.kind === 'jump' && !isBreak)
          addEdge(
            n.id,
            loopHead,
            'loop_back',
            st.startLine,
            st.endLine,
            'continue',
          );
        curRes = {
          entryId: n.id,
          exits:
            st.kind === 'jump' || isRet
              ? []
              : [{ nodeId: n.id, kind: 'next', line: st.startLine }],
          breaks: isBreak
            ? [
                {
                  nodeId: n.id,
                  kind: 'break',
                  label: 'break',
                  line: st.startLine,
                },
              ]
            : [],
        };
      } else if (st.type === 'if') {
        const condNode = addNode(
          'branch',
          'hexagon',
          `${st.cond}?`,
          st.startLine,
          st.endLine,
          containerId,
        );
        const thenRes = buildSeq(st.thenBody, containerId, loopHead);
        const elseRes = buildSeq(st.elseBody, containerId, loopHead);

        const exits: ExitRef[] = [];
        if (thenRes.entryId) {
          addEdge(
            condNode.id,
            thenRes.entryId,
            'true',
            st.startLine,
            st.startLine,
            st.exception ? '正常' : '是',
          );
          exits.push(...thenRes.exits);
        } else {
          exits.push({
            nodeId: condNode.id,
            kind: 'true',
            label: st.exception ? '正常' : '是',
            line: st.startLine,
          });
        }

        if (elseRes.entryId) {
          addEdge(
            condNode.id,
            elseRes.entryId,
            'false',
            st.elseStartLine ?? st.startLine,
            st.elseStartLine ?? st.startLine,
            st.exception ? '异常' : '否',
          );
          exits.push(...elseRes.exits);
        } else {
          exits.push({
            nodeId: condNode.id,
            kind: 'false',
            label: st.exception ? '异常' : '否',
            line: st.startLine,
          });
        }

        curRes = {
          entryId: condNode.id,
          exits,
          breaks: [...thenRes.breaks, ...elseRes.breaks],
        };
      } else if (st.type === 'loop') {
        const cid = `c${++containerSeq}_${st.startLine}`;
        const collapsed = collapsedSet.has(cid);
        if (collapsed || st.body.length === 0) {
          const summaryNode = addNode(
            'loop',
            'card',
            `▸ ${st.header}`,
            st.startLine,
            st.endLine,
            containerId,
          );
          containers.push({
            id: cid,
            kind: 'loop',
            title: st.header,
            badge: `L${st.startLine}–${st.endLine}`,
            startLine: st.startLine,
            endLine: st.endLine,
            collapsed: true,
            childNodeIds: [summaryNode.id],
            entryNodeId: summaryNode.id,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
          });
          curRes = {
            entryId: summaryNode.id,
            exits: [{ nodeId: summaryNode.id, kind: 'next', line: st.endLine }],
            breaks: [],
          };
        } else {
          const beforeCount = nodes.length;
          // Keep single-action loops compact, with a separate condition for branching bodies.
          const head =
            st.body.length === 1 &&
            st.body[0].type === 'simple' &&
            !['jump', 'return'].includes(st.body[0].kind)
              ? null
              : addNode(
                  'loop',
                  'card',
                  st.header,
                  st.startLine,
                  st.startLine,
                  cid,
                );
          const bodyRes = buildSeq(st.body, cid, head?.id);
          const entry = head?.id ?? bodyRes.entryId;
          if (head && bodyRes.entryId)
            addEdge(
              head.id,
              bodyRes.entryId,
              'true',
              st.startLine,
              st.startLine,
              '进入',
            );
          const childIds = nodes.slice(beforeCount).map((n) => n.id);
          if (entry) {
            const entryN = nodes.find((n) => n.id === entry);
            if (entryN) entryN.isContainerEntry = true;
          }
          containers.push({
            id: cid,
            kind: 'loop',
            title: st.header,
            badge: `L${st.startLine}–${st.endLine}`,
            startLine: st.startLine,
            endLine: st.endLine,
            collapsed: false,
            childNodeIds: childIds,
            entryNodeId: entry,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
          });

          if (head)
            for (const ex of bodyRes.exits) {
              addEdge(
                ex.nodeId,
                head.id,
                'loop_back',
                ex.line,
                st.startLine,
                ex.label ?? '循环',
              );
            }
          curRes = {
            entryId: entry,
            exits: entry
              ? [
                  ...bodyRes.breaks,
                  {
                    nodeId: entry,
                    kind: 'false',
                    label: '结束',
                    line: st.endLine,
                  },
                ]
              : [],
            breaks: [],
          };
        }
      } else {
        // Function / class compound container
        const cid = `c${++containerSeq}_${st.startLine}`;
        const collapsed = collapsedSet.has(cid);
        if (collapsed || st.body.length === 0) {
          const summaryNode = addNode(
            'function',
            'card',
            `▸ ${st.title}`,
            st.startLine,
            st.endLine,
            containerId,
          );
          containers.push({
            id: cid,
            kind: st.kind,
            title: st.title,
            badge: `L${st.startLine}–${st.endLine}`,
            startLine: st.startLine,
            endLine: st.endLine,
            collapsed: true,
            childNodeIds: [summaryNode.id],
            entryNodeId: summaryNode.id,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
          });
        } else {
          const beforeCount = nodes.length;
          const bodyRes = buildSeq(st.body, cid);
          const childIds = nodes.slice(beforeCount).map((n) => n.id);
          if (bodyRes.entryId) {
            const entryN = nodes.find((n) => n.id === bodyRes.entryId);
            if (entryN) entryN.isContainerEntry = true;
          }
          containers.push({
            id: cid,
            kind: st.kind,
            title: st.title,
            badge: `L${st.startLine}–${st.endLine}`,
            startLine: st.startLine,
            endLine: st.endLine,
            collapsed: false,
            childNodeIds: childIds,
            entryNodeId: bodyRes.entryId,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
          });
        }
        // A declaration is independent of the surrounding execution path.
        continue;
      }

      if (curRes.entryId) {
        if (!entryId) entryId = curRes.entryId;
        for (const ex of pendingExits) {
          addEdge(
            ex.nodeId,
            curRes.entryId,
            ex.kind,
            ex.line,
            curRes.entryId ? st.startLine : ex.line,
            ex.label,
          );
        }
        pendingExits = curRes.exits;
      }
      breaks.push(...curRes.breaks);
    }

    return { entryId, exits: pendingExits, breaks };
  };

  buildSeq(parsed);

  // ── Deterministic Sub-Millisecond Layered Layout (`TB` or `LR`) ──────────
  layoutFlowNodesAndContainers(nodes, containers, edges, direction);

  // Compute tight overall world bounds
  let maxX = 320;
  let maxY = 260;
  for (const n of nodes) {
    maxX = Math.max(maxX, n.x + n.width + 64);
    maxY = Math.max(maxY, n.y + n.height + 64);
  }
  for (const c of containers) {
    if (c.collapsed) continue;
    maxX = Math.max(maxX, c.x + c.width + 64);
    maxY = Math.max(maxY, c.y + c.height + 64);
  }

  const structureSig = `${direction}|${nodes.map((n) => `${n.kind}:${n.containerId ?? ''}`).join(',')}|${edges.map((e) => `${e.sourceId}>${e.targetId}:${e.kind}`).join(',')}`;
  const t1 = typeof performance !== 'undefined' ? performance.now() : 0;

  return {
    structureHash: hashString(structureSig),
    direction,
    language: opts.language,
    title: opts.title,
    nodes,
    containers,
    edges,
    bounds: { width: Math.round(maxX), height: Math.round(maxY) },
    parseDurationMs: Math.max(0.1, Math.round((t1 - t0) * 10) / 10),
  };
}

function layoutFlowNodesAndContainers(
  nodes: FlowNode[],
  containers: FlowContainer[],
  edges: FlowEdge[],
  direction: FlowDirection,
): void {
  if (nodes.length === 0) return;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const containerMap = new Map(containers.map((c) => [c.id, c]));

  // Assign topological layer per node (ignoring loop_back back-edges)
  const forwardIn = new Map<string, string[]>();
  const forwardOut = new Map<string, FlowEdge[]>();
  for (const n of nodes) {
    forwardIn.set(n.id, []);
    forwardOut.set(n.id, []);
  }
  for (const e of edges) {
    if (e.kind === 'loop_back') continue;
    forwardIn.get(e.targetId)?.push(e.sourceId);
    forwardOut.get(e.sourceId)?.push(e);
  }

  const rank = new Map<string, number>();
  for (const n of nodes) rank.set(n.id, 0);

  // Relax ranks cleanly in program order (single-pass + convergence guard)
  for (let pass = 0; pass < Math.min(8, nodes.length); pass++) {
    let changed = false;
    for (const n of nodes) {
      const r = rank.get(n.id) ?? 0;
      for (const e of forwardOut.get(n.id) ?? []) {
        const targetRank = rank.get(e.targetId) ?? 0;
        const extra =
          nodeMap.get(e.targetId)?.containerId !== n.containerId ? 1 : 1;
        if (r + extra > targetRank) {
          rank.set(e.targetId, r + extra);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Group nodes by rank preserving natural program order
  const layers = new Map<number, FlowNode[]>();
  let maxRank = 0;
  for (const n of nodes) {
    const r = rank.get(n.id) ?? 0;
    maxRank = Math.max(maxRank, r);
    let bucket = layers.get(r);
    if (!bucket) {
      bucket = [];
      layers.set(r, bucket);
    }
    bucket.push(n);
  }

  const PAD_X = 56;
  const PAD_Y = 48;
  const LAYER_GAP_TB = 52;
  const SIBLING_GAP_TB = 34;
  const LAYER_GAP_LR = 76;
  const SIBLING_GAP_LR = 34;

  // Measure widest layer so top-down spine stays cleanly centered like Reference Images 2 & 3!
  if (direction === 'TB') {
    const layerWidths = new Map<number, number>();
    let globalMaxW = 260;
    for (let r = 0; r <= maxRank; r++) {
      const row = layers.get(r) ?? [];
      const w =
        row.reduce((sum, n) => sum + n.width, 0) +
        Math.max(0, row.length - 1) * SIBLING_GAP_TB;
      layerWidths.set(r, w);
      globalMaxW = Math.max(globalMaxW, w);
    }

    const centerX = PAD_X + globalMaxW / 2 + 24;
    let curY = PAD_Y;
    let prevContainerId: string | undefined;

    for (let r = 0; r <= maxRank; r++) {
      const row = layers.get(r) ?? [];
      if (row.length === 0) continue;
      const curCid = row[0].containerId;
      // Add clean breathing space when entering or leaving a compound container frame
      if (curCid !== prevContainerId) {
        if (curCid && !containerMap.get(curCid)?.collapsed) curY += 46;
        else if (prevContainerId) curY += 26;
      }

      const rowW = layerWidths.get(r) ?? 0;
      let curX = centerX - rowW / 2;
      let maxH = 0;
      for (const n of row) {
        n.x = Math.round(curX);
        n.y = Math.round(curY);
        curX += n.width + SIBLING_GAP_TB;
        maxH = Math.max(maxH, n.height);
      }
      curY += maxH + LAYER_GAP_TB;
      prevContainerId = curCid;
    }
  } else {
    // Horizontal Left-to-Right (`LR`) mode
    const layerHeights = new Map<number, number>();
    let globalMaxH = 180;
    for (let r = 0; r <= maxRank; r++) {
      const col = layers.get(r) ?? [];
      const h =
        col.reduce((sum, n) => sum + n.height, 0) +
        Math.max(0, col.length - 1) * SIBLING_GAP_LR;
      layerHeights.set(r, h);
      globalMaxH = Math.max(globalMaxH, h);
    }

    const centerY = PAD_Y + globalMaxH / 2 + 20;
    let curX = PAD_X;
    let prevContainerId: string | undefined;

    for (let r = 0; r <= maxRank; r++) {
      const col = layers.get(r) ?? [];
      if (col.length === 0) continue;
      const curCid = col[0].containerId;
      if (curCid !== prevContainerId) {
        if (curCid && !containerMap.get(curCid)?.collapsed) curX += 26;
        else if (prevContainerId) curX += 18;
      }

      const colH = layerHeights.get(r) ?? 0;
      let curY = centerY - colH / 2;
      let maxW = 0;
      for (const n of col) {
        n.x = Math.round(curX);
        n.y = Math.round(curY);
        curY += n.height + SIBLING_GAP_LR;
        maxW = Math.max(maxW, n.width);
      }
      curX += maxW + LAYER_GAP_LR;
      prevContainerId = curCid;
    }
  }

  recomputeFlowContainerBounds(containers, nodes);
}

/**
 * Recomputes crisp bounding frames around every open compound container,
 * guaranteeing single-line header clearance with zero wrapping or child overlap.
 */
export function recomputeFlowContainerBounds(
  containers: FlowContainer[],
  nodes: readonly FlowNode[],
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const c of containers) {
    if (c.collapsed) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of c.childNodeIds) {
      const n = byId.get(id);
      if (!n) continue;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    if (!Number.isFinite(minX)) continue;
    const headerMinW = Math.round(
      measureTextUnits(c.title) * 7.8 +
        (c.badge ? measureTextUnits(c.badge) * 6.6 + 18 : 0) +
        58,
    );
    const contentW = maxX - minX + 68;
    const finalW = Math.max(contentW, headerMinW);
    const centerX = (minX + maxX) / 2;
    c.x = Math.round(centerX - finalW / 2);
    c.y = Math.round(minY - 46);
    c.width = Math.round(finalW);
    c.height = Math.round(maxY - minY + 64);
  }
}

// ── Fast Sub-0.1ms Rounded-Elbow Orthogonal Edge Router ─────────────────────

function buildRoundedPolyline(pts: Array<[number, number]>, r = 8): string {
  if (pts.length < 2) return '';
  if (pts.length === 2) {
    return `M ${pts[0][0]} ${pts[0][1]} L ${pts[1][0]} ${pts[1][1]}`;
  }
  const segs: string[] = [`M ${pts[0][0]} ${pts[0][1]}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const dx1 = x1 - x0;
    const dy1 = y1 - y0;
    const dx2 = x2 - x1;
    const dy2 = y2 - y1;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const rad = Math.min(r, len1 / 2, len2 / 2);
    if (rad < 1) {
      segs.push(`L ${x1} ${y1}`);
      continue;
    }
    const ax = x1 - (dx1 / len1) * rad;
    const ay = y1 - (dy1 / len1) * rad;
    const bx = x1 + (dx2 / len2) * rad;
    const by = y1 + (dy2 / len2) * rad;
    segs.push(
      `L ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${x1} ${y1} ${bx.toFixed(1)} ${by.toFixed(1)}`,
    );
  }
  const last = pts[pts.length - 1];
  segs.push(`L ${last[0]} ${last[1]}`);
  return segs.join(' ');
}

/**
 * Computes a single clean orthogonal rounded-corner path between `src` and `dst`.
 * Fast enough (<0.02ms per edge) to run directly on DOM refs at 60fps during single-node drag!
 */
export function routeSingleFlowEdge(
  edge: FlowEdge,
  src: Pick<FlowNode, 'x' | 'y' | 'width' | 'height'>,
  dst: Pick<FlowNode, 'x' | 'y' | 'width' | 'height'>,
  direction: FlowDirection,
): RoutedFlowEdge {
  const sCx = src.x + src.width / 2;
  const sCy = src.y + src.height / 2;
  const dCx = dst.x + dst.width / 2;
  const dCy = dst.y + dst.height / 2;

  if (edge.kind === 'loop_back') {
    // Clean right-side return arc looping back up to the loop entry
    const startX = src.x + src.width;
    const startY = sCy;
    const endX = dst.x + dst.width;
    const endY = dCy;
    const railX = Math.max(startX, endX) + 26;
    const pts: Array<[number, number]> = [
      [startX, startY],
      [railX, startY],
      [railX, endY],
      [endX, endY],
    ];
    return {
      edge,
      pathD: buildRoundedPolyline(pts, 10),
      labelX: railX,
      labelY: (startY + endY) / 2,
      startX,
      startY,
      endX,
      endY,
    };
  }

  if (direction === 'TB') {
    const startX = sCx;
    const startY = src.y + src.height;
    const endX = dCx;
    const endY = dst.y;

    if (Math.abs(startX - endX) < 3 && endY >= startY) {
      return {
        edge,
        pathD: `M ${startX} ${startY} L ${endX} ${endY}`,
        labelX: startX,
        labelY: (startY + endY) / 2,
        startX,
        startY,
        endX,
        endY,
      };
    }

    if (endY >= startY + 8) {
      // Side branch exit if horizontal offset is significant (matches Reference Image 2!)
      if (
        Math.abs(endX - startX) > src.width * 0.45 &&
        (edge.kind === 'false' || edge.kind === 'break')
      ) {
        const sideX = endX > startX ? src.x + src.width : src.x;
        const pts: Array<[number, number]> = [
          [sideX, sCy],
          [endX, sCy],
          [endX, endY],
        ];
        return {
          edge,
          pathD: buildRoundedPolyline(pts, 9),
          labelX: endX,
          labelY: (sCy + endY) / 2,
          startX: sideX,
          startY: sCy,
          endX,
          endY,
        };
      }
      const midY = Math.round((startY + endY) / 2);
      const pts: Array<[number, number]> = [
        [startX, startY],
        [startX, midY],
        [endX, midY],
        [endX, endY],
      ];
      return {
        edge,
        pathD: buildRoundedPolyline(pts, 8),
        labelX: Math.abs(endX - startX) > 36 ? (startX + endX) / 2 : endX,
        labelY: midY,
        startX,
        startY,
        endX,
        endY,
      };
    }

    // Back/upward general edge when user dragged target above source
    const railX = Math.max(src.x + src.width, dst.x + dst.width) + 28;
    const pts: Array<[number, number]> = [
      [src.x + src.width, sCy],
      [railX, sCy],
      [railX, dCy],
      [dst.x + dst.width, dCy],
    ];
    return {
      edge,
      pathD: buildRoundedPolyline(pts, 9),
      labelX: railX,
      labelY: (sCy + dCy) / 2,
      startX: src.x + src.width,
      startY: sCy,
      endX: dst.x + dst.width,
      endY: dCy,
    };
  }

  // Horizontal LR mode
  const startX = src.x + src.width;
  const startY = sCy;
  const endX = dst.x;
  const endY = dCy;
  if (Math.abs(startY - endY) < 3 && endX >= startX) {
    return {
      edge,
      pathD: `M ${startX} ${startY} L ${endX} ${endY}`,
      labelX: (startX + endX) / 2,
      labelY: startY,
      startX,
      startY,
      endX,
      endY,
    };
  }
  const midX = Math.round((startX + endX) / 2);
  const pts: Array<[number, number]> = [
    [startX, startY],
    [midX, startY],
    [midX, endY],
    [endX, endY],
  ];
  return {
    edge,
    pathD: buildRoundedPolyline(pts, 8),
    labelX: midX,
    labelY: (startY + endY) / 2,
    startX,
    startY,
    endX,
    endY,
  };
}

export function routeAllFlowEdges(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  direction: FlowDirection,
): RoutedFlowEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: RoutedFlowEdge[] = [];
  for (const e of edges) {
    const src = byId.get(e.sourceId);
    const dst = byId.get(e.targetId);
    if (!src || !dst) continue;
    out.push(routeSingleFlowEdge(e, src, dst, direction));
  }
  return out;
}

/**
 * Computes upstream & downstream connected nodes and edges from a focused node
 * so hovering/clicking illuminates the entire active path (Reference Image 3!).
 */
export function computeFlowLineage(
  focusNodeId: string,
  edges: readonly FlowEdge[],
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([focusNodeId]);
  const edgeIds = new Set<string>();

  // Walk upstream
  const upQueue = [focusNodeId];
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    for (const e of edges) {
      if (e.targetId === cur && !edgeIds.has(e.id)) {
        edgeIds.add(e.id);
        if (!nodeIds.has(e.sourceId)) {
          nodeIds.add(e.sourceId);
          upQueue.push(e.sourceId);
        }
      }
    }
  }

  // Walk downstream
  const downQueue = [focusNodeId];
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    for (const e of edges) {
      if (e.sourceId === cur && !edgeIds.has(e.id)) {
        edgeIds.add(e.id);
        if (!nodeIds.has(e.targetId)) {
          nodeIds.add(e.targetId);
          downQueue.push(e.targetId);
        }
      }
    }
  }

  return { nodeIds, edgeIds };
}

/**
 * Finds the tightest (innermost) flow node covering the editor's active cursor line.
 */
export function findFlowNodeAtLine(
  nodes: readonly FlowNode[],
  line: number | null,
): FlowNode | null {
  if (line === null || line < 1) return null;
  let best: FlowNode | null = null;
  for (const n of nodes) {
    if (line >= n.startLine && line <= n.endLine) {
      const span = n.endLine - n.startLine;
      const bestSpan = best ? best.endLine - best.startLine : Infinity;
      if (span <= bestSpan) best = n;
    }
  }
  return best;
}

/**
 * Sorts flow nodes in deterministic visual & execution traversal order
 * for keyboard stepping (`Enter`, `ArrowDown`, `ArrowUp`).
 */
export function sortFlowNodesForTraversal(
  nodes: readonly FlowNode[],
  direction: FlowDirection,
): FlowNode[] {
  return [...nodes].sort((a, b) => {
    if (direction === 'TB') {
      const yBand = Math.round(a.y / 14) - Math.round(b.y / 14);
      if (yBand !== 0) return yBand;
      if (a.x !== b.x) return a.x - b.x;
    } else {
      const xBand = Math.round(a.x / 14) - Math.round(b.x / 14);
      if (xBand !== 0) return xBand;
      if (a.y !== b.y) return a.y - b.y;
    }
    return a.startLine - b.startLine || a.endLine - b.endLine;
  });
}

/**
 * Resolves the next (`delta = 1`) or previous (`delta = -1`) annotated flow block
 * when the user presses `Enter`, `Shift+Enter`, `ArrowDown`, or `ArrowUp`.
 */
export function resolveNextFlowNode(opts: {
  orderedNodes: readonly FlowNode[];
  containers: readonly FlowContainer[];
  edges: readonly FlowEdge[];
  selectedNodeId: string | null;
  selectedContainerId: string | null;
  selectedEdgeId: string | null;
  cursorNodeId: string | null;
  delta: 1 | -1;
}): FlowNode | null {
  const { orderedNodes, containers, edges, delta } = opts;
  const len = orderedNodes.length;
  if (len === 0) return null;

  const indexById = new Map<string, number>();
  orderedNodes.forEach((n, idx) => indexById.set(n.id, idx));

  if (opts.selectedNodeId) {
    const idx = indexById.get(opts.selectedNodeId);
    if (idx !== undefined) {
      return orderedNodes[(idx + delta + len) % len];
    }
  }

  if (opts.selectedEdgeId) {
    const edge = edges.find((e) => e.id === opts.selectedEdgeId);
    if (edge) {
      const targetId = delta === 1 ? edge.targetId : edge.sourceId;
      const idx = indexById.get(targetId);
      if (idx !== undefined) return orderedNodes[idx];
    }
  }

  if (opts.selectedContainerId) {
    const container = containers.find((c) => c.id === opts.selectedContainerId);
    if (container) {
      if (delta === 1) {
        if (container.entryNodeId) {
          const entryIdx = indexById.get(container.entryNodeId);
          if (entryIdx !== undefined) return orderedNodes[entryIdx];
        }
        const firstAfter = orderedNodes.find(
          (n) => n.startLine >= container.startLine,
        );
        if (firstAfter) return firstAfter;
      } else {
        const childIndices = container.childNodeIds
          .map((id) => indexById.get(id))
          .filter((i): i is number => i !== undefined);
        const anchorIdx =
          childIndices.length > 0
            ? Math.min(...childIndices)
            : orderedNodes.findIndex((n) => n.startLine >= container.startLine);
        if (anchorIdx >= 0) {
          return orderedNodes[(anchorIdx - 1 + len) % len];
        }
      }
    }
  }

  if (opts.cursorNodeId) {
    const cursorIdx = indexById.get(opts.cursorNodeId);
    if (cursorIdx !== undefined) {
      return orderedNodes[(cursorIdx + delta + len) % len];
    }
  }

  return delta === 1 ? orderedNodes[0] : orderedNodes[len - 1];
}
