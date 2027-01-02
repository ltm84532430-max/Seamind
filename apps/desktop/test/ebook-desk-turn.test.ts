import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeskPageTurns } from '../src/ebook/folio-3d/desk-page-turn';

const scene = vi.hoisted(() => ({
  start: vi.fn(() => true),
  draw: vi.fn(),
  hide: vi.fn(),
  dispose: vi.fn(),
  invalidate: (() => {}) as (keys?: Set<string>) => void,
  current: 'A',
}));

vi.mock('../src/ebook/folio-3d/desk-sheet', () => ({
  DeskSheet: class {
    begin = scene.start;
    draw = scene.draw;
    hide = scene.hide;
    dispose = scene.dispose;
  },
}));
vi.mock('../src/ebook/folio-3d/desk-snapshots', () => ({
  DeskSnapshots: class {
    constructor(
      _view: HTMLElement,
      _spread: boolean,
      invalidate: typeof scene.invalidate,
    ) {
      scene.invalidate = invalidate;
    }
    current() {
      return scene.current;
    }
    currentCanvas() {
      return null;
    }
    prioritize() {}
    pair(dir: string) {
      return { origin: scene.current, expected: dir === 'next' ? 'B' : 'A' };
    }
    dispose() {}
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function setup() {
  scene.current = 'A';
  vi.useFakeTimers();
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('window', {
    matchMedia: () => media,
    WebGL2RenderingContext: class {},
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  const turns = new DeskPageTurns();
  const view = Object.assign(new EventTarget() as HTMLElement, {
    parentElement: {},
    next: vi.fn(async () => {
      scene.current = 'B';
      turns.relocated(view);
      view.dispatchEvent(new Event('relocate'));
    }),
    prev: vi.fn(async () => {
      scene.current = 'A';
      turns.relocated(view);
      view.dispatchEvent(new Event('relocate'));
    }),
  });
  const land = vi.spyOn(turns.sound, 'land');
  const detach = turns.attach(view, true);
  await vi.dynamicImportSettled();
  return { turns, view, land, media, detach };
}

describe('EPUB desk gestures', () => {
  it('coalesces pointer moves and can catch a retracting page without advancing it', async () => {
    const { turns, view, land, detach } = await setup();
    expect(turns.drag('next', 0.08, 0.02, 0.1)).toBe(true);
    turns.drag('next', 0.14, 0.04, 0.1);
    vi.advanceTimersByTime(16);
    expect(scene.draw).toHaveBeenCalledTimes(1);
    expect(scene.draw).toHaveBeenCalledWith(
      0.07,
      expect.any(Number),
      false,
      expect.any(Number),
    );
    turns.release(false, 0);
    vi.advanceTimersByTime(32);
    expect(turns.drag('next', 0.18, 0.05, 0.4)).toBe(true);
    turns.release(false, 0);
    vi.advanceTimersByTime(600);
    expect(view.next).not.toHaveBeenCalled();
    expect(land).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    detach();
  });

  it('lands once per confirmed relocation and supports dragging back', async () => {
    const { turns, view, land, detach } = await setup();
    for (const dir of ['next', 'prev'] as const) {
      expect(turns.drag(dir, 0.58, 0.02, 0.5)).toBe(true);
      turns.release(true, 0.5);
      turns.release(true, 0.5);
      await vi.advanceTimersByTimeAsync(680);
      expect(view[dir]).toHaveBeenCalledTimes(1);
    }
    expect(land).toHaveBeenCalledTimes(2);
    expect(scene.current).toBe('A');
    detach();
  });

  it('ignores changes on unrelated pages and interrupts stale print immediately', async () => {
    const { turns, view, detach } = await setup();
    turns.drag('next', 0.64, 0.02, 1);
    scene.invalidate(new Set(['C']));
    expect(scene.hide).not.toHaveBeenCalled();
    scene.invalidate(new Set(['B']));
    expect(scene.hide).toHaveBeenCalledOnce();
    turns.release(true, 1);
    expect(view.next).not.toHaveBeenCalled();
    detach();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases the sheet on reduced motion and drops queued input on detach', async () => {
    const { turns, view, media, detach } = await setup();
    turns.drag('next', 0.48, 0.02, 0.7);
    media.matches = true;
    media.dispatchEvent(new Event('change'));
    expect(scene.dispose).toHaveBeenCalledOnce();
    expect(turns.drag('next', 0.54, 0.02, 0.7)).toBe(false);
    turns.request(view, 'next');
    turns.request(view, 'prev');
    detach();
    await vi.advanceTimersByTimeAsync(700);
    expect(view.next).toHaveBeenCalledOnce();
    expect(view.prev).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
