import {
  formatTraceValueForLang,
  type TraceValue,
  type TraceStep,
  type HeapObject,
  type StepThroughLanguage,
  type StepThroughTrace,
  type StepDiffSummary,
} from '../../domain/types';

export type TutorFocus =
  | { kind: 'object'; id: string; via?: string }
  | { kind: 'variable'; frame: string; name: string }
  | { kind: 'lines'; start: number; end: number };

export const levels = {
  basic: '基础入门',
  algorithm: '算法理解',
  memory: '底层原理',
  engineering: '工程进阶',
};
export type Level = keyof typeof levels;

export function clip(value: string, max = 120) {
  return value.length > max ? value.slice(0, max) + '…' : value;
}

export function members(obj: HeapObject): [string, TraceValue][] {
  if (obj.fields) return obj.fields.map((f) => ['.' + f.name, f.value]);
  if (obj.entries)
    return obj.entries.map((e) => ['[' + e.keyRepr + ']', e.value]);
  return (obj.items ?? []).map((value, i) => ['[' + i + ']', value]);
}

export function showValue(
  value: TraceValue | undefined,
  language: StepThroughLanguage,
) {
  return value ? clip(formatTraceValueForLang(value, language)) : '未记录';
}

export function heapTitle(obj: HeapObject) {
  const n = obj.totalLength ?? obj.items?.length ?? obj.entries?.length;
  return obj.typeName + (n == null ? '' : ' · 长度 ' + n);
}

export function focusValue(step: TraceStep, focus: TutorFocus | null) {
  if (focus?.kind === 'variable') {
    const frame = step.frames.find((f) => f.id === focus.frame);
    return frame?.locals[focus.name];
  }
}

export function focusHeapId(step: TraceStep, focus: TutorFocus | null) {
  if (focus?.kind === 'object') return focus.id;
  const value = focusValue(step, focus);
  return value?.kind === 'ref' ? value.heapId : undefined;
}

// Shortest reference paths from live stack roots. Shared and cyclic containers are common.
export function referencePaths(step: TraceStep, target: string) {
  const todo: [string, string][] = [];
  const paths: string[] = [];
  const visited = new Set<string>();
  function add(value: TraceValue, path: string) {
    if (value.kind !== 'ref') return;
    if (value.heapId === target && paths.length < 5)
      paths.push(clip(path, 160));
    if (visited.has(value.heapId) || todo.length >= 512) return;
    visited.add(value.heapId);
    todo.push([value.heapId, clip(path, 160)]);
  }
  for (const frame of step.frames) {
    for (const name of frame.localOrder) {
      const val = frame.locals[name];
      if (val) add(val, (frame.depth ? frame.name + ' › ' : '') + name);
    }
    if (frame.returnValue) add(frame.returnValue, frame.name + ' 的返回值');
  }
  for (let i = 0; i < todo.length && paths.length < 5; i++) {
    const [id, path] = todo[i];
    const obj = step.heap[id];
    if (obj) for (const [key, value] of members(obj)) add(value, path + key);
  }
  return paths;
}

export function snapshotChanges(
  prev: TraceStep | undefined,
  step: TraceStep,
  diff: StepDiffSummary,
  lang: StepThroughLanguage,
) {
  const rows: { name: string; value: string; focus: TutorFocus }[] = [];
  for (const f of step.frames) {
    const old = prev?.frames.find((other) => f.id === other.id);
    for (const name of f.localOrder) {
      if (prev && !diff.changedLocals.has(f.id + '::' + name)) continue;
      const v = f.locals[name];
      if (!v) continue;
      const before = old?.locals[name];
      rows.push({
        name,
        value:
          (before ? showValue(before, lang) + ' → ' : '') + showValue(v, lang),
        focus: { kind: 'variable', frame: f.id, name },
      });
    }
    if (f.returnValue && diff.changedLocals.has(f.id + '::__return__')) {
      const value = f.returnValue;
      rows.push({
        name: f.name + ' 返回',
        value: showValue(value, lang),
        focus:
          value.kind === 'ref'
            ? { kind: 'object', id: value.heapId }
            : { kind: 'lines', start: step.line, end: step.line },
      });
    }
  }
  for (const f of prev?.frames ?? []) {
    const current = step.frames.find((other) => other.id === f.id);
    if (!current) continue;
    for (const name of f.localOrder) {
      if (!Object.hasOwn(current.locals, name))
        rows.push({
          name,
          value: '已移出当前作用域',
          focus: { kind: 'variable', frame: f.id, name },
        });
    }
  }
  for (const id of diff.changedHeapIds) {
    const obj = step.heap[id];
    if (!obj) continue;
    const before = prev?.heap[id];
    const keys = members(obj)
      .filter((_entry, i) =>
        diff.changedHeapCells.has(
          id + '::' + (obj.fields?.[i]?.name ?? obj.entries?.[i]?.key ?? i),
        ),
      )
      .slice(0, 3)
      .map(([key]) => key);
    rows.push({
      name: '#' + id,
      value:
        (before ? '修改 ' : '新增 ') +
        heapTitle(obj) +
        (before && keys.length ? ' ' + keys.join(' ') : ''),
      focus: { kind: 'object', id },
    });
  }
  return rows;
}

export type HistoryRow = { index: number; line?: number; text: string };
type Track = {
  through: number;
  previous?: string;
  count?: number;
  rows: HistoryRow[];
};
const cache = new WeakMap<StepThroughTrace, Map<string, Track>>();

// Only inspect snapshots already reached. Rewinding never reveals a future mutation.
export function historyFor(
  trace: StepThroughTrace,
  focus: TutorFocus,
  index: number,
) {
  if (focus.kind === 'lines') return [];
  let byKey = cache.get(trace);
  if (!byKey) {
    byKey = new Map();
    cache.set(trace, byKey);
  }
  const key =
    focus.kind === 'object'
      ? 'heap:' + focus.id
      : JSON.stringify([focus.frame, focus.name]);
  let track = byKey.get(key);
  if (!track) {
    track = { through: -1, rows: [] };
    if (byKey.size >= 20) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, track);
  }
  for (let i = track.through + 1; i <= index; i++) {
    const step = trace.steps[i];
    const variable = focusValue(step, focus);
    const id = focusHeapId(step, focus);
    const obj = id ? step.heap[id] : undefined;
    const state = obj ? JSON.stringify(obj) : JSON.stringify(variable);
    if (state !== track.previous) {
      const n = obj?.totalLength ?? obj?.items?.length ?? obj?.entries?.length;
      const sizeChange =
        n !== undefined && track.count !== undefined && n !== track.count
          ? ' · ' + track.count + ' → ' + n
          : '';
      const label = !state
        ? '离开可见范围'
        : !track.previous
          ? '首次可见'
          : '发生变化';
      const detail = obj
        ? sizeChange || ' · ' + heapTitle(obj)
        : variable
          ? ' · ' + showValue(variable, trace.language)
          : '';
      track.rows.push({ index: i, line: step.prevLine, text: label + detail });
      track.count = n;
      track.previous = state;
    }
    track.through = i;
  }
  return track.rows.filter((row) => row.index <= index);
}

export function focusTitle(focus: TutorFocus | null) {
  if (!focus) return '跟随执行';
  if (focus.kind === 'variable') return focus.name;
  if (focus.kind === 'object') return '对象 #' + focus.id;
  return (
    'L' + focus.start + (focus.start !== focus.end ? ' – L' + focus.end : '')
  );
}

export function lineHit(trace: StepThroughTrace, line: number, index: number) {
  for (let i = index; i >= 0; i--) if (trace.steps[i].line === line) return i;
  return undefined;
}
