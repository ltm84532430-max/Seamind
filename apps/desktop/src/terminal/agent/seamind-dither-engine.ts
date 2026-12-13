/**
 * Pure 1-bit monochrome halftone & error-diffusion dithering engine
 * for the Seamind Agent full-bleed etching backdrop.
 *
 * Zero DOM dependencies so every algorithm can be deterministically unit-tested.
 */

import {
  mixRgb,
  type AsciiWorldPalette,
  type RgbColor,
} from './seamind-ascii-scene';

export type DitherAlgorithm = 'atkinson' | 'floyd' | 'bayer';
export type DitherColorMode = 'emerald' | 'cobalt' | 'theme';
export type DitherArtworkId = 'rio' | 'fuji';
export type DitherGrainSize = 1 | 2 | 3;

export interface DitherSceneConfig {
  readonly artwork: DitherArtworkId;
  readonly grainSize: DitherGrainSize;
  readonly algorithm: DitherAlgorithm;
  readonly colorMode: DitherColorMode;
  readonly animated: boolean;
  readonly customImageDataUrl?: string;
}

export const DITHER_CONFIG_STORAGE_KEY = 'seamind.agent.ditherConfig.v1';

export const DEFAULT_DITHER_CONFIG: DitherSceneConfig = {
  artwork: 'rio',
  grainSize: 1,
  algorithm: 'atkinson',
  colorMode: 'emerald',
  animated: true,
};

export interface DitherPointerState {
  readonly u: number;
  readonly v: number;
  readonly strength: number;
}

export interface DitherRippleState {
  readonly u: number;
  readonly v: number;
  readonly age: number;
}

const BAYER_8X8_INT = new Uint8Array([
  0, 48, 12, 60, 3, 51, 15, 63, 32, 16, 44, 28, 35, 19, 47, 31, 8, 56, 4, 52,
  11, 59, 7, 55, 40, 24, 36, 20, 43, 27, 39, 23, 2, 50, 14, 62, 1, 49, 13, 61,
  34, 18, 46, 30, 33, 17, 45, 29, 10, 58, 6, 54, 9, 57, 5, 53, 42, 26, 38, 22,
  41, 25, 37, 21,
]);

export function bayer8x8Threshold(x: number, y: number): number {
  const idx = ((y & 7) << 3) | (x & 7);
  return (BAYER_8X8_INT[idx] + 0.5) / 64;
}

