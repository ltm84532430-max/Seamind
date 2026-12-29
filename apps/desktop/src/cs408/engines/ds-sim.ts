// ── 1. AVL & Red-Black Binary Search Tree Simulators ───────────────────────

export interface TreeVisualNode {
  key: number;
  color: 'neutral' | 'red' | 'black';
  bf?: number; // balance factor for AVL
  x: number;
  y: number;
  parentKey: number | null;
}

export interface TreeSimStep {
  step: number;
  action: string;
  insertedKey: number;
  nodes: TreeVisualNode[];
}

interface AvlNode {
  key: number;
  h: number;
  left: AvlNode | null;
  right: AvlNode | null;
}

function heightOf(n: AvlNode | null): number {
  return n ? n.h : 0;
}

function updateHeight(n: AvlNode): void {
  n.h = 1 + Math.max(heightOf(n.left), heightOf(n.right));
}

function balanceFactor(n: AvlNode | null): number {
  return n ? heightOf(n.left) - heightOf(n.right) : 0;
}

function rotateRightAvl(y: AvlNode): AvlNode {
  const x = y.left!;
  const t2 = x.right;
  x.right = y;
  y.left = t2;
  updateHeight(y);
  updateHeight(x);
  return x;
}

function rotateLeftAvl(x: AvlNode): AvlNode {
  const y = x.right!;
  const t2 = y.left;
  y.left = x;
  x.right = t2;
  updateHeight(x);
  updateHeight(y);
  return y;
}

function layoutBinaryTree<
  T extends { key: number; left: T | null; right: T | null },
>(
  root: T | null,
  getMeta: (n: T) => { color: TreeVisualNode['color']; bf?: number },
): TreeVisualNode[] {
  const out: TreeVisualNode[] = [];
  function walk(
    node: T | null,
    parentKey: number | null,
    depth: number,
    minX: number,
    maxX: number,
  ) {
    if (!node) return;
    const x = (minX + maxX) / 2;
    const y = 34 + depth * 56;
    const meta = getMeta(node);
    out.push({
      key: node.key,
      color: meta.color,
      bf: meta.bf,
      x,
      y,
      parentKey,
    });
    walk(node.left, node.key, depth + 1, minX, x);
    walk(node.right, node.key, depth + 1, x, maxX);
  }
  walk(root, null, 0, 20, 560);
  return out;
}

export function simulateAvlSequence(
  keys: ReadonlyArray<number>,
): TreeSimStep[] {
  let root: AvlNode | null = null;
  const steps: TreeSimStep[] = [];

  function insert(node: AvlNode | null, key: number, notes: string[]): AvlNode {
    if (!node) return { key, h: 1, left: null, right: null };
    if (key < node.key) node.left = insert(node.left, key, notes);
    else if (key > node.key) node.right = insert(node.right, key, notes);
    else return node;

    updateHeight(node);
    const bf = balanceFactor(node);
    if (bf > 1 && key < node.left!.key) {
      notes.push(`节点 ${node.key} 失衡 (BF=+2) → LL 右旋`);
      return rotateRightAvl(node);
    }
    if (bf < -1 && key > node.right!.key) {
      notes.push(`节点 ${node.key} 失衡 (BF=-2) → RR 左旋`);
      return rotateLeftAvl(node);
    }
    if (bf > 1 && key > node.left!.key) {
      notes.push(`节点 ${node.key} 失衡 (BF=+2) → LR 先左旋再右旋`);
      node.left = rotateLeftAvl(node.left!);
      return rotateRightAvl(node);
    }
    if (bf < -1 && key < node.right!.key) {
      notes.push(`节点 ${node.key} 失衡 (BF=-2) → RL 先右旋再左旋`);
      node.right = rotateRightAvl(node.right!);
      return rotateLeftAvl(node);
    }
    return node;
  }

  keys.forEach((k, idx) => {
    const notes: string[] = [];
    root = insert(root, k, notes);
    steps.push({
      step: idx + 1,
      insertedKey: k,
      action:
        notes.length > 0
          ? `插入 ${k}：${notes.join('；')}`
          : `插入 ${k}：树高保持平衡，无需旋转`,
      nodes: layoutBinaryTree(root, (n) => ({
        color: 'neutral',
        bf: balanceFactor(n),
      })),
    });
  });

  return steps;
}

interface RbNode {
  key: number;
  color: 'red' | 'black';
  left: RbNode | null;
  right: RbNode | null;
  parent: RbNode | null;
}

