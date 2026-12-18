import { useEffect, useRef, useCallback } from 'react';
import type {
  GalaxyPhysicsConfig,
  GalaxyPhysicsState,
} from '../../graph/galaxy-physics';
import type {
  PathStarPhysicsConfig,
  PathStarPhysicsState,
} from '../../player/learning-path-layout';
import { enabled } from '../lifecycle/workspace-runtime';
import { WorkerPool } from './worker-pool';
export type Warmup = { visible: Set<string>; steps: number } & (
  | { kind: 'galaxy'; state: GalaxyPhysicsState; config: GalaxyPhysicsConfig }
  | { kind: 'path'; state: PathStarPhysicsState; config: PathStarPhysicsConfig }
);
const pool = new WorkerPool(
  () =>
    new Worker(new URL('./graph-worker.ts', import.meta.url), {
      type: 'module',
    }),
);
const warmed = new WeakSet<object>();

// Start from a scoped frame so a hidden graph never starts a worker.
// The callback resumes through the same scoped scheduler, including on failure.
export function useGraphWarmup() {
  const cancel = useRef<(() => void) | null>(null);
  const stop = useCallback(() => {
    cancel.current?.();
    cancel.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  const begin = useCallback(
    (task: Warmup, resume: (result?: Warmup['state']) => void) => {
      if (task.state.bodyList.length < 500 || warmed.has(task.state))
        return false;
      warmed.add(task.state);
      if (
        typeof Worker === 'undefined' ||
        !enabled('workers') ||
        task.state.bodyList.some((b) => b.fx !== null)
      )
        return false;
      stop();
      cancel.current = pool.submit(task, (result) =>
        resume(result as Warmup['state'] | undefined),
      );
      return true;
    },
    [stop],
  );
  return { begin, stop };
}
