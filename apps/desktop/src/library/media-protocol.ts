/**
 * Frontend URL builders for the zero-copy asynchronous `seamind-media://`
 * custom URI scheme protocol registered in `src-tauri/src/media_protocol.rs`.
 *
 * Streams validated binary assets directly from Rust into WebView2 `<img>`,
 * `<audio>`, `<video>`, and `fetch()` without Base64 + JSON IPC overhead.
 */

function protocolOrigin(): string {
  // On Windows WebView2 Tauri maps custom protocols to `http://<scheme>.localhost`,
  // while macOS/Linux use `<scheme>://localhost`.
  if (
    typeof navigator !== 'undefined' &&
    /windows/i.test(navigator.userAgent || '')
  ) {
    return 'http://seamind-media.localhost';
  }
  return 'seamind-media://localhost';
}

export function buildSeamindLibraryMediaUrl(
  docRelativePath: string,
  mediaId: string,
): string {
  const params = new URLSearchParams({
    doc: docRelativePath,
    id: mediaId,
  });
  return `${protocolOrigin()}/library-media?${params.toString()}`;
}

export function buildSeamindEpubEntryUrl(
  bookRelativePath: string,
  entryPath: string,
): string {
  const params = new URLSearchParams({
    book: bookRelativePath,
    entry: entryPath,
  });
  return `${protocolOrigin()}/epub-entry?${params.toString()}`;
}

export interface SeamindPdfPageUrlParams {
  docId: string;
  pageNumber: number;
  width: number;
  format?: 'png' | 'jpeg';
  backgroundHex?: string;
  priority?: 'critical' | 'high' | 'normal' | 'prefetch';
  tile?: { x: number; y: number; width: number; height: number } | null;
  diskCache?: boolean;
}

export function buildSeamindPdfPageUrl(input: SeamindPdfPageUrlParams): string {
  const params = new URLSearchParams({
    doc: input.docId,
    page: String(Math.max(1, Math.round(input.pageNumber))),
    w: String(Math.max(64, Math.min(4096, Math.round(input.width)))),
    fmt: input.format ?? 'png',
    bg: (input.backgroundHex ?? 'ffffff').replace(/^#/, ''),
    p: input.priority ?? 'normal',
  });
  if (input.tile) {
    params.set('tx', input.tile.x.toFixed(4));
    params.set('ty', input.tile.y.toFixed(4));
    params.set('tw', input.tile.width.toFixed(4));
    params.set('th', input.tile.height.toFixed(4));
  }
  if (input.diskCache !== undefined) {
    params.set('disk', input.diskCache ? '1' : '0');
  }
  return `${protocolOrigin()}/pdf-page?${params.toString()}`;
}
