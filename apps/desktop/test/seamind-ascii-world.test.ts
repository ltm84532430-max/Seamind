import { describe, expect, it } from 'vitest';
import {
  ASCII_SCENE_OPTIONS,
  buildPrebakedBookOverlay,
  buildSceneFrameContext,
  buildWhalePose,
  DEFAULT_DARK_WORLD_PALETTE,
  DEFAULT_LIGHT_WORLD_PALETTE,
  evaluateHorizonWaveY,
  SCENE_LAYER_BOOK,
  SCENE_LAYER_OCEAN,
  SCENE_LAYER_SUN,
  SCENE_LAYER_WHALE,
  sampleAsciiWorldCell,
} from '../src/terminal/agent/seamind-ascii-scene';

describe('seamind-ascii-scene full-bleed sunset & leaping whale engine', () => {
  it('constructs a well-formed articulated breaching whale pose with flukes and fins', () => {
    const pose = buildWhalePose(1.2, 1.85);
    expect(pose.spine.length).toBeGreaterThanOrEqual(16);
    expect(pose.maxX - pose.minX).toBeGreaterThan(0.5);
    expect(pose.maxY - pose.minY).toBeGreaterThan(0.25);
    expect(
      Math.hypot(
        pose.flukeLeftTip.x - pose.flukeRightTip.x,
        pose.flukeLeftTip.y - pose.flukeRightTip.y,
      ),
    ).toBeGreaterThan(0.12);

    // Whale moves smoothly over time rather than remaining static
    const laterPose = buildWhalePose(4.5, 1.85);
    expect(laterPose.spine[0].y).not.toBeCloseTo(pose.spine[0].y, 3);
  });

  it('samples sunset sun, horizon open book, leaping whale, and rolling ocean across the full frame', () => {
    const cols = 120;
    const rows = 44;
    const cellAspect = 7.6 / 9.8;
    const aspect = (cols * cellAspect) / rows;
    const prebakedBook = buildPrebakedBookOverlay(
      cols,
      rows,
      aspect,
      'sunset-whale',
    );
    const ctx = {
      ...buildSceneFrameContext(
        1.2,
        aspect,
        'sunset-whale',
        DEFAULT_DARK_WORLD_PALETTE,
      ),
      prebakedBook,
    };

    const layerCounts = new Map<number, number>();
    for (let r = 0; r < rows; r += 1) {
      const ay = (r + 0.5) / rows;
      for (let c = 0; c < cols; c += 1) {
        const ax = ((c + 0.5) / cols) * aspect;
        const cell = sampleAsciiWorldCell(ax, ay, c, r, ctx, 0);
        layerCounts.set(cell.layer, (layerCounts.get(cell.layer) ?? 0) + 1);
      }
    }

    expect(layerCounts.get(SCENE_LAYER_SUN) ?? 0).toBeGreaterThan(20);
    expect(layerCounts.get(SCENE_LAYER_BOOK) ?? 0).toBeGreaterThan(40);
    expect(layerCounts.get(SCENE_LAYER_WHALE) ?? 0).toBeGreaterThan(150);
    expect(layerCounts.get(SCENE_LAYER_OCEAN) ?? 0).toBeGreaterThan(300);
  });

  it('supports book-horizon preset, light/dark sunset palettes, and horizon waves', () => {
    expect(ASCII_SCENE_OPTIONS.map((o) => o.id)).toEqual([
      'sunset-whale',
      'book-horizon',
      'minimal',
    ]);

    const aspect = 1.8;
    const ctx = buildSceneFrameContext(
      0.6,
      aspect,
      'book-horizon',
      DEFAULT_LIGHT_WORLD_PALETTE,
    );
    expect(ctx.whale).toBeNull();

    const sunSample = sampleAsciiWorldCell(ctx.sunX, ctx.sunY, 60, 12, ctx, 0);
    expect(sunSample.layer).toBe(SCENE_LAYER_SUN);
    expect(sunSample.glyph).not.toBe(' ');

    const waveY = evaluateHorizonWaveY(ctx.sunX, 0.6, ctx.horizonY);
    expect(waveY).toBeGreaterThan(ctx.horizonY - 0.03);
    expect(waveY).toBeLessThan(ctx.horizonY + 0.03);
  });
});