function hash2d(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Computes full-bleed `cover` crop coordinates in source pixels so the etching
 * fills 100% of the viewport with zero margins and zero aspect distortion.
 */
export function computeCoverCrop(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const srcAspect = srcW / Math.max(1, srcH);
  const dstAspect = dstW / Math.max(1, dstH);
  if (srcAspect > dstAspect) {
    const sw = srcH * dstAspect;
    return { sx: (srcW - sw) * 0.5, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / dstAspect;
  // Slightly bias vertical crop toward upper-middle sky & landmarks (0.44)
  return { sx: 0, sy: (srcH - sh) * 0.44, sw: srcW, sh };
}

/**
 * Samples an RGBA source buffer into normalized ink-darkness values in [0, 1]
 * (0 = bright paper, 1 = dark ink) at exact integer grid size (dstW x dstH).
 */
export function sampleInkField(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  isPreDithered: boolean,
): Float32Array {
  const out = new Float32Array(dstW * dstH);
  const { sx, sy, sw, sh } = computeCoverCrop(srcW, srcH, dstW, dstH);

  for (let y = 0; y < dstH; y += 1) {
    const fy = sy + ((y + 0.5) / dstH) * sh;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const wy = fy - y0;
    const rowOff = y * dstW;

    for (let x = 0; x < dstW; x += 1) {
      const fx = sx + ((x + 0.5) / dstW) * sw;
      if (isPreDithered) {
        // Nearest-neighbor preserves native 1-bit halftone dots with zero Moiré
        const ix = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
        const iy = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
        const off = (iy * srcW + ix) * 4;
        const luma =
          (0.299 * srcRgba[off] +
            0.587 * srcRgba[off + 1] +
            0.114 * srcRgba[off + 2]) /
          255;
        // Convert brightness to ink density: white paper -> 0, emerald/cobalt ink -> 1
        out[rowOff + x] = Math.max(0, Math.min(1, (0.96 - luma) / 0.48));
      } else {
        // Smooth bilinear sampling + subtle S-curve contrast for custom photos
        const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
        const x1 = Math.min(srcW - 1, x0 + 1);
        const wx = fx - x0;
        const p00 = (y0 * srcW + x0) * 4;
        const p10 = (y0 * srcW + x1) * 4;
        const p01 = (y1 * srcW + x0) * 4;
        const p11 = (y1 * srcW + x1) * 4;
        const l00 =
          0.299 * srcRgba[p00] +
          0.587 * srcRgba[p00 + 1] +
          0.114 * srcRgba[p00 + 2];
        const l10 =
          0.299 * srcRgba[p10] +
          0.587 * srcRgba[p10 + 1] +
          0.114 * srcRgba[p10 + 2];
        const l01 =
          0.299 * srcRgba[p01] +
          0.587 * srcRgba[p01 + 1] +
          0.114 * srcRgba[p01 + 2];
        const l11 =
          0.299 * srcRgba[p11] +
          0.587 * srcRgba[p11 + 1] +
          0.114 * srcRgba[p11 + 2];
        const top = l00 + (l10 - l00) * wx;
        const bot = l01 + (l11 - l01) * wx;
        const luma = (top + (bot - top) * wy) / 255;
        // Gentle printmaking contrast boost
        const ink = Math.max(0, Math.min(1, 1 - luma));
        out[rowOff + x] = ink * ink * (3 - 2 * ink) * 0.35 + ink * 0.65;
      }
    }
  }
  return out;
}

/**
 * Atkinson 1-bit error diffusion (diffuses 6/8 of quantization error).
 * Produces crisp high-contrast printmaking highlights & tight mid-tone stipples.
 * Input values are ink density in [0, 1]; output is strictly 0 (paper) or 1 (ink).
 */
export function ditherAtkinson(
  inkField: Float32Array,
  width: number,
  height: number,
  threshold = 0.5,
): Uint8Array {
  const buf = new Float32Array(inkField);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const oldVal = buf[idx];
      const bit = oldVal >= threshold ? 1 : 0;
      out[idx] = bit;
      const err = (oldVal - bit) * 0.125;
      if (x + 1 < width) buf[idx + 1] += err;
      if (x + 2 < width) buf[idx + 2] += err;
      if (y + 1 < height) {
        const nextRow = idx + width;
        if (x > 0) buf[nextRow - 1] += err;
        buf[nextRow] += err;
        if (x + 1 < width) buf[nextRow + 1] += err;
      }
      if (y + 2 < height) {
        buf[idx + width * 2] += err;
      }
    }
  }
  return out;
}

/**
 * Floyd-Steinberg 1-bit error diffusion (7/16, 3/16, 5/16, 1/16).
 */
export function ditherFloydSteinberg(
  inkField: Float32Array,
  width: number,
  height: number,
  threshold = 0.5,
): Uint8Array {
  const buf = new Float32Array(inkField);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const oldVal = buf[idx];
      const bit = oldVal >= threshold ? 1 : 0;
      out[idx] = bit;
      const err = oldVal - bit;
      if (x + 1 < width) buf[idx + 1] += err * (7 / 16);
      if (y + 1 < height) {
        const nextRow = idx + width;
        if (x > 0) buf[nextRow - 1] += err * (3 / 16);
        buf[nextRow] += err * (5 / 16);
        if (x + 1 < width) buf[nextRow + 1] += err * (1 / 16);
      }
    }
  }
  return out;
}

/**
 * Ordered 8x8 Bayer matrix 1-bit dithering with optional gentle phase shift.
 */
