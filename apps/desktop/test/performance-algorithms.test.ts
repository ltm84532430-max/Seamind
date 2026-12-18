import { it, expect, vi } from 'vitest';
import { forEachNearbyPair } from '../src/performance/spatial/spatial-hash';
import { ViewportIndex } from '../src/performance/spatial/viewport-index';
import { HeightIndex } from '../src/performance/virtual/height-index';
import { mapLimited } from '../src/performance/scheduler/map-limited';
import { substringIndex } from '../src/performance/search/substring-index';
import { WorkerPool } from '../src/performance/workers/worker-pool';
it('matches brute force including coincident points, cell and distance boundaries', () => {
  for (const count of [10, 500]) {
    const points = Array.from({ length: count }, (_, i) => ({
      x: i < 3 ? 0 : (i % 29) * 10 - 130,
      y: i < 3 ? i * 10 : ((i * 17) % 37) * 9 - 110,
      i,
    }));
    const actual: string[] = [];
    const expected: string[] = [];
    forEachNearbyPair(points, 20, (a, b, dx, dy, d) => {
      actual.push(a.i + ',' + b.i);
      expect(dx * dx + dy * dy).toBe(d);
    });
    points.forEach((a, i) => {
      for (const b of points.slice(i + 1))
        if ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 <= 400)
          expected.push(a.i + ',' + b.i);
    });
    expect(actual.sort()).toEqual(expected.sort());
  }
});
it('queries huge bent edges in paint order, with no duplicates', () => {
  const tree = new ViewportIndex<number>(10);
  tree.insert({ minX: -1e6, minY: 0, maxX: 1e6, maxY: 30 }, 1);
  tree.insert({ minX: -4, minY: -30, maxX: 10, maxY: 30 }, 2);
  tree.insert({ minX: 50, minY: 40, maxX: 100, maxY: 50 }, 3);
  expect(tree.query({ minX: -1, minY: 5, maxX: 11, maxY: 30 })).toEqual([1, 2]);
  expect(tree.query({ minX: -1e5, minY: -1e5, maxX: 1e5, maxY: 1e5 })).toEqual([
    1, 2, 3,
  ]);
});
it('maintains dynamic height offsets and end boundaries in large lists', () => {
  const tree = new HeightIndex(50000, 20);
  tree.set(4, 99.5);
  tree.set(7, 1);
  expect(tree.at(80)).toBe(4);
  expect(tree.at(179.5)).toBe(5);
  expect(tree.offset(50000)).toBe(1000060.5);
  expect(tree.at(1000060.5)).toBe(50000);
  expect(new HeightIndex(0, 20).at(0)).toBe(0);
});
it('retains exact substring semantics for mixed-language book names', () => {
  const rows = Array.from({ length: 500 }, (_, i) => [
    '文学与历史' + i,
    'A_B.C' + i,
  ]);
  const query = substringIndex(rows, (row) => row);
  for (const q of [
    '文',
    '历史',
    '历史30',
    'a_B.',
    '5999',
    '',
    'A_B.C45',
    '历史5历史',
  ])
    expect(query(q)).toEqual(
      rows.filter((row) =>
        row.some((s) => s.toLocaleLowerCase().includes(q.toLocaleLowerCase())),
      ),
    );
});
it('bounds note concurrency, respects order and drops unstarted reads', async () => {
  let calls = 0,
    active = 0,
    peak = 0;
  const result = await mapLimited(
    [1, 2, 3, 4, 5],
    2,
    async (n) => {
      calls++;
      peak = Math.max(++active, peak);
      await Promise.resolve();
      active--;
      return n * 2;
    },
    () => calls >= 3,
  );
  expect(peak).toBe(2);
  expect(result).toEqual([2, 4, 6]);
});
it('supersedes worker jobs, ignores late replies and falls back on errors', () => {
  const workers: Worker[] = [];
  const pool = new WorkerPool(() => {
    const worker = {
      postMessage: vi.fn(),
      terminate: vi.fn(),
    } as unknown as Worker;
    workers.push(worker);
    return worker;
  }, 1);
  const done = vi.fn();
  const abort = pool.submit('obsolete', done);
  pool.submit('slow', done, 2);
  pool.submit('visible', done, 0);
  abort();
  expect(workers[0].terminate).toHaveBeenCalled();
  workers[0].onmessage?.(new MessageEvent('message', { data: 'old' }));
  expect(workers[1].postMessage).toHaveBeenCalledWith('visible');
  workers[1].onmessage?.(new MessageEvent('message', { data: 'ok' }));
  workers[1].onerror?.({} as ErrorEvent);
  expect(done.mock.calls).toEqual([['ok'], [undefined]]);
});
