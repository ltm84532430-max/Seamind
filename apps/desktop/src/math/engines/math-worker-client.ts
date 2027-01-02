import { evaluateBytecodeGrid2D } from './math-bytecode-vm';
import { nativeMathEngine } from './NativeMathEngine';
import type {
  MathWorkerRequest,
  MathWorkerResponse,
} from './math-compute.worker';

let sharedWorker: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<
  number,
  {
    resolve: (res: MathWorkerResponse) => void;
    reject: (err: Error) => void;
  }
>();

function ensureWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(
      new URL('./math-compute.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (event: MessageEvent<MathWorkerResponse>) => {
      const waiter = pending.get(event.data.id);
      if (!waiter) return;
      pending.delete(event.data.id);
      waiter.resolve(event.data);
    };
    worker.onerror = (event) => {
      for (const [id, waiter] of pending) {
        waiter.reject(new Error(event.message || 'Math Compute Worker 异常'));
        pending.delete(id);
      }
      sharedWorker = null;
    };
    sharedWorker = worker;
    return worker;
  } catch {
    return null;
  }
}

export async function evalGrid2DInWorker(
  expression: string,
  xValues: number[],
  yValues: number[],
): Promise<Float64Array> {
  // Primary path: multi-threaded Rust bytecode VM + zero-copy binary Float64Array
  const nativeValues = await nativeMathEngine.evalGrid2D(
    expression,
    xValues,
    yValues,
  );
  if (nativeValues && nativeValues.length === xValues.length * yValues.length) {
    return nativeValues;
  }

  const worker = ensureWorker();
  if (!worker) {
    return evaluateBytecodeGrid2D(expression, xValues, yValues);
  }
  const id = nextRequestId++;
  const req: MathWorkerRequest = {
    id,
    kind: 'grid-2d',
    expression,
    xValues,
    yValues,
  };
  return new Promise<Float64Array>((resolve, reject) => {
    pending.set(id, {
      resolve: (res) => {
        if (!res.ok) {
          reject(new Error(res.error));
        } else if (res.kind === 'grid-2d') {
          resolve(res.values);
        }
      },
      reject,
    });
    worker.postMessage(req);
  });
}
