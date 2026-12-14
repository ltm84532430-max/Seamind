/* ==========================================================================
   Step-Through Execution Visualizer — Pure Domain Types (Zero DOM / React)
   Shared across Python (sys.settrace) and JavaScript tracers, structure
   detectors, diff/Guess engine, and HTML+SVG presentation views.
   ========================================================================== */

export type StepThroughLanguage = 'python' | 'javascript' | 'c' | 'cpp';

export type StepThroughEventKind =
  'step' | 'call' | 'return' | 'exception' | 'finish';

export type StructureViewKind =
  | 'memory'
  | 'array'
  | 'grid'
  | 'linked-list'
  | 'tree'
  | 'graph'
  | 'heap'
  | 'queue'
  | 'stack';

export const STRUCTURE_VIEW_LABELS: Record<StructureViewKind, string> = {
  memory: '原始内存',
  array: '数组 / 滑窗',
  grid: '二维网格',
  'linked-list': '链表',
  tree: '二叉树',
  graph: '图',
  heap: '二叉堆',
  queue: '队列',
  stack: '栈',
};

export type TraceValue =
  | { readonly kind: 'int'; readonly value: number }
  | { readonly kind: 'float'; readonly value: number }
  | { readonly kind: 'str'; readonly value: string }
  | { readonly kind: 'bool'; readonly value: boolean }
  | {
      readonly kind: 'null';
      readonly label: 'None' | 'null' | 'undefined' | 'NULL' | 'nullptr';
    }
  | { readonly kind: 'fn'; readonly name: string }
  | { readonly kind: 'class'; readonly name: string }
  | { readonly kind: 'ref'; readonly heapId: string }
  | { readonly kind: 'other'; readonly repr: string };

export type HeapObjectKind =
  'list' | 'tuple' | 'dict' | 'set' | 'object' | 'ndarray' | 'dataframe';

export interface HeapDictEntry {
  readonly key: string;
  readonly keyRepr: string;
  readonly value: TraceValue;
}

export interface HeapFieldEntry {
  readonly name: string;
  readonly value: TraceValue;
}

export interface HeapObject {
  readonly id: string;
  readonly kind: HeapObjectKind;
  readonly typeName: string;
  /** Ordered elements for list / tuple / set / 1D ndarray */
  readonly items?: readonly TraceValue[];
  /** Key-value entries for dict / Map */
  readonly entries?: readonly HeapDictEntry[];
  /** Attribute table for class instances (ListNode, TreeNode, Solution, Box, etc.) */
  readonly fields?: readonly HeapFieldEntry[];
  /** Optional metadata for ndarray / dataframe */
  readonly shape?: readonly number[];
  readonly columns?: readonly string[];
  /** Optional truncation badge when real container exceeds display budget */
  readonly totalLength?: number;
}

export interface StackFrame {
  readonly id: string;
  readonly callId: string;
  readonly name: string;
  readonly depth: number;
  readonly isActive: boolean;
  readonly locals: Record<string, TraceValue>;
  readonly localOrder: readonly string[];
  readonly returnValue?: TraceValue;
}

export interface TraceRuntimeError {
  readonly type: string;
  readonly message: string;
  readonly line: number;
}

export interface TraceStep {
  readonly index: number;
  readonly event: StepThroughEventKind;
  /** 1-based line about to execute (or line where exception occurred) */
  readonly line: number;
  /** 1-based line that just finished executing */
  readonly prevLine?: number;
  readonly funcName: string;
  readonly callId: string;
  readonly parentCallId?: string;
  readonly argsSummary?: string;
  readonly stackDepth: number;
  readonly frames: readonly StackFrame[];
  readonly heap: Record<string, HeapObject>;
  readonly stdoutDelta: string;
  readonly stdoutAll: string;
  readonly error?: TraceRuntimeError;
}

export interface CallTreeNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly argsSummary: string;
  readonly depth: number;
  readonly entryStep: number;
  readonly exitStep?: number;
  readonly returnPreview?: string;
  readonly children: readonly string[];
}

export interface CallTreeModel {
  readonly rootId: string;
  readonly nodes: Record<string, CallTreeNode>;
  readonly totalCalls: number;
}

export interface StepThroughTrace {
  readonly language: StepThroughLanguage;
  readonly source: string;
  readonly harness: string;
  readonly combinedSource: string;
  readonly userLineCount: number;
  readonly steps: readonly TraceStep[];
  readonly callTree: CallTreeModel;
  readonly truncated: boolean;
  readonly maxSteps: number;
  readonly error?: TraceRuntimeError;
  readonly durationMs: number;
}

