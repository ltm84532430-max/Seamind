import { describe, expect, it } from 'vitest';
import {
  ASCII_CELL_HEIGHT,
  ASCII_CELL_WIDTH,
  ASCII_DIRECTION_BINS,
  ASCII_FIELD_CELL_HEIGHT,
  ASCII_FIELD_CELL_WIDTH,
  ASCII_RAMP_COUNT,
  buildAsciiStrokeAtlas,
} from '../src/terminal/agent/seamind-ascii-atlas';
import { measureAsciiField } from '../src/terminal/agent/seamind-ascii-gpu';
import {
  ASCII_WORLD_LOOP_SECONDS,
  DEFAULT_DARK_WORLD_PALETTE,
  buildSceneFrameContext,
} from '../src/terminal/agent/seamind-ascii-scene';
import {
  LIGHTHOUSE_ART,
  positionLighthouseArt,
} from '../src/terminal/agent/seamind-lighthouse-art';

describe('Agent GPU ASCII backdrop', () => {
  it('changes the stroke mask with direction while keeping ink coverage fixed', () => {
    const { data, width, coverage } = buildAsciiStrokeAtlas();
    for (let weight = 0; weight < 4; weight += 1) {
      const start = ASCII_RAMP_COUNT + weight * ASCII_DIRECTION_BINS;
      const masks = Array.from({ length: ASCII_DIRECTION_BINS }, (_, bin) => {
        const offset = (start + bin) * ASCII_CELL_WIDTH;
        return Array.from({ length: ASCII_CELL_HEIGHT }, (_, row) =>
          Array.from(
            data.slice(
              row * width + offset,
              row * width + offset + ASCII_CELL_WIDTH,
            ),
          ),
        ).flat();
      });
      expect(masks[0]).not.toEqual(masks[ASCII_DIRECTION_BINS / 2]);
      const cover = masks[0].filter(Boolean).length;
      for (const mask of masks)
        expect(mask.filter(Boolean)).toHaveLength(cover);
      expect(coverage[start]).toBeCloseTo(
        cover / (ASCII_CELL_WIDTH * ASCII_CELL_HEIGHT),
      );
    }
  });

  it('fits the field to both pixel budgets while retaining integral character cells', () => {
    const standard = measureAsciiField(3840, 2160, 4096, false);
    const reduced = measureAsciiField(3840, 2160, 4096, true);
    expect(standard.width * standard.height).toBeLessThanOrEqual(1_500_000);
    expect(reduced.width * reduced.height).toBeLessThanOrEqual(750_000);
    expect(reduced.cols).toBeLessThan(standard.cols);
    expect(reduced.rows).toBeLessThan(standard.rows);
    expect(standard.width % ASCII_FIELD_CELL_WIDTH).toBe(0);
    expect(standard.height % ASCII_FIELD_CELL_HEIGHT).toBe(0);
    expect(standard.cols * standard.rows).toBeGreaterThan(70_000);
  });

  it('anchors the lighthouse lens and shoreline in both wide and split layouts', () => {
    for (const aspect of [0.45, 1.8]) {
      const frame = buildSceneFrameContext(
        0,
        aspect,
        'sunset-whale',
        DEFAULT_DARK_WORLD_PALETTE,
      );
      const light = frame.lighthouse;
      const art = positionLighthouseArt(light, aspect);
      expect(art.x).toBeGreaterThanOrEqual(0);
      expect(art.x + art.width).toBeLessThanOrEqual(aspect);
      expect(
        art.x + (art.width * LIGHTHOUSE_ART.lanternX) / LIGHTHOUSE_ART.width,
      ).toBeCloseTo(light.lanternX);
      expect(
        art.y + (art.height * LIGHTHOUSE_ART.lanternY) / LIGHTHOUSE_ART.height,
      ).toBeCloseTo(light.lanternY);
      expect(
        art.y + (art.height * LIGHTHOUSE_ART.waterline) / LIGHTHOUSE_ART.height,
      ).toBeCloseTo(light.islandBaseY);
    }
  });

  it('repeats the scene and approaches the same whale, beam and boat poses at the seam', () => {
    const at = (time: number) =>
      buildSceneFrameContext(
        time,
        1.7,
        'sunset-whale',
        DEFAULT_DARK_WORLD_PALETTE,
        true,
      );
    const first = at(0);
    expect(at(ASCII_WORLD_LOOP_SECONDS)).toEqual(first);
    expect(at(ASCII_WORLD_LOOP_SECONDS + 3)).toEqual(at(3));
    const end = at(ASCII_WORLD_LOOP_SECONDS - 0.001);
    expect(end.whale?.flukeCenter.y).toBeCloseTo(first.whale!.flukeCenter.y, 3);
    expect(end.lighthouse.beamAngle).toBeCloseTo(first.lighthouse.beamAngle, 3);
    expect(end.boat.rockSin).toBeCloseTo(first.boat.rockSin, 3);
  });
});