export function ditherBayer8x8(
  inkField: Float32Array,
  width: number,
  height: number,
  phase = 0,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const shiftX = Math.floor(phase * 2) & 7;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const ink = inkField[idx];
      if (ink <= 0.004) {
        out[idx] = 0;
        continue;
      }
      if (ink >= 0.996) {
        out[idx] = 1;
        continue;
      }
      out[idx] = ink >= bayer8x8Threshold(x + shiftX, y) ? 1 : 0;
    }
  }
  return out;
}

export function runDitherAlgorithm(
  inkField: Float32Array,
  width: number,
  height: number,
  algorithm: DitherAlgorithm,
  isPreDithered: boolean,
): Uint8Array {
  if (isPreDithered && algorithm === 'atkinson') {
    // Preserve native 1-bit stipple pattern exactly with zero Moiré re-quantization
    const out = new Uint8Array(width * height);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = inkField[i] >= 0.48 ? 1 : 0;
    }
    return out;
  }
  if (algorithm === 'floyd')
    return ditherFloydSteinberg(inkField, width, height);
  if (algorithm === 'bayer') return ditherBayer8x8(inkField, width, height);
  return ditherAtkinson(inkField, width, height);
}

/**
 * Applies restrained, pixel-sharp live dither shimmer (gentle wind/water grain
 * breathing + interactive cursor ripple) on top of a base 1-bit mask.
 * Output stays strictly binary (0 or 1), preserving 100% printmaking grain.
 */
export function applyLiveDitherMotion(
  baseMask: Uint8Array,
  width: number,
  height: number,
  timeSec: number,
  animated: boolean,
  pointer: DitherPointerState,
  ripples: readonly DitherRippleState[],
  outMask: Uint8Array,
): void {
  outMask.set(baseMask);
  const hasPointer = pointer.strength > 0.02;
  const hasRipples = ripples.length > 0;
  if (!animated && !hasPointer && !hasRipples) return;

  const aspect = width / Math.max(1, height);
  const px = pointer.u * aspect;
  const py = pointer.v;

  // Quantize shimmer clock to ~7.5 Hz so dots tick with crisp print-film cadence
  const tick = Math.floor(timeSec * 7.5);

  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      let flip = false;

      if (animated) {
        // Subtle organic shimmer only on transition boundary pixels (where neighbor differs)
        const bit = baseMask[idx];
        const left = x > 0 ? baseMask[idx - 1] : bit;
        const right = x + 1 < width ? baseMask[idx + 1] : bit;
        if (left !== bit || right !== bit) {
          const wave = Math.sin(x * 0.045 - timeSec * 1.45 + y * 0.018);
          if (wave > 0.68) {
            const rnd = hash2d(x + tick * 13, y - tick * 7);
            // Very restrained (~3.8%) edge grain breathing so image stays rock-solid
            if (rnd > 0.962) flip = true;
          }
        }
      }

      if (hasPointer) {
        const u = ((x + 0.5) / width) * aspect;
        const dist = Math.hypot(u - px, v - py);
        const radius = 0.048;
        if (dist < radius) {
          const linear = 1 - dist / radius;
          const falloff = linear * linear * pointer.strength;
          const bayer = bayer8x8Threshold(x + tick, y);
          if (falloff * 0.22 > bayer) {
            flip = !flip;
          }
        }
      }

      if (hasRipples) {
        const u = ((x + 0.5) / width) * aspect;
        for (let r = 0; r < ripples.length; r += 1) {
          const rip = ripples[r];
          const ringRadius = rip.age * 0.24;
          const dist = Math.hypot(u - rip.u * aspect, v - rip.v);
          const band = Math.abs(dist - ringRadius);
          if (band < 0.014) {
            const energy = (1 - rip.age) * (1 - band / 0.014);
            if (energy * 0.42 > bayer8x8Threshold(x, y + tick)) {
              flip = !flip;
            }
          }
        }
      }

      if (flip) {
        outMask[idx] = baseMask[idx] ^ 1;
      }
    }
  }
}

