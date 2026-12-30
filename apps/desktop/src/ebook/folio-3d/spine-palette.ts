/**
 * Bookcloth palette & physical geometry helpers for the 3D Bookshelf and Folio 3D Hardcover Reader.
 * Produces restrained, literary bookbinding colors (cloth/linen/buckram) and organic thickness/height.
 */

export interface BookclothPalette {
  /** Primary cloth cover / spine hex color */
  cloth: string;
  /** Darker shaded edge for spine curvature & binding groove */
  clothDeep: string;
  /** Subtle shoulder highlight */
  clothLight: string;
  /** High-contrast spine typography / foil ink */
  ink: string;
  /** Secondary muted label ink */
  inkMuted: string;
  /** Decorative gold/silver binding band tint */
  foil: string;
}

export const LITERARY_CLOTH_PALETTES: readonly BookclothPalette[] = [
  {
    cloth: '#2f3a63',
    clothDeep: '#1d2542',
    clothLight: '#455385',
    ink: '#f1ede4',
    inkMuted: 'rgba(241, 237, 228, 0.72)',
    foil: '#d4b46a',
  },
  {
    cloth: '#5e2c36',
    clothDeep: '#3d1a22',
    clothLight: '#7a3d49',
    ink: '#f5efe6',
    inkMuted: 'rgba(245, 239, 230, 0.72)',
    foil: '#deb872',
  },
  {
    cloth: '#264439',
    clothDeep: '#182d25',
    clothLight: '#385f51',
    ink: '#eff1ea',
    inkMuted: 'rgba(239, 241, 234, 0.72)',
    foil: '#d6ba78',
  },
  {
    cloth: '#4d382c',
    clothDeep: '#33241c',
    clothLight: '#694e3e',
    ink: '#f4eee6',
    inkMuted: 'rgba(244, 238, 230, 0.72)',
    foil: '#d9b56c',
  },
  {
    cloth: '#2a3441',
    clothDeep: '#1b222b',
    clothLight: '#3f4d5e',
    ink: '#eef1f5',
    inkMuted: 'rgba(238, 241, 245, 0.7)',
    foil: '#c6cdd6',
  },
  {
    cloth: '#234652',
    clothDeep: '#162f38',
    clothLight: '#34606f',
    ink: '#eef3f2',
    inkMuted: 'rgba(238, 243, 242, 0.72)',
    foil: '#d7be82',
  },
  {
    cloth: '#6c4130',
    clothDeep: '#4a2b1f',
    clothLight: '#895642',
    ink: '#f6f0e8',
    inkMuted: 'rgba(246, 240, 232, 0.72)',
    foil: '#e0be7a',
  },
  {
    cloth: '#3e3559',
    clothDeep: '#28213b',
    clothLight: '#564b78',
    ink: '#f2eff7',
    inkMuted: 'rgba(242, 239, 247, 0.72)',
    foil: '#d6bb7a',
  },
];

export function hashBookKey(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function fallbackClothPalette(key: string): BookclothPalette {
  const idx = hashBookKey(key) % LITERARY_CLOTH_PALETTES.length;
  return LITERARY_CLOTH_PALETTES[idx];
}

export interface BookPhysicalMetrics {
  /** Spine thickness in CSS px (30..56) */
  thicknessPx: number;
  /** Standing book height in CSS px (208..236) */
  heightPx: number;
  /** Subtle deterministic lean / organic shelf rhythm */
  coverWidthPx: number;
}

/**
 * Computes tactile standing book thickness and subtle organic height variation
 * from file size & key so slim essays and thick textbooks feel physically distinct.
 */
export function computeBookPhysicalMetrics(
  fileSize: number,
  key: string,
  kind: 'epub' | 'pdf',
): BookPhysicalMetrics {
  const safeBytes = Math.max(
    64 * 1024,
    Number.isFinite(fileSize) ? fileSize : 512 * 1024,
  );
  // PDFs are typically larger per page than EPUBs; normalize into comparable physical thickness
  const normalizedMb =
    (safeBytes / (1024 * 1024)) * (kind === 'pdf' ? 0.35 : 2.2);
  const logFactor = Math.log10(1 + normalizedMb * 3.5) / Math.log10(26);
  const thicknessPx = Math.round(30 + Math.max(0, Math.min(1, logFactor)) * 26);

  const hash = hashBookKey(key);
  const heightVariance = (hash % 29) - 14; // -14..+14 px organic shelf skyline
  const heightPx = 222 + heightVariance;
  const coverWidthPx = Math.round(heightPx * 0.69);

  return { thicknessPx, heightPx, coverWidthPx };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Calibrates any sampled RGB cover color into an authentic hardcover cloth palette
 * (avoids harsh neon spines while preserving recognizable cover identity).
 */
export function buildClothPaletteFromRgb(
  r: number,
  g: number,
  b: number,
): BookclothPalette {
  const [h, rawS, rawL] = rgbToHsl(r, g, b);
  // Keep very light paper/cream covers as warm linen with dark ink; otherwise rich deep buckram
  if (rawL > 0.74 && rawS < 0.35) {
    const s = Math.min(0.18, rawS);
    const l = 0.84;
    return {
      cloth: hslToHex(h, s, l),
      clothDeep: hslToHex(h, s, l - 0.14),
      clothLight: hslToHex(h, s, Math.min(0.94, l + 0.06)),
      ink: '#252b34',
      inkMuted: 'rgba(37, 43, 52, 0.66)',
      foil: '#9b7b42',
    };
  }
  const s = Math.max(0.16, Math.min(0.52, rawS * 0.85));
  const l = Math.max(0.22, Math.min(0.38, rawL * 0.78));
  return {
    cloth: hslToHex(h, s, l),
    clothDeep: hslToHex(h, s, Math.max(0.12, l - 0.1)),
    clothLight: hslToHex(h, s, Math.min(0.52, l + 0.1)),
    ink: '#f3efe7',
    inkMuted: 'rgba(243, 239, 231, 0.74)',
    foil: '#d8ba76',
  };
}

const sampledCoverCache = new Map<string, BookclothPalette>();

/**
 * Samples dominant hue from a cached cover data URL / image URL asynchronously,
 * caching results in memory so 3D shelf renders stay instant.
 */
export function sampleCoverClothPalette(
  imageUrl: string,
  fallbackKey: string,
): Promise<BookclothPalette> {
  const cached = sampledCoverCache.get(imageUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve(fallbackClothPalette(fallbackKey));
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(fallbackClothPalette(fallbackKey));
          return;
        }
        ctx.drawImage(img, 0, 0, 12, 16);
        const data = ctx.getImageData(0, 0, 12, 16).data;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let wSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 128) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          // Weight chromatic pixels slightly higher than pure white/black margins
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          const weight = 1 + sat / 64;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          wSum += weight;
        }
        if (wSum <= 0) {
          resolve(fallbackClothPalette(fallbackKey));
          return;
        }
        const pal = buildClothPaletteFromRgb(
          rSum / wSum,
          gSum / wSum,
          bSum / wSum,
        );
        sampledCoverCache.set(imageUrl, pal);
        resolve(pal);
      } catch {
        resolve(fallbackClothPalette(fallbackKey));
      }
    };
    img.onerror = () => resolve(fallbackClothPalette(fallbackKey));
    img.src = imageUrl;
  });
}
