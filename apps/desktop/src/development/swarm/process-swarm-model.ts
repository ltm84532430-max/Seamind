import type {
  ProcessSwarmSnapshot,
  SwarmChannelEdge,
  SwarmProcessNode,
} from './process-swarm-api';

export type SwarmScopeMode = 'all' | 'gpu' | 'project' | 'seamind';
export type SwarmVisualMode = 'tree' | 'channels' | 'traffic' | 'all';

/**
 * Editorial matte palette inspired by Daemon Swarm (clear figure-ground contrast
 * on both light paper and deep dark slate canvases).
 */
export const SWARM_FAMILY_COLORS = [
  '#3e6fb0', // editorial cobalt
  '#cf5b43', // terracotta
  '#d49d35', // warm ochre
  '#8c539c', // muted plum
  '#2f8572', // deep sage teal
  '#5a6bc0', // slate indigo
  '#c75478', // dusty rose
  '#6a8c44', // moss green
] as const;

export interface SwarmSimNode {
  pid: number;
  ppid: number;
  name: string;
  familyKey: string;
  familyRoot: number;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  cpuSweep: number; // 0..1 outer ring ratio
  activityScore: number;
  pinned?: boolean;
  data: SwarmProcessNode;
}

export interface SwarmTreeEdge {
  parentPid: number;
  childPid: number;
  color: string;
}

export interface SwarmSiblingEdge {
  aPid: number;
  bPid: number;
  color: string;
}

export interface SwarmFamilyAnchor {
  key: string;
  label: string;
  totalCount: number;
  visibleCount: number;
  color: string;
  /** Normalized horizontal slot [0.08 .. 0.92] across canvas width */
  slotRatio: number;
  /** Proportional bar width in px */
  barWidth: number;
  memberPids: number[];
}

export interface SwarmHistorySample {
  memoryMb: number;
  cpuPercent: number;
  ioKbps: number;
}

export interface SwarmPlacedLabel {
  pid: number;
  text: string;
  subText?: string;
  inside: boolean;
  x: number;
  y: number;
  fontSize: number;
}

/**
 * High-contrast area-proportional sizing inspired by Daemon Swarm:
 * tiny 2-15MB daemons render as crisp 3.5-7px dots while 250-900MB apps stand out as 22-38px anchors.
 */
export function computeNodeRadius(memoryBytes: number): number {
  const mb = Math.max(0.5, memoryBytes / (1024 * 1024));
  const r = 2.6 + Math.sqrt(mb) * 1.18;
  return Math.max(3.5, Math.min(38, Math.round(r * 10) / 10));
}

/**
 * Outer detached CPU hairline ring sweep relative to logical core capacity (0..1).
 */
export function computeCpuSweep(
  cpuPercent: number,
  logicalCores: number,
): number {
  const maxPct = Math.max(1, logicalCores) * 100;
  return Math.max(0, Math.min(1, cpuPercent / maxPct));
}

function cleanBaseName(name: string): string {
  return name.replace(/\.exe$/i, '').trim() || name;
}

