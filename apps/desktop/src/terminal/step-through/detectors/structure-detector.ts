/* ==========================================================================
   Auto-Detector for All 8 Algorithmic Data Structure Views + Pointer Overlays
   1. Array (index pointers + sliding window shading)
   2. Grid (2D matrix + active/caller row/col highlights)
   3. Linked List (chain traversal + floating pointer badges)
   4. Binary Tree (root traversal + caller vs active pointer badges)
   5. Graph (adjacency dict + BFS/DFS current/waiting/visited states)
   6. Binary Heap (dual tree + array view)
   7. Queue (front [...] back open channel)
   8. Stack (vertical LIFO stack)
   ========================================================================== */

import type {
  DetectedStructure,
  GridCellHighlight,
  HeapObject,
  PointerBadge,
  SlidingWindowBand,
  StackFrame,
  StructureViewKind,
  TraceStep,
  TraceValue,
} from '../domain/types';

const INDEX_VAR_RE =
  /^(i|j|k|l|r|m|p|q|lo|hi|low|high|left|right|mid|start|end|idx|index|ptr|slow|fast|win_start|win_end|pos)$/i;
const ROW_VAR_RE = /^(r|row|rr|nr|y|i)$/i;
const COL_VAR_RE = /^(c|col|cc|nc|x|j)$/i;
const HEAP_NAME_RE = /(heap|pq|priority)/i;
const QUEUE_NAME_RE = /^(q|queue|que|deque|frontier|bfs_q|level_q)$/i;
const STACK_NAME_RE = /^(st|stk|stack|parens|brackets|history)$/i;
const VISITED_NAME_RE = /^(visited|seen|explored|closed|vis)$/i;
const GRAPH_CURRENT_RE = /^(node|curr|cur|u|vertex|v|current)$/i;
const GRAPH_FRONTIER_RE = /^(q|queue|deque|frontier|stack|st|stk|open)$/i;

const WINDOW_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['left', 'right'],
  ['l', 'r'],
  ['low', 'high'],
  ['lo', 'hi'],
  ['start', 'end'],
  ['win_start', 'win_end'],
  ['slow', 'fast'],
];

function getField(
  obj: HeapObject,
  names: readonly string[],
): TraceValue | undefined {
  if (!obj.fields) return undefined;
  for (const name of names) {
    const found = obj.fields.find((f) => f.name === name);
    if (found) return found.value;
  }
  return undefined;
}

export function isLinkedListNode(obj: HeapObject | undefined): boolean {
  if (!obj || obj.kind !== 'object' || !obj.fields) return false;
  const hasVal = obj.fields.some((f) =>
    ['val', 'value', 'data', 'key'].includes(f.name),
  );
  const hasNext = obj.fields.some((f) => f.name === 'next');
  const hasTreeBranches = obj.fields.some(
    (f) => f.name === 'left' || f.name === 'right',
  );
  return hasVal && hasNext && !hasTreeBranches;
}

export function isBinaryTreeNode(obj: HeapObject | undefined): boolean {
  if (!obj || obj.kind !== 'object' || !obj.fields) return false;
  const hasVal = obj.fields.some((f) =>
    ['val', 'value', 'data', 'key'].includes(f.name),
  );
  const hasLeft = obj.fields.some((f) => f.name === 'left');
  const hasRight = obj.fields.some((f) => f.name === 'right');
  return hasVal && hasLeft && hasRight;
}

export function isGridMatrix(
  obj: HeapObject | undefined,
  heap: Record<string, HeapObject>,
): boolean {
  if (!obj || obj.kind !== 'list' || !obj.items || obj.items.length < 2) {
    return false;
  }
  let expectedCols = -1;
  for (const rowVal of obj.items) {
    if (rowVal.kind !== 'ref') return false;
    const rowObj = heap[rowVal.heapId];
    if (
      !rowObj ||
      rowObj.kind !== 'list' ||
      !rowObj.items ||
      rowObj.items.length < 2
    ) {
      return false;
    }
    if (expectedCols === -1) {
      expectedCols = rowObj.items.length;
    } else if (rowObj.items.length !== expectedCols) {
      return false;
    }
    // Elements inside a grid cell should be scalars
    for (const cell of rowObj.items) {
      if (cell.kind === 'ref') return false;
    }
  }
  return expectedCols >= 2;
}

