/**
 * Bounded LRU cache for rendered miniature Markdown/KaTeX HTML previews.
 * Survives logic-chain switches and tab unmounts so revisiting a chain renders in 0ms.
 */

const MAX_CACHE_ENTRIES = 160;

interface CachedPreviewEntry {
  sig: string;
  html: string;
}

const previewCache = new Map<string, CachedPreviewEntry>();

/** Fast deterministic FNV-1a 32-bit signature combined with length for O(n) source checks */
export function hashPreviewSource(text: string): string {
  let h = 0x811c9dc5;
  const len = text.length;
  // Sample every char for normal snippets (<= 4000 chars); still sub-microsecond.
  for (let i = 0; i < len; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${len}:${(h >>> 0).toString(36)}`;
}

export function getCachedPreviewHtml(
  cacheKey: string,
  sourceSig: string,
): string | undefined {
  const hit = previewCache.get(cacheKey);
  if (!hit || hit.sig !== sourceSig) return undefined;
  // Promote to most-recently-used
  previewCache.delete(cacheKey);
  previewCache.set(cacheKey, hit);
  return hit.html;
}

export function setCachedPreviewHtml(
  cacheKey: string,
  sourceSig: string,
  html: string,
): void {
  if (previewCache.has(cacheKey)) {
    previewCache.delete(cacheKey);
  } else if (previewCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) {
      previewCache.delete(oldestKey);
    }
  }
  previewCache.set(cacheKey, { sig: sourceSig, html });
}

export function clearPreviewCacheForTests(): void {
  previewCache.clear();
}

export function getPreviewCacheSize(): number {
  return previewCache.size;
}
