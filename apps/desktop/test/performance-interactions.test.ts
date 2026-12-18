import { describe, it, expect, vi } from 'vitest';
import {
  FrameBatch,
  latestFrame,
} from '../src/performance/scheduler/interaction-scheduler';
import { FrameScheduler } from '../src/performance/scheduler/frame-scheduler';
function fixture() {
  let tick: FrameRequestCallback = () => {};
  const scheduler = new FrameScheduler(
    () => true,
    (fn) => {
      tick = fn;
      return 1;
    },
    () => {},
  );
  return { scheduler, tick: () => tick(16) };
}
describe('interaction scheduling', () => {
  it('paints the latest dimensions once, commits the last move before release', () => {
    const { scheduler, tick } = fixture();
    const write = vi.fn();
    const drag = latestFrame<number>(write, scheduler);
    for (let i = 0; i < 100; i++) drag.update(i);
    tick();
    expect(write.mock.calls).toEqual([[99]]);
    drag.update(100);
    expect(drag.finish()).toBe(100);
    tick();
    expect(write.mock.calls).toEqual([[99], [100]]);
    expect(drag.finish()).toBeUndefined();
    drag.update(101);
    drag.cancel();
    tick();
    expect(write).toHaveBeenCalledTimes(2);
  });
  it('preserves stream order and flushes on completion', () => {
    const { scheduler, tick } = fixture();
    const consume = vi.fn();
    const q = new FrameBatch(consume, scheduler);
    q.add('a');
    q.add('b');
    tick();
    q.add('c');
    q.flush();
    tick();
    expect(consume.mock.calls).toEqual([[['a', 'b']], [['c']]]);
  });
  it('does not starve hidden streams or replay cleared work', () => {
    vi.useFakeTimers();
    try {
      const { scheduler, tick } = fixture();
      scheduler.setHidden(true);
      const consume = vi.fn();
      const q = new FrameBatch(consume, scheduler);
      q.add('a');
      vi.advanceTimersByTime(110);
      q.add('b');
      q.clear();
      scheduler.setHidden(false);
      tick();
      vi.advanceTimersByTime(200);
      expect(consume.mock.calls).toEqual([[['a']]]);
    } finally {
      vi.useRealTimers();
    }
  });
});