export function simulateRbSequence(keys: ReadonlyArray<number>): TreeSimStep[] {
  let root: RbNode | null = null;
  const steps: TreeSimStep[] = [];

  const leftRotate = (x: RbNode) => {
    const y = x.right!;
    x.right = y.left;
    if (y.left) y.left.parent = x;
    y.parent = x.parent;
    if (!x.parent) root = y;
    else if (x === x.parent.left) x.parent.left = y;
    else x.parent.right = y;
    y.left = x;
    x.parent = y;
  };

  const rightRotate = (y: RbNode) => {
    const x = y.left!;
    y.left = x.right;
    if (x.right) x.right.parent = y;
    x.parent = y.parent;
    if (!y.parent) root = x;
    else if (y === y.parent.right) y.parent.right = x;
    else y.parent.left = x;
    x.right = y;
    y.parent = x;
  };

  keys.forEach((k, idx) => {
    const notes: string[] = [];
    const node: RbNode = {
      key: k,
      color: 'red',
      left: null,
      right: null,
      parent: null,
    };

    let y: RbNode | null = null;
    let x = root;
    while (x) {
      y = x;
      if (k === x.key) return;
      x = k < x.key ? x.left : x.right;
    }
    node.parent = y;
    if (!y) root = node;
    else if (k < y.key) y.left = node;
    else y.right = node;

    let z: RbNode | null = node;
    while (z && z.parent && z.parent.color === 'red') {
      const gp: RbNode | null = z.parent.parent;
      if (!gp) break;
      if (z.parent === gp.left) {
        const uncle = gp.right;
        if (uncle && uncle.color === 'red') {
          notes.push(`叔节点 ${uncle.key} 为红 → 叔父爷变色上移`);
          z.parent.color = 'black';
          uncle.color = 'black';
          gp.color = 'red';
          z = gp;
        } else {
          if (z === z.parent.right) {
            notes.push(`LR 型黑叔 → 左旋父节点 ${z.parent.key}`);
            z = z.parent;
            leftRotate(z);
          }
          notes.push(`LL 型黑叔 → 右旋祖父 ${gp.key} 并互换红黑`);
          z.parent!.color = 'black';
          gp.color = 'red';
          rightRotate(gp);
        }
      } else {
        const uncle = gp.left;
        if (uncle && uncle.color === 'red') {
          notes.push(`叔节点 ${uncle.key} 为红 → 叔父爷变色上移`);
          z.parent.color = 'black';
          uncle.color = 'black';
          gp.color = 'red';
          z = gp;
        } else {
          if (z === z.parent.left) {
            notes.push(`RL 型黑叔 → 右旋父节点 ${z.parent.key}`);
            z = z.parent;
            rightRotate(z);
          }
          notes.push(`RR 型黑叔 → 左旋祖父 ${gp.key} 并互换红黑`);
          z.parent!.color = 'black';
          gp.color = 'red';
          leftRotate(gp);
        }
      }
    }
    if (root && root.color === 'red') {
      root.color = 'black';
      notes.push('根节点染黑');
    }

    steps.push({
      step: idx + 1,
      insertedKey: k,
      action:
        notes.length > 0
          ? `红节点插入 ${k}：${notes.join('；')}`
          : `红节点插入 ${k}：未违反不红红规则`,
      nodes: layoutBinaryTree(root, (n) => ({ color: n.color })),
    });
  });

  return steps;
}

// ── 2. B-Tree Insertion & Overflow Splitting ───────────────────────────────

export interface BTreeNodeSnap {
  keys: number[];
  children: BTreeNodeSnap[];
}

export interface BTreeSimStep {
  step: number;
  insertedKey: number;
  note: string;
  root: BTreeNodeSnap;
}

export function simulateBTreeSequence(
  keys: ReadonlyArray<number>,
  order: 3 | 4 | 5 = 3,
): BTreeSimStep[] {
  const maxKeys = order - 1;
  interface BNode {
    keys: number[];
    children: BNode[];
  }
  let root: BNode = { keys: [], children: [] };
  const clone = (n: BNode): BTreeNodeSnap => ({
    keys: [...n.keys],
    children: n.children.map(clone),
  });

  function insertRec(
    node: BNode,
    key: number,
    notes: string[],
  ): { promoted: number; right: BNode } | null {
    if (node.keys.includes(key)) return null;
    if (node.children.length === 0) {
      node.keys.push(key);
      node.keys.sort((a, b) => a - b);
    } else {
      let i = 0;
      while (i < node.keys.length && key > node.keys[i]) i++;
      const split = insertRec(node.children[i], key, notes);
      if (split) {
        node.keys.splice(i, 0, split.promoted);
        node.children.splice(i + 1, 0, split.right);
      }
    }

    if (node.keys.length > maxKeys) {
      const mid = Math.floor(node.keys.length / 2);
      const promoted = node.keys[mid];
      const leftKeys = node.keys.slice(0, mid);
      const rightKeys = node.keys.slice(mid + 1);
      const leftChildren = node.children.slice(0, mid + 1);
      const rightChildren = node.children.slice(mid + 1);
      node.keys = leftKeys;
      node.children = leftChildren;
      notes.push(
        `节点上溢 (${order} 阶上限 ${maxKeys}) → 分裂并提升中间关键字 ${promoted}`,
      );
      return { promoted, right: { keys: rightKeys, children: rightChildren } };
    }
    return null;
  }

  const steps: BTreeSimStep[] = [];
  keys.forEach((k, idx) => {
    const notes: string[] = [];
    const topSplit = insertRec(root, k, notes);
    if (topSplit) {
      root = {
        keys: [topSplit.promoted],
        children: [root, topSplit.right],
      };
      notes.push(`树高 +1，新根 [${topSplit.promoted}]`);
    }
    steps.push({
      step: idx + 1,
      insertedKey: k,
      note: notes.length
        ? `插入 ${k}：${notes.join('；')}`
        : `插入 ${k}：直接落入叶节点`,
      root: clone(root),
    });
  });

  return steps;
}