export function isAdjacencyGraph(
  obj: HeapObject | undefined,
  heap: Record<string, HeapObject>,
): boolean {
  if (!obj || obj.kind !== 'dict' || !obj.entries || obj.entries.length < 2) {
    return false;
  }
  let collectionVals = 0;
  for (const entry of obj.entries) {
    if (entry.value.kind !== 'ref') return false;
    const target = heap[entry.value.heapId];
    if (
      !target ||
      (target.kind !== 'list' &&
        target.kind !== 'set' &&
        target.kind !== 'tuple')
    ) {
      return false;
    }
    collectionVals += 1;
  }
  return collectionVals === obj.entries.length;
}

function collectReferencingVarNames(
  heapId: string,
  frames: readonly StackFrame[],
): string[] {
  const names: string[] = [];
  for (const frame of frames) {
    for (const name of frame.localOrder) {
      const val = frame.locals[name];
      if (val && val.kind === 'ref' && val.heapId === heapId) {
        names.push(name);
      }
    }
  }
  return names;
}

function collectLinkedListChainIds(
  startId: string,
  heap: Record<string, HeapObject>,
): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let currId: string | null = startId;
  while (currId && !seen.has(currId) && chain.length < 64) {
    const obj = heap[currId];
    if (!isLinkedListNode(obj)) break;
    seen.add(currId);
    chain.push(currId);
    const nextVal = getField(obj, ['next']);
    currId = nextVal && nextVal.kind === 'ref' ? nextVal.heapId : null;
  }
  return chain;
}

function collectTreeIds(
  rootId: string,
  heap: Record<string, HeapObject>,
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const queue: string[] = [rootId];
  while (queue.length > 0 && ids.length < 64) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    const obj = heap[id];
    if (!isBinaryTreeNode(obj)) continue;
    seen.add(id);
    ids.push(id);
    const leftVal = getField(obj, ['left']);
    const rightVal = getField(obj, ['right']);
    if (leftVal && leftVal.kind === 'ref') queue.push(leftVal.heapId);
    if (rightVal && rightVal.kind === 'ref') queue.push(rightVal.heapId);
  }
  return ids;
}

function collectNodePointers(
  nodeIds: ReadonlySet<string>,
  frames: readonly StackFrame[],
): Record<string, PointerBadge[]> {
  const map: Record<string, PointerBadge[]> = {};
  for (const frame of frames) {
    for (const varName of frame.localOrder) {
      const val = frame.locals[varName];
      if (val && val.kind === 'ref' && nodeIds.has(val.heapId)) {
        if (!map[val.heapId]) map[val.heapId] = [];
        map[val.heapId].push({
          varName,
          frameName: frame.name,
          isActiveFrame: frame.isActive,
          index: 0,
        });
      }
    }
  }
  return map;
}

function extractIndexedVarNamesFromSource(
  source: string,
  varNames: readonly string[],
): Set<string> {
  const result = new Set<string>();
  if (!source || varNames.length === 0) return result;
  for (const v of varNames) {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `\\b${escaped}\\s*\\[\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\]`,
      'g',
    );
    let m: RegExpExecArray | null = re.exec(source);
    while (m) {
      result.add(m[1]);
      m = re.exec(source);
    }
  }
  return result;
}

function scalarToLabel(val: TraceValue | undefined): string | null {
  if (!val) return null;
  if (val.kind === 'str') return val.value;
  if (val.kind === 'int' || val.kind === 'float') return String(val.value);
  return null;
}

function detectGraphStates(
  frames: readonly StackFrame[],
  heap: Record<string, HeapObject>,
): DetectedStructure['graphStates'] {
  const current = new Set<string>();
  const waiting = new Set<string>();
  const visited = new Set<string>();

  for (const frame of frames) {
    for (const varName of frame.localOrder) {
      const val = frame.locals[varName];
      if (!val) continue;

      if (GRAPH_CURRENT_RE.test(varName)) {
        const lbl = scalarToLabel(val);
        if (lbl !== null) current.add(lbl);
      } else if (VISITED_NAME_RE.test(varName) && val.kind === 'ref') {
        const obj = heap[val.heapId];
        if (obj?.items) {
          for (const item of obj.items) {
            const lbl = scalarToLabel(item);
            if (lbl !== null) visited.add(lbl);
          }
        } else if (obj?.entries) {
          for (const entry of obj.entries) {
            visited.add(entry.key);
          }
        }
      } else if (GRAPH_FRONTIER_RE.test(varName) && val.kind === 'ref') {
        const obj = heap[val.heapId];
        if (obj?.items) {
          for (const item of obj.items) {
            const lbl = scalarToLabel(item);
            if (lbl !== null) waiting.add(lbl);
          }
        }
      }
    }
  }

  return { current, waiting, visited };
}

