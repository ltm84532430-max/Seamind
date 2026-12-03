import type { TraceCall } from './trace-model';

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const array = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const text = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null;
function int(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isSafeInteger(value))
    return BigInt(value);
  if (typeof value === 'string' && /^\d{1,24}$/.test(value))
    return BigInt(value);
  return null;
}

function attributes(value: unknown) {
  const entries = new Map<string, unknown>();
  for (const raw of array(value)) {
    const item = object(raw);
    const key = text(item.key);
    if (!key) continue;
    const scalar = object(item.value);
    entries.set(
      key,
      scalar.stringValue ??
        scalar.intValue ??
        scalar.boolValue ??
        scalar.doubleValue ??
        item.value,
    );
  }
  return entries;
}

interface SpanInput {
  spanId: string;
  traceId: string;
  parent: string | null;
  name: string;
  service: string;
  startNs: bigint | null;
  durationNs: bigint | null;
  nonBlocking?: boolean;
  query?: string;
  kind: TraceCall['kind'];
  error: string | null;
  path: string | null;
  line: number | null;
}

function spanFields(tags: Map<string, unknown>) {
  const line = Number(tags.get('code.line.number') ?? tags.get('code.lineno'));
  const statusCode = Number(
    tags.get('http.response.status_code') ?? tags.get('http.status_code'),
  );
  const statement = text(
    tags.get('db.query.text') ?? tags.get('db.statement'),
  )?.trim();
  return {
    query: statement
      ? JSON.stringify([
          tags.get('db.namespace') ?? tags.get('db.name'),
          tags.get('server.address'),
          statement,
        ])
      : undefined,
    kind: (tags.has('db.system.name') ||
    tags.has('db.system') ||
    tags.has('db.operation.name')
      ? 'sql'
      : tags.has('http.request.method') ||
          tags.has('http.method') ||
          tags.has('http.route')
        ? 'http'
        : 'external') as TraceCall['kind'],
    error:
      tags.get('error') === true ||
      tags.get('error') === 'true' ||
      statusCode >= 500
        ? '状态异常'
        : null,
    path: text(tags.get('code.file.path') ?? tags.get('code.filepath')),
    line: Number.isSafeInteger(line) && line > 0 ? line : null,
  };
}

function* jaeger(data: Record<string, unknown>): Generator<SpanInput> {
  for (const raw of Array.isArray(data.spans) ? [data] : array(data.data)) {
    const trace = object(raw);
    const processes = object(trace.processes);
    for (const rawSpan of array(trace.spans)) {
      const span = object(rawSpan);
      const traceId = text(span.traceID ?? trace.traceID);
      const spanId = text(span.spanID);
      if (!traceId || !spanId) continue;
      const parent = array(span.references)
        .map(object)
        .find(
          (item) =>
            item.refType === 'CHILD_OF' &&
            (item.traceID === traceId || !item.traceID),
        );
      const service =
        text(
          object(processes[String(span.processID)] ?? span.process).serviceName,
        ) ?? '未知服务';
      const start = int(span.startTime);
      const duration = int(span.duration);
      yield {
        spanId,
        traceId,
        parent: text(parent?.spanID),
        name: text(span.operationName) ?? '未命名调用',
        service,
        startNs: start === null || start < 0n ? null : start * 1000n,
        durationNs:
          duration === null || duration < 0n ? null : duration * 1000n,
        ...spanFields(attributes(span.tags)),
      };
    }
  }
}

function* otlp(data: Record<string, unknown>): Generator<SpanInput> {
  for (const raw of array(data.resourceSpans)) {
    const item = object(raw);
    const service =
      text(attributes(object(item.resource).attributes).get('service.name')) ??
      '未知服务';
    for (const group of array(
      item.scopeSpans ?? item.instrumentationLibrarySpans,
    )) {
      for (const rawSpan of array(object(group).spans)) {
        const span = object(rawSpan);
        const traceId = text(span.traceId);
        const spanId = text(span.spanId);
        if (!traceId || !spanId) continue;
        const start = int(span.startTimeUnixNano);
        const end = int(span.endTimeUnixNano);
        const tags = spanFields(attributes(span.attributes));
        const status = object(span.status).code;
        const error =
          status === 2 || status === 'STATUS_CODE_ERROR'
            ? 'Span 状态异常'
            : tags.error;
        yield {
          ...tags,
          spanId,
          traceId,
          parent: text(span.parentSpanId),
          name: text(span.name) ?? '未命名调用',
          service,
          startNs: start,
          durationNs:
            start !== null && end !== null && end >= start ? end - start : null,
          error,
          nonBlocking: [
            4,
            5,
            'SPAN_KIND_PRODUCER',
            'SPAN_KIND_CONSUMER',
          ].includes(span.kind as string | number),
        };
      }
    }
  }
}

export function readDistributedTrace(
  report: unknown,
  tool: 'otlp' | 'jaeger',
  limit: number,
) {
  const inputs =
    tool === 'otlp' ? otlp(object(report)) : jaeger(object(report));
  const spans: SpanInput[] = [];
  const ids = new Map<string, number>();
  const queries = new Map<string, number>();
  let origin: bigint | null = null;
  let truncated = false;
  for (const span of inputs) {
    if (spans.length >= limit) {
      truncated = true;
      break;
    }
    const key = `${span.traceId}:${span.spanId}`;
    if (ids.has(key)) continue;
    ids.set(key, spans.length + 1);
    spans.push(span);
    if (span.startNs !== null && (origin === null || span.startNs < origin))
      origin = span.startNs;
  }
  const calls: TraceCall[] = spans.map((span, index) => {
    const parentId = span.parent
      ? (ids.get(`${span.traceId}:${span.parent}`) ?? null)
      : null;
    if (span.query && !queries.has(span.query))
      queries.set(span.query, queries.size + 1);
    return {
      id: index + 1,
      name: span.name,
      lane: span.service,
      service: span.service,
      traceId: span.traceId,
      parentId: parentId === index + 1 ? null : parentId,
      parentEvidence: parentId && parentId !== index + 1 ? 'recorded' : null,
      depth: 0,
      startMs:
        origin !== null && span.startNs !== null
          ? Number(span.startNs - origin) / 1e6
          : null,
      durationMs:
        span.durationNs !== null ? Number(span.durationNs) / 1e6 : null,
      nonBlocking: span.nonBlocking,
      sqlIdentity: span.query ? queries.get(span.query) : undefined,
      path: span.path,
      line: span.line,
      error: span.error,
      kind: span.kind,
      selfMs: null,
    };
  });
  calls.sort(
    (a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity) || a.id - b.id,
  );
  return { calls, truncated };
}
