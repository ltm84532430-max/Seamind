/**
 * Decodes built-in or user-imported dither etching source images into cached
 * RGBA pixel buffers so window resizing & theme switching re-render instantly.
 */

import rioDitherUrl from './assets/rio-dither-base.png';
import fujiDitherUrl from './assets/fuji-dither-base.png';
import type { DitherArtworkId } from './seamind-dither-engine';

export interface DecodedDitherSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  readonly isPreDithered: boolean;
}

const decodedCache = new Map<string, Promise<DecodedDitherSource>>();

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法加载点阵版画底图'));
    img.src = src;
  });
}

async function decodeImageToRgba(
  src: string,
  isPreDithered: boolean,
): Promise<DecodedDitherSource> {
  const img = await loadImageElement(src);
  const maxDim = 1600;
  const scale = Math.min(
    1,
    maxDim / Math.max(1, img.naturalWidth, img.naturalHeight),
  );
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.imageSmoothingEnabled = !isPreDithered;
  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  return {
    width,
    height,
    rgba: imageData.data,
    isPreDithered,
  };
}

export function loadDitherSource(
  artwork: DitherArtworkId = 'rio',
  customDataUrl?: string,
): Promise<DecodedDitherSource> {
  const isCustom = Boolean(
    customDataUrl && customDataUrl.startsWith('data:image/'),
  );
  const builtinUrl = artwork === 'fuji' ? fujiDitherUrl : rioDitherUrl;
  const src = isCustom ? customDataUrl! : builtinUrl;
  const key = isCustom
    ? `custom:${src.length}:${src.slice(0, 64)}`
    : `builtin:${artwork}`;
  const cached = decodedCache.get(key);
  if (cached) return cached;
  const promise = decodeImageToRgba(src, !isCustom).catch((err) => {
    decodedCache.delete(key);
    throw err;
  });
  decodedCache.set(key, promise);
  if (decodedCache.size > 6) {
    const oldest = decodedCache.keys().next().value;
    if (oldest) decodedCache.delete(oldest);
  }
  return promise;
}

/**
 * Downscales and encodes a user-selected File into a compact data URL suitable
 * for localStorage persistence and crisp 1-bit dithering.
 */
export async function readCustomDitherFileAsDataUrl(
  file: File,
): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('无法读取图片'));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  const img = await loadImageElement(rawUrl);
  const maxDim = 1280;
  const scale = Math.min(
    1,
    maxDim / Math.max(1, img.naturalWidth, img.naturalHeight),
  );
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawUrl;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.86);
}
