import { describe, expect, it } from 'vitest';
import { compareTraces, readTrace } from '../src/development/trace-model';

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
      [0, 0, 1],
      [1, 1.5, 0.5],
    ]);
    expect(calls[2]).toMatchObject({
      path: 'C:\\work\\main.py',
      line: 6,
      parentId: calls[0].id,
    });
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
});
