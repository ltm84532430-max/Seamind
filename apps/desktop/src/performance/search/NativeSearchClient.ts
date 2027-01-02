/**
 * OOP Unified SQLite FTS5 Search Client (`crates/seamind-search`).
 *
 * Bridges Markdown notes, PDF pages, EPUB chapters, papers, and annotations into
 * one Rust-native BM25 + CJK bigram inverted index, with a lightweight in-memory
 * fallback for browser/Vitest environments.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktopRuntime } from '../../pdf/PdfRenderStrategy';

export type UnifiedSearchSourceKind =
  'markdown' | 'pdf_page' | 'epub_chapter' | 'annotation' | 'paper' | 'note';

export interface UnifiedSearchDocInput {
  docKey: string;
  sourceKind: UnifiedSearchSourceKind;
  sourceId: string;
  title: string;
  locator: string;
  body: string;
  updatedAt?: number;
}

export interface UnifiedSearchQuery {
  query: string;
  kinds?: UnifiedSearchSourceKind[];
  sourceId?: string | null;
  limit?: number;
}

export interface UnifiedSearchHit {
  docKey: string;
  sourceKind: UnifiedSearchSourceKind;
  sourceId: string;
  title: string;
  locator: string;
  snippet: string;
  score: number;
}

export interface UnifiedSearchStats {
  totalDocuments: number;
  markdownDocs: number;
  pdfPages: number;
  epubChapters: number;
  annotations: number;
  papers: number;
}

export class NativeSearchClient {
  private readonly fallbackDocs = new Map<string, UnifiedSearchDocInput>();
  private readonly useNative: boolean;

  constructor(forceFallback = false) {
    this.useNative = !forceFallback && isTauriDesktopRuntime();
  }

  async upsertBatch(docs: readonly UnifiedSearchDocInput[]): Promise<number> {
    if (docs.length === 0) return 0;
    if (this.useNative) {
      try {
        return await invoke<number>('search_engine_upsert_batch', {
          docs: docs.map((d) => ({
            ...d,
            updatedAt: d.updatedAt ?? Date.now(),
          })),
        });
      } catch {
        // Fall through to in-memory index
      }
    }
    for (const d of docs) {
      this.fallbackDocs.set(d.docKey, d);
    }
    return docs.length;
  }

  async removeSource(
    sourceKind: UnifiedSearchSourceKind,
    sourceId: string,
  ): Promise<number> {
    if (this.useNative) {
      try {
        return await invoke<number>('search_engine_remove_source', {
          sourceKind,
          sourceId,
        });
      } catch {
        // Fall through
      }
    }
    let removed = 0;
    for (const [key, doc] of this.fallbackDocs.entries()) {
      if (doc.sourceKind === sourceKind && doc.sourceId === sourceId) {
        this.fallbackDocs.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  async query(req: UnifiedSearchQuery): Promise<UnifiedSearchHit[]> {
    const q = req.query.trim();
    if (!q) return [];
    if (this.useNative) {
      try {
        return await invoke<UnifiedSearchHit[]>('search_engine_query', {
          request: {
            query: q,
            kinds: req.kinds ?? [],
            sourceId: req.sourceId ?? null,
            limit: req.limit ?? 40,
          },
        });
      } catch {
        // Fall through to memory scan
      }
    }

    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits: UnifiedSearchHit[] = [];
    for (const doc of this.fallbackDocs.values()) {
      if (req.kinds?.length && !req.kinds.includes(doc.sourceKind)) continue;
      if (req.sourceId && doc.sourceId !== req.sourceId) continue;
      const hay = `${doc.title}\n${doc.body}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) continue;
      const titleHit = terms.some((t) => doc.title.toLowerCase().includes(t));
      const idx = doc.body.toLowerCase().indexOf(terms[0]!);
      const start = Math.max(0, idx - 32);
      const snippet = doc.body
        .slice(start, start + 140)
        .replace(/\s+/g, ' ')
        .trim();
      hits.push({
        docKey: doc.docKey,
        sourceKind: doc.sourceKind,
        sourceId: doc.sourceId,
        title: doc.title,
        locator: doc.locator,
        snippet,
        score: titleHit ? 10 : 5,
      });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, req.limit ?? 40);
  }

  async stats(): Promise<UnifiedSearchStats> {
    if (this.useNative) {
      try {
        return await invoke<UnifiedSearchStats>('search_engine_stats');
      } catch {
        // Fall through
      }
    }
    const s: UnifiedSearchStats = {
      totalDocuments: this.fallbackDocs.size,
      markdownDocs: 0,
      pdfPages: 0,
      epubChapters: 0,
      annotations: 0,
      papers: 0,
    };
    for (const doc of this.fallbackDocs.values()) {
      if (doc.sourceKind === 'markdown') s.markdownDocs += 1;
      else if (doc.sourceKind === 'pdf_page') s.pdfPages += 1;
      else if (doc.sourceKind === 'epub_chapter') s.epubChapters += 1;
      else if (doc.sourceKind === 'annotation') s.annotations += 1;
      else if (doc.sourceKind === 'paper') s.papers += 1;
    }
    return s;
  }
}

export const nativeSearchClient = new NativeSearchClient();
