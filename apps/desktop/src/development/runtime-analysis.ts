import type { TraceCall } from './trace-model';

export interface RuntimeFilter {
  lane: string;
  traceId: string;
  kind: string;
  errorsOnly: boolean;
  fromMs: number;
  toMs: number | null;
}

export const fullRuntime: RuntimeFilter = {
  lane: '',
  traceId: '',
  kind: '',
  errorsOnly: false,
  fromMs: 0,
  toMs: null,
};

export const RUNTIME_KIND = {
  function: '函数',
  sql: '数据库',
  http: 'HTTP',
  external: '服务调用',
} as const;

export function filterRuntime(calls: TraceCall[], filter: RuntimeFilter) {
  const hasWindow = filter.fromMs > 0 || filter.toMs !== null;
  return calls.filter(
    (call) =>
      (!filter.lane || call.lane === filter.lane) &&
      (!filter.traceId || call.traceId === filter.traceId) &&
      (!filter.kind || call.kind === filter.kind) &&
      (!filter.errorsOnly || call.error !== null) &&
      (!hasWindow ||
        (call.startMs !== null &&
          call.startMs < (filter.toMs ?? Infinity) &&
          (call.startMs + (call.durationMs ?? 0) > filter.fromMs ||
            call.startMs >= filter.fromMs))),
  );
}

export function runtimeWindow(calls: TraceCall[]) {
  return calls.reduce(
    (end, call) =>
      call.startMs === null
        ? end
        : Math.max(end, call.startMs + (call.durationMs ?? 0)),
    0,
  );
}

export function runtimeMs(value: number | null) {
  if (value === null) return '—';
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  if (value > 0 && value < 0.001) return `${(value * 1e6).toFixed(0)} ns`;
  if (value > 0 && value < 0.01) return `${(value * 1e3).toFixed(2)} μs`;
  return `${value.toFixed(2)} ms`;
}

export function runtimeKey(call: TraceCall) {
  return JSON.stringify([
    call.service ?? '',
    call.kind,
    call.name,
    call.path,
    call.line,
  ]);
}

export interface RuntimeHotspot {
  id: string;
  name: string;
  kind: TraceCall['kind'];
  path: string | null;
  line: number | null;
  service: string | null;
  count: number;
  errors: number;
  totalMs: number | null;
  selfMs: number | null;
  maxMs: number | null;
  phases: Record<string, number>;
}

export function summarizeRuntime(calls: TraceCall[]) {
  const byId = new Map<number, string>();
  const nodes = new Map<string, RuntimeHotspot>();
  const edges = new Map<
    string,
    {
      source: string;
      target: string;
      recorded: number;
      stack: number;
      interval: number;
      durationMs: number | null;
    }
  >();
  const coverage = {
    recorded: 0,
    stack: 0,
    interval: 0,
    rootsOrMissing: 0,
    withoutSource: 0,
    timed: 0,
    errors: 0,
  };
  const queries = new Map<
    string,
    { caller: string; count: number; durationMs: number | null }
  >();
  const services = new Map<
    string,
    { source: string; target: string; count: number; errors: number }
  >();
  for (const call of calls) {
    const key = runtimeKey(call);
    let node = nodes.get(key);
    if (!node) {
      node = {
        id: key,
        name: call.name,
        kind: call.kind,
        path: call.path,
        line: call.line,
        service: call.service ?? null,
        count: 0,
        errors: 0,
        totalMs: null,
        selfMs: null,
        maxMs: null,
        phases: Object.create(null) as Record<string, number>,
      };
      nodes.set(key, node);
    }
    byId.set(call.id, key);
    node.count++;
    if (!call.path) coverage.withoutSource++;
    if (call.error) {
      node.errors++;
      coverage.errors++;
    }
    if (call.durationMs !== null) {
      coverage.timed++;
      node.totalMs = (node.totalMs ?? 0) + call.durationMs;
      node.maxMs = Math.max(node.maxMs ?? 0, call.durationMs);
    }
    if (call.selfMs !== null) node.selfMs = (node.selfMs ?? 0) + call.selfMs;
    for (const [phase, value] of Object.entries(call.phases ?? {}))
      node.phases[phase] = (node.phases[phase] ?? 0) + value;
  }
  for (const call of calls) {
    const source = call.parentId === null ? undefined : byId.get(call.parentId);
    const target = byId.get(call.id)!;
    if (!source || !call.parentEvidence) {
      coverage.rootsOrMissing++;
      continue;
    }
    coverage[call.parentEvidence]++;
    const parentNode = nodes.get(source)!;
    const targetNode = nodes.get(target)!;
    if (
      parentNode.service &&
      targetNode.service &&
      parentNode.service !== targetNode.service
    ) {
      const path = JSON.stringify([parentNode.service, targetNode.service]);
      const service = services.get(path) ?? {
        source: parentNode.service,
        target: targetNode.service,
        count: 0,
        errors: 0,
      };
      service.count++;
      if (call.error) service.errors++;
      services.set(path, service);
    }
    if (
      call.kind === 'sql' &&
      call.sqlIdentity !== undefined &&
      call.parentEvidence !== 'interval'
    ) {
      const query = `${call.parentId}:${call.sqlIdentity}`;
      const row = queries.get(query) ?? {
        caller: parentNode.name,
        count: 0,
        durationMs: null,
      };
      row.count++;
      if (call.durationMs !== null)
        row.durationMs = (row.durationMs ?? 0) + call.durationMs;
      queries.set(query, row);
    }
    const key = JSON.stringify([source, target]);
    const edge = edges.get(key) ?? {
      source,
      target,
      recorded: 0,
      stack: 0,
      interval: 0,
      durationMs: null,
    };
    edge[call.parentEvidence]++;
    if (call.durationMs !== null)
      edge.durationMs = (edge.durationMs ?? 0) + call.durationMs;
    edges.set(key, edge);
  }
  const hotspots = [...nodes.values()].sort(
    (a, b) =>
      b.errors - a.errors ||
      (b.selfMs ?? b.totalMs ?? 0) - (a.selfMs ?? a.totalMs ?? 0) ||
      b.count - a.count,
  );
  return {
    hotspots,
    edges: [...edges.values()],
    coverage,
    repeatedQueries: [...queries.values()]
      .filter((item) => item.count > 1)
      .sort((a, b) => b.count - a.count),
    services: [...services.values()].sort((a, b) => b.count - a.count),
    count: calls.length,
    unique: nodes.size,
  };
}

export type RuntimeSummary = ReturnType<typeof summarizeRuntime>;
