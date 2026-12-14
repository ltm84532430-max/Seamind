/* ==========================================================================
   Dedicated Math Compute Web Worker
   Offloads dense Float64Array grid sweeps & heavy CLT Monte Carlo trials
   off the React UI thread, using Compiled Stack-Bytecode VM.
   ========================================================================== */

import { evaluateBytecodeGrid2D } from './math-bytecode-vm';

export type MathWorkerRequest =
  | {
      id: number;
      kind: 'grid-2d';
      expression: string;
      xValues: number[];
      yValues: number[];
    }
  | {
      id: number;
      kind: 'clt-batch';
      parent: 'exponential' | 'uniform' | 'bimodal' | 'dice';
      sampleSize: number;
      draws: number;
      seed: number;
    };

export type MathWorkerResponse =
  | {
      id: number;
      ok: true;
      kind: 'grid-2d';
      values: Float64Array;
    }
  | {
      id: number;
      ok: true;
      kind: 'clt-batch';
      means: Float64Array;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

function makePrng(seed: number): () => number {
  let state = Math.floor(seed) >>> 0 || 1337;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return (state + 0.5) / 4294967296;
  };
}

function drawParent(
  parent: 'exponential' | 'uniform' | 'bimodal' | 'dice',
  rng: () => number,
): number {
  switch (parent) {
    case 'exponential':
      return -Math.log(Math.max(1e-12, 1 - rng()));
    case 'uniform':
      return rng() * 2;
    case 'dice':
      return Math.floor(rng() * 6) + 1;
    case 'bimodal': {
      const u1 = Math.max(1e-12, rng());
      const u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      return (rng() < 0.5 ? -1.4 : 1.4) + 0.45 * z;
    }
  }
}

self.onmessage = (event: MessageEvent<MathWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.kind === 'grid-2d') {
      const values = evaluateBytecodeGrid2D(
        req.expression,
        req.xValues,
        req.yValues,
      );
      const msg: MathWorkerResponse = {
        id: req.id,
        ok: true,
        kind: 'grid-2d',
        values,
      };
      self.postMessage(msg, { transfer: [values.buffer] });
      return;
    }

    if (req.kind === 'clt-batch') {
      const rng = makePrng(req.seed);
      const means = new Float64Array(req.draws);
      for (let d = 0; d < req.draws; d += 1) {
        let sum = 0;
        for (let k = 0; k < req.sampleSize; k += 1) {
          sum += drawParent(req.parent, rng);
        }
        means[d] = sum / req.sampleSize;
      }
      const msg: MathWorkerResponse = {
        id: req.id,
        ok: true,
        kind: 'clt-batch',
        means,
      };
      self.postMessage(msg, { transfer: [means.buffer] });
    }
  } catch (err) {
    const msg: MathWorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};
