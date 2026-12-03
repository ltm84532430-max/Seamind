import type { TraceTool } from './development-api';

export interface TraceCall {
  id: number;
  name: string;
  lane: string;
  depth: number;
  parentId: number | null;
  startMs: number | null;
  durationMs: number | null;
  path: string | null;
  line: number | null;
  error: string | null;
  kind: 'function' | 'http' | 'sql' | 'external';
}

interface SpanAggregate {
  name: string;
  count: number;
  durationMs: number;
  timed: number;
  errors: number;
}

export interface TraceDifference {
  key: string;
  name: string;
  before: SpanAggregate | null;
  after: SpanAggregate | null;
}

const EVENT_LIMIT = 120_000;

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function string(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function events(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseVizTracer(records: unknown[]): TraceCall[] {
  const calls: TraceCall[] = [];
  for (const raw of records) {
    const item = object(raw);
    const ts = number(item.ts);
    const dur = number(item.dur);
    const description = string(item.name);
    if (
      item.ph !== 'X' ||
      ts === null ||
      dur === null ||
      dur < 0 ||
      !description
    )
      continue;
    const source = /^(.*?) \((.+):(\d+)\)$/.exec(description);
    calls.push({
      id: calls.length + 1,
      name: source?.[1] || description,
      path: source?.[2] ?? null,
      line: source ? Number(source[3]) : null,
      lane: `${number(item.pid) ?? 0} / ${number(item.tid) ?? 0}`,
      startMs: ts / 1000,
      durationMs: dur / 1000,
      depth: 0,
      parentId: null,
      error: null,
      kind: 'function',
    });
  }
  calls.sort(
    (a, b) => a.startMs! - b.startMs! || b.durationMs! - a.durationMs!,
  );
  const starts = new Map<string, number>();
  const stacks = new Map<string, TraceCall[]>();
  for (const call of calls) {
    const stack = stacks.get(call.lane) ?? [];
    stacks.set(call.lane, stack);
    const start = call.startMs!;
    const end = start + call.durationMs!;
    const first = starts.get(call.lane) ?? start;
    starts.set(call.lane, first);
    call.startMs = start - first;
    while (stack.length) {
      const parent = stack[stack.length - 1];
      const parentEnd = first + parent.startMs! + parent.durationMs!;
      if (start < parentEnd && end <= parentEnd + 0.000_01) break;
      stack.pop();
    }
    call.depth = stack.length;
    call.parentId = stack[stack.length - 1]?.id ?? null;
    stack.push(call);
  }
  return calls;
}

function parseAppMap(records: unknown[]): TraceCall[] {
  const calls = new Map<number, TraceCall>();
  const stacks = new Map<string, number[]>();
  const starts = new Map<string, number>();
  for (const raw of records) {
    const item = object(raw);
    const lane = String(number(item.thread_id) ?? 0);
    const stack = stacks.get(lane) ?? [];
    stacks.set(lane, stack);
    if (item.event === 'call') {
      const id = number(item.id);
      if (id === null || calls.has(id)) continue;
      const http = object(item.http_server_request ?? item.http_client_request);
      const className = string(item.defined_class);
      const method = string(item.method_id);
      const classify = item.sql_query
        ? 'sql'
        : http.request_method
          ? 'http'
          : method
            ? 'function'
            : 'external';
      const name =
        classify === 'sql'
          ? 'SQL 查询'
          : classify === 'http'
            ? [
                string(http.request_method),
                string(http.normalized_path_info ?? http.path_info),
              ]
                .filter(Boolean)
                .join(' ')
            : [className, method].filter(Boolean).join('.') || '外部调用';
      const time = number(item.timestamp);
      const first = starts.get(lane) ?? time;
      if (first !== null) starts.set(lane, first);
      calls.set(id, {
        id,
        lane,
        name,
        kind: classify,
        depth: stack.length,
        parentId: stack[stack.length - 1] ?? null,
        path: string(item.path),
        line: number(item.lineno),
        startMs: time === null || first === null ? null : (time - first) * 1000,
        durationMs: null,
        error: null,
      });
      stack.push(id);
    } else if (item.event === 'return') {
      const id = number(item.parent_id);
      if (id === null) continue;
      const call = calls.get(id);
      if (!call) continue;
      const elapsed = number(item.elapsed);
      call.durationMs =
        elapsed !== null && elapsed >= 0 ? elapsed * 1000 : null;
      const exception = object(events(item.exceptions)[0]);
      call.error =
        string(exception.class) ??
        (item.exceptions && events(item.exceptions).length ? '异常' : null);
      const callStack = stacks.get(call.lane);
      const position = callStack?.lastIndexOf(id) ?? -1;
      if (position >= 0) callStack?.splice(position, 1);
    }
  }
  return [...calls.values()];
}

export function readTrace(report: unknown, tool: TraceTool) {
  const data = object(report);
  const records = events(
    tool === 'appmap'
      ? data.events
      : Array.isArray(report)
        ? report
        : data.traceEvents,
  );
  const limited = records.slice(0, EVENT_LIMIT);
  return {
    calls: tool === 'appmap' ? parseAppMap(limited) : parseVizTracer(limited),
    truncated:
      records.length > EVENT_LIMIT ||
      object(data.viztracer_metadata).overflow === true,
  };
}

export function aggregateTrace(calls: TraceCall[]) {
  const result = new Map<string, SpanAggregate>();
  for (const call of calls) {
    const key = `${call.kind}\0${call.name}`;
    const row = result.get(key) ?? {
      name: call.name,
      count: 0,
      durationMs: 0,
      timed: 0,
      errors: 0,
    };
    row.count++;
    if (call.durationMs !== null) {
      row.durationMs += call.durationMs;
      row.timed++;
    }
    if (call.error) row.errors++;
    result.set(key, row);
  }
  return result;
}

export function compareTraces(
  before: TraceCall[],
  after: TraceCall[],
): TraceDifference[] {
  const first = aggregateTrace(before);
  const second = aggregateTrace(after);
  const keys = new Set([...first.keys(), ...second.keys()]);
  return [...keys]
    .map((key) => {
      const a = first.get(key) ?? null;
      const b = second.get(key) ?? null;
      return { key, name: (b ?? a)!.name, before: a, after: b };
    })
    .sort((a, b) => {
      const countChange = (row: TraceDifference) =>
        Math.abs((row.after?.count ?? 0) - (row.before?.count ?? 0));
      const timeChange = (row: TraceDifference) =>
        Math.abs((row.after?.durationMs ?? 0) - (row.before?.durationMs ?? 0));
      return (
        countChange(b) - countChange(a) ||
        timeChange(b) - timeChange(a) ||
        a.name.localeCompare(b.name)
      );
    });
}
