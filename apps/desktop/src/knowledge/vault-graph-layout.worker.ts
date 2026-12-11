export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  radius: number;
  pinned?: boolean;
}

export type LayoutRequest =
  | {
      type: 'graph';
      generation: number;
      nodes: LayoutNode[];
      links: [number, number, number][];
      reheat: boolean;
    }
  | { type: 'pause'; paused: boolean }
  | { type: 'pin'; id: string; x: number; y: number; pinned: boolean };

export interface LayoutFrame {
  generation: number;
  positions: Float32Array;
  settled: boolean;
}

const cellSize = 100;
let bodies: Array<LayoutNode & { vx: number; vy: number }> = [];
let links: [number, number, number][] = [];
let generation = 0;
let paused = false;
let alpha = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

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
  const cells = new Map<string, number[]>();
  for (const [index, body] of bodies.entries()) {
    const cell = `${Math.floor(body.x / cellSize)},${Math.floor(body.y / cellSize)}`;
    const members = cells.get(cell) ?? [];
    members.push(index);
    cells.set(cell, members);
  }
  for (const [index, body] of bodies.entries()) {
    const cx = Math.floor(body.x / cellSize);
    const cy = Math.floor(body.y / cellSize);
    for (let x = cx - 1; x <= cx + 1; x += 1) {
      for (let y = cy - 1; y <= cy + 1; y += 1) {
        for (const otherIndex of cells.get(`${x},${y}`) ?? []) {
          if (otherIndex <= index) continue;
          const other = bodies[otherIndex];
          const dx = body.x - other.x || 0.01;
          const dy = body.y - other.y || 0.01;
          const distance = Math.hypot(dx, dy);
          if (distance >= cellSize) continue;
          const overlap = Math.max(
            0,
            body.radius + other.radius + 11 - distance,
          );
          const force =
            (alpha * 240) / Math.max(16, distance * distance) + overlap * 0.25;
          const fx = (force * dx) / distance;
          const fy = (force * dy) / distance;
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
  for (const [source, target, weight] of links) {
    const a = bodies[source];
    const b = bodies[target];
    if (!a || !b || a === b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const force =
      (distance - 115) *
      Math.min(0.055, 0.02 + Math.log2(weight) * 0.006) *
      alpha;
    const fx = (force * dx) / distance;
    const fy = (force * dy) / distance;
    if (!a.pinned) {
      a.vx += fx;
      a.vy += fy;
    }
    if (!b.pinned) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }
  for (const body of bodies) {
    if (body.pinned) continue;
    const gravity = alpha * 0.002;
    body.vx = (body.vx - body.x * gravity) * 0.74;
    body.vy = (body.vy - body.y * gravity) * 0.74;
    const speed = Math.max(1, Math.hypot(body.vx, body.vy) / 24);
    body.x += body.vx / speed;
    body.y += body.vy / speed;
  }
}

function schedule() {
  if (timer !== undefined || paused || alpha <= 0.012) return;
  timer = setTimeout(
    () => {
      timer = undefined;
      if (paused) return;
      applyForces();
      alpha *= 0.955;
      sendFrame(alpha <= 0.012);
      schedule();
    },
    bodies.length > 500 ? 30 : 16,
  );
}

self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const message = event.data;
  if (message.type === 'graph') {
    generation = message.generation;
    bodies = message.nodes.map((node) => ({ ...node, vx: 0, vy: 0 }));
    links = message.links;
    alpha = bodies.length > 1 && message.reheat ? 1 : 0;
    sendFrame(alpha === 0);
  } else if (message.type === 'pause') {
    paused = message.paused;
  } else {
    const body = bodies.find((entry) => entry.id === message.id);
    if (body)
      Object.assign(body, {
        x: message.x,
        y: message.y,
        pinned: message.pinned,
        vx: 0,
        vy: 0,
      });
    alpha = Math.max(alpha, 0.5);
  }
  schedule();
};
