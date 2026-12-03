import { describe, expect, it } from 'vitest';
import { compareTraces, readTrace } from '../src/development/trace-model';
import {
  filterRuntime,
  fullRuntime,
  summarizeRuntime,
} from '../src/development/runtime-analysis';

describe('development trace reports', () => {
  it('preserves VizTracer nesting and source locations on each thread', () => {
    const { calls } = readTrace(
      {
        traceEvents: [
          {
            ph: 'X',
            name: 'outer (C:\\work\\main.py:2)',
            ts: 1000,
            dur: 4000,
            pid: 1,
            tid: 1,
          },
          { ph: 'X', name: 'worker', ts: 2000, dur: 1000, pid: 1, tid: 2 },
          {
            ph: 'X',
            name: 'inner (C:\\work\\main.py:6)',
            ts: 2500,
            dur: 500,
            pid: 1,
            tid: 1,
          },
        ],
      },
      'viztracer',
    );
    expect(
      calls.map(({ depth, startMs, durationMs }) => [
        depth,
        startMs,
        durationMs,
      ]),
    ).toEqual([
      [0, 0, 4],
      [0, 1, 1],
      [1, 1.5, 0.5],
    ]);
    expect(calls[2]).toMatchObject({
      path: 'C:\\work\\main.py',
      line: 6,
      parentId: calls[0].id,
      parentEvidence: 'interval',
    });
    expect(calls[0].selfMs).toBe(3.5);
  });

  it('compares AppMap calls without inventing start times or return events', () => {
    const call = {
      id: 1,
      event: 'call',
      thread_id: 9,
      defined_class: 'pipeline',
      method_id: 'calculate',
    };
    const first = readTrace(
      {
        events: [
          call,
          { event: 'return', thread_id: 9, parent_id: 1, elapsed: 0.002 },
        ],
      },
      'appmap',
    );
    const second = readTrace(
      {
        events: [
          call,
          {
            id: 2,
            event: 'call',
            thread_id: 9,
            defined_class: 'pipeline',
            method_id: 'validate',
          },
          {
            event: 'return',
            thread_id: 9,
            parent_id: 2,
            elapsed: 0.003,
            exceptions: [{ class: 'ValueError' }],
          },
        ],
      },
      'appmap',
    );
    expect(second.calls[0]).toMatchObject({ startMs: null, durationMs: null });
    expect(second.calls[1]).toMatchObject({ depth: 1, error: 'ValueError' });
    expect(compareTraces(first.calls, second.calls)).toEqual([
      {
        key: 'function\0pipeline.validate',
        name: 'pipeline.validate',
        before: null,
        after: {
          name: 'pipeline.validate',
          count: 1,
          durationMs: 3,
          timed: 1,
          errors: 1,
        },
      },
      {
        key: 'function\0pipeline.calculate',
        name: 'pipeline.calculate',
        before: {
          name: 'pipeline.calculate',
          count: 1,
          durationMs: 2,
          timed: 1,
          errors: 0,
        },
        after: {
          name: 'pipeline.calculate',
          count: 1,
          durationMs: 0,
          timed: 0,
          errors: 0,
        },
      },
    ]);
  });

  it('keeps recorded OTLP parentage across services and precise relative nanosecond timestamps', () => {
    const spans = readTrace(
      {
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'api' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 'r',
                    spanId: 'parent',
                    name: 'request',
                    startTimeUnixNano: '1760000000000000000',
                    endTimeUnixNano: '1760000000003000000',
                  },
                ],
              },
            ],
          },
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'db' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 'r',
                    spanId: 'child',
                    parentSpanId: 'parent',
                    name: 'query',
                    startTimeUnixNano: '1760000000001000001',
                    endTimeUnixNano: '1760000000002000001',
                    status: { code: 2 },
                    attributes: [
                      {
                        key: 'db.system.name',
                        value: { stringValue: 'sqlite' },
                      },
                    ],
                  },
                  {
                    traceId: 'another',
                    spanId: 'other',
                    parentSpanId: 'parent',
                    name: 'orphan',
                    startTimeUnixNano: '1760000000005000000',
                    endTimeUnixNano: '1760000000006000000',
                  },
                ],
              },
            ],
          },
        ],
      },
      'otlp',
    ).calls;
    expect(spans[1]).toMatchObject({
      parentId: 1,
      parentEvidence: 'recorded',
      depth: 1,
      startMs: 1.000001,
      durationMs: 1,
      kind: 'sql',
      service: 'db',
    });
    expect(spans[2].parentId).toBeNull();
    expect(spans[0].selfMs).toBe(3);
    expect(summarizeRuntime(spans).coverage).toMatchObject({
      recorded: 1,
      errors: 1,
    });
    expect(
      filterRuntime(spans, {
        ...fullRuntime,
        traceId: 'r',
        toMs: 2,
        kind: 'sql',
      }).map((item) => item.name),
    ).toEqual(['query']);
  });

  it('uses the Jaeger child reference and leaves non-parent references outside the tree', () => {
    const spans = readTrace(
      {
        data: [
          {
            traceID: 't',
            processes: { p1: { serviceName: 'worker' } },
            spans: [
              {
                spanID: 'p',
                processID: 'p1',
                operationName: 'root',
                startTime: 10000,
                duration: 18000,
              },
              {
                spanID: 'c',
                processID: 'p1',
                operationName: 'child',
                startTime: 13000,
                duration: 5000,
                references: [
                  { refType: 'CHILD_OF', traceID: 't', spanID: 'p' },
                ],
              },
              {
                spanID: 'x',
                processID: 'p1',
                operationName: 'queued',
                startTime: 16000,
                duration: 1000,
                references: [
                  { refType: 'FOLLOWS_FROM', traceID: 't', spanID: 'p' },
                ],
              },
              ...['sql1', 'sql2'].map((spanID) => ({
                spanID,
                processID: 'p1',
                operationName: 'select',
                startTime: 19000,
                duration: 2000,
                references: [
                  { refType: 'CHILD_OF', traceID: 't', spanID: 'p' },
                ],
                tags: [
                  { key: 'db.system', value: 'sqlite' },
                  { key: 'db.statement', value: 'select value from rows' },
                ],
              })),
            ],
          },
        ],
      },
      'jaeger',
    ).calls;
    expect(spans[0].selfMs).toBe(11);
    expect(spans[1]).toMatchObject({
      parentId: spans[0].id,
      parentEvidence: 'recorded',
    });
    expect(spans[2].parentId).toBeNull();
    expect(summarizeRuntime(spans).repeatedQueries).toEqual([
      { caller: 'root', count: 2, durationMs: 4 },
    ]);
  });
});
