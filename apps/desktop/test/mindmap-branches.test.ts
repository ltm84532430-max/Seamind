import { describe, expect, it, vi } from 'vitest';
import type { Markmap } from 'markmap-view';
import { mindmapStyles } from '../src/app/app-storage';
import { mindmapBranchOptions } from '../src/mindmap/map-style-colors';
import {
  openMindmapViewport,
  previewMindmapSpacing,
} from '../src/mindmap/mindmap-viewport';

describe('mindmap branches', () => {
  it('keeps the original orientations with thin curves attached to text baselines', () => {
    for (const { id, direction } of mindmapStyles) {
      expect(direction).toBe(id === 'roots' ? 'down' : 'both');
      const options = mindmapBranchOptions(id, 'light');
      expect(options.linkShape).toBe('curve');
      expect(options.linkAnchor()).toBe('bottom');
      const widths = [1, 2, 3].map((depth) =>
        options.lineWidth({ state: { depth } }),
      );
      expect(widths[0]).toBeGreaterThan(widths[1]);
      expect(widths[1]).toBeGreaterThan(widths[2]);
      expect(widths[0]).toBeLessThan(2);
    }
  });

  it('distinguishes warm forks while keeping engineering branches grouped', () => {
    const children = ['1.2.3', '1.2.4'].map((path) => ({
      state: { depth: 3, path },
    }));
    for (const theme of ['light', 'dark'] as const) {
      expect(
        new Set(children.map(mindmapBranchOptions('warm', theme).color)).size,
      ).toBe(2);
      expect(
        new Set(children.map(mindmapBranchOptions('cards', theme).color)).size,
      ).toBe(1);
    }
  });
});

function viewportFixture(direction: 'both' | 'down', size: number) {
  const svg = {
    clientWidth: 900,
    clientHeight: 660,
    querySelector: () => null,
  } as unknown as SVGSVGElement;
  const setTransform = vi.fn();
  const map = {
    setTransform,
    options: { direction, fitRatio: 0.9, maxInitialScale: 2 },
    state: {
      rect: { x1: 0, y1: 0, x2: size, y2: size },
      data: { state: { rect: { x: 100, y: 200, width: 200, height: 40 } } },
    },
  } as unknown as Markmap;
  openMindmapViewport(map, svg, 60);
  return setTransform.mock.calls[0] as number[];
}

describe('initial reading view', () => {
  it('fits a small map within the available area below the toolbar', () => {
    const [scale, x, y] = viewportFixture('both', 450);
    expect(scale).toBeCloseTo(1.2);
    expect(x + 225 * scale).toBeCloseTo(450);
    expect(y + 225 * scale).toBeCloseTo(360);
  });

  it.each(['both', 'down'] as const)(
    'keeps a readable root in large %s maps',
    (direction) => {
      const [scale, x, y] = viewportFixture(direction, 12000);
      expect(14 * scale).toBeCloseTo(13);
      expect(x + 200 * scale).toBeCloseTo(450);
      expect(y + 220 * scale).toBeCloseTo(direction === 'down' ? 114 : 360);
    },
  );

  it('coalesces spacing previews and restores the transition duration', async () => {
    const setData = vi.fn(async () => {});
    const setOptions = vi.fn();
    const map = {
      setData,
      setOptions,
      svg: { node: () => ({ isConnected: true }) },
      options: { duration: 220, spacingHorizontal: 56, spacingVertical: 14 },
    } as unknown as Markmap;
    const first = previewMindmapSpacing(map, { horizontal: 60, vertical: 15 });
    void previewMindmapSpacing(map, { horizontal: 80, vertical: 18 });
    void previewMindmapSpacing(map, { horizontal: 112, vertical: 19 });
    await first;
    expect(setData).toHaveBeenCalledTimes(2);
    expect(setData).toHaveBeenLastCalledWith(undefined, {
      duration: 0,
      spacingHorizontal: 112,
      spacingVertical: 19,
    });
    expect(setOptions).toHaveBeenCalledWith({ duration: 220 });
  });
});
