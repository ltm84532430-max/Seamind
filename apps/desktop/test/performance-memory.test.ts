import { it, expect, vi } from 'vitest';
import { WeightedLru } from '../src/performance/memory/weighted-lru';
import {
  stringBytes,
  pdfRenderRadius,
} from '../src/performance/memory/cache-budget';
import { FrameScheduler } from '../src/performance/scheduler/frame-scheduler';
import { demandFrame } from '../src/performance/scheduler/demand-frame';

it('charges replacement, updates recency and declines an oversized entry', () => {
  const map = new WeightedLru<string, string>(12, stringBytes, 3);
  map.set('a', 'aa');
  map.set('b', 'bbb');
  map.get('a');
  map.set('c', 'cc');
  expect(map.get('b')).toBeUndefined();
  expect(map.bytes).toBe(8);
  map.set('a', 'a');
  expect(map.bytes).toBe(6);
  map.set('d', '123456789');
  expect(map.size).toBe(2);
  map.set('d', '1');
  map.set('e', '2');
  expect([...map.keys()]).toEqual(['a', 'd', 'e']);
  map.clear();
  expect(map.bytes).toBe(0);
});
it('limits PDF pre-rendering at high zoom without reducing pixel density', () => {
  expect(pdfRenderRadius(612, 792, 1, 1)).toBe(3);
  expect(pdfRenderRadius(612, 792, 4, 2)).toBe(1);
});
it('draws only when dirty or animating, and releases hidden pending frames', () => {
  let tick: FrameRequestCallback = () => {};
  let active = true;
  const scheduler = new FrameScheduler(
    () => active,
    (fn) => {
      tick = fn;
      return 1;
    },
    () => {},
  );
  const draw = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  const view = demandFrame('math', draw, scheduler);
  view.invalidate();
  view.invalidate();
  tick(16);
  expect(scheduler.pending).toBe(1);
  tick(32);
  expect(scheduler.pending).toBe(0);
  expect(draw).toHaveBeenCalledTimes(2);
  active = false;
  view.invalidate();
  expect(scheduler.pending).toBe(0);
  active = true;
  scheduler.wake();
  tick(48);
  expect(draw).toHaveBeenCalledTimes(3);
  view.invalidate();
  view.dispose();
  view.invalidate();
  tick(64);
  expect(draw).toHaveBeenCalledTimes(3);
});
