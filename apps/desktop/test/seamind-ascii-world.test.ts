import { describe, expect, it } from 'vitest';
import {
  ASCII_SCENE_OPTIONS,
  buildFishermanBoatPose,
  buildLighthousePose,
  buildPrebakedBookOverlay,
  buildSceneFrameContext,
  buildWhalePose,
  DEFAULT_DARK_WORLD_PALETTE,
  DEFAULT_LIGHT_WORLD_PALETTE,
  evaluateHorizonWaveY,
  evaluateLighthouseBeamAt,
  SCENE_LAYER_BEAM,
  SCENE_LAYER_BOAT,
  SCENE_LAYER_BOOK,
  SCENE_LAYER_ISLAND,
  SCENE_LAYER_LIGHTHOUSE,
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
    expect(layerCounts.get(SCENE_LAYER_ISLAND) ?? 0).toBeGreaterThan(15);
    expect(layerCounts.get(SCENE_LAYER_LIGHTHOUSE) ?? 0).toBeGreaterThan(10);
    expect(layerCounts.get(SCENE_LAYER_BOAT) ?? 0).toBeGreaterThan(12);
    expect(layerCounts.get(SCENE_LAYER_BEAM) ?? 0).toBeGreaterThanOrEqual(6);
    expect(layerCounts.get(SCENE_LAYER_BEAM) ?? 0).toBeLessThan(260);
  });

  it('supports book-horizon preset, light/dark sunset palettes, and horizon waves', () => {
    expect(ASCII_SCENE_OPTIONS.map((o) => o.id)).toEqual([
      'dither-rio-3d',
      'los-angeles-3d',
      'dither-etching',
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

  it('scales sun, open book, and leaping whale proportionally inside narrow portrait split panes without clipping', () => {
    // Matches a ~340x850 right-hand split pane (aspect ≈ 0.40)
    const cols = 60;
    const rows = 112;
    const cellAspect = 8.4 / 10.6;
    const aspect = (cols * cellAspect) / rows;
    expect(aspect).toBeLessThan(0.5);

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

    expect(ctx.aspect).toBeCloseTo(aspect, 3);
    expect(ctx.sunX).toBeGreaterThan(0);
    expect(ctx.sunX).toBeLessThan(aspect);
    expect(ctx.bookCenterX).toBeGreaterThan(0);
    expect(ctx.bookCenterX).toBeLessThan(aspect);
    expect(ctx.whale).not.toBeNull();
    if (ctx.whale) {
      expect(ctx.whale.minX).toBeGreaterThanOrEqual(-0.04);
      expect(ctx.whale.maxX).toBeLessThanOrEqual(aspect + 0.04);
    }

    const layerCounts = new Map<number, number>();
    for (let r = 0; r < rows; r += 1) {
      const ay = (r + 0.5) / rows;
      for (let c = 0; c < cols; c += 1) {
        const ax = ((c + 0.5) / cols) * aspect;
        const cell = sampleAsciiWorldCell(ax, ay, c, r, ctx, 0);
        layerCounts.set(cell.layer, (layerCounts.get(cell.layer) ?? 0) + 1);
      }
    }

    expect(layerCounts.get(SCENE_LAYER_SUN) ?? 0).toBeGreaterThan(15);
    expect(layerCounts.get(SCENE_LAYER_BOOK) ?? 0).toBeGreaterThan(35);
    expect(layerCounts.get(SCENE_LAYER_WHALE) ?? 0).toBeGreaterThan(120);
    expect(layerCounts.get(SCENE_LAYER_OCEAN) ?? 0).toBeGreaterThan(240);
    expect(layerCounts.get(SCENE_LAYER_ISLAND) ?? 0).toBeGreaterThan(10);
    expect(layerCounts.get(SCENE_LAYER_LIGHTHOUSE) ?? 0).toBeGreaterThan(8);
    expect(layerCounts.get(SCENE_LAYER_BOAT) ?? 0).toBeGreaterThan(10);
  });

  it('sweeps the refined lighthouse beam, aligns illuminated character colors with theme accent, and floats the fisherman boat cleanly above the bottom composer', () => {
    const aspect = 1.8;
    const cols = 200;
    const rows = 88;
    const lh0 = buildLighthousePose(0, aspect, 0.615);
    const lhLater = buildLighthousePose(2.4, aspect, 0.615);
    expect(lhLater.beamAngle).not.toBeCloseTo(lh0.beamAngle, 2);

    // Point directly along the sweeping lighthouse beam receives strong illumination,
    // while far off-axis sky remains unwashed (refined narrow Fresnel beam)
    const sampleDist = 0.28;
    const probeX = lh0.lanternX + Math.cos(lh0.beamAngle) * sampleDist;
    const probeY = lh0.lanternY + Math.sin(lh0.beamAngle) * sampleDist;
    const beamVal = evaluateLighthouseBeamAt(probeX, probeY, lh0);
    expect(beamVal).toBeGreaterThan(0.5);
    const offAxisBeam = evaluateLighthouseBeamAt(
      lh0.lanternX + Math.cos(lh0.beamAngle - 0.55) * sampleDist,
      lh0.lanternY + Math.sin(lh0.beamAngle - 0.55) * sampleDist,
      lh0,
    );
    expect(offAxisBeam).toBeLessThan(0.05);

    // Characters caught inside the beam (including swept ocean waves & fine beam motes)
    // align their glowing RGB color with the active theme beamGlow
    const sweepTime = 3.2; // beam tilts gently downward across the horizon lake
    const iceCtx = {
      ...buildSceneFrameContext(sweepTime, aspect, 'sunset-whale', {
        ...DEFAULT_DARK_WORLD_PALETTE,
        accent: { r: 125, g: 211, b: 252 },
        beamGlow: { r: 125, g: 211, b: 252 },
      }),
      cols,
      rows,
    };
    const roseCtx = {
      ...buildSceneFrameContext(sweepTime, aspect, 'sunset-whale', {
        ...DEFAULT_DARK_WORLD_PALETTE,
        accent: { r: 236, g: 120, b: 161 },
        beamGlow: { r: 236, g: 120, b: 161 },
      }),
      cols,
      rows,
    };

    const lhSweep = iceCtx.lighthouse;
    let foundLit = false;
    for (let step = 0; step < 24 && !foundLit; step += 1) {
      const dist = 0.14 + step * 0.02;
      const sx = lhSweep.lanternX + Math.cos(lhSweep.beamAngle) * dist;
      const sy = lhSweep.lanternY + Math.sin(lhSweep.beamAngle) * dist;
      const col = Math.round((sx / aspect) * cols);
      const row = Math.round(sy * rows);
      const ax = ((col + 0.5) / cols) * aspect;
      const ay = (row + 0.5) / rows;
      const iceCell = sampleAsciiWorldCell(ax, ay, col, row, iceCtx, 0);
      const roseCell = sampleAsciiWorldCell(ax, ay, col, row, roseCtx, 0);
      if ((iceCell.glow ?? 0) > 0.35 && iceCell.glyph !== ' ') {
        expect(iceCell.color.b).toBeGreaterThan(iceCell.color.r);
        expect(roseCell.color.r).toBeGreaterThan(roseCell.color.b);
        foundLit = true;
      }
    }
    expect(foundLit).toBe(true);

    // High-res micro-ASCII grid renders rich crisp fine-art sprites for open book,
    // lighthouse, organic rocky islet & right-side fisherman boat (zero blocky tiles on linework)
    const highResCounts = new Map<number, number>();
    let lineArtTileViolations = 0;
    let boatMinCol = cols;
    let boatMaxCol = 0;
    for (let r = 0; r < rows; r += 1) {
      const ay = (r + 0.5) / rows;
      for (let c = 0; c < cols; c += 1) {
        const ax = ((c + 0.5) / cols) * aspect;
        const cell = sampleAsciiWorldCell(ax, ay, c, r, iceCtx, 0);
        highResCounts.set(cell.layer, (highResCounts.get(cell.layer) ?? 0) + 1);
        if (
          (cell.layer === SCENE_LAYER_BOOK ||
            cell.layer === SCENE_LAYER_LIGHTHOUSE ||
            cell.layer === SCENE_LAYER_BOAT) &&
          cell.tileAlpha > 0
        ) {
          lineArtTileViolations += 1;
        }
        if (cell.layer === SCENE_LAYER_BOAT) {
          if (c < boatMinCol) boatMinCol = c;
          if (c > boatMaxCol) boatMaxCol = c;
        }
      }
    }
    expect(highResCounts.get(SCENE_LAYER_BOOK) ?? 0).toBeGreaterThan(120);
    expect(highResCounts.get(SCENE_LAYER_LIGHTHOUSE) ?? 0).toBeGreaterThan(100);
    expect(highResCounts.get(SCENE_LAYER_ISLAND) ?? 0).toBeGreaterThan(60);
    expect(highResCounts.get(SCENE_LAYER_BOAT) ?? 0).toBeGreaterThan(120);
    expect(highResCounts.get(SCENE_LAYER_BEAM) ?? 0).toBeGreaterThan(15);
    expect(highResCounts.get(SCENE_LAYER_BEAM) ?? 0).toBeLessThan(450);
    expect(lineArtTileViolations).toBe(0);
    // Boat sits cleanly on the right side of the page without clipping right edge
    expect(boatMinCol).toBeGreaterThan(cols * 0.6);
    expect(boatMaxCol).toBeLessThan(cols);

    // Fisherman boat bobs smoothly on the right lake, clears the lighthouse & whale,
    // and floats cleanly above the bottom composer
    const boatA = buildFishermanBoatPose(0.2, aspect, 0.615);
    const boatB = buildFishermanBoatPose(1.8, aspect, 0.615);
    expect(boatB.waterY).not.toBeCloseTo(boatA.waterY, 3);
    expect(boatA.x).toBeGreaterThan(aspect * 0.72);
    expect(boatA.maxY).toBeLessThan(0.8);
    expect(boatA.minX).toBeGreaterThan(lh0.maxX);
    const whale = buildWhalePose(0.2, aspect);
    // Whale snout sits high in the sky well above the right-side fisherman boat
    expect(whale.spine[0].y).toBeLessThan(boatA.minY - 0.15);
    // Whale tail sits far to the left of the right-side fisherman boat
    expect(whale.flukeCenter.x).toBeLessThan(boatA.minX - 0.3);
  });
});
