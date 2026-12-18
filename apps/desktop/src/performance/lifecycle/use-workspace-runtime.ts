import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { ActiveWorkspace } from '../../app/app-storage';
import { runtime, enabled } from './workspace-runtime';
import { frames } from '../scheduler/frame-scheduler';
export function useWorkspacePhase(id: ActiveWorkspace) {
  return useSyncExternalStore(runtime.subscribe, () => runtime.phase(id));
}
export function useWorkspaceRuntime(
  primary: ActiveWorkspace | null,
  secondary: ActiveWorkspace | null,
) {
  useLayoutEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      const ids = document.hidden
        ? []
        : [primary, secondary].filter(
            (id): id is ActiveWorkspace => id !== null,
          );
      frames.setHidden(document.hidden);
      const delay = runtime.sync(ids, performance.now(), enabled('eviction'));
      if (Number.isFinite(delay))
        timer = window.setTimeout(refresh, Math.ceil(delay));
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [primary, secondary]);
}
