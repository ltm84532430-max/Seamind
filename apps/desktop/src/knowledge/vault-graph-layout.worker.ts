export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  radius: number;
  pinned?: boolean;
}

export interface GraphForceConfig {
  /** Center gravity strength (0..1, Obsidian default ~0.32) */
  centerForce: number;
  /** Global node repulsion strength (1..20, Obsidian default ~10) */
  repelForce: number;
  /** Spring stiffness along edges (0.05..1, Obsidian default ~0.45) */
  linkForce: number;
  /** Rest length of edges in world px (40..320, Obsidian default ~140) */
  linkDistance: number;
}

export const DEFAULT_GRAPH_FORCES: GraphForceConfig = {
  centerForce: 0.32,
  repelForce: 10,
  linkForce: 0.45,
  linkDistance: 140,
};

export type LayoutRequest =
  | {
      type: 'graph';
      generation: number;
      nodes: LayoutNode[];
      links: [number, number, number][];
      forces?: GraphForceConfig;
      reheat: boolean;
    }
  | { type: 'forces'; forces: GraphForceConfig }
  | { type: 'pause'; paused: boolean }
  | { type: 'pin'; id: string; x: number; y: number; pinned: boolean }
  | { type: 'release'; id: string };

export interface LayoutFrame {
  generation: number;
  positions: Float32Array;
  settled: boolean;
}

type Body = LayoutNode & { vx: number; vy: number };

interface QuadNode {
  x0: number;
  y0: number;
  size: number;
  mass: number;
  cx: number;
  cy: number;
  bodyIndex: number; // -1 if internal or empty
  children?: [QuadNode, QuadNode, QuadNode, QuadNode];
}

let bodies: Body[] = [];
let links: [number, number, number][] = [];
let forces: GraphForceConfig = { ...DEFAULT_GRAPH_FORCES };
let generation = 0;
let paused = false;
let alpha = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function createQuad(x0: number, y0: number, size: number): QuadNode {
  return { x0, y0, size, mass: 0, cx: 0, cy: 0, bodyIndex: -1 };
}

function quadSubdivide(node: QuadNode) {
  const half = node.size / 2;
  node.children = [
    createQuad(node.x0, node.y0, half),
    createQuad(node.x0 + half, node.y0, half),
    createQuad(node.x0, node.y0 + half, half),
    createQuad(node.x0 + half, node.y0 + half, half),
  ];
}

function quadChildIndex(node: QuadNode, x: number, y: number): number {
  const half = node.size / 2;
  const right = x >= node.x0 + half ? 1 : 0;
  const bottom = y >= node.y0 + half ? 2 : 0;
  return right + bottom;
}

function quadInsert(node: QuadNode, index: number, depth = 0) {
  const body = bodies[index];
  const bx = body.x;
  const by = body.y;

  if (node.mass === 0) {
    node.mass = 1;
    node.cx = bx;
    node.cy = by;
    node.bodyIndex = index;
    return;
  }

  // Update center of mass
  const total = node.mass + 1;
  node.cx = (node.cx * node.mass + bx) / total;
  node.cy = (node.cy * node.mass + by) / total;
  node.mass = total;

  if (depth >= 24) return;

  if (!node.children) {
    const prevIdx = node.bodyIndex;
    node.bodyIndex = -1;
    quadSubdivide(node);
    if (prevIdx >= 0) {
      const prev = bodies[prevIdx];
      quadInsert(
        node.children![quadChildIndex(node, prev.x, prev.y)],
        prevIdx,
        depth + 1,
      );
    }
  }
  quadInsert(node.children![quadChildIndex(node, bx, by)], index, depth + 1);
}

function buildQuadtree(): QuadNode | null {
  if (bodies.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of bodies) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x > maxX) maxX = b.x;
    if (b.y > maxY) maxY = b.y;
  }
  const span = Math.max(200, maxX - minX, maxY - minY) + 40;
  const root = createQuad(minX - 20, minY - 20, span);
  for (let i = 0; i < bodies.length; i += 1) {
    quadInsert(root, i);
  }
  return root;
}

function accumulateRepulsion(
  node: QuadNode,
  bodyIdx: number,
  chargeStrength: number,
) {
  if (node.mass === 0) return;
  if (!node.children && node.bodyIndex === bodyIdx) return;

  const body = bodies[bodyIdx];
  const dx = body.x - node.cx;
  const dy = body.y - node.cy;
  const distSq = dx * dx + dy * dy + 25;
  const dist = Math.sqrt(distSq);

  if (!node.children || node.size / dist < 0.78) {
    const f = (chargeStrength * node.mass * alpha) / distSq;
    const ux = dx === 0 && dy === 0 ? ((bodyIdx % 7) - 3) * 0.1 : dx / dist;
    const uy = dx === 0 && dy === 0 ? ((bodyIdx % 5) - 2) * 0.1 : dy / dist;
    body.vx += ux * f;
    body.vy += uy * f;
    return;
  }

  for (const child of node.children) {
    if (child.mass > 0) accumulateRepulsion(child, bodyIdx, chargeStrength);
  }
}