// ── 3. KMP next / nextval & Matching Tracer ────────────────────────────────

export interface KmpTableResult {
  pattern: string;
  /** 1-indexed textbook 408 values (index 0 corresponds to pattern[0], value 0 means shift text) */
  next: number[];
  nextval: number[];
}

export interface KmpMatchStep {
  step: number;
  textIdx: number; // 0-based
  patIdx: number; // 0-based
  matched: boolean;
  note: string;
}

export function buildKmpTables(pattern: string): KmpTableResult {
  const m = pattern.length;
  if (m === 0) return { pattern: '', next: [], nextval: [] };
  // 1-indexed textbook next[1..m] stored in 0-based array
  const next = new Array<number>(m).fill(0);
  next[0] = 0; // next[1] = 0
  let i = 1;
  let j = 0;
  while (i < m) {
    if (j === 0 || pattern[i - 1] === pattern[j - 1]) {
      i++;
      j++;
      next[i - 1] = j;
    } else {
      j = next[j - 1];
    }
  }

  const nextval = [...next];
  for (let k = 1; k < m; k++) {
    const nv = next[k];
    if (nv > 0 && pattern[k] === pattern[nv - 1]) {
      nextval[k] = nextval[nv - 1];
    }
  }

  return { pattern, next, nextval };
}

export function simulateKmpMatch(
  text: string,
  pattern: string,
  useNextval = true,
): {
  tables: KmpTableResult;
  steps: KmpMatchStep[];
  matchIndex: number;
  comparisons: number;
} {
  const tables = buildKmpTables(pattern);
  const jump = useNextval ? tables.nextval : tables.next;
  const steps: KmpMatchStep[] = [];
  let i = 0;
  let j = 0;
  let comparisons = 0;
  let matchIndex = -1;

  while (i < text.length && j < pattern.length && steps.length < 120) {
    comparisons++;
    const eq = text[i] === pattern[j];
    if (eq) {
      steps.push({
        step: steps.length + 1,
        textIdx: i,
        patIdx: j,
        matched: true,
        note: `T[${i}]='${text[i]}' == P[${j}]='${pattern[j]}' 匹配，双指针右移`,
      });
      i++;
      j++;
      if (j === pattern.length) {
        matchIndex = i - pattern.length;
        break;
      }
    } else {
      const target1Based = jump[j];
      steps.push({
        step: steps.length + 1,
        textIdx: i,
        patIdx: j,
        matched: false,
        note:
          target1Based === 0
            ? `T[${i}]='${text[i]}' ≠ P[${j}]='${pattern[j]}' 失配，主串指针 i 右移至 ${i + 1}，模式串归位 0`
            : `T[${i}]='${text[i]}' ≠ P[${j}]='${pattern[j]}' 失配，模式串指针回退至 ${target1Based - 1}（${useNextval ? 'nextval' : 'next'}[${j + 1}]=${target1Based}）`,
      });
      if (target1Based === 0) {
        i++;
        j = 0;
      } else {
        j = target1Based - 1;
      }
    }
  }

  return { tables, steps, matchIndex, comparisons };
}

// ── 4. Hash Table Probing & ASL Calculator ─────────────────────────────────

export interface HashComparisonResult {
  tableSize: number;
  modP: number;
  linear: {
    slots: Array<number | null>;
    probes: Record<number, number>;
    aslSuccess: number;
    aslFail: number;
  };
  chaining: {
    buckets: number[][];
    aslSuccess: number;
    aslFail: number;
  };
}

