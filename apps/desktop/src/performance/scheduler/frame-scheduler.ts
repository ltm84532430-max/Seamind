import type { ActiveWorkspace } from '../../app/app-storage';
import { runtime } from '../lifecycle/workspace-runtime';
type Job = {
  scope: ActiveWorkspace | null;
  callback: FrameRequestCallback;
  priority: number;
};
export class FrameScheduler {
  private frame = 0;
  private id = 0;
  private queue = new Map<number, Job>();
  private hidden = false;
  constructor(
    private visible: (scope: ActiveWorkspace) => boolean,
    private schedule: (fn: FrameRequestCallback) => number = (fn) =>
      requestAnimationFrame(fn),
    private stop: (id: number) => void = (id) => cancelAnimationFrame(id),
  ) {}
  private eligible = (job: Job) =>
    !this.hidden && (!job.scope || this.visible(job.scope));
  private tick = (now: number) => {
    this.frame = 0;
    const jobs = [...this.queue].sort((a, b) => a[1].priority - b[1].priority);
    for (const [id, job] of jobs) {
      if (!this.queue.has(id) || !this.eligible(job)) continue;
      this.queue.delete(id);
      try {
        job.callback(now);
      } catch (error) {
        console.error('Scheduled frame failed', error);
      }
    }
    this.wake();
  };
  request(
    scope: ActiveWorkspace | null,
    callback: FrameRequestCallback,
    priority = 1,
  ) {
    const id = ++this.id;
    this.queue.set(id, { scope, callback, priority });
    this.wake();
    return id;
  }
  cancel = (id: number) => {
    this.queue.delete(id);
  };
  wake = () => {
    if (!this.frame && [...this.queue.values()].some(this.eligible))
      this.frame = this.schedule(this.tick);
  };
  setHidden = (hidden: boolean) => {
    this.hidden = hidden;
    if (hidden && this.frame) {
      this.stop(this.frame);
      this.frame = 0;
    }
    this.wake();
  };
  get pending() {
    return [...this.queue.values()].filter(this.eligible).length;
  }
}
export const frames = new FrameScheduler(
  (id) => runtime.phase(id) === 'active',
);
runtime.subscribe(frames.wake);
