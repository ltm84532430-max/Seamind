import type { ActiveWorkspace } from '../../app/app-storage';
export type WorkspacePhase = 'active' | 'background' | 'suspended' | 'evicted';
export interface WorkspaceLifecycle {
  phase(workspace: ActiveWorkspace): WorkspacePhase;
  subscribe(callback: () => void): () => void;
}
export function enabled(feature: 'workers' | 'eviction') {
  try {
    return localStorage.getItem('seamind:performance:' + feature) !== 'off';
  } catch {
    return true;
  }
}
// View lifetimes only. Documents, history, PTYs, playback and running jobs
// are owned above the disposable views, never by this cache.
export class WorkspaceRuntime implements WorkspaceLifecycle {
  private phases = new Map<ActiveWorkspace, WorkspacePhase>();
  private leftAt = new Map<ActiveWorkspace, number>();
  private listeners = new Set<() => void>();
  private visible = new Set<ActiveWorkspace>();
  private initialized = false;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  phase = (id: ActiveWorkspace): WorkspacePhase =>
    this.phases.get(id) ?? (this.initialized ? 'evicted' : 'active');
  // Return the delay to the next transition. No idle polling.
  sync(ids: readonly ActiveWorkspace[], now: number, reclaim = true) {
    const active = new Set(ids);
    let changed = !this.initialized;
    this.initialized = true;
    for (const id of this.visible)
      if (!active.has(id)) this.leftAt.set(id, now);
    this.visible = active;
    const set = (id: ActiveWorkspace, phase: WorkspacePhase) => {
      if (this.phases.get(id) !== phase) {
        changed = true;
        this.phases.set(id, phase);
      }
    };
    for (const id of active) {
      this.leftAt.delete(id);
      set(id, 'active');
    }
    let delay = Infinity;
    for (const [id, left] of this.leftAt) {
      const age = now - left;
      if (reclaim && (age >= 120000 || this.leftAt.size > 2)) {
        this.leftAt.delete(id);
        set(id, 'evicted');
      } else if (reclaim && age >= 30000) {
        set(id, 'suspended');
        delay = Math.min(delay, 120000 - age);
      } else {
        set(id, 'background');
        if (reclaim) delay = Math.min(delay, 30000 - age);
      }
    }
    if (changed) for (const notify of this.listeners) notify();
    return delay;
  }
}
export const runtime = new WorkspaceRuntime();