function detectArrayPointersAndWindows(
  len: number,
  frames: readonly StackFrame[],
  varNames: readonly string[],
  source: string,
): { pointers: PointerBadge[]; windows: SlidingWindowBand[] } {
  const pointers: PointerBadge[] = [];
  const sourceIndexed = extractIndexedVarNamesFromSource(source, varNames);
  const activeFrame = frames.find((f) => f.isActive);
  const targetFrames = activeFrame ? [activeFrame] : frames;

  for (const frame of targetFrames) {
    for (const name of frame.localOrder) {
      const val = frame.locals[name];
      if (!val || val.kind !== 'int') continue;
      if (val.value < 0 || val.value >= len) continue;
      if (!INDEX_VAR_RE.test(name) && !sourceIndexed.has(name)) continue;
      pointers.push({
        varName: name,
        frameName: frame.name,
        isActiveFrame: frame.isActive,
        index: val.value,
      });
    }
  }

  const windows: SlidingWindowBand[] = [];
  const ptrMap = new Map(
    pointers.map((p) => [p.varName.toLowerCase(), p] as const),
  );
  for (const [lKey, rKey] of WINDOW_PAIRS) {
    const lPtr = ptrMap.get(lKey);
    const rPtr = ptrMap.get(rKey);
    if (lPtr && rPtr && lPtr.index <= rPtr.index) {
      windows.push({
        leftVar: lPtr.varName,
        rightVar: rPtr.varName,
        leftIndex: lPtr.index,
        rightIndex: rPtr.index,
      });
    }
  }

  return { pointers, windows };
}

function detectGridHighlights(
  rows: number,
  cols: number,
  frames: readonly StackFrame[],
): {
  highlights: GridCellHighlight[];
  rowPointers: PointerBadge[];
  colPointers: PointerBadge[];
} {
  const highlights: GridCellHighlight[] = [];
  const rowPointers: PointerBadge[] = [];
  const colPointers: PointerBadge[] = [];

  for (const frame of frames) {
    let rowVar: { name: string; val: number } | null = null;
    let colVar: { name: string; val: number } | null = null;
    for (const name of frame.localOrder) {
      const v = frame.locals[name];
      if (!v || v.kind !== 'int') continue;
      if (!rowVar && ROW_VAR_RE.test(name) && v.value >= 0 && v.value < rows) {
        rowVar = { name, val: v.value };
      } else if (
        !colVar &&
        COL_VAR_RE.test(name) &&
        v.value >= 0 &&
        v.value < cols
      ) {
        colVar = { name, val: v.value };
      }
    }
    if (rowVar) {
      rowPointers.push({
        varName: rowVar.name,
        frameName: frame.name,
        isActiveFrame: frame.isActive,
        index: rowVar.val,
      });
    }
    if (colVar) {
      colPointers.push({
        varName: colVar.name,
        frameName: frame.name,
        isActiveFrame: frame.isActive,
        index: colVar.val,
      });
    }
    if (rowVar && colVar) {
      highlights.push({
        varLabel: `[${rowVar.name},${colVar.name}] = [${rowVar.val}][${colVar.val}]`,
        row: rowVar.val,
        col: colVar.val,
        isActiveFrame: frame.isActive,
      });
    }
  }

  return { highlights, rowPointers, colPointers };
}

/**
 * Classifies every reachable heap object in the active TraceStep and computes
 * smart pointer badges, sliding windows, grid cells, and BFS/DFS graph states.
 */
