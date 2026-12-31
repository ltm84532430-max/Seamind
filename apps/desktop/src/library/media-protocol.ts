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
