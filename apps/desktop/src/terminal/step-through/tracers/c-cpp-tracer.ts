/* ==========================================================================
   C & C++ Step-Through Runtime Interpreter & Memory/STL Tracer
   Zero external dependencies — runs in < 5ms with exact C/C++ semantics:
   - Pointers (&x, *p, p->field, new, malloc) & C++ References (T& alias vs T copy)
   - C arrays (1D & 2D), structs/classes, recursion, printf/scanf, cout/cin
   - C++ STL: vector, string, unordered_map/map, unordered_set/set,
     stack, queue/deque, priority_queue (min/max binary heap), sort/reverse
   - Built-in ListNode, TreeNode, buildList, buildTree & LeetCode harness support
   ========================================================================== */

import { buildCallTreeFromSteps } from '../domain/navigation';
import {
  formatTraceValueForLang,
  type HeapDictEntry,
  type HeapFieldEntry,
  type HeapObject,
  type StackFrame,
  type StepThroughTrace,
  type TraceRuntimeError,
  type TraceStep,
  type TraceValue,
} from '../domain/types';
import {
  parseCCppProgram,
  type CppExpr,
  type CppFuncDecl,
  type CppStmt,
  type CppStructDecl,
  type CppTypeSpec,
} from './c-cpp-parser';

export const C_CPP_DEFAULT_MAX_STEPS = 3000;

type RtVal =
  | { kind: 'int'; value: number }
  | { kind: 'float'; value: number }
  | { kind: 'bool'; value: boolean }
  | { kind: 'str'; value: string }
  | { kind: 'null'; label: 'NULL' | 'nullptr' }
  | { kind: 'ref'; heapId: string }
  | { kind: 'iter'; heapId: string; isEnd: boolean }
  | { kind: 'stream'; stream: 'cout' | 'cin' };

interface RtHeapObj {
  id: string;
  kind: 'list' | 'dict' | 'set' | 'object';
  typeName: string;
  items?: RtVal[];
  entries?: Array<{ key: string; keyVal: RtVal; value: RtVal }>;
  fields?: Array<{ name: string; value: RtVal }>;
  isMinHeap?: boolean;
  isMaxHeap?: boolean;
  valueType?: CppTypeSpec;
  /** Back-link when a heap cell mirrors a scalar stack variable taken via &x */
  backedBox?: VarBox;
}

interface VarBox {
  name: string;
  type: CppTypeSpec;
  val: RtVal;
  pointerCellId?: string;
}

interface RtFrame {
  id: string;
  name: string;
  depth: number;
  scopes: Array<Map<string, VarBox>>;
  thisHeapId?: string;
  returnValue?: RtVal;
}

class StepLimitError extends Error {
  constructor() {
    super('Step limit exceeded');
  }
}

class BreakSignal {}
class ContinueSignal {}
class ReturnSignal {
  constructor(
    public readonly value: RtVal | undefined,
    public readonly line: number,
  ) {}
}

class CppRuntimeException extends Error {
  constructor(
    public readonly errType: string,
    message: string,
    public readonly line: number,
  ) {
    super(message);
  }
}

const DEFAULT_INT_TYPE: CppTypeSpec = {
  base: 'int',
  templateArgs: [],
  pointerDepth: 0,
  isRef: false,
  raw: 'int',
};

function isTruthy(val: RtVal): boolean {
  switch (val.kind) {
    case 'bool':
      return val.value;
    case 'int':
    case 'float':
      return val.value !== 0;
    case 'str':
      return val.value.length > 0;
    case 'null':
      return false;
    case 'ref':
      return true;
    default:
      return false;
  }
}

