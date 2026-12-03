import { readTrace, type TraceCall } from '../trace-model';
import type { DevelopmentRun } from '../development-api';
import type {
  RuntimeOverlayInput,
  RuntimePair,
  RuntimePoint,
} from './architecture-api';

const POINT_LIMIT = 30_000;
const PAIR_LIMIT = 40_000;

export function buildOverlayRequest(
  run: DevelopmentRun,
  report: unknown,
  calls?: TraceCall[],
  reportTruncated = false,
) {
  const trace = calls
    ? { calls, truncated: reportTruncated }
    : readTrace(report, run.tool);
  const points: RuntimePoint[] = [];
  const pointIndex = new Map<string, number>();
  const callIndex = new Map<number, number>();
  const pairs = new Map<string, RuntimePair>();
  let withoutSource = 0;
  let truncated = trace.truncated;

  for (const call of trace.calls) {
    if (!call.path) {
      withoutSource++;
      continue;
    }
    const key = `${call.path}\0${call.name}\0${call.line ?? ''}`;
    let index = pointIndex.get(key);
    if (index === undefined) {
      if (points.length >= POINT_LIMIT) {
        truncated = true;
        continue;
      }
      index = points.length;
      pointIndex.set(key, index);
      points.push({
        path: call.path,
        name: call.name,
        line: call.line,
        count: 0,
        durationMs: 0,
        timed: 0,
        errors: 0,
      });
    }
    points[index].count++;
    if (call.durationMs !== null) {
      points[index].durationMs += call.durationMs;
      points[index].timed++;
    }
    if (call.error) points[index].errors++;
    callIndex.set(call.id, index);
  }
  for (const call of trace.calls) {
    if (call.parentId === null) continue;
    const source = callIndex.get(call.parentId);
    const target = callIndex.get(call.id);
    if (source === undefined || target === undefined || source === target)
      continue;
    const key = `${source}:${target}`;
    const prior = pairs.get(key);
    if (prior) {
      prior.count++;
      if (call.parentEvidence === 'interval') prior.inferred++;
      continue;
    }
    if (pairs.size >= PAIR_LIMIT) {
      truncated = true;
      continue;
    }
    pairs.set(key, {
      source,
      target,
      count: 1,
      inferred: Number(call.parentEvidence === 'interval'),
    });
  }
  const request: RuntimeOverlayInput = {
    sourceRoot: run.sourceRoot,
    sourcePath: run.sourcePath,
    sourceHash: run.sourceHash,
    points,
    calls: [...pairs.values()],
  };
  return { request, withoutSource, truncated };
}
