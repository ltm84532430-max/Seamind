import { convertFileSrc } from '@tauri-apps/api/core';
import { WHITEBOARD_IMAGE_LIMIT } from './whiteboard-primitives';

const MAX_SOURCE_SIZE = 32 * 1024 * 1024;
const SOURCE_SIZE_ERROR = '文件超过 32 MiB';
const UNSUPPORTED_IMAGE = '支持 PNG、JPEG、WebP、GIF、BMP 和 AVIF';
export const WHITEBOARD_IMAGE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'avif',
];

export const WHITEBOARD_IMAGE_ACCEPT = WHITEBOARD_IMAGE_EXTENSIONS.map(
  (extension) => `.${extension}`,
).join(',');

export function isWhiteboardImageName(name: string) {
  return WHITEBOARD_IMAGE_EXTENSIONS.includes(
    name.split('.').at(-1)?.toLowerCase() ?? '',
  );
}

export function clipboardWhiteboardImages(clipboard: DataTransfer): File[] {
  const files = Array.from(clipboard.files).filter(
    (file) =>
      file.type.startsWith('image/') || isWhiteboardImageName(file.name),
  );
  if (files.length) return files;
  return Array.from(clipboard.items)
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .flatMap((item) => item.getAsFile() ?? []);
}

export async function readLocalWhiteboardImage(
  path: string,
  signal: AbortSignal,
) {
  if (!isWhiteboardImageName(path)) throw new Error(UNSUPPORTED_IMAGE);
  // Tauri scopes the asset protocol to files picked in its dialog or dropped from Explorer.
  const url = convertFileSrc(path);
  const head = await fetch(url, { method: 'HEAD', signal });
  if (!head.ok) throw new Error('无法读取文件');
  const length = head.headers.get('Content-Length');
  if (length === null) throw new Error('无法确认文件大小');
  if (Number(length) > MAX_SOURCE_SIZE) throw new Error(SOURCE_SIZE_ERROR);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('无法读取文件');
  return response.blob();
}

function detectMime(header: Uint8Array) {
  if (
    [137, 80, 78, 71, 13, 10, 26, 10].every(
      (byte, index) => header[index] === byte,
    )
  ) {
    return 'image/png';
  }
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg';
  }
  const text = String.fromCharCode(...header);
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP')
    return 'image/webp';
  if (/^GIF8[79]a/.test(text)) return 'image/gif';
  if (text.startsWith('BM')) return 'image/bmp';
  if (text.slice(4, 8) === 'ftyp' && /avif|avis/.test(text.slice(8)))
    return 'image/avif';
  throw new Error(`无法识别图片格式。${UNSUPPORTED_IMAGE}`);
}

async function compressImage(bitmap: ImageBitmap): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法转换图片');
  try {
    for (const maxDimension of [4096, 2400, 1200]) {
      const scale = Math.min(
        1,
        maxDimension / Math.max(bitmap.width, bitmap.height),
      );
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const encoded = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', 0.9),
      );
      if (encoded && encoded.size <= WHITEBOARD_IMAGE_LIMIT) return encoded;
    }
    throw new Error('无法将图片压缩到白板可保存的大小');
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function openWhiteboardImage(source: Blob) {
  if (source.size > MAX_SOURCE_SIZE) throw new Error(SOURCE_SIZE_ERROR);
  const header = new Uint8Array(await source.slice(0, 32).arrayBuffer());
  const mime = detectMime(header);
  const blob = source.slice(0, source.size, mime);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('图片无法解码，文件可能已损坏');
  }
  try {
    const stored =
      /image\/(png|jpeg|webp)/.test(mime) && blob.size <= WHITEBOARD_IMAGE_LIMIT
        ? blob
        : await compressImage(bitmap);
    const imageData = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('无法读取图片数据'));
      reader.readAsDataURL(stored);
    });
    return { imageData, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

export function layoutWhiteboardImages<
  T extends { width: number; height: number },
>(images: readonly T[]) {
  const gap = 24;
  const columns = 3;
  const maxDimension = images.length === 1 ? 560 : 320;
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  return images.map((image, index) => {
    if (index > 0 && index % columns === 0) {
      y += rowHeight + gap;
      x = rowHeight = 0;
    }
    const scale = Math.min(
      1,
      maxDimension / Math.max(image.width, image.height),
    );
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const positioned = { ...image, x, y, width, height };
    x += width + gap;
    rowHeight = Math.max(rowHeight, height);
    return positioned;
  });
}