export function simulateHashProbing(
  keys: ReadonlyArray<number>,
  tableSize = 11,
  modP = 7,
): HashComparisonResult {
  const m = Math.max(keys.length + 1, tableSize);
  const p = Math.max(2, Math.min(m, modP));

  // Linear probing
  const slots: Array<number | null> = new Array(m).fill(null);
  const probes: Record<number, number> = {};
  let totalSuccessProbes = 0;

  for (const k of keys) {
    const h = ((k % p) + p) % p;
    let step = 0;
    while (slots[(h + step) % m] !== null && step < m) {
      step++;
    }
    const pos = (h + step) % m;
    slots[pos] = k;
    probes[k] = step + 1;
    totalSuccessProbes += step + 1;
  }

  // ASL fail for linear probing: average probes from each hash address 0..p-1 until empty slot
  let totalFailProbes = 0;
  for (let addr = 0; addr < p; addr++) {
    let count = 1;
    while (slots[(addr + count - 1) % m] !== null && count <= m) {
      count++;
    }
    totalFailProbes += count;
  }

  // Separate chaining
  const buckets: number[][] = Array.from({ length: p }, () => []);
  let chainSuccess = 0;
  for (const k of keys) {
    const h = ((k % p) + p) % p;
    buckets[h].push(k);
    chainSuccess += buckets[h].length;
  }
  const chainFail = buckets.reduce((s, b) => s + b.length, 0) / p;

  return {
    tableSize: m,
    modP: p,
    linear: {
      slots,
      probes,
      aslSuccess: keys.length > 0 ? totalSuccessProbes / keys.length : 0,
      aslFail: totalFailProbes / p,
    },
    chaining: {
      buckets,
      aslSuccess: keys.length > 0 ? chainSuccess / keys.length : 0,
      aslFail: chainFail,
    },
  };
}

// ── 5. Graph AOE Critical Path (ve / vl / e / l) ───────────────────────────

export interface AoeEdge {
  id: string;
  from: string;
  to: string;
  weight: number;
}

export interface AoeCriticalResult {
  topoOrder: string[];
  ve: Record<string, number>;
  vl: Record<string, number>;
  activities: Array<
    AoeEdge & { e: number; l: number; slack: number; critical: boolean }
  >;
  projectDuration: number;
  criticalEdges: string[];
}

export const DEFAULT_AOE_NODES = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
export const DEFAULT_AOE_EDGES: ReadonlyArray<AoeEdge> = [
  { id: 'a1', from: 'V1', to: 'V2', weight: 3 },
  { id: 'a2', from: 'V1', to: 'V3', weight: 2 },
  { id: 'a3', from: 'V2', to: 'V4', weight: 2 },
  { id: 'a4', from: 'V2', to: 'V5', weight: 3 },
  { id: 'a5', from: 'V3', to: 'V4', weight: 4 },
  { id: 'a6', from: 'V3', to: 'V6', weight: 3 },
  { id: 'a7', from: 'V4', to: 'V6', weight: 2 },
  { id: 'a8', from: 'V5', to: 'V6', weight: 1 },
];

export function computeAoeCriticalPath(
  nodes: ReadonlyArray<string>,
  edges: ReadonlyArray<AoeEdge>,
): AoeCriticalResult {
  const indeg: Record<string, number> = {};
  for (const n of nodes) indeg[n] = 0;
  for (const e of edges) indeg[e.to] = (indeg[e.to] ?? 0) + 1;

  const queue = nodes.filter((n) => indeg[n] === 0);
  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topoOrder.push(u);
    for (const e of edges) {
      if (e.from !== u) continue;
      indeg[e.to]--;
      if (indeg[e.to] === 0) queue.push(e.to);
    }
  }

  const ve: Record<string, number> = {};
  for (const n of nodes) ve[n] = 0;
  for (const u of topoOrder) {
    for (const e of edges) {
      if (e.from === u) {
        ve[e.to] = Math.max(ve[e.to], ve[u] + e.weight);
      }
    }
  }

  const projectDuration = Math.max(0, ...Object.values(ve));
  const vl: Record<string, number> = {};
  for (const n of nodes) vl[n] = projectDuration;
  for (const u of [...topoOrder].reverse()) {
    for (const e of edges) {
      if (e.from === u) {
        vl[u] = Math.min(vl[u], vl[e.to] - e.weight);
      }
    }
  }

  const activities = edges.map((edge) => {
    const eVal = ve[edge.from];
    const lVal = vl[edge.to] - edge.weight;
    const slack = lVal - eVal;
    return {
      ...edge,
      e: eVal,
      l: lVal,
      slack,
      critical: slack === 0,
    };
  });

  return {
    topoOrder,
    ve,
    vl,
    activities,
    projectDuration,
    criticalEdges: activities.filter((a) => a.critical).map((a) => a.id),
  };
}