function hashFamilySeed(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Groups parent/child/sibling processes AND same-app multi-process pools
 * (e.g. svchost, chrome, msedgewebview2, Code) into deterministic color families.
 */
export function assignProcessFamilies(
  processes: readonly SwarmProcessNode[],
): Map<
  number,
  { familyRoot: number; familyKey: string; familyLabel: string; color: string }
> {
  const byPid = new Map<number, SwarmProcessNode>();
  for (const p of processes) byPid.set(p.pid, p);

  const rootCache = new Map<number, number>();
  const findRoot = (pid: number): number => {
    const cached = rootCache.get(pid);
    if (cached !== undefined) return cached;

    const visited = new Set<number>();
    let cur = pid;
    while (true) {
      visited.add(cur);
      const node = byPid.get(cur);
      if (!node || node.ppid === cur || !byPid.has(node.ppid)) break;
      if (visited.has(node.ppid)) break;
      const parentName = byPid.get(node.ppid)?.name.toLowerCase() ?? '';
      if (
        parentName === 'explorer.exe' ||
        parentName === 'services.exe' ||
        parentName === 'wininit.exe' ||
        parentName === 'systemd' ||
        parentName === 'launchd'
      ) {
        break;
      }
      cur = node.ppid;
    }

    for (const v of visited) rootCache.set(v, cur);
    return cur;
  };

  const result = new Map<
    number,
    {
      familyRoot: number;
      familyKey: string;
      familyLabel: string;
      color: string;
    }
  >();
  for (const p of processes) {
    const familyRoot = findRoot(p.pid);
    const rootNode = byPid.get(familyRoot) ?? p;
    const base = cleanBaseName(rootNode.name);
    const familyKey = base.toLowerCase();
    const colorIdx = hashFamilySeed(familyKey) % SWARM_FAMILY_COLORS.length;
    result.set(p.pid, {
      familyRoot,
      familyKey,
      familyLabel: base,
      color: SWARM_FAMILY_COLORS[colorIdx],
    });
  }
  return result;
}

/**
 * Computes the signature Daemon Swarm top family header bars (top 4-5 largest families)
 * with proportional bar widths and horizontal anchor slots across the canvas.
 */
export function computeTopFamilyAnchors(
  allProcesses: readonly SwarmProcessNode[],
  visibleProcesses: readonly SwarmProcessNode[],
  maxFamilies = 4,
): SwarmFamilyAnchor[] {
  const allFamilies = assignProcessFamilies(allProcesses);
  const visSet = new Set(visibleProcesses.map((p) => p.pid));

  const groups = new Map<
    string,
    {
      label: string;
      color: string;
      totalCount: number;
      memberPids: number[];
    }
  >();

  for (const p of allProcesses) {
    const fam = allFamilies.get(p.pid);
    if (!fam) continue;
    let g = groups.get(fam.familyKey);
    if (!g) {
      g = {
        label: fam.familyLabel,
        color: fam.color,
        totalCount: 0,
        memberPids: [],
      };
      groups.set(fam.familyKey, g);
    }
    g.totalCount += 1;
    if (visSet.has(p.pid)) {
      g.memberPids.push(p.pid);
    }
  }

  const ranked = Array.from(groups.entries())
    .filter(([, g]) => g.memberPids.length >= 2)
    .sort(
      (a, b) =>
        b[1].totalCount - a[1].totalCount ||
        b[1].memberPids.length - a[1].memberPids.length,
    )
    .slice(0, maxFamilies);

  if (ranked.length === 0) return [];
  const maxTotal = Math.max(1, ...ranked.map(([, g]) => g.totalCount));

  return ranked.map(([key, g], idx) => {
    const slotRatio =
      ranked.length === 1 ? 0.5 : 0.16 + (idx / (ranked.length - 1)) * 0.68;
    const barWidth = Math.round(18 + (g.totalCount / maxTotal) * 58);
    return {
      key,
      label: g.label,
      totalCount: g.totalCount,
      visibleCount: g.memberPids.length,
      color: g.color,
      slotRatio,
      barWidth,
      memberPids: g.memberPids,
    };
  });
}

/**
 * Filters snapshot processes by scope (`all` | `project` | `seamind`), search text,
 * and builds parent-child tree edges + lightweight sibling web edges + top family anchors.
 */
export function filterSwarmScope(
  snapshot: ProcessSwarmSnapshot,
  opts: {
    scope: SwarmScopeMode;
    query?: string;
    includeSystemNoise?: boolean;
    maxNodes?: number;
    gpuPids?: ReadonlySet<number>;
  },
): {
  processes: SwarmProcessNode[];
  channels: SwarmChannelEdge[];
  treeEdges: SwarmTreeEdge[];
  siblingEdges: SwarmSiblingEdge[];
  familyAnchors: SwarmFamilyAnchor[];
} {
  const maxNodes = opts.maxNodes ?? 260;
  const q = (opts.query ?? '').trim().toLowerCase();
  const byPid = new Map<number, SwarmProcessNode>();
  for (const p of snapshot.processes) byPid.set(p.pid, p);

  const peerMap = new Map<number, Set<number>>();
  for (const ch of snapshot.channels) {
    if (!peerMap.has(ch.sourcePid)) peerMap.set(ch.sourcePid, new Set());
    if (!peerMap.has(ch.targetPid)) peerMap.set(ch.targetPid, new Set());
    peerMap.get(ch.sourcePid)!.add(ch.targetPid);
    peerMap.get(ch.targetPid)!.add(ch.sourcePid);
  }

  let selectedPids = new Set<number>();

  if (opts.scope === 'gpu') {
    for (const p of snapshot.processes) {
      if (opts.gpuPids?.has(p.pid)) {
        selectedPids.add(p.pid);
        if (byPid.has(p.ppid)) selectedPids.add(p.ppid);
        for (const peer of peerMap.get(p.pid) ?? []) selectedPids.add(peer);
      }
    }
  } else if (opts.scope === 'seamind') {
    for (const p of snapshot.processes) {
      if (p.isSeamindTree) {
        selectedPids.add(p.pid);
        for (const peer of peerMap.get(p.pid) ?? []) selectedPids.add(peer);
      }
    }
  } else if (opts.scope === 'project') {
    for (const p of snapshot.processes) {
      if (p.isProjectMatch || p.isSeamindTree) {
        selectedPids.add(p.pid);
        if (byPid.has(p.ppid)) selectedPids.add(p.ppid);
        for (const peer of peerMap.get(p.pid) ?? []) selectedPids.add(peer);
      }
    }
  } else {
    for (const p of snapshot.processes) {
      if (!opts.includeSystemNoise) {
        const lower = p.name.toLowerCase();
        const isIdleNoise =
          (lower === 'svchost.exe' ||
            lower === 'conhost.exe' ||
            lower === 'runtimebroker.exe' ||
            lower === 'dllhost.exe') &&
          p.cpuPercent < 0.5 &&
          p.localPeerCount === 0 &&
          p.remoteCount === 0 &&
          p.listenPorts.length === 0 &&
          p.memoryBytes < 28 * 1024 * 1024;
        if (isIdleNoise) continue;
      }
      selectedPids.add(p.pid);
    }
  }

  if (q) {
    const matched = new Set<number>();
    for (const pid of selectedPids) {
      const p = byPid.get(pid);
      if (!p) continue;
      const portMatch = p.listenPorts.some((pt) => String(pt).includes(q));
      if (
        p.name.toLowerCase().includes(q) ||
        String(p.pid).includes(q) ||
        (p.exePath?.toLowerCase().includes(q) ?? false) ||
        portMatch
      ) {
        matched.add(pid);
      }
    }
    selectedPids = matched;
  }

  const scoreProcess = (p: SwarmProcessNode): number => {
    let score = p.memoryBytes / (1024 * 1024);
    score += p.cpuPercent * 14;
    score += (p.ioReadBps + p.ioWriteBps) / 4096;
    score += p.localPeerCount * 90;
    score += p.remoteCount * 24;
    score += p.listenPorts.length * 42;
    if (p.isForeground) score += 600;
    if (opts.gpuPids?.has(p.pid)) score += 450;
    if (p.isSeamindTree) score += 160;
    if (p.isProjectMatch) score += 90;
    return score;
  };

  let processes = Array.from(selectedPids)
    .map((pid) => byPid.get(pid))
    .filter((p): p is SwarmProcessNode => Boolean(p));

  if (processes.length > maxNodes) {
    processes.sort((a, b) => scoreProcess(b) - scoreProcess(a));
    processes = processes.slice(0, maxNodes);
  }

  const kept = new Set(processes.map((p) => p.pid));
  const channels = snapshot.channels.filter(
    (c) => kept.has(c.sourcePid) && kept.has(c.targetPid),
  );

  const families = assignProcessFamilies(processes);
  const treeEdges: SwarmTreeEdge[] = [];
  const siblingsByParent = new Map<number, SwarmProcessNode[]>();

  for (const p of processes) {
    if (p.ppid !== p.pid && kept.has(p.ppid)) {
      treeEdges.push({
        parentPid: p.ppid,
        childPid: p.pid,
        color: families.get(p.pid)?.color ?? SWARM_FAMILY_COLORS[0],
      });
    }
    if (p.ppid > 4 && kept.has(p.ppid)) {
      const parentName = byPid.get(p.ppid)?.name.toLowerCase() ?? '';
      const isGenericShellParent =
        parentName === 'explorer.exe' ||
        parentName === 'services.exe' ||
        parentName === 'wininit.exe' ||
        parentName === 'systemd' ||
        parentName === 'launchd';
      if (!isGenericShellParent) {
        let arr = siblingsByParent.get(p.ppid);
        if (!arr) {
          arr = [];
          siblingsByParent.set(p.ppid, arr);
        }
        arr.push(p);
      }
    }
  }

  // Lightweight bounded sibling mesh (chains each sibling to 1-2 nearest siblings)
  const siblingEdges: SwarmSiblingEdge[] = [];
  for (const kids of siblingsByParent.values()) {
    if (kids.length < 2) continue;
    const capped = kids.slice(0, 28);
    for (let i = 0; i < capped.length - 1; i += 1) {
      const a = capped[i];
      const b = capped[i + 1];
      siblingEdges.push({
        aPid: a.pid,
        bPid: b.pid,
        color: families.get(a.pid)?.color ?? SWARM_FAMILY_COLORS[0],
      });
      if (i + 2 < capped.length && i % 2 === 0) {
        siblingEdges.push({
          aPid: a.pid,
          bPid: capped[i + 2].pid,
          color: families.get(a.pid)?.color ?? SWARM_FAMILY_COLORS[0],
        });
      }
    }
  }

  const scopeBaseProcs =
    opts.scope === 'all' && !q ? snapshot.processes : processes;
  const familyAnchors = computeTopFamilyAnchors(scopeBaseProcs, processes, 4);

  return { processes, channels, treeEdges, siblingEdges, familyAnchors };
}

/**
 * Synchronizes persistent physics nodes with incoming snapshot, spawning new nodes
 * across a wide horizontal elliptical field aligned to their top family column.
 */
export function syncSwarmSimNodes(
  prevNodes: ReadonlyMap<number, SwarmSimNode>,
  processes: readonly SwarmProcessNode[],
  logicalCores: number,
  width: number,
  height: number,
  familyAnchors: readonly SwarmFamilyAnchor[] = [],
): Map<number, SwarmSimNode> {
  const families = assignProcessFamilies(processes);
  const anchorByKey = new Map<string, SwarmFamilyAnchor>();
  for (const a of familyAnchors) anchorByKey.set(a.key, a);

  const next = new Map<number, SwarmSimNode>();
  const cx = width * 0.5;
  const cy = height * 0.54;
  const spanX = Math.max(220, width * 0.42);
  const spanY = Math.max(120, height * 0.34);

  processes.forEach((p, idx) => {
    const fam = families.get(p.pid) ?? {
      familyRoot: p.pid,
      familyKey: cleanBaseName(p.name).toLowerCase(),
      familyLabel: cleanBaseName(p.name),
      color: SWARM_FAMILY_COLORS[0],
    };
    const radius = computeNodeRadius(p.memoryBytes);
    const cpuSweep = computeCpuSweep(p.cpuPercent, logicalCores);
    const activityScore =
      p.cpuPercent + (p.ioReadBps + p.ioWriteBps) / (128 * 1024);

    const existing = prevNodes.get(p.pid);
    if (
      existing &&
      Number.isFinite(existing.x) &&
      Number.isFinite(existing.y) &&
      Number.isFinite(existing.vx) &&
      Number.isFinite(existing.vy)
    ) {
      next.set(p.pid, {
        ...existing,
        ppid: p.ppid,
        name: p.name,
        familyKey: fam.familyKey,
        familyRoot: fam.familyRoot,
        color: fam.color,
        radius,
        cpuSweep,
        activityScore,
        data: p,
      });
      return;
    }

    const rawParent = prevNodes.get(p.ppid) ?? next.get(p.ppid);
    const parent =
      rawParent && Number.isFinite(rawParent.x) && Number.isFinite(rawParent.y)
        ? rawParent
        : undefined;
    const anchor = anchorByKey.get(fam.familyKey);
    const angle = (p.pid * 2.399963 + idx * 0.618) % (Math.PI * 2);

    let x: number;
    let y: number;
    if (parent) {
      const dist = parent.radius + radius + 26;
      x = parent.x + Math.cos(angle) * dist * 1.35;
      y = parent.y + Math.sin(angle) * dist * 0.85;
    } else if (anchor) {
      const targetX = anchor.slotRatio * width;
      const spread = 55 + Math.sqrt((idx % 24) + 1) * 26;
      x = targetX + Math.cos(angle) * spread * 1.25;
      y = cy + Math.sin(angle) * Math.min(spanY * 0.85, spread * 0.85);
    } else {
      const rNorm = Math.sqrt(((idx % 97) + 1) / 98);
      x = cx + Math.cos(angle) * spanX * rNorm;
      y = cy + Math.sin(angle) * spanY * rNorm;
    }

    next.set(p.pid, {
      pid: p.pid,
      ppid: p.ppid,
      name: p.name,
      familyKey: fam.familyKey,
      familyRoot: fam.familyRoot,
      color: fam.color,
      x,
      y,
      vx: 0,
      vy: 0,
      radius,
      cpuSweep,
      activityScore,
      data: p,
    });
  });

  return next;
}

/**
 * O(N) Spatial-Hash-Grid accelerated Daemon-Swarm physics step.
 * Returns average kinetic speed so the renderer can cleanly sleep at 0% CPU once settled!
 */
export function stepSwarmSimulation(
  nodeMap: Map<number, SwarmSimNode>,
  channels: readonly SwarmChannelEdge[],
  treeEdges: readonly SwarmTreeEdge[],
  opts: {
    width: number;
    height: number;
    clusterStrength: number; // 0..1 slider
    visualMode: SwarmVisualMode;
    familyAnchors?: readonly SwarmFamilyAnchor[];
    draggedPid?: number | null;
  },
): number {
  const nodes = Array.from(nodeMap.values());
  const n = nodes.length;
  if (n === 0) return 0;

  const safeW =
    Number.isFinite(opts.width) && opts.width > 100 ? opts.width : 1000;
  const safeH =
    Number.isFinite(opts.height) && opts.height > 100 ? opts.height : 560;
  const cluster = Math.max(0, Math.min(1, opts.clusterStrength));
  const cx = safeW * 0.5;
  const cy = safeH * 0.55;
  const topBound = 92;
  const bottomBound = Math.max(topBound + 120, safeH - 46);
  const leftBound = 36;
  const rightBound = Math.max(leftBound + 160, safeW - 36);

  // Heal any corrupted/NaN coordinates (e.g. across HMR or zero-size resize)
  for (let i = 0; i < n; i += 1) {
    const node = nodes[i];
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      const a = (i * 2.399963) % (Math.PI * 2);
      node.x = cx + Math.cos(a) * 140;
      node.y = cy + Math.sin(a) * 80;
      node.vx = 0;
      node.vy = 0;
    }
    if (!Number.isFinite(node.vx)) node.vx = 0;
    if (!Number.isFinite(node.vy)) node.vy = 0;
  }

  // Anisotropic gravity creates Daemon Swarm's wide horizontal landscape cloud!
  const gravityX = 0.0022 + cluster * 0.0028;
  const gravityY = 0.0095 + cluster * 0.0065;
  const repulsionScale = (n <= 28 ? 1150 : 640) - cluster * 210;
  const damping = 0.8;

  const anchorXByKey = new Map<string, number>();
  for (const a of opts.familyAnchors ?? []) {
    anchorXByKey.set(a.key, a.slotRatio * safeW);
  }

  // 1) O(N) Uniform Spatial Hash Grid repulsion + circle collision resolution
  // Cutoff radius is 150px; grid cellSize = 110px -> checks only immediate 3x3 neighbor cells!
  const cellSize = 110;
  const cutoffSq = 22_500; // 150^2
  const grid = new Map<number, number[]>();
  const cellKey = (gx: number, gy: number) =>
    ((gx + 2048) << 12) | ((gy + 2048) & 0xfff);

  for (let i = 0; i < n; i += 1) {
    const a = nodes[i];
    const gx = Math.floor(a.x / cellSize);
    const gy = Math.floor(a.y / cellSize);
    const k = cellKey(gx, gy);
    let bucket = grid.get(k);
    if (!bucket) {
      bucket = [];
      grid.set(k, bucket);
    }
    bucket.push(i);
  }

  for (let i = 0; i < n; i += 1) {
    const a = nodes[i];
    const gx = Math.floor(a.x / cellSize);
    const gy = Math.floor(a.y / cellSize);

    for (let ox = -1; ox <= 1; ox += 1) {
      for (let oy = -1; oy <= 1; oy += 1) {
        const bucket = grid.get(cellKey(gx + ox, gy + oy));
        if (!bucket) continue;
        for (let bi = 0; bi < bucket.length; bi += 1) {
          const j = bucket[bi];
          if (j <= i) continue;
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let distSq = dx * dx + dy * dy;
          if (distSq > cutoffSq) continue;
          if (distSq < 1) {
            dx = (((i + 1) % 3) - 1) * 0.7 || 0.7;
            dy = (((j + 1) % 3) - 1) * 0.7 || -0.7;
            distSq = dx * dx + dy * dy;
          }
          const dist = Math.sqrt(distSq);
          const minDist = a.radius + b.radius + 9;

          const rep = repulsionScale / Math.max(180, distSq);
          let fx = (dx / dist) * rep;
          let fy = (dy / dist) * rep;

          if (dist < minDist) {
            const overlap = (minDist - dist) * 0.3;
            fx += (dx / dist) * overlap;
            fy += (dy / dist) * overlap;
          }

          if (!a.pinned && a.pid !== opts.draggedPid) {
            a.vx -= fx;
            a.vy -= fy;
          }
          if (!b.pinned && b.pid !== opts.draggedPid) {
            b.vx += fx;
            b.vy += fy;
          }
        }
      }
    }
  }

  // 2) Parent-child tree springs
  const treeK =
    (opts.visualMode === 'tree' || opts.visualMode === 'all' ? 0.018 : 0.006) *
    (0.3 + cluster * 1.15);
  for (const edge of treeEdges) {
    const a = nodeMap.get(edge.parentPid);
    const b = nodeMap.get(edge.childPid);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const ideal = a.radius + b.radius + (52 - cluster * 22);
    const force = (dist - ideal) * treeK;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    if (!a.pinned && a.pid !== opts.draggedPid) {
      a.vx += fx * 0.45;
      a.vy += fy * 0.45;
    }
    if (!b.pinned && b.pid !== opts.draggedPid) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  // 3) Loopback IPC channel springs
  const ipcK =
    (opts.visualMode === 'tree' ? 0.01 : 0.032) * (0.25 + cluster * 1.5);
  for (const ch of channels) {
    const a = nodeMap.get(ch.sourcePid);
    const b = nodeMap.get(ch.targetPid);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const ideal = a.radius + b.radius + (54 - cluster * 24);
    const weight = Math.min(2.2, 1 + Math.log2(ch.count + 1) * 0.35);
    const force = (dist - ideal) * ipcK * weight;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    if (!a.pinned && a.pid !== opts.draggedPid) {
      a.vx += fx;
      a.vy += fy;
    }
    if (!b.pinned && b.pid !== opts.draggedPid) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  // 4) Family horizontal column homing + anisotropic containment + energy measurement
  const famPull = 0.0055 * (0.35 + cluster * 1.25);
  let totalSpeed = 0;

  for (let i = 0; i < n; i += 1) {
    const node = nodes[i];
    if (node.pinned || node.pid === opts.draggedPid) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }

    const colX = anchorXByKey.get(node.familyKey);
    if (colX !== undefined) {
      node.vx += (colX - node.x) * famPull;
    } else {
      node.vx += (cx - node.x) * gravityX;
    }
    node.vy += (cy - node.y) * gravityY;

    if (node.y - node.radius < topBound) {
      node.vy += (topBound - (node.y - node.radius)) * 0.14;
    } else if (node.y + node.radius > bottomBound) {
      node.vy -= (node.y + node.radius - bottomBound) * 0.14;
    }
    if (node.x - node.radius < leftBound) {
      node.vx += (leftBound - (node.x - node.radius)) * 0.12;
    } else if (node.x + node.radius > rightBound) {
      node.vx -= (node.x + node.radius - rightBound) * 0.12;
    }

    node.vx *= damping;
    node.vy *= damping;

    const maxSpeed = 12;
    const speed = Math.hypot(node.vx, node.vy);
    if (speed > maxSpeed) {
      node.vx = (node.vx / speed) * maxSpeed;
      node.vy = (node.vy / speed) * maxSpeed;
      totalSpeed += maxSpeed;
    } else {
      totalSpeed += speed;
    }

    if (speed > 0.025) {
      node.x += node.vx;
      node.y += node.vy;
    } else {
      node.vx = 0;
      node.vy = 0;
    }
  }

  return totalSpeed / n;
}

/**
 * Greedy zero-overlap label placement (exact Daemon Swarm aesthetic):
 * - Big circles (radius >= 19) render label centered INSIDE the circle.
 * - Medium/important nodes get crisp external labels ONLY when their AABB
 *   does not collide with previously placed higher-priority labels!
 */
export function placeSwarmLabels(
  nodes: readonly SwarmSimNode[],
  opts: {
    scale: number;
    selectedPid: number | null;
    hoveredPid: number | null;
    maxExternalLabels?: number;
  },
): SwarmPlacedLabel[] {
  const maxExternal = opts.maxExternalLabels ?? 46;
  const placed: SwarmPlacedLabel[] = [];
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  const priority = (n: SwarmSimNode): number => {
    if (n.pid === opts.selectedPid) return 100_000;
    if (n.pid === opts.hoveredPid) return 90_000;
    let score = n.radius * 40 + n.data.cpuPercent * 8;
    if (n.data.isForeground) score += 2000;
    if (n.data.listenPorts.length > 0) score += 350;
    if (n.data.localPeerCount > 0) score += 260;
    return score;
  };

  const sorted = [...nodes].sort((a, b) => priority(b) - priority(a));
  let externalCount = 0;

  for (const node of sorted) {
    const clean = cleanBaseName(node.name);
    const text = clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
    const isFocus =
      node.pid === opts.selectedPid || node.pid === opts.hoveredPid;

    // 1) Centered inside-circle label for large circles (like `kicad` / `agy` in Daemon Swarm!)
    if (node.radius * opts.scale >= 18) {
      const fontSize = Math.max(
        9,
        Math.min(12.5, (node.radius * 0.48) / Math.max(0.7, opts.scale * 0.85)),
      );
      const maxChars = Math.max(
        4,
        Math.floor((node.radius * 1.65) / (fontSize * 0.56)),
      );
      const fitText =
        clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
      placed.push({
        pid: node.pid,
        text: fitText,
        inside: true,
        x: node.x,
        y: node.y,
        fontSize,
      });
      continue;
    }

    // 2) External label with AABB collision test (always show small-scope nodes cleanly)
    const sparseScope = nodes.length <= 28;
    if (!isFocus && !sparseScope) {
      if (externalCount >= maxExternal) continue;
      if (
        node.radius < 7.5 &&
        !node.data.isForeground &&
        node.data.listenPorts.length === 0 &&
        opts.scale < 1.35
      ) {
        continue;
      }
    }

    const fontSize = Math.max(9.5, Math.min(11.5, 10.5 / opts.scale));
    const estW = (text.length * fontSize * 0.58 + 8) / opts.scale;
    const estH = (fontSize + 5) / opts.scale;
    const ly = node.y + node.radius + 5 / opts.scale;
    const box = {
      x1: node.x - estW / 2,
      y1: ly - 2 / opts.scale,
      x2: node.x + estW / 2,
      y2: ly + estH,
    };

    const collides =
      !isFocus &&
      boxes.some(
        (b) =>
          !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2),
      );
    if (collides) continue;

    boxes.push(box);
    externalCount += 1;
    placed.push({
      pid: node.pid,
      text,
      inside: false,
      x: node.x,
      y: ly,
      fontSize,
    });
  }

  return placed;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${bytes} B`;
}

export function formatBps(bps: number): string {
  if (bps >= 1024 * 1024) {
    return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  if (bps >= 1024) {
    return `${(bps / 1024).toFixed(1)} KB/s`;
  }
  return `${bps} B/s`;
}

export function buildSparklinePath(
  values: readonly number[],
  width: number,
  height: number,
): string {
  if (values.length < 2) return '';
  const maxVal = Math.max(1e-3, ...values);
  const stepX = width / (values.length - 1);
  return values
    .map((v, idx) => {
      const x = (idx * stepX).toFixed(1);
      const y = (height - 2 - (v / maxVal) * (height - 4)).toFixed(1);
      return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
    })
    .join(' ');
}
