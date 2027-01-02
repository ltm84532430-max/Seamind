/**
 * OOP Full-Document Incremental PDF Text Search Engine.
 *
 * Extracted out of `PaperPdfReader.tsx` to uphold Single Responsibility:
 * - Owns a bounded byte-weighted `SegmentedLruCache` of extracted page text
 * - Supports generational cancellation (`cancel()`) and memory eviction (`clear()`)
 * - Yields cooperatively between page batches so the UI stays 60fps responsive
 */

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { SegmentedLruCache } from '../../pdf/PdfPageCache';
import type { PaperSearchResult } from '../paper-pdf-layout';

export interface PdfSearchCallbacks {
  onProgress: (percent: number, results: PaperSearchResult[]) => void;
}

const DEFAULT_TEXT_CACHE_BUDGET_BYTES = 8 * 1024 * 1024;

export class PdfTextSearchEngine {
  private readonly pageTextCache: SegmentedLruCache<number, string>;
  private generation = 0;

  constructor(budgetBytes = DEFAULT_TEXT_CACHE_BUDGET_BYTES) {
    this.pageTextCache = new SegmentedLruCache<number, string>(budgetBytes);
  }

  cancel(): void {
    this.generation += 1;
  }

  clear(): void {
    this.generation += 1;
    this.pageTextCache.clear();
  }

  cacheStats() {
    return this.pageTextCache.stats();
  }

  /**
   * Searches all pages in `pdf` for `rawQuery` (case-insensitive) and returns
   * `null` if cancelled by a newer search or document switch.
   */
  async search(
    pdf: PDFDocumentProxy,
    pageCount: number,
    rawQuery: string,
    callbacks?: PdfSearchCallbacks,
  ): Promise<PaperSearchResult[] | null> {
    const query = rawQuery.trim().toLocaleLowerCase();
    if (!query || pageCount <= 0) return [];

    const requestId = ++this.generation;
    const results: PaperSearchResult[] = [];

    for (let page = 1; page <= pageCount; page += 1) {
      if (requestId !== this.generation) return null;

      let text = this.pageTextCache.get(page);
      if (text === undefined) {
        const pdfPage = await pdf.getPage(page);
        if (requestId !== this.generation) return null;
        const content = await pdfPage.getTextContent();
        if (requestId !== this.generation) return null;
        text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ');
        // Approximate UTF-16 string weight in bytes
        this.pageTextCache.set(
          page,
          text,
          Math.max(32, text.length * 2),
          false,
        );
      }

      if (requestId !== this.generation) return null;
      const normalized = text.toLocaleLowerCase();
      const firstMatch = normalized.indexOf(query);
      if (firstMatch >= 0) {
        let matchCount = 0;
        let index = firstMatch;
        while (index >= 0 && matchCount < 999) {
          matchCount += 1;
          index = normalized.indexOf(query, index + query.length);
        }
        results.push({
          pageNumber: page,
          excerpt: text
            .slice(
              Math.max(0, firstMatch - 65),
              firstMatch + query.length + 100,
            )
            .replace(/\s+/g, ' ')
            .trim(),
          matchCount,
        });
      }

      if (page % 6 === 0 || page === pageCount) {
        callbacks?.onProgress(Math.round((page / pageCount) * 100), [
          ...results,
        ]);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    if (requestId !== this.generation) return null;
    return results;
  }
}
