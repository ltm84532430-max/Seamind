// @ts-expect-error Foliate ships as an untyped JavaScript submodule.
import * as CFI from '../../../../packages/foliate-js/epubcfi.js';

/** A bookmark names the first character of a spread, not its transient end.
 * Match only one bookmark, even when a wider layout fits several on screen. */
export function visibleBookmarkCfi(
  current: string,
  bookmarks: readonly { cfi: string }[],
): string | undefined {
  if (!current || !bookmarks.length) return;
  if (bookmarks.some((entry) => entry.cfi === current)) return current;
  if (!current.startsWith('epubcfi(')) return;
  try {
    const range = CFI.parse(current);
    const start = CFI.collapse(range);
    const end = CFI.collapse(range, true);
    for (const { cfi } of bookmarks) {
      if (!cfi.startsWith('epubcfi(')) continue;
      try {
        const anchor = CFI.collapse(CFI.parse(cfi));
        const offset = CFI.compare(anchor, start);
        if (offset === 0 || (offset > 0 && CFI.compare(anchor, end) < 0))
          return cfi;
      } catch {
        // Skip malformed entries without losing the remaining bookmarks.
      }
    }
  } catch {
    // Invalid locations can still match an exact stored value above.
  }
}
