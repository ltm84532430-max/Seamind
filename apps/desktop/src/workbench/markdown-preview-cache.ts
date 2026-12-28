import { WeightedLru } from '../performance/memory/weighted-lru';

export interface RenderedMarkdownPreview {
  html: string;
  source: string;
}

export interface MarkdownPreviewCacheStats {
  hits: number;
  misses: number;
  entries: number;
  bytes: number;
}

const DEFAULT_CACHE_BUDGET_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 96;

/**
 * Bounded Weighted-LRU cache for synchronous Markdown -> HTML + KaTeX preview
 * rendering. Eliminates redundant full parses across multi-pane Knowledge split,
 * Logic Chain card thumbnails, DocumentMemoCard, and repeated tab switches.
 */
export function createMarkdownPreviewCache(
  render: (markdown: string) => RenderedMarkdownPreview,
  options?: { budgetBytes?: number; maxEntries?: number },
) {
  const budget = options?.budgetBytes ?? DEFAULT_CACHE_BUDGET_BYTES;
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const lru = new WeightedLru<string, RenderedMarkdownPreview>(
    budget,
    (entry) => (entry.html.length + entry.source.length) * 2 + 128,
    maxEntries,
  );
  let hits = 0;
  let misses = 0;

  const renderCached = (markdown: string): RenderedMarkdownPreview => {
    const existing = lru.get(markdown);
    if (existing !== undefined) {
      hits += 1;
      return existing;
    }
    misses += 1;
    const computed = render(markdown);
    // Only cache entries within a reasonable fraction of the budget so one huge
    // multi-megabyte dump cannot evict the entire working set.
    if ((computed.html.length + computed.source.length) * 2 <= budget / 2) {
      lru.set(markdown, computed);
    }
    return computed;
  };

  return {
    render: renderCached,
    clear: () => {
      lru.clear();
      hits = 0;
      misses = 0;
    },
    stats: (): MarkdownPreviewCacheStats => ({
      hits,
      misses,
      entries: lru.size,
      bytes: lru.bytes,
    }),
  };
}