export function resolveDitherPalette(
  palette: AsciiWorldPalette,
  colorMode: DitherColorMode,
): { paper: RgbColor; ink: RgbColor } {
  if (colorMode === 'emerald') {
    if (palette.isDark) {
      return {
        paper: palette.background,
        ink: { r: 46, g: 196, b: 108 },
      };
    }
    return {
      paper: palette.background,
      ink: { r: 10, g: 112, b: 38 },
    };
  }
  if (colorMode === 'cobalt') {
    if (palette.isDark) {
      return {
        paper: palette.background,
        ink: { r: 96, g: 168, b: 224 },
      };
    }
    return {
      paper: palette.background,
      ink: { r: 52, g: 120, b: 168 },
    };
  }
  return {
    paper: palette.background,
    ink: palette.isDark
      ? mixRgb(palette.accent, palette.ink, 0.22)
      : mixRgb(palette.accent, palette.ink, 0.32),
  };
}

/**
 * Writes a strictly 1-bit binary mask into an RGBA ImageData buffer
 * using two crisp colors (paper and ink) with zero anti-aliasing.
 */
export function paintBinaryMaskToRgba(
  mask: Uint8Array,
  paper: RgbColor,
  ink: RgbColor,
  targetRgba: Uint8ClampedArray,
): void {
  const paperR = paper.r & 255;
  const paperG = paper.g & 255;
  const paperB = paper.b & 255;
  const inkR = ink.r & 255;
  const inkG = ink.g & 255;
  const inkB = ink.b & 255;

  for (let i = 0; i < mask.length; i += 1) {
    const off = i * 4;
    if (mask[i]) {
      targetRgba[off] = inkR;
      targetRgba[off + 1] = inkG;
      targetRgba[off + 2] = inkB;
      targetRgba[off + 3] = 255;
    } else {
      targetRgba[off] = paperR;
      targetRgba[off + 1] = paperG;
      targetRgba[off + 2] = paperB;
      targetRgba[off + 3] = 255;
    }
  }
}

export function readStoredDitherConfig(): DitherSceneConfig {
  if (typeof window === 'undefined') return DEFAULT_DITHER_CONFIG;
  try {
    const raw = window.localStorage.getItem(DITHER_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_DITHER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<DitherSceneConfig>;
    return {
      artwork:
        parsed.artwork === 'rio' || parsed.artwork === 'fuji'
          ? parsed.artwork
          : DEFAULT_DITHER_CONFIG.artwork,
      grainSize:
        parsed.grainSize === 1 ||
        parsed.grainSize === 2 ||
        parsed.grainSize === 3
          ? parsed.grainSize
          : DEFAULT_DITHER_CONFIG.grainSize,
      algorithm:
        parsed.algorithm === 'atkinson' ||
        parsed.algorithm === 'floyd' ||
        parsed.algorithm === 'bayer'
          ? parsed.algorithm
          : DEFAULT_DITHER_CONFIG.algorithm,
      colorMode:
        parsed.colorMode === 'emerald' ||
        parsed.colorMode === 'cobalt' ||
        parsed.colorMode === 'theme'
          ? parsed.colorMode
          : DEFAULT_DITHER_CONFIG.colorMode,
      animated:
        typeof parsed.animated === 'boolean'
          ? parsed.animated
          : DEFAULT_DITHER_CONFIG.animated,
      customImageDataUrl:
        typeof parsed.customImageDataUrl === 'string' &&
        parsed.customImageDataUrl.startsWith('data:image/')
          ? parsed.customImageDataUrl
          : undefined,
    };
  } catch {
    return DEFAULT_DITHER_CONFIG;
  }
}

export function writeStoredDitherConfig(config: DitherSceneConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      DITHER_CONFIG_STORAGE_KEY,
      JSON.stringify(config),
    );
  } catch {
    /* ignore quota errors */
  }
}
