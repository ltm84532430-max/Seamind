import { describe, it, expect, vi } from 'vitest';
import { WorkspaceRuntime } from '../src/performance/lifecycle/workspace-runtime';
import { FrameScheduler } from '../src/performance/scheduler/frame-scheduler';
import { ResourceRegistry } from '../src/performance/lifecycle/resource-registry';
describe('workspace lifetime', () => {
  it('keeps both split views live, drops least recently visited then suspends and evicts', () => {
    const r = new WorkspaceRuntime();
    r.sync(['agent', 'math'], 0);
    r.sync(['lab', 'feed'], 10);
    expect(r.phase('math')).toBe('background');
    r.sync(['reader', 'math'], 20);
    expect(r.phase('agent')).toBe('evicted');
    expect(r.phase('math')).toBe('active');
    expect(r.sync(['reader', 'math'], 30020)).toBe(90000);
    expect(r.phase('feed')).toBe('suspended');
    r.sync(['math', 'reader'], 120020);
    expect(r.phase('feed')).toBe('evicted');
    expect(r.phase('reader')).toBe('active');
  });
  it('never runs hidden work, preserves ordering and can cancel a sleeping view', () => {
    let run: FrameRequestCallback = () => {};
    const r = new WorkspaceRuntime();
    r.sync(['agent'], 0);
    const schedule = vi.fn((cb: FrameRequestCallback) => {
      run = cb;
      return 1;
    });
    const f = new FrameScheduler(
      (k) => r.phase(k) === 'active',
      schedule,
      vi.fn(),
    );
    r.subscribe(f.wake);
    const done: number[] = [];
    f.request('math', () => done.push(1));
    const stale = f.request('math', () => done.push(5));
    f.cancel(stale);
    expect(schedule).not.toHaveBeenCalled();
    f.request('agent', () => done.push(2));
    f.request(null, () => done.push(0), 0);
    expect(schedule).toHaveBeenCalledOnce();
    run(1);
    expect(done).toEqual([0, 2]);
    f.setHidden(true);
    r.sync(['math'], 2);
    expect(f.pending).toBe(0);
    f.setHidden(false);
    run(2);
    expect(done).toEqual([0, 2, 1]);
  });
  it('handles repeated cleanup and late resources', () => {
    const r = new ResourceRegistry(),
      fn = vi.fn();
    r.add(fn);
    r.dispose();
    r.dispose();
    r.add(fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