export function detectStepStructures(
  step: TraceStep | undefined,
  source: string,
): Record<string, DetectedStructure> {
  const out: Record<string, DetectedStructure> = {};
  if (!step) return out;

  const { frames, heap } = step;
  const usesHeapq =
    /\b(heapq|MinHeap|MaxHeap|PriorityQueue|priority_queue|heappush|heappop)\b/.test(
      source,
    );

  // Track child node IDs owned by a root LinkedList / Tree / Grid so we don't duplicate cards
  const ownedLinkedNodes = new Set<string>();
  const ownedTreeNodes = new Set<string>();
  const ownedGridRows = new Set<string>();

  for (const obj of Object.values(heap)) {
    if (isGridMatrix(obj, heap) && obj.items) {
      for (const row of obj.items) {
        if (row.kind === 'ref') ownedGridRows.add(row.heapId);
      }
    }
    if (isLinkedListNode(obj)) {
      const nextVal = getField(obj, ['next']);
      if (nextVal && nextVal.kind === 'ref')
        ownedLinkedNodes.add(nextVal.heapId);
    }
    if (isBinaryTreeNode(obj)) {
      const l = getField(obj, ['left']);
      const r = getField(obj, ['right']);
      if (l && l.kind === 'ref') ownedTreeNodes.add(l.heapId);
      if (r && r.kind === 'ref') ownedTreeNodes.add(r.heapId);
    }
  }

  for (const obj of Object.values(heap)) {
    const varNames = collectReferencingVarNames(obj.id, frames);
    let suggestedKind: StructureViewKind = 'memory';
    let indexPointers: PointerBadge[] = [];
    let windows: SlidingWindowBand[] = [];
    let gridHighlights: GridCellHighlight[] = [];
    let gridRowPointers: PointerBadge[] = [];
    let gridColPointers: PointerBadge[] = [];
    let nodePointers: Record<string, PointerBadge[]> = {};
    let graphStates: DetectedStructure['graphStates'];

    if (isBinaryTreeNode(obj) && !ownedTreeNodes.has(obj.id)) {
      suggestedKind = 'tree';
      const ids = new Set(collectTreeIds(obj.id, heap));
      nodePointers = collectNodePointers(ids, frames);
    } else if (isLinkedListNode(obj) && !ownedLinkedNodes.has(obj.id)) {
      suggestedKind = 'linked-list';
      const ids = new Set(collectLinkedListChainIds(obj.id, heap));
      nodePointers = collectNodePointers(ids, frames);
    } else if (isGridMatrix(obj, heap) && obj.items) {
      suggestedKind = 'grid';
      const rows = obj.items.length;
      const firstRow = obj.items[0];
      const cols =
        firstRow.kind === 'ref'
          ? (heap[firstRow.heapId]?.items?.length ?? 0)
          : 0;
      const g = detectGridHighlights(rows, cols, frames);
      gridHighlights = g.highlights;
      gridRowPointers = g.rowPointers;
      gridColPointers = g.colPointers;
    } else if (isAdjacencyGraph(obj, heap)) {
      suggestedKind = 'graph';
      graphStates = detectGraphStates(frames, heap);
    } else if (obj.kind === 'list' && !ownedGridRows.has(obj.id)) {
      const len = obj.items?.length ?? 0;
      const typeLower = obj.typeName.toLowerCase();
      const hasHeapType = typeLower.startsWith('priority_queue');
      const hasQueueType =
        typeLower === 'deque' ||
        typeLower.startsWith('queue') ||
        typeLower.startsWith('deque');
      const hasStackType = typeLower.startsWith('stack');
      const hasHeapName =
        hasHeapType || varNames.some((n) => HEAP_NAME_RE.test(n));
      const hasQueueName =
        hasQueueType || varNames.some((n) => QUEUE_NAME_RE.test(n));
      const hasStackName =
        hasStackType || varNames.some((n) => STACK_NAME_RE.test(n));

      if (
        hasHeapName ||
        (usesHeapq &&
          len >= 1 &&
          varNames.length > 0 &&
          !hasQueueName &&
          !hasStackName)
      ) {
        suggestedKind = 'heap';
      } else if (hasQueueName) {
        suggestedKind = 'queue';
      } else if (hasStackName) {
        suggestedKind = 'stack';
      } else {
        const arrInfo = detectArrayPointersAndWindows(
          len,
          frames,
          varNames,
          source,
        );
        indexPointers = arrInfo.pointers;
        windows = arrInfo.windows;
        // Auto-promote to Array view when index pointers or sliding windows are active!
        if (indexPointers.length > 0 || windows.length > 0) {
          suggestedKind = 'array';
        }
      }
    }

    out[obj.id] = {
      heapId: obj.id,
      suggestedKind,
      indexPointers,
      windows,
      gridHighlights,
      gridRowPointers,
      gridColPointers,
      nodePointers,
      graphStates,
    };
  }

  return out;
}

/**
 * Returns the list of compatible StructureViewKind options for the `⋯` menu on a Heap card.
 */
export function getCompatibleStructureViews(
  obj: HeapObject,
  heap: Record<string, HeapObject>,
): StructureViewKind[] {
  const options: StructureViewKind[] = ['memory'];
  if (obj.kind === 'list' || obj.kind === 'tuple' || obj.kind === 'ndarray') {
    options.push('array', 'stack', 'queue', 'heap');
    if (isGridMatrix(obj, heap)) options.push('grid');
  } else if (obj.kind === 'dict') {
    if (isAdjacencyGraph(obj, heap)) options.push('graph');
  } else if (obj.kind === 'object') {
    if (isLinkedListNode(obj)) options.push('linked-list');
    if (isBinaryTreeNode(obj)) options.push('tree');
  }
  return options;
}
