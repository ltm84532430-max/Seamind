import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DARK_WORLD_PALETTE,
  DEFAULT_LIGHT_WORLD_PALETTE,
  readStoredAsciiScenePreset,
} from '../src/terminal/agent/seamind-ascii-scene';
import {
  applyLiveDitherMotion,
  computeCoverCrop,
  ditherAtkinson,
  ditherBayer8x8,
  ditherFloydSteinberg,
  paintBinaryMaskToRgba,
  resolveDitherPalette,
} from '../src/terminal/agent/seamind-dither-engine';

describe('seamind-dither-engine 1-bit monochrome etching pipeline', () => {
  it('defaults Agent scene preset to dither-etching', () => {
    expect(readStoredAsciiScenePreset()).toBe('dither-etching');
  });

  it('produces strictly binary 0/1 masks with balanced mid-tone density across Atkinson, Floyd-Steinberg, and Bayer 8x8', () => {
    const w = 48;
    const h = 32;
    const mid = new Float32Array(w * h).fill(0.5);
    const white = new Float32Array(w * h).fill(0);
    const black = new Float32Array(w * h).fill(1);

    for (const algo of [ditherAtkinson, ditherFloydSteinberg, ditherBayer8x8]) {
      const mMid = algo(mid, w, h);
      let inkCount = 0;
      for (const bit of mMid) {
        expect(bit === 0 || bit === 1).toBe(true);
        inkCount += bit;
      }
      const ratio = inkCount / (w * h);
      expect(ratio).toBeGreaterThan(0.42);
      expect(ratio).toBeLessThan(0.58);

      const mWhite = algo(white, w, h);
      expect(mWhite.every((b) => b === 0)).toBe(true);

      const mBlack = algo(black, w, h);
      expect(mBlack.every((b) => b === 1)).toBe(true);
    }
  });

  it('computes full-bleed cover crop without distortion for both wide and portrait viewports', () => {
    const wide = computeCoverCrop(1024, 579, 1400, 600);
    expect(wide.sw).toBeCloseTo(1024, 2);
    expect(wide.sh).toBeLessThan(579);

    const portrait = computeCoverCrop(1024, 579, 400, 800);
    expect(portrait.sh).toBeCloseTo(579, 2);
    expect(portrait.sw).toBeLessThan(1024);
  });

  it('preserves strict 1-bit output during live shimmer and cursor ripples and maps cleanly to 2-tone RGBA', () => {
    const w = 32;
    const h = 24;
    const field = new Float32Array(w * h);
    for (let i = 0; i < field.length; i += 1) {
      field[i] = (i % w) / w;
    }
    const base = ditherAtkinson(field, w, h);
    const frame = new Uint8Array(w * h);
    applyLiveDitherMotion(
      base,
      w,
      h,
      2.4,
      true,
      { u: 0.5, v: 0.5, strength: 0.8 },
      [{ u: 0.4, v: 0.4, age: 0.25 }],
      frame,
    );
    expect(frame.every((b) => b === 0 || b === 1)).toBe(true);

    const lightColors = resolveDitherPalette(
      DEFAULT_LIGHT_WORLD_PALETTE,
      'emerald',
    );
    const darkColors = resolveDitherPalette(
      DEFAULT_DARK_WORLD_PALETTE,
      'emerald',
    );
    expect(lightColors.ink.g).toBeGreaterThan(lightColors.ink.r);
    expect(darkColors.ink.g).toBeGreaterThan(lightColors.ink.g);

    const rgba = new Uint8ClampedArray(w * h * 4);
    paintBinaryMaskToRgba(frame, lightColors.paper, lightColors.ink, rgba);
    for (let i = 0; i < w * h; i += 1) {
      const off = i * 4;
      expect(rgba[off + 3]).toBe(255);
      const isPaper =
        rgba[off] === lightColors.paper.r &&
        rgba[off + 1] === lightColors.paper.g &&
        rgba[off + 2] === lightColors.paper.b;
      const isInk =
        rgba[off] === lightColors.ink.r &&
        rgba[off + 1] === lightColors.ink.g &&
        rgba[off + 2] === lightColors.ink.b;
      expect(isPaper || isInk).toBe(true);
    }
  });
});
