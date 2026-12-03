import type { DevelopmentRunTool } from './development-api';
import { readDistributedTrace } from './distributed-trace';

export interface TraceCall {
  id: number;
  name: string;
  lane: string;
  depth: number;
  parentId: number | null;
  parentEvidence: 'recorded' | 'stack' | 'interval' | null;
  service?: string;
  traceId?: string;
  nonBlocking?: boolean;
  phases?: Record<string, number>;
  sqlIdentity?: number;
  startMs: number | null;
  durationMs: number | null;
  selfMs: number | null;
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
      parentEvidence: null,
      selfMs: null,
      error: null,
      kind: 'function',
    });
  }
  calls.sort(
    (a, b) => a.startMs! - b.startMs! || b.durationMs! - a.durationMs!,
  );
  const origin = calls[0]?.startMs ?? 0;
  const stacks = new Map<string, TraceCall[]>();
  for (const call of calls) {
    const stack = stacks.get(call.lane) ?? [];
    stacks.set(call.lane, stack);
    const start = call.startMs!;
    const end = start + call.durationMs!;
    call.startMs = start - origin;
    while (stack.length) {
      const parent = stack[stack.length - 1];
      const parentStart = origin + parent.startMs!;
      const parentEnd = parentStart + parent.durationMs!;
      if (
        start < parentEnd &&
        end <= parentEnd + 0.000_01 &&
        (parentStart < start || end < parentEnd)
      )
        break;
      stack.pop();
    }
    call.depth = stack.length;
    call.parentId = stack[stack.length - 1]?.id ?? null;
    call.parentEvidence = call.parentId === null ? null : 'interval';
    stack.push(call);
  }
  return calls;
}