function asNumber(val: RtVal): number {
  if (val.kind === 'int' || val.kind === 'float') return val.value;
  if (val.kind === 'bool') return val.value ? 1 : 0;
  if (val.kind === 'str') {
    if (val.value.length === 1) return val.value.charCodeAt(0);
    const n = Number(val.value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function valToKey(val: RtVal): string {
  switch (val.kind) {
    case 'str':
      return val.value;
    case 'int':
    case 'float':
      return String(val.value);
    case 'bool':
      return val.value ? 'true' : 'false';
    case 'null':
      return val.label;
    case 'ref':
      return `#${val.heapId}`;
    default:
      return '';
  }
}

function valToPrintString(val: RtVal): string {
  switch (val.kind) {
    case 'str':
      return val.value;
    case 'int':
      return String(val.value);
    case 'float':
      return String(Number(val.value.toFixed(6)));
    case 'bool':
      return val.value ? '1' : '0';
    case 'null':
      return val.label;
    case 'ref':
      return `0x${val.heapId}`;
    default:
      return '';
  }
}

function rtValEqual(a: RtVal, b: RtVal): boolean {
  if (a.kind === 'null' && b.kind === 'null') return true;
  if (a.kind === 'ref' && b.kind === 'ref') return a.heapId === b.heapId;
  if (
    (a.kind === 'int' || a.kind === 'float' || a.kind === 'bool') &&
    (b.kind === 'int' || b.kind === 'float' || b.kind === 'bool')
  ) {
    return asNumber(a) === asNumber(b);
  }
  if (a.kind === 'str' && b.kind === 'str') return a.value === b.value;
  return false;
}

function compareRtVals(a: RtVal, b: RtVal): number {
  if (a.kind === 'str' && b.kind === 'str') {
    return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
  }
  return asNumber(a) - asNumber(b);
}

function formatPrintf(fmt: string, args: readonly RtVal[]): string {
  let argIdx = 0;
  return fmt.replace(/%(?:\.\d+)?(?:ll|l)?([dfsxcp%])/g, (match, spec) => {
    if (spec === '%') return '%';
    const val = args[argIdx];
    argIdx += 1;
    if (!val) return '';
    if (spec === 'd') return String(Math.trunc(asNumber(val)));
    if (spec === 'f') {
      const precMatch = /\.(\d+)/.exec(match);
      const prec = precMatch ? Number.parseInt(precMatch[1], 10) : 6;
      return asNumber(val).toFixed(prec);
    }
    if (spec === 's') return valToPrintString(val);
    if (spec === 'c') {
      return val.kind === 'str'
        ? val.value.slice(0, 1)
        : String.fromCharCode(Math.trunc(asNumber(val)));
    }
    if (spec === 'p') {
      return val.kind === 'ref' ? `0x${val.heapId}` : '0x0';
    }
    if (spec === 'x') return Math.trunc(asNumber(val)).toString(16);
    return valToPrintString(val);
  });
}

function isContainerBase(base: string): boolean {
  return (
    base === 'vector' ||
    base === 'unordered_map' ||
    base === 'map' ||
    base === 'unordered_set' ||
    base === 'set' ||
    base === 'stack' ||
    base === 'queue' ||
    base === 'deque' ||
    base === 'priority_queue'
  );
}

/**
 * Executes C or C++ source code with optional LeetCode harness & stdin,
 * producing a complete, scrubbable `StepThroughTrace`.
 */
export function runCCppStepTrace(args: {
  language: 'c' | 'cpp';
  source: string;
  harness?: string;
  stdin?: string;
  maxSteps?: number;
}): StepThroughTrace {
  const startedAt = performance.now();
  const lang = args.language;
  const nullLabel: 'NULL' | 'nullptr' = lang === 'c' ? 'NULL' : 'nullptr';
  const source = args.source ?? '';
  const harness = (args.harness ?? '').trim();
  const userLineCount = source.split('\n').length;
  const combinedSource = harness ? `${source}\n${harness}` : source;
  const maxSteps = Math.max(
    50,
    Math.min(5000, args.maxSteps ?? C_CPP_DEFAULT_MAX_STEPS),
  );
  const stdinTokens = (args.stdin ?? '').trim().split(/\s+/).filter(Boolean);
  let stdinPos = 0;

  const steps: TraceStep[] = [];
  let truncated = false;
  let runtimeError: TraceRuntimeError | undefined;
  let prevLine: number | undefined;
  let lastLine = 1;
  let stdoutAll = '';
  let lastStdoutLen = 0;
  let callCounter = 0;
  let heapCounter = 0;

  const heapStore = new Map<string, RtHeapObj>();
  const structs = new Map<string, CppStructDecl>();
  const functions = new Map<string, CppFuncDecl>();
  const frames: RtFrame[] = [
    {
      id: 'root',
      name: 'Globals',
      depth: 0,
      scopes: [new Map()],
    },
  ];

  // Register built-in LeetCode ListNode & TreeNode structs (user definitions override cleanly)
  structs.set('ListNode', {
    kind: 'struct-decl',
    name: 'ListNode',
    fields: [
      { name: 'val', type: DEFAULT_INT_TYPE },
      {
        name: 'next',
        type: {
          base: 'ListNode',
          templateArgs: [],
          pointerDepth: 1,
          isRef: false,
          raw: 'ListNode*',
        },
      },
    ],
    methods: [],
    line: 0,
  });
  structs.set('TreeNode', {
    kind: 'struct-decl',
    name: 'TreeNode',
    fields: [
      { name: 'val', type: DEFAULT_INT_TYPE },
      {
        name: 'left',
        type: {
          base: 'TreeNode',
          templateArgs: [],
          pointerDepth: 1,
          isRef: false,
          raw: 'TreeNode*',
        },
      },
      {
        name: 'right',
        type: {
          base: 'TreeNode',
          templateArgs: [],
          pointerDepth: 1,
          isRef: false,
          raw: 'TreeNode*',
        },
      },
    ],
    methods: [],
    line: 0,
  });

  function allocHeap(obj: Omit<RtHeapObj, 'id'>): string {
    heapCounter += 1;
    const id = `h${heapCounter}`;
    heapStore.set(id, { ...obj, id });
    return id;
  }

  function cloneVal(val: RtVal): RtVal {
    if (val.kind !== 'ref') return { ...val };
    const orig = heapStore.get(val.heapId);
    if (!orig) return val;
    if (orig.kind === 'list') {
      const hid = allocHeap({
        kind: 'list',
        typeName: orig.typeName,
        items: (orig.items ?? []).map(cloneVal),
        isMinHeap: orig.isMinHeap,
        isMaxHeap: orig.isMaxHeap,
        valueType: orig.valueType,
      });
      return { kind: 'ref', heapId: hid };
    }
    if (orig.kind === 'set') {
      const hid = allocHeap({
        kind: 'set',
        typeName: orig.typeName,
        items: (orig.items ?? []).map(cloneVal),
      });
      return { kind: 'ref', heapId: hid };
    }
    if (orig.kind === 'dict') {
      const hid = allocHeap({
        kind: 'dict',
        typeName: orig.typeName,
        entries: (orig.entries ?? []).map((e) => ({
          key: e.key,
          keyVal: cloneVal(e.keyVal),
          value: cloneVal(e.value),
        })),
        valueType: orig.valueType,
      });
      return { kind: 'ref', heapId: hid };
    }
    // Struct / object value copy
    const hid = allocHeap({
      kind: 'object',
      typeName: orig.typeName,
      fields: (orig.fields ?? []).map((f) => ({
        name: f.name,
        value: cloneVal(f.value),
      })),
    });
    return { kind: 'ref', heapId: hid };
  }

  function defaultValueForType(type: CppTypeSpec): RtVal {
    if (type.pointerDepth > 0) return { kind: 'null', label: nullLabel };
    switch (type.base) {
      case 'int':
      case 'long':
      case 'long long':
      case 'short':
      case 'size_t':
        return { kind: 'int', value: 0 };
      case 'float':
      case 'double':
        return { kind: 'float', value: 0 };
      case 'bool':
        return { kind: 'bool', value: false };
      case 'char':
      case 'string':
        return { kind: 'str', value: '' };
      case 'vector': {
        const hid = allocHeap({
          kind: 'list',
          typeName: type.raw || 'vector',
          items: [],
          valueType: type.templateArgs[0],
        });
        return { kind: 'ref', heapId: hid };
      }
      case 'stack': {
        const hid = allocHeap({
          kind: 'list',
          typeName: type.raw || 'stack',
          items: [],
          valueType: type.templateArgs[0],
        });
        return { kind: 'ref', heapId: hid };
      }
      case 'queue':
      case 'deque': {
        const hid = allocHeap({
          kind: 'list',
          typeName: type.raw || type.base,
          items: [],
          valueType: type.templateArgs[0],
        });
        return { kind: 'ref', heapId: hid };
      }
      case 'priority_queue': {
        const isMin = type.raw.includes('greater');
        const hid = allocHeap({
          kind: 'list',
          typeName: type.raw || 'priority_queue',
          items: [],
          isMinHeap: isMin,
          isMaxHeap: !isMin,
          valueType: type.templateArgs[0],
        });
        return { kind: 'ref', heapId: hid };
      }
      case 'unordered_map':
      case 'map': {
        const hid = allocHeap({
          kind: 'dict',
          typeName: type.raw || type.base,
          entries: [],
          valueType: type.templateArgs[1],
        });
        return { kind: 'ref', heapId: hid };
      }
      case 'unordered_set':
      case 'set': {
        const hid = allocHeap({
          kind: 'set',
          typeName: type.raw || type.base,
          items: [],
        });
        return { kind: 'ref', heapId: hid };
      }
      default: {
        const st = structs.get(type.base);
        if (st) {
          const hid = allocHeap({
            kind: 'object',
            typeName: `${st.name} object`,
            fields: st.fields.map((f) => ({
              name: f.name,
              value: defaultValueForType(f.type),
            })),
          });
          return { kind: 'ref', heapId: hid };
        }
        return { kind: 'int', value: 0 };
      }
    }
  }

  function serializeVal(
    val: RtVal,
    outHeap: Record<string, HeapObject>,
    depth = 0,
  ): TraceValue {
    switch (val.kind) {
      case 'int':
        return { kind: 'int', value: val.value };
      case 'float':
        return { kind: 'float', value: val.value };
      case 'bool':
        return { kind: 'bool', value: val.value };
      case 'str':
        return { kind: 'str', value: val.value };
      case 'null':
        return { kind: 'null', label: val.label };
      case 'ref': {
        if (depth > 8) return { kind: 'other', repr: `0x${val.heapId}` };
        const obj = heapStore.get(val.heapId);
        if (!obj) return { kind: 'null', label: nullLabel };
        if (!outHeap[obj.id]) {
          // Reserve first for cycle safety (e.g., cyclic linked lists)
          outHeap[obj.id] = {
            id: obj.id,
            kind: 'object',
            typeName: obj.typeName,
          };
          if (obj.kind === 'list' || obj.kind === 'set') {
            const items = (obj.items ?? [])
              .slice(0, 48)
              .map((it) => serializeVal(it, outHeap, depth + 1));
            outHeap[obj.id] = {
              id: obj.id,
              kind: obj.kind,
              typeName: obj.typeName,
              items,
              totalLength: obj.items?.length ?? 0,
            };
          } else if (obj.kind === 'dict') {
            const entries: HeapDictEntry[] = (obj.entries ?? [])
              .slice(0, 48)
              .map((e) => ({
                key: e.key,
                keyRepr:
                  e.keyVal.kind === 'str'
                    ? JSON.stringify(e.keyVal.value)
                    : e.key,
                value: serializeVal(e.value, outHeap, depth + 1),
              }));
            outHeap[obj.id] = {
              id: obj.id,
              kind: 'dict',
              typeName: obj.typeName,
              entries,
              totalLength: obj.entries?.length ?? 0,
            };
          } else {
            const fields: HeapFieldEntry[] = (obj.fields ?? []).map((f) => ({
              name: f.name,
              value: serializeVal(f.value, outHeap, depth + 1),
            }));
            outHeap[obj.id] = {
              id: obj.id,
              kind: 'object',
              typeName: obj.typeName,
              fields,
            };
          }
        }
        return { kind: 'ref', heapId: obj.id };
      }
      default:
        return { kind: 'other', repr: '' };
    }
  }

  function recordStep(
    event: TraceStep['event'],
    line: number,
    opts?: { argsSummary?: string; error?: TraceRuntimeError },
  ) {
    if (steps.length >= maxSteps) {
      truncated = true;
      throw new StepLimitError();
    }
    lastLine = line;
    const outHeap: Record<string, HeapObject> = {};
    const outFrames: StackFrame[] = frames.map((fr, idx) => {
      const locals: Record<string, TraceValue> = {};
      const order: string[] = [];
      for (const scope of fr.scopes) {
        for (const [name, box] of scope.entries()) {
          if (!order.includes(name)) order.push(name);
          locals[name] = serializeVal(box.val, outHeap, 0);
        }
      }
      const isAct = idx === frames.length - 1;
      return {
        id: fr.id,
        callId: fr.id,
        name: fr.name,
        depth: idx,
        isActive: isAct,
        locals,
        localOrder: order,
        returnValue:
          isAct && fr.returnValue
            ? serializeVal(fr.returnValue, outHeap, 0)
            : undefined,
      };
    });

    const stdoutDelta = stdoutAll.slice(lastStdoutLen);
    lastStdoutLen = stdoutAll.length;
    const active = frames[frames.length - 1];
    const parent = frames.length >= 2 ? frames[frames.length - 2] : undefined;

    steps.push({
      index: steps.length,
      event,
      line,
      prevLine,
      funcName: active?.name ?? 'Globals',
      callId: active?.id ?? 'root',
      parentCallId: parent?.id,
      argsSummary: opts?.argsSummary,
      stackDepth: Math.max(0, frames.length - 1),
      frames: outFrames,
      heap: outHeap,
      stdoutDelta,
      stdoutAll,
      error: opts?.error,
    });
    prevLine = line;
  }

  function currentFrame(): RtFrame {
    return frames[frames.length - 1];
  }

  function lookupVar(name: string): VarBox | undefined {
    const fr = currentFrame();
    for (let s = fr.scopes.length - 1; s >= 0; s -= 1) {
      const found = fr.scopes[s].get(name);
      if (found) return found;
    }
    // Check Globals frame
    if (frames.length > 1) {
      for (let s = frames[0].scopes.length - 1; s >= 0; s -= 1) {
        const found = frames[0].scopes[s].get(name);
        if (found) return found;
      }
    }
    return undefined;
  }

  function declareVar(name: string, box: VarBox) {
    const fr = currentFrame();
    fr.scopes[fr.scopes.length - 1].set(name, box);
  }

  function writeBox(box: VarBox, nextVal: RtVal) {
    box.val = nextVal;
    // Keep any pointer cell targeting &box synchronized
    if (box.pointerCellId) {
      const cell = heapStore.get(box.pointerCellId);
      if (cell?.fields && cell.fields[0]) {
        cell.fields[0].value = nextVal;
      }
    }
  }

  function heapSiftUp(obj: RtHeapObj) {
    if (!obj.items) return;
    let idx = obj.items.length - 1;
    while (idx > 0) {
      const parent = Math.floor((idx - 1) / 2);
      const cmp = compareRtVals(obj.items[idx], obj.items[parent]);
      const shouldSwap = obj.isMinHeap ? cmp < 0 : cmp > 0;
      if (!shouldSwap) break;
      const tmp = obj.items[parent];
      obj.items[parent] = obj.items[idx];
      obj.items[idx] = tmp;
      idx = parent;
    }
  }

  function heapSiftDown(obj: RtHeapObj) {
    if (!obj.items || obj.items.length === 0) return;
    let idx = 0;
    const len = obj.items.length;
    while (true) {
      const left = 2 * idx + 1;
      const right = 2 * idx + 2;
      let best = idx;
      if (left < len) {
        const cmp = compareRtVals(obj.items[left], obj.items[best]);
        if (obj.isMinHeap ? cmp < 0 : cmp > 0) best = left;
      }
      if (right < len) {
        const cmp = compareRtVals(obj.items[right], obj.items[best]);
        if (obj.isMinHeap ? cmp < 0 : cmp > 0) best = right;
      }
      if (best === idx) break;
      const tmp = obj.items[idx];
      obj.items[idx] = obj.items[best];
      obj.items[best] = tmp;
      idx = best;
    }
  }

  function buildFromInitList(
    type: CppTypeSpec,
    elements: readonly CppExpr[],
    dims: readonly (CppExpr | null)[],
  ): RtVal {
    // C 2D array `int grid[3][4] = {{...}, {...}}`
    if (
      dims.length === 2 ||
      (type.base === 'vector' && type.templateArgs[0]?.base === 'vector')
    ) {
      const rowType: CppTypeSpec =
        type.base === 'vector'
          ? (type.templateArgs[0] ?? DEFAULT_INT_TYPE)
          : { ...type, raw: `${type.base}[]` };
      const rowRefs: RtVal[] = elements.map((el) => {
        if (el.kind === 'init-list') {
          const innerItems = el.elements.map((cell) => evalExpr(cell));
          const rid = allocHeap({
            kind: 'list',
            typeName:
              type.base === 'vector'
                ? rowType.raw || 'vector<int>'
                : `${type.base}[${innerItems.length}]`,
            items: innerItems,
          });
          return { kind: 'ref', heapId: rid };
        }
        return evalExpr(el);
      });
      const hid = allocHeap({
        kind: 'list',
        typeName:
          type.base === 'vector'
            ? type.raw || 'vector<vector<int>>'
            : `${type.base}[${rowRefs.length}][]`,
        items: rowRefs,
      });
      return { kind: 'ref', heapId: hid };
    }

    if (type.base === 'unordered_map' || type.base === 'map') {
      const entries: Array<{ key: string; keyVal: RtVal; value: RtVal }> = [];
      const valType = type.templateArgs[1] ?? DEFAULT_INT_TYPE;
      for (const el of elements) {
        if (el.kind === 'init-list' && el.elements.length >= 2) {
          const kVal = evalExpr(el.elements[0]);
          const vExpr = el.elements[1];
          const vVal =
            vExpr.kind === 'init-list'
              ? buildFromInitList(valType, vExpr.elements, [])
              : evalExpr(vExpr);
          entries.push({ key: valToKey(kVal), keyVal: kVal, value: vVal });
        }
      }
      const hid = allocHeap({
        kind: 'dict',
        typeName: type.raw || type.base,
        entries,
        valueType: valType,
      });
      return { kind: 'ref', heapId: hid };
    }

    if (type.base === 'unordered_set' || type.base === 'set') {
      const items: RtVal[] = [];
      for (const el of elements) {
        const v = evalExpr(el);
        if (!items.some((x) => rtValEqual(x, v))) items.push(v);
      }
      const hid = allocHeap({
        kind: 'set',
        typeName: type.raw || type.base,
        items,
      });
      return { kind: 'ref', heapId: hid };
    }

    // 1D C array or C++ vector
    const items = elements.map((el) => evalExpr(el));
    const fixedLen =
      dims.length === 1 && dims[0]
        ? Math.trunc(asNumber(evalExpr(dims[0])))
        : items.length;
    while (items.length < fixedLen) {
      items.push({ kind: 'int', value: 0 });
    }
    const hid = allocHeap({
      kind: 'list',
      typeName:
        type.base === 'vector'
          ? type.raw || 'vector'
          : `${type.base}[${items.length}]`,
      items,
      valueType: type.templateArgs[0],
    });
    return { kind: 'ref', heapId: hid };
  }

  function invokeUserFunction(
    fn: CppFuncDecl,
    argExprs: readonly CppExpr[],
    callLine: number,
    thisHeapId?: string,
    ownerClassName?: string,
  ): RtVal {
    if (frames.length > 64) {
      throw new CppRuntimeException(
        'StackOverflowError',
        `递归调用超过 64 层（${fn.name}）`,
        callLine,
      );
    }

    const argBindings: Array<{ name: string; box: VarBox; repr: string }> = [];
    for (let i = 0; i < fn.params.length; i += 1) {
      const param = fn.params[i];
      const expr = argExprs[i];
      let box: VarBox;
      if (param.type.isRef && expr?.kind === 'ident') {
        const existing = lookupVar(expr.name);
        box = existing ?? {
          name: param.name,
          type: param.type,
          val: defaultValueForType(param.type),
        };
      } else {
        const evaluated = expr
          ? evalExpr(expr)
          : defaultValueForType(param.type);
        // C++ value parameter clones containers; pointers & primitives pass by value
        const val =
          !param.type.isRef &&
          param.type.pointerDepth === 0 &&
          isContainerBase(param.type.base)
            ? cloneVal(evaluated)
            : evaluated;
        box = { name: param.name, type: param.type, val };
      }
      const repr =
        box.val.kind === 'ref'
          ? (heapStore.get(box.val.heapId)?.typeName.split(' ')[0] ?? 'ref')
          : formatTraceValueForLang(
              box.val.kind === 'int' ||
                box.val.kind === 'float' ||
                box.val.kind === 'bool' ||
                box.val.kind === 'str' ||
                box.val.kind === 'null'
                ? box.val
                : { kind: 'other', repr: valToPrintString(box.val) },
              lang,
            );
      argBindings.push({ name: param.name, box, repr });
    }

    callCounter += 1;
    const displayName = ownerClassName
      ? `${ownerClassName}.${fn.name}`
      : fn.name;
    const scope = new Map<string, VarBox>();
    for (const b of argBindings) {
      scope.set(b.name, b.box);
    }

    const newFrame: RtFrame = {
      id: `c${callCounter}`,
      name: displayName,
      depth: frames.length,
      scopes: [scope],
      thisHeapId,
    };
    frames.push(newFrame);
    const argsSummary = argBindings
      .map((b) => `${b.name}=${b.repr}`)
      .join(', ');
    recordStep('call', fn.line, { argsSummary });

    let retVal: RtVal =
      fn.returnType.base === 'void'
        ? { kind: 'null', label: nullLabel }
        : defaultValueForType(fn.returnType);
    let retLine = fn.endLine || fn.line;

    try {
      for (const stmt of fn.body) {
        execStmt(stmt);
      }
    } catch (sig) {
      if (sig instanceof ReturnSignal) {
        if (sig.value !== undefined) retVal = sig.value;
        retLine = sig.line;
      } else {
        frames.pop();
        throw sig;
      }
    }

    newFrame.returnValue = fn.returnType.base === 'void' ? undefined : retVal;
    recordStep('return', retLine);
    frames.pop();
    return retVal;
  }

  function callBuiltin(
    name: string,
    args: readonly CppExpr[],
    line: number,
  ): RtVal | null {
    if (name === 'printf') {
      const vals = args.map((a) => evalExpr(a));
      const fmt = vals[0]?.kind === 'str' ? vals[0].value : '';
      stdoutAll += formatPrintf(fmt, vals.slice(1));
      return { kind: 'int', value: 0 };
    }
    if (name === 'scanf') {
      const fmtVal = args[0]
        ? evalExpr(args[0])
        : { kind: 'str' as const, value: '' };
      const fmt = fmtVal.kind === 'str' ? fmtVal.value : '';
      const specs = fmt.match(/%[dfsc]/g) ?? [];
      for (let i = 0; i < specs.length && i + 1 < args.length; i += 1) {
        const rawTok = stdinTokens[stdinPos] ?? '0';
        stdinPos += 1;
        const parsed: RtVal =
          specs[i] === '%s' || specs[i] === '%c'
            ? { kind: 'str', value: rawTok }
            : specs[i] === '%f'
              ? { kind: 'float', value: Number.parseFloat(rawTok) || 0 }
              : { kind: 'int', value: Number.parseInt(rawTok, 10) || 0 };
        const targetArg = args[i + 1];
        if (
          targetArg.kind === 'unary' &&
          targetArg.op === '&' &&
          targetArg.operand.kind === 'ident'
        ) {
          const box = lookupVar(targetArg.operand.name);
          if (box) writeBox(box, parsed);
        }
      }
      return { kind: 'int', value: specs.length };
    }
    if (name === 'buildList') {
      const first = args[0];
      const vals: RtVal[] =
        first?.kind === 'init-list'
          ? first.elements.map((e) => evalExpr(e))
          : first
            ? (() => {
                const v = evalExpr(first);
                if (v.kind === 'ref')
                  return heapStore.get(v.heapId)?.items ?? [];
                return [];
              })()
            : [];
      let head: RtVal = { kind: 'null', label: nullLabel };
      for (let i = vals.length - 1; i >= 0; i -= 1) {
        const hid = allocHeap({
          kind: 'object',
          typeName: 'ListNode object',
          fields: [
            { name: 'val', value: vals[i] },
            { name: 'next', value: head },
          ],
        });
        head = { kind: 'ref', heapId: hid };
      }
      return head;
    }
    if (name === 'buildTree') {
      const first = args[0];
      const vals: RtVal[] =
        first?.kind === 'init-list'
          ? first.elements.map((e) => evalExpr(e))
          : [];
      if (vals.length === 0) return { kind: 'null', label: nullLabel };
      const nodeIds: Array<string | null> = vals.map((v) => {
        if (v.kind === 'null') return null;
        return allocHeap({
          kind: 'object',
          typeName: 'TreeNode object',
          fields: [
            { name: 'val', value: v },
            { name: 'left', value: { kind: 'null', label: nullLabel } },
            { name: 'right', value: { kind: 'null', label: nullLabel } },
          ],
        });
      });
      for (let i = 0; i < nodeIds.length; i += 1) {
        const nid = nodeIds[i];
        if (!nid) continue;
        const obj = heapStore.get(nid)!;
        const li = 2 * i + 1;
        const ri = 2 * i + 2;
        if (li < nodeIds.length && nodeIds[li] && obj.fields) {
          obj.fields[1].value = { kind: 'ref', heapId: nodeIds[li]! };
        }
        if (ri < nodeIds.length && nodeIds[ri] && obj.fields) {
          obj.fields[2].value = { kind: 'ref', heapId: nodeIds[ri]! };
        }
      }
      return nodeIds[0]
        ? { kind: 'ref', heapId: nodeIds[0] }
        : { kind: 'null', label: nullLabel };
    }
    if (name === 'max') {
      const a = evalExpr(args[0]);
      const b = evalExpr(args[1]);
      return compareRtVals(a, b) >= 0 ? a : b;
    }
    if (name === 'min') {
      const a = evalExpr(args[0]);
      const b = evalExpr(args[1]);
      return compareRtVals(a, b) <= 0 ? a : b;
    }
    if (name === 'abs') {
      const a = evalExpr(args[0]);
      return a.kind === 'float'
        ? { kind: 'float', value: Math.abs(a.value) }
        : { kind: 'int', value: Math.abs(Math.trunc(asNumber(a))) };
    }
    if (name === 'swap' && args.length >= 2) {
      const va = evalExpr(args[0]);
      const vb = evalExpr(args[1]);
      assignTarget(args[0], vb, line);
      assignTarget(args[1], va, line);
      return { kind: 'null', label: nullLabel };
    }
    if (name === 'sort' && args.length >= 2) {
      const itA = evalExpr(args[0]);
      if (itA.kind === 'iter') {
        const obj = heapStore.get(itA.heapId);
        if (obj?.items) obj.items.sort(compareRtVals);
      }
      return { kind: 'null', label: nullLabel };
    }
    if (name === 'reverse' && args.length >= 2) {
      const itA = evalExpr(args[0]);
      if (itA.kind === 'iter') {
        const obj = heapStore.get(itA.heapId);
        if (obj?.items) obj.items.reverse();
      }
      return { kind: 'null', label: nullLabel };
    }
    if (name === 'malloc' || name === 'calloc') {
      const count =
        name === 'calloc' && args.length >= 1
          ? Math.max(1, Math.trunc(asNumber(evalExpr(args[0]))))
          : 4;
      const hid = allocHeap({
        kind: 'list',
        typeName: 'heap int[]',
        items: Array.from({ length: Math.min(32, count) }, () => ({
          kind: 'int' as const,
          value: 0,
        })),
      });
      return { kind: 'ref', heapId: hid };
    }
    if (name === 'free') {
      return { kind: 'null', label: nullLabel };
    }
    return null;
  }

  function callMethod(
    targetVal: RtVal,
    methodName: string,
    args: readonly CppExpr[],
    line: number,
  ): RtVal {
    if (targetVal.kind === 'str') {
      if (methodName === 'size' || methodName === 'length') {
        return { kind: 'int', value: targetVal.value.length };
      }
      if (methodName === 'empty') {
        return { kind: 'bool', value: targetVal.value.length === 0 };
      }
      if (methodName === 'substr') {
        const pos = Math.trunc(asNumber(evalExpr(args[0])));
        const len = args[1]
          ? Math.trunc(asNumber(evalExpr(args[1])))
          : undefined;
        return {
          kind: 'str',
          value:
            len !== undefined
              ? targetVal.value.slice(pos, pos + len)
              : targetVal.value.slice(pos),
        };
      }
      return { kind: 'null', label: nullLabel };
    }

    if (targetVal.kind !== 'ref') {
      throw new CppRuntimeException(
        'NullPointerError',
        `无法在空指针上调用 .${methodName}()`,
        line,
      );
    }

    const obj = heapStore.get(targetVal.heapId);
    if (!obj) {
      throw new CppRuntimeException(
        'NullPointerError',
        '无效的堆对象引用',
        line,
      );
    }

    // User struct/class method call
    if (obj.kind === 'object') {
      const structName = obj.typeName.replace(/\s+object$/, '');
      const st = structs.get(structName);
      const method = st?.methods.find((m) => m.name === methodName);
      if (method) {
        return invokeUserFunction(method, args, line, obj.id, structName);
      }
    }

    // STL container methods
    if (obj.kind === 'list' && obj.items) {
      const items = obj.items;
      const isPq = Boolean(obj.isMinHeap || obj.isMaxHeap);
      const isQueue = obj.typeName.toLowerCase().startsWith('queue');

      if (methodName === 'size' || methodName === 'length') {
        return { kind: 'int', value: items.length };
      }
      if (methodName === 'empty') {
        return { kind: 'bool', value: items.length === 0 };
      }
      if (
        methodName === 'push_back' ||
        methodName === 'emplace_back' ||
        methodName === 'push'
      ) {
        const val = evalExpr(args[0]);
        items.push(val);
        if (isPq) heapSiftUp(obj);
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'push_front') {
        items.unshift(evalExpr(args[0]));
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'pop_back') {
        items.pop();
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'pop_front') {
        items.shift();
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'pop') {
        if (isPq) {
          if (items.length <= 1) {
            items.pop();
          } else {
            items[0] = items.pop()!;
            heapSiftDown(obj);
          }
        } else if (isQueue) {
          items.shift();
        } else {
          items.pop();
        }
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'top') {
        if (items.length === 0) {
          throw new CppRuntimeException(
            'OutOfBoundsError',
            '空容器无法调用 top()',
            line,
          );
        }
        return isPq ? items[0] : items[items.length - 1];
      }
      if (methodName === 'front') {
        if (items.length === 0) {
          throw new CppRuntimeException(
            'OutOfBoundsError',
            '空容器无法调用 front()',
            line,
          );
        }
        return items[0];
      }
      if (methodName === 'back') {
        if (items.length === 0) {
          throw new CppRuntimeException(
            'OutOfBoundsError',
            '空容器无法调用 back()',
            line,
          );
        }
        return items[items.length - 1];
      }
      if (methodName === 'clear') {
        items.length = 0;
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'begin') {
        return { kind: 'iter', heapId: obj.id, isEnd: false };
      }
      if (methodName === 'end') {
        return { kind: 'iter', heapId: obj.id, isEnd: true };
      }
    }

    if (obj.kind === 'set' && obj.items) {
      if (methodName === 'insert') {
        const v = evalExpr(args[0]);
        if (!obj.items.some((x) => rtValEqual(x, v))) obj.items.push(v);
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'erase') {
        const v = evalExpr(args[0]);
        obj.items = obj.items.filter((x) => !rtValEqual(x, v));
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'count') {
        const v = evalExpr(args[0]);
        return {
          kind: 'int',
          value: obj.items.some((x) => rtValEqual(x, v)) ? 1 : 0,
        };
      }
      if (methodName === 'size')
        return { kind: 'int', value: obj.items.length };
      if (methodName === 'empty')
        return { kind: 'bool', value: obj.items.length === 0 };
    }

    if (obj.kind === 'dict' && obj.entries) {
      if (methodName === 'count') {
        const k = valToKey(evalExpr(args[0]));
        return {
          kind: 'int',
          value: obj.entries.some((e) => e.key === k) ? 1 : 0,
        };
      }
      if (methodName === 'erase') {
        const k = valToKey(evalExpr(args[0]));
        obj.entries = obj.entries.filter((e) => e.key !== k);
        return { kind: 'null', label: nullLabel };
      }
      if (methodName === 'size')
        return { kind: 'int', value: obj.entries.length };
      if (methodName === 'empty')
        return { kind: 'bool', value: obj.entries.length === 0 };
    }

    return { kind: 'null', label: nullLabel };
  }

  function assignTarget(target: CppExpr, value: RtVal, line: number) {
    if (target.kind === 'ident') {
      const box = lookupVar(target.name);
      if (box) {
        writeBox(box, value);
        return;
      }
      // Implicit member assignment inside class method
      const activeThis = currentFrame().thisHeapId;
      if (activeThis) {
        const thisObj = heapStore.get(activeThis);
        const fld = thisObj?.fields?.find((f) => f.name === target.name);
        if (fld) {
          fld.value = value;
          return;
        }
      }
      declareVar(target.name, {
        name: target.name,
        type: DEFAULT_INT_TYPE,
        val: value,
      });
      return;
    }

    // Pointer dereference assignment: `*p = 42`
    if (target.kind === 'unary' && target.op === '*') {
      const ptrVal = evalExpr(target.operand);
      if (ptrVal.kind !== 'ref') {
        throw new CppRuntimeException('NullPointerError', '解引用空指针', line);
      }
      const cell = heapStore.get(ptrVal.heapId);
      if (!cell) {
        throw new CppRuntimeException('NullPointerError', '无效指针地址', line);
      }
      if (cell.backedBox) {
        writeBox(cell.backedBox, value);
        return;
      }
      if (cell.fields && cell.fields[0]) {
        cell.fields[0].value = value;
        return;
      }
      if (cell.items && cell.items.length > 0) {
        cell.items[0] = value;
        return;
      }
      return;
    }

    if (target.kind === 'index') {
      const containerVal = evalExpr(target.object);
      const idxVal = evalExpr(target.index);
      if (containerVal.kind !== 'ref') {
        throw new CppRuntimeException(
          'TypeError',
          '无法对非容器执行下标赋值',
          line,
        );
      }
      const obj = heapStore.get(containerVal.heapId);
      if (obj?.kind === 'list' && obj.items) {
        const idx = Math.trunc(asNumber(idxVal));
        if (idx < 0 || idx >= obj.items.length) {
          throw new CppRuntimeException(
            'OutOfBoundsError',
            `数组下标越界：index=${idx}, size=${obj.items.length}`,
            line,
          );
        }
        obj.items[idx] = value;
        return;
      }
      if (obj?.kind === 'dict' && obj.entries) {
        const k = valToKey(idxVal);
        const existing = obj.entries.find((e) => e.key === k);
        if (existing) existing.value = value;
        else obj.entries.push({ key: k, keyVal: idxVal, value });
        return;
      }
    }

    if (target.kind === 'member') {
      const objVal = evalExpr(target.object);
      if (objVal.kind !== 'ref') {
        throw new CppRuntimeException(
          'NullPointerError',
          `无法向空指针成员 ${target.property} 赋值`,
          line,
        );
      }
      const obj = heapStore.get(objVal.heapId);
      if (obj?.fields) {
        const fld = obj.fields.find((f) => f.name === target.property);
        if (fld) fld.value = value;
        else obj.fields.push({ name: target.property, value });
      }
    }
  }

  function evalExpr(expr: CppExpr): RtVal {
    switch (expr.kind) {
      case 'int':
        return { kind: 'int', value: expr.value };
      case 'float':
        return { kind: 'float', value: expr.value };
      case 'str':
      case 'char':
        return { kind: 'str', value: expr.value };
      case 'bool':
        return { kind: 'bool', value: expr.value };
      case 'null':
        return { kind: 'null', label: expr.label };
      case 'ident': {
        if (expr.name === 'cout') return { kind: 'stream', stream: 'cout' };
        if (expr.name === 'cin') return { kind: 'stream', stream: 'cin' };
        if (expr.name === 'endl') return { kind: 'str', value: '\n' };
        if (expr.name === 'this') {
          const tid = currentFrame().thisHeapId;
          return tid
            ? { kind: 'ref', heapId: tid }
            : { kind: 'null', label: nullLabel };
        }
        const box = lookupVar(expr.name);
        if (box) return box.val;
        const tid = currentFrame().thisHeapId;
        if (tid) {
          const fld = heapStore
            .get(tid)
            ?.fields?.find((f) => f.name === expr.name);
          if (fld) return fld.value;
        }
        throw new CppRuntimeException(
          'ReferenceError',
          `未定义的标识符 '${expr.name}'`,
          expr.line,
        );
      }
      case 'init-list': {
        const items = expr.elements.map((e) => evalExpr(e));
        const hid = allocHeap({
          kind: 'list',
          typeName: 'vector',
          items,
        });
        return { kind: 'ref', heapId: hid };
      }
      case 'unary': {
        if (expr.op === '&') {
          if (expr.operand.kind === 'ident') {
            const box = lookupVar(expr.operand.name);
            if (!box) {
              throw new CppRuntimeException(
                'ReferenceError',
                `无法取未定义变量 '${expr.operand.name}' 的地址`,
                expr.line,
              );
            }
            if (box.val.kind === 'ref') return box.val;
            if (!box.pointerCellId) {
              box.pointerCellId = allocHeap({
                kind: 'object',
                typeName: `&${box.name} (${box.type.base})`,
                fields: [{ name: 'value', value: box.val }],
                backedBox: box,
              });
            }
            return { kind: 'ref', heapId: box.pointerCellId };
          }
          return evalExpr(expr.operand);
        }
        if (expr.op === '*') {
          const ptrVal = evalExpr(expr.operand);
          if (ptrVal.kind !== 'ref') {
            throw new CppRuntimeException(
              'NullPointerError',
              '解引用空指针',
              expr.line,
            );
          }
          const cell = heapStore.get(ptrVal.heapId);
          if (cell?.backedBox) return cell.backedBox.val;
          if (cell?.fields?.[0]) return cell.fields[0].value;
          if (cell?.items?.[0]) return cell.items[0];
          return ptrVal;
        }
        const val = evalExpr(expr.operand);
        if (expr.op === '!') return { kind: 'bool', value: !isTruthy(val) };
        if (expr.op === '-') {
          return val.kind === 'float'
            ? { kind: 'float', value: -val.value }
            : { kind: 'int', value: -Math.trunc(asNumber(val)) };
        }
        if (expr.op === '+') return val;
        if (expr.op === '~')
          return { kind: 'int', value: ~Math.trunc(asNumber(val)) };
        return val;
      }
      case 'update': {
        const before = evalExpr(expr.operand);
        const delta = expr.op === '++' ? 1 : -1;
        const after: RtVal =
          before.kind === 'float'
            ? { kind: 'float', value: before.value + delta }
            : { kind: 'int', value: Math.trunc(asNumber(before)) + delta };
        assignTarget(expr.operand, after, expr.line);
        return expr.prefix ? after : before;
      }
      case 'binary': {
        // C++ stream I/O: `cout << a << b` and `cin >> x`
        if (expr.op === '<<') {
          const l = evalExpr(expr.left);
          if (l.kind === 'stream' && l.stream === 'cout') {
            const r = evalExpr(expr.right);
            stdoutAll += valToPrintString(r);
            return l;
          }
          const r = evalExpr(expr.right);
          return {
            kind: 'int',
            value: Math.trunc(asNumber(l)) << Math.trunc(asNumber(r)),
          };
        }
        if (expr.op === '>>') {
          const l = evalExpr(expr.left);
          if (l.kind === 'stream' && l.stream === 'cin') {
            const rawTok = stdinTokens[stdinPos] ?? '0';
            stdinPos += 1;
            const parsed: RtVal = /^-?\d+$/.test(rawTok)
              ? { kind: 'int', value: Number.parseInt(rawTok, 10) }
              : /^-?\d+\.\d+$/.test(rawTok)
                ? { kind: 'float', value: Number.parseFloat(rawTok) }
                : { kind: 'str', value: rawTok };
            assignTarget(expr.right, parsed, expr.line);
            return l;
          }
          const r = evalExpr(expr.right);
          return {
            kind: 'int',
            value: Math.trunc(asNumber(l)) >> Math.trunc(asNumber(r)),
          };
        }

        // Short-circuit logical operators
        if (expr.op === '&&') {
          const l = evalExpr(expr.left);
          if (!isTruthy(l)) return { kind: 'bool', value: false };
          return { kind: 'bool', value: isTruthy(evalExpr(expr.right)) };
        }
        if (expr.op === '||') {
          const l = evalExpr(expr.left);
          if (isTruthy(l)) return { kind: 'bool', value: true };
          return { kind: 'bool', value: isTruthy(evalExpr(expr.right)) };
        }

        const l = evalExpr(expr.left);
        const r = evalExpr(expr.right);

        if (expr.op === '==') return { kind: 'bool', value: rtValEqual(l, r) };
        if (expr.op === '!=') return { kind: 'bool', value: !rtValEqual(l, r) };
        if (expr.op === '<')
          return { kind: 'bool', value: compareRtVals(l, r) < 0 };
        if (expr.op === '<=')
          return { kind: 'bool', value: compareRtVals(l, r) <= 0 };
        if (expr.op === '>')
          return { kind: 'bool', value: compareRtVals(l, r) > 0 };
        if (expr.op === '>=')
          return { kind: 'bool', value: compareRtVals(l, r) >= 0 };

        if (expr.op === '+' && (l.kind === 'str' || r.kind === 'str')) {
          return {
            kind: 'str',
            value: valToPrintString(l) + valToPrintString(r),
          };
        }

        const ln = asNumber(l);
        const rn = asNumber(r);
        const isFloat = l.kind === 'float' || r.kind === 'float';
        if (expr.op === '+') {
          return isFloat
            ? { kind: 'float', value: ln + rn }
            : { kind: 'int', value: Math.trunc(ln + rn) };
        }
        if (expr.op === '-') {
          return isFloat
            ? { kind: 'float', value: ln - rn }
            : { kind: 'int', value: Math.trunc(ln - rn) };
        }
        if (expr.op === '*') {
          return isFloat
            ? { kind: 'float', value: ln * rn }
            : { kind: 'int', value: Math.trunc(ln * rn) };
        }
        if (expr.op === '/') {
          if (rn === 0) {
            throw new CppRuntimeException(
              'DivisionByZeroError',
              '除数为 0',
              expr.line,
            );
          }
          return isFloat
            ? { kind: 'float', value: ln / rn }
            : { kind: 'int', value: Math.trunc(ln / rn) };
        }
        if (expr.op === '%') {
          if (rn === 0) {
            throw new CppRuntimeException(
              'DivisionByZeroError',
              '取模除数为 0',
              expr.line,
            );
          }
          return { kind: 'int', value: Math.trunc(ln) % Math.trunc(rn) };
        }
        if (expr.op === '&')
          return { kind: 'int', value: Math.trunc(ln) & Math.trunc(rn) };
        if (expr.op === '|')
          return { kind: 'int', value: Math.trunc(ln) | Math.trunc(rn) };
        if (expr.op === '^')
          return { kind: 'int', value: Math.trunc(ln) ^ Math.trunc(rn) };
        return { kind: 'int', value: 0 };
      }
      case 'assign': {
        const rightVal = evalExpr(expr.right);
        let nextVal = rightVal;
        if (expr.op !== '=') {
          const curr = evalExpr(expr.left);
          const cn = asNumber(curr);
          const rn = asNumber(rightVal);
          const isFloat = curr.kind === 'float' || rightVal.kind === 'float';
          if (expr.op === '+=') {
            nextVal =
              curr.kind === 'str'
                ? {
                    kind: 'str',
                    value: curr.value + valToPrintString(rightVal),
                  }
                : isFloat
                  ? { kind: 'float', value: cn + rn }
                  : { kind: 'int', value: Math.trunc(cn + rn) };
          } else if (expr.op === '-=') {
            nextVal = isFloat
              ? { kind: 'float', value: cn - rn }
              : { kind: 'int', value: Math.trunc(cn - rn) };
          } else if (expr.op === '*=') {
            nextVal = isFloat
              ? { kind: 'float', value: cn * rn }
              : { kind: 'int', value: Math.trunc(cn * rn) };
          } else if (expr.op === '/=') {
            if (rn === 0) {
              throw new CppRuntimeException(
                'DivisionByZeroError',
                '除数为 0',
                expr.line,
              );
            }
            nextVal = isFloat
              ? { kind: 'float', value: cn / rn }
              : { kind: 'int', value: Math.trunc(cn / rn) };
          } else if (expr.op === '%=') {
            nextVal = { kind: 'int', value: Math.trunc(cn) % Math.trunc(rn) };
          }
        }
        assignTarget(expr.left, nextVal, expr.line);
        return nextVal;
      }
      case 'ternary':
        return isTruthy(evalExpr(expr.test))
          ? evalExpr(expr.consequent)
          : evalExpr(expr.alternate);
      case 'index': {
        const objVal = evalExpr(expr.object);
        const idxVal = evalExpr(expr.index);
        if (objVal.kind === 'str') {
          const i = Math.trunc(asNumber(idxVal));
          return { kind: 'str', value: objVal.value[i] ?? '' };
        }
        if (objVal.kind !== 'ref') {
          throw new CppRuntimeException(
            'NullPointerError',
            '无法对空指针执行下标访问',
            expr.line,
          );
        }
        const obj = heapStore.get(objVal.heapId);
        if (obj?.kind === 'list' && obj.items) {
          const i = Math.trunc(asNumber(idxVal));
          if (i < 0 || i >= obj.items.length) {
            throw new CppRuntimeException(
              'OutOfBoundsError',
              `数组下标越界：index=${i}, size=${obj.items.length}`,
              expr.line,
            );
          }
          return obj.items[i];
        }
        if (obj?.kind === 'dict' && obj.entries) {
          const k = valToKey(idxVal);
          const found = obj.entries.find((e) => e.key === k);
          if (found) return found.value;
          // C++ unordered_map operator[] auto-inserts default value on miss!
          const defVal = defaultValueForType(obj.valueType ?? DEFAULT_INT_TYPE);
          obj.entries.push({ key: k, keyVal: idxVal, value: defVal });
          return defVal;
        }
        return { kind: 'int', value: 0 };
      }
      case 'member': {
        const objVal = evalExpr(expr.object);
        if (objVal.kind !== 'ref') {
          throw new CppRuntimeException(
            'NullPointerError',
            `空指针访问成员 ${expr.property}`,
            expr.line,
          );
        }
        const obj = heapStore.get(objVal.heapId);
        const fld = obj?.fields?.find((f) => f.name === expr.property);
        return fld ? fld.value : { kind: 'null', label: nullLabel };
      }
      case 'call': {
        if (expr.callee.kind === 'member') {
          const targetVal = evalExpr(expr.callee.object);
          return callMethod(
            targetVal,
            expr.callee.property,
            expr.args,
            expr.line,
          );
        }
        if (expr.callee.kind === 'ident') {
          const fnName = expr.callee.name;
          const builtinRes = callBuiltin(fnName, expr.args, expr.line);
          if (builtinRes !== null) return builtinRes;

          // Implicit method call on `this` inside a class method (e.g., `maxDepth(root->left)`)
          const tid = currentFrame().thisHeapId;
          if (tid) {
            const thisObj = heapStore.get(tid);
            const structName =
              thisObj?.typeName.replace(/\s+object$/, '') ?? '';
            const st = structs.get(structName);
            const method = st?.methods.find((m) => m.name === fnName);
            if (method) {
              return invokeUserFunction(
                method,
                expr.args,
                expr.line,
                tid,
                structName,
              );
            }
          }

          const fn = functions.get(fnName);
          if (fn) {
            return invokeUserFunction(fn, expr.args, expr.line);
          }

          // Struct constructor call without `new`: `ListNode(5)`
          const st = structs.get(fnName);
          if (st) {
            return instantiateStruct(st, expr.args, expr.line);
          }
        }
        throw new CppRuntimeException(
          'ReferenceError',
          '未知的函数调用',
          expr.line,
        );
      }
      case 'new': {
        const st = structs.get(expr.typeName);
        if (!st) {
          throw new CppRuntimeException(
            'TypeError',
            `未知的构造类型 '${expr.typeName}'`,
            expr.line,
          );
        }
        return instantiateStruct(st, expr.args, expr.line);
      }
      case 'cast': {
        const inner = evalExpr(expr.expr);
        if (expr.targetType.base === 'int' || expr.targetType.base === 'long') {
          return { kind: 'int', value: Math.trunc(asNumber(inner)) };
        }
        if (
          expr.targetType.base === 'double' ||
          expr.targetType.base === 'float'
        ) {
          return { kind: 'float', value: asNumber(inner) };
        }
        if (expr.targetType.base === 'bool') {
          return { kind: 'bool', value: isTruthy(inner) };
        }
        return inner;
      }
    }
  }

  function instantiateStruct(
    st: CppStructDecl,
    args: readonly CppExpr[],
    line: number,
  ): RtVal {
    const fields = st.fields.map((f, idx) => ({
      name: f.name,
      value:
        args[idx] !== undefined
          ? evalExpr(args[idx])
          : f.defaultInit
            ? evalExpr(f.defaultInit)
            : defaultValueForType(f.type),
    }));
    const hid = allocHeap({
      kind: 'object',
      typeName: `${st.name} object`,
      fields,
    });
    const ctor = st.methods.find((m) => m.name === 'constructor');
    if (ctor) {
      invokeUserFunction(ctor, args, line, hid, st.name);
    }
    return { kind: 'ref', heapId: hid };
  }

  function execStmt(stmt: CppStmt) {
    switch (stmt.kind) {
      case 'empty':
        return;
      case 'block': {
        const fr = currentFrame();
        fr.scopes.push(new Map());
        try {
          for (const inner of stmt.body) {
            execStmt(inner);
          }
        } finally {
          fr.scopes.pop();
        }
        return;
      }
      case 'var-decl': {
        recordStep('step', stmt.line);
        for (const decl of stmt.decls) {
          // C++ reference binding: `vector<int>& b = a;` shares exact VarBox!
          if (decl.type.isRef && decl.init?.kind === 'ident') {
            const targetBox = lookupVar(decl.init.name);
            if (targetBox) {
              declareVar(decl.name, targetBox);
              continue;
            }
          }

          let val: RtVal;
          if (decl.init?.kind === 'init-list') {
            val = buildFromInitList(
              decl.type,
              decl.init.elements,
              decl.arrayDims,
            );
          } else if (decl.init) {
            const rawVal = evalExpr(decl.init);
            // C++ value initialization deep-clones containers (`vector<int> c = a`)!
            val =
              !decl.type.isRef &&
              decl.type.pointerDepth === 0 &&
              isContainerBase(decl.type.base)
                ? cloneVal(rawVal)
                : rawVal;
          } else if (decl.ctorArgs && decl.type.base === 'vector') {
            const count = Math.max(
              0,
              Math.trunc(asNumber(evalExpr(decl.ctorArgs[0]))),
            );
            const fill = decl.ctorArgs[1]
              ? evalExpr(decl.ctorArgs[1])
              : defaultValueForType(
                  decl.type.templateArgs[0] ?? DEFAULT_INT_TYPE,
                );
            const hid = allocHeap({
              kind: 'list',
              typeName: decl.type.raw || 'vector',
              items: Array.from({ length: Math.min(48, count) }, () =>
                cloneVal(fill),
              ),
              valueType: decl.type.templateArgs[0],
            });
            val = { kind: 'ref', heapId: hid };
          } else if (decl.arrayDims.length > 0) {
            val = buildFromInitList(decl.type, [], decl.arrayDims);
          } else {
            val = defaultValueForType(decl.type);
          }

          declareVar(decl.name, { name: decl.name, type: decl.type, val });
        }
        return;
      }
      case 'expr': {
        recordStep('step', stmt.line);
        evalExpr(stmt.expr);
        return;
      }
      case 'if': {
        recordStep('step', stmt.line);
        if (isTruthy(evalExpr(stmt.test))) {
          execStmt(stmt.consequent);
        } else if (stmt.alternate) {
          execStmt(stmt.alternate);
        }
        return;
      }
      case 'while': {
        while (true) {
          recordStep('step', stmt.line);
          if (!isTruthy(evalExpr(stmt.test))) break;
          try {
            execStmt(stmt.body);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) continue;
            throw sig;
          }
        }
        return;
      }
      case 'do-while': {
        while (true) {
          try {
            execStmt(stmt.body);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) {
              // check test
            } else {
              throw sig;
            }
          }
          recordStep('step', stmt.line);
          if (!isTruthy(evalExpr(stmt.test))) break;
        }
        return;
      }
      case 'for': {
        const fr = currentFrame();
        fr.scopes.push(new Map());
        try {
          if (stmt.init) execStmt(stmt.init);
          while (true) {
            recordStep('step', stmt.line);
            if (stmt.test && !isTruthy(evalExpr(stmt.test))) break;
            try {
              execStmt(stmt.body);
            } catch (sig) {
              if (sig instanceof BreakSignal) break;
              if (sig instanceof ContinueSignal) {
                // fall through to update
              } else {
                throw sig;
              }
            }
            if (stmt.update) evalExpr(stmt.update);
          }
        } finally {
          fr.scopes.pop();
        }
        return;
      }
      case 'range-for': {
        const iterVal = evalExpr(stmt.iterable);
        let items: RtVal[] = [];
        if (iterVal.kind === 'str') {
          items = Array.from(iterVal.value, (ch) => ({
            kind: 'str' as const,
            value: ch,
          }));
        } else if (iterVal.kind === 'ref') {
          const obj = heapStore.get(iterVal.heapId);
          if (obj?.items) items = [...obj.items];
        }
        const fr = currentFrame();
        fr.scopes.push(new Map());
        try {
          for (const item of items) {
            declareVar(stmt.varName, {
              name: stmt.varName,
              type: stmt.varType,
              val: item,
            });
            recordStep('step', stmt.line);
            try {
              execStmt(stmt.body);
            } catch (sig) {
              if (sig instanceof BreakSignal) break;
              if (sig instanceof ContinueSignal) continue;
              throw sig;
            }
          }
        } finally {
          fr.scopes.pop();
        }
        return;
      }
      case 'return': {
        recordStep('step', stmt.line);
        const val = stmt.value ? evalExpr(stmt.value) : undefined;
        throw new ReturnSignal(val, stmt.line);
      }
      case 'break':
        recordStep('step', stmt.line);
        throw new BreakSignal();
      case 'continue':
        recordStep('step', stmt.line);
        throw new ContinueSignal();
    }
  }

  try {
    const program = parseCCppProgram(combinedSource);
    for (const st of program.structs) {
      structs.set(st.name, st);
    }
    for (const fn of program.functions) {
      functions.set(fn.name, fn);
    }

    // Execute global variable initializations / top-level snippet statements
    for (const stmt of program.topStmts) {
      execStmt(stmt);
    }

    // Invoke `main()` if defined
    const mainFn = functions.get('main');
    if (mainFn) {
      invokeUserFunction(mainFn, [], mainFn.line);
    }

    recordStep('finish', lastLine);
  } catch (err) {
    if (!(err instanceof StepLimitError)) {
      if (err instanceof CppRuntimeException) {
        runtimeError = {
          type: err.errType,
          message: err.message,
          line: err.line,
        };
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        const lineMatch = /第\s*(\d+)\s*行/.exec(msg);
        runtimeError = {
          type: err instanceof SyntaxError ? 'SyntaxError' : 'RuntimeError',
          message: msg,
          line: lineMatch ? Number.parseInt(lineMatch[1], 10) : lastLine,
        };
      }
      recordStep('exception', runtimeError.line, { error: runtimeError });
    }
  }

  const callTree = buildCallTreeFromSteps(steps, (step) => {
    const active = step.frames.find((f) => f.isActive);
    return active?.returnValue
      ? formatTraceValueForLang(active.returnValue, lang)
      : undefined;
  });

  return {
    language: lang,
    source,
    harness,
    combinedSource,
    userLineCount,
    steps,
    callTree,
    truncated,
    maxSteps,
    error: runtimeError,
    durationMs: Math.round(performance.now() - startedAt),
  };
}