function sendFrame(settled: boolean) {
  const positions = new Float32Array(bodies.length * 2);
  for (const [index, body] of bodies.entries()) {
    positions[index * 2] = body.x;
    positions[index * 2 + 1] = body.y;
  }
  self.postMessage({ generation, positions, settled } satisfies LayoutFrame, {
    transfer: [positions.buffer],
  });
}

function applyForces() {
  const n = bodies.length;
  if (n === 0) return;

  // 1. Global Barnes-Hut repulsion (Obsidian airy constellation spacing)
  const tree = buildQuadtree();
  const chargeStrength = forces.repelForce * 95;
  if (tree) {
    for (let i = 0; i < n; i += 1) {
      if (bodies[i].pinned) continue;
      accumulateRepulsion(tree, i, chargeStrength);
    }
  }

  // 2. Local collision separation so node circles never overlap
  const cellSize = 64;
  const cells = new Map<string, number[]>();
  for (let i = 0; i < n; i += 1) {
    const b = bodies[i];
    const key = `${Math.floor(b.x / cellSize)},${Math.floor(b.y / cellSize)}`;
    const bucket = cells.get(key);
    if (bucket) bucket.push(i);
    else cells.set(key, [i]);
  }
  for (let i = 0; i < n; i += 1) {
    const body = bodies[i];
    const cx = Math.floor(body.x / cellSize);
    const cy = Math.floor(body.y / cellSize);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = cells.get(`${gx},${gy}`);
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const other = bodies[j];
          const dx = body.x - other.x || 0.01;
          const dy = body.y - other.y || 0.01;
          const dist = Math.hypot(dx, dy);
          const minSep = body.radius + other.radius + 16;
          if (dist < minSep) {
            const push = (minSep - dist) * 0.28;
            const fx = (push * dx) / dist;
            const fy = (push * dy) / dist;
            if (!body.pinned) {
              body.vx += fx;
              body.vy += fy;
            }
            if (!other.pinned) {
              other.vx -= fx;
              other.vy -= fy;
            }
          }
        }
      }
    }
  }

  // 3. Spring link attraction along edges
  const restLen = Math.max(36, forces.linkDistance);
  const stiffnessBase = Math.max(0.01, forces.linkForce * 0.09);
  for (const [source, target, weight] of links) {
    const a = bodies[source];
    const b = bodies[target];
    if (!a || !b || a === b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const strength =
      Math.min(
        0.14,
        stiffnessBase * (1 + Math.log2(Math.max(1, weight)) * 0.18),
      ) * alpha;
    const force = (dist - restLen) * strength;
    const fx = (force * dx) / dist;
    const fy = (force * dy) / dist;
    if (!a.pinned) {
      a.vx += fx;
      a.vy += fy;
    }
    if (!b.pinned) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  // 4. Center gravity & damped integration
  const gravity = alpha * Math.max(0.0005, forces.centerForce * 0.014);
  for (const body of bodies) {
    if (body.pinned) continue;
    body.vx = (body.vx - body.x * gravity) * 0.72;
    body.vy = (body.vy - body.y * gravity) * 0.72;
    const speed = Math.hypot(body.vx, body.vy);
    const maxStep = 26;
    if (speed > maxStep) {
      body.vx = (body.vx / speed) * maxStep;
      body.vy = (body.vy / speed) * maxStep;
    }
    body.x += body.vx;
    body.y += body.vy;
  }
}

function schedule() {
  if (timer !== undefined || paused || alpha <= 0.008) return;
  timer = setTimeout(
    () => {
      timer = undefined;
      if (paused) return;
      applyForces();
      alpha *= 0.962;
      sendFrame(alpha <= 0.008);
      schedule();
    },
    bodies.length > 600 ? 28 : 16,
  );
}

self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const message = event.data;
  if (message.type === 'graph') {
    generation = message.generation;
    if (message.forces) forces = { ...message.forces };
    bodies = message.nodes.map((node) => ({ ...node, vx: 0, vy: 0 }));
    links = message.links;
    alpha = bodies.length > 1 && message.reheat ? 1 : 0;
    sendFrame(alpha === 0);
  } else if (message.type === 'forces') {
    forces = { ...message.forces };
    if (bodies.length > 1) alpha = Math.max(alpha, 0.55);
  } else if (message.type === 'pause') {
    paused = message.paused;
  } else if (message.type === 'release') {
    const body = bodies.find((entry) => entry.id === message.id);
    if (body) {
      body.pinned = false;
      body.vx = 0;
      body.vy = 0;
    }
    alpha = Math.max(alpha, 0.32);
  } else {
    const body = bodies.find((entry) => entry.id === message.id);
    if (body) {
      Object.assign(body, {
        x: message.x,
        y: message.y,
        pinned: message.pinned,
        vx: 0,
        vy: 0,
      });
    }
    alpha = Math.max(alpha, 0.55);
  }
  schedule();
};