function parseAppMap(records: unknown[]): TraceCall[] {
  const calls = new Map<number, TraceCall>();
  const stacks = new Map<string, number[]>();
  const queries = new Map<string, number>();
  for (const raw of records) {
    const item = object(raw);
    const lane = String(number(item.thread_id) ?? 0);
    const stack = stacks.get(lane) ?? [];
    stacks.set(lane, stack);
    if (item.event === 'call') {
      const id = number(item.id);
      if (id === null || calls.has(id)) continue;
      const http = object(item.http_server_request ?? item.http_client_request);
      const sql = object(item.sql_query);
      const statement = string(sql.sql)?.trim();
      const query = statement
        ? JSON.stringify([sql.database_type, statement])
        : null;
      if (query && !queries.has(query)) queries.set(query, queries.size + 1);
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
      const knownParent = number(item.parent_id);
      const parentId =
        knownParent !== null && calls.has(knownParent)
          ? knownParent
          : (stack.at(-1) ?? null);
      calls.set(id, {
        id,
        lane,
        name,
        kind: classify,
        depth: stack.length,
        parentId,
        parentEvidence:
          parentId === null
            ? null
            : parentId === knownParent
              ? 'recorded'
              : 'stack',
        path: string(item.path),
        line: number(item.lineno),
        startMs: time === null ? null : time * 1000,
        durationMs: null,
        selfMs: null,
        sqlIdentity: query ? queries.get(query) : undefined,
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
      const response = object(
        item.http_server_response ?? item.http_client_response,
      );
      if (!call.error && (number(response.status_code) ?? 0) >= 500)
        call.error = `HTTP ${response.status_code}`;
      const callStack = stacks.get(call.lane);
      const position = callStack?.lastIndexOf(id) ?? -1;
      if (position >= 0) callStack?.splice(position, 1);
    }
  }
  const result = [...calls.values()];
  const origin = result.reduce(
    (min, call) => Math.min(min, call.startMs ?? Infinity),
    Infinity,
  );
  for (const call of result) if (call.startMs !== null) call.startMs -= origin;
  return result;
}

function durationWithoutChildren(call: TraceCall, children: TraceCall[]) {
  const duration = call.durationMs;
  if (duration === null) return null;
  if (!children.length) return duration;
  if (children.some((child) => child.durationMs === null)) return null;
  const start = call.startMs;
  if (start === null || children.some((child) => child.startMs === null)) {
    if (!children.every((child) => child.parentEvidence === 'stack'))
      return null;
    const nested = children.reduce((sum, child) => sum + child.durationMs!, 0);
    return nested <= duration + 0.01 ? Math.max(0, duration - nested) : null;
  }
  const end = start + duration;
  const ranges = children
    .map(
      (child) =>
        [
          Math.max(start, child.startMs!),
          Math.min(end, child.startMs! + child.durationMs!),
        ] as const,
    )
    .filter(([a, b]) => a < b)
    .sort((a, b) => a[0] - b[0]);
  let nested = 0;
  let tail = start;
  for (const [from, to] of ranges) {
    if (to <= tail) continue;
    nested += to - Math.max(from, tail);
    tail = to;
  }
  return Math.max(0, duration - nested);
}

function finalizeTrace(calls: TraceCall[]) {
  const byId = new Map(calls.map((call) => [call.id, call]));
  const depths = new Map<number, number>();
  for (const call of calls) {
    let next: TraceCall | undefined = call;
    const chain: TraceCall[] = [];
    const seen = new Set<number>();
    while (next && !depths.has(next.id) && !seen.has(next.id)) {
      chain.push(next);
      seen.add(next.id);
      next = next.parentId === null ? undefined : byId.get(next.parentId);
    }
    if (next && seen.has(next.id)) {
      const last = chain.at(-1)!;
      last.parentId = null;
      last.parentEvidence = null;
      next = undefined;
    }
    let depth = next ? (depths.get(next.id) ?? -1) : -1;
    for (const item of chain.reverse()) {
      item.depth = ++depth;
      depths.set(item.id, depth);
    }
  }
  const children = new Map<number, TraceCall[]>();
  for (const call of calls) {
    const parent = call.parentId === null ? undefined : byId.get(call.parentId);
    if (parent && parent.lane === call.lane && !call.nonBlocking) {
      const list = children.get(parent.id) ?? [];
      list.push(call);
      children.set(parent.id, list);
    }
  }
  for (const call of calls)
    call.selfMs = durationWithoutChildren(call, children.get(call.id) ?? []);
  return calls;
}

function notebookCalls(records: unknown[]): TraceCall[] {
  return records.flatMap((raw, index) => {
    const cell = object(raw);
    const language = string(cell.language);
    const duration = number(cell.durationMs);
    if (!language || duration === null || duration < 0) return [];
    return [
      {
        id: index + 1,
        name: `单元格 ${number(cell.index) ?? index + 1} · ${language.toUpperCase()}`,
        lane: '实验本',
        depth: 0,
        parentId: null,
        parentEvidence: null,
        startMs: number(cell.startMs),
        durationMs: duration,
        selfMs: null,
        path: null,
        line: null,
        error: cell.ok === false ? '单元格执行失败' : null,
        kind: language === 'sql' ? 'sql' : 'function',
        phases: Object.fromEntries(
          Object.entries(object(cell.phases)).filter(
            (entry): entry is [string, number] =>
              number(entry[1]) !== null && (entry[1] as number) >= 0,
          ),
        ),
      },
    ];
  });
}

export function readTrace(report: unknown, tool: DevelopmentRunTool) {
  const data = object(report);
  if (tool === 'otlp' || tool === 'jaeger') {
    const trace = readDistributedTrace(report, tool, EVENT_LIMIT);
    return { ...trace, calls: finalizeTrace(trace.calls) };
  }
  if (tool === 'notebook') {
    const cells = events(data.cells);
    return {
      calls: notebookCalls(cells.slice(0, EVENT_LIMIT)),
      truncated: cells.length > EVENT_LIMIT,
    };
  }
  const records = events(
    tool === 'appmap'
      ? data.events
      : Array.isArray(report)
        ? report
        : data.traceEvents,
  );
  const limited = records.slice(0, EVENT_LIMIT);
  return {
    calls: finalizeTrace(
      tool === 'appmap' ? parseAppMap(limited) : parseVizTracer(limited),
    ),
    truncated:
      records.length > EVENT_LIMIT ||
      object(data.viztracer_metadata).overflow === true,
  };
}

export function aggregateTrace(calls: TraceCall[]) {
  const result = new Map<string, SpanAggregate>();
  for (const call of calls) {
    const key = call.service
      ? `${call.kind}\0${call.service}\0${call.name}`
      : `${call.kind}\0${call.name}`;
    const row = result.get(key) ?? {
      name: call.service ? `${call.service} · ${call.name}` : call.name,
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