export interface StepDiffSummary {
  /** Keys formatted as `${frameId}::${varName}` */
  readonly changedLocals: ReadonlySet<string>;
  /** Heap object IDs whose contents changed in this step */
  readonly changedHeapIds: ReadonlySet<string>;
  /** Keys formatted as `${heapId}::${indexOrKey}` for cell-level coral highlights */
  readonly changedHeapCells: ReadonlySet<string>;
  /** True when stdout grew on this step */
  readonly stdoutChanged: boolean;
  /** Newly pushed frame IDs */
  readonly newFrameIds: ReadonlySet<string>;
}

export interface GuessChallenge {
  readonly stepIndex: number;
  readonly line: number;
  readonly frameName: string;
  readonly varName: string;
  readonly expectedValue: TraceValue;
  readonly expectedDisplay: string;
  readonly prompt: string;
}

export interface PointerBadge {
  readonly varName: string;
  readonly frameName: string;
  readonly isActiveFrame: boolean;
  readonly index: number;
}

export interface GridCellHighlight {
  readonly varLabel: string;
  readonly row: number;
  readonly col: number;
  readonly isActiveFrame: boolean;
}

export interface SlidingWindowBand {
  readonly leftVar: string;
  readonly rightVar: string;
  readonly leftIndex: number;
  readonly rightIndex: number;
}

export interface DetectedStructure {
  readonly heapId: string;
  readonly suggestedKind: StructureViewKind;
  /** Pointer badges bound to 1D indices (Array / Heap / Queue / Stack) */
  readonly indexPointers: readonly PointerBadge[];
  /** Sliding window shaded bands for Array view */
  readonly windows: readonly SlidingWindowBand[];
  /** 2D row/col pointer highlights for Grid view */
  readonly gridHighlights: readonly GridCellHighlight[];
  /** Named row/col scalar indices on Grid edges */
  readonly gridRowPointers: readonly PointerBadge[];
  readonly gridColPointers: readonly PointerBadge[];
  /** Map from node heapId -> stack pointers referencing that node (Linked List / Tree) */
  readonly nodePointers: Readonly<Record<string, readonly PointerBadge[]>>;
  /** Graph BFS/DFS node states keyed by node label */
  readonly graphStates?: {
    readonly current: ReadonlySet<string>;
    readonly waiting: ReadonlySet<string>;
    readonly visited: ReadonlySet<string>;
  };
}

export function formatTraceValue(val: TraceValue | undefined): string {
  if (!val) return 'None';
  switch (val.kind) {
    case 'int':
      return String(val.value);
    case 'float':
      return Number.isInteger(val.value)
        ? `${val.value}.0`
        : String(Number(val.value.toFixed(6)));
    case 'str':
      return JSON.stringify(val.value);
    case 'bool':
      return val.value ? 'True' : 'False';
    case 'null':
      return val.label;
    case 'fn':
      return val.name;
    case 'class':
      return `class ${val.name}`;
    case 'ref':
      return `→ #${val.heapId}`;
    case 'other':
      return val.repr;
  }
}

export function formatTraceValueForLang(
  val: TraceValue | undefined,
  lang: StepThroughLanguage,
): string {
  if (!val) {
    if (lang === 'python') return 'None';
    if (lang === 'c') return 'NULL';
    if (lang === 'cpp') return 'nullptr';
    return 'undefined';
  }
  if (val.kind === 'bool') {
    if (lang === 'python') return val.value ? 'True' : 'False';
    return val.value ? 'true' : 'false';
  }
  return formatTraceValue(val);
}

export function isScalarTraceValue(val: TraceValue | undefined): boolean {
  if (!val) return false;
  return (
    val.kind === 'int' ||
    val.kind === 'float' ||
    val.kind === 'str' ||
    val.kind === 'bool' ||
    val.kind === 'null'
  );
}

export function traceValuesEqual(
  a: TraceValue | undefined,
  b: TraceValue | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'int':
    case 'float':
      return a.value === (b as typeof a).value;
    case 'str':
      return a.value === (b as typeof a).value;
    case 'bool':
      return a.value === (b as typeof a).value;
    case 'null':
      return a.label === (b as typeof a).label;
    case 'fn':
    case 'class':
      return a.name === (b as typeof a).name;
    case 'ref':
      return a.heapId === (b as typeof a).heapId;
    case 'other':
      return a.repr === (b as typeof a).repr;
  }
}
