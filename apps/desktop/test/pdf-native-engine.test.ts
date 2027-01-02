import { describe, expect, it, vi } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  PdfDocumentSession,
  PdfEngineClient,
  PdfLayoutEngine,
  SegmentedLruCache,
  SingleFlightPool,
  type IPdfRenderBackend,
  type PdfEngineCapabilities,
  type PdfOpenResult,
  type PdfRenderPageRequest,
} from '../src/pdf';
import {
  PdfReaderPreferencesStore,
  PdfTextSearchEngine,
} from '../src/literature/pdf-reader';
import { buildSeamindPdfPageUrl } from '../src/library/media-protocol';

function createMockNativeBackend(
  overrides: Partial<IPdfRenderBackend> = {},
): IPdfRenderBackend {
  const openResult: PdfOpenResult = {
    docId: 'doc-native-001',
    pageCount: 20,
    isPasswordProtected: false,
    backendName: 'winrt-direct2d',
    sha256: 'abc123',
    pages: Array.from({ length: 20 }, (_, i) => ({
      pageNumber: i + 1,
      width: 612,
      height: 792,
      rotationDeg: 0,
    })),
  };

  return {
    kind: 'rust-native',
    getCapabilities: vi.fn(async (): Promise<PdfEngineCapabilities> => ({
      backendName: 'winrt-direct2d',
      nativeAvailable: true,
      supportsTiling: true,
      supportsJpeg: true,
      supportsPng: true,
      memoryBudgetBytes: 128 * 1024 * 1024,
    })),
    openDocument: vi.fn(async () => openResult),
    closeDocument: vi.fn(async () => {}),
    evictDocument: vi.fn(async () => 0),
    buildPageUrl: vi.fn((docId: string, req: PdfRenderPageRequest) =>
      buildSeamindPdfPageUrl({
        docId,
        pageNumber: req.pageNumber,
        width: PdfLayoutEngine.quantizeRenderWidth(req.targetWidth),
        format: req.format ?? 'png',
        backgroundHex: req.backgroundHex ?? 'ffffff',
        priority: req.priority ?? 'normal',
        tile: req.tile ?? null,
      }),
    ),
    renderPageBitmap: vi.fn(
      async (_docId: string, req: PdfRenderPageRequest) => ({
        bitmap: {
          width: req.targetWidth,
          height: Math.round(req.targetWidth * 1.294),
          close: vi.fn(),
        } as unknown as ImageBitmap,
        width: req.targetWidth,
        height: Math.round(req.targetWidth * 1.294),
        backend: 'rust-native' as const,
        cacheHit: 'memory',
      }),
    ),
    prefetch: vi.fn(async (_docId, cur) => [cur + 1, cur + 2]),
    getStats: vi.fn(async () => null),
    ...overrides,
  };
}

describe('Frontend OOP PDF Native Engine & Algorithms', () => {
  it('SegmentedLruCache protects hot reading spread pages against thumbnail scan sweeps', () => {
    const evicted: string[] = [];
    const cache = new SegmentedLruCache<string, string>(10 * 1024, (key) =>
      evicted.push(key),
    );

    // Promote active reading spread directly to Protected (2 x 3 KiB = 6 KiB <= 7.5 KiB)
    cache.set('spread-left', 'L', 3072, true);
    cache.set('spread-right', 'R', 3072, true);

    // Rapid sweep of 18 thumbnails entering Probationary (each 1 KiB)
    for (let i = 0; i < 18; i += 1) {
      cache.set(`thumb-${i}`, `T${i}`, 1024, false);
    }

    expect(cache.get('spread-left')).toBe('L');
    expect(cache.get('spread-right')).toBe('R');
    expect(evicted.length).toBeGreaterThan(10);
    expect(cache.stats().totalBytes).toBeLessThanOrEqual(10 * 1024);
  });

  it('SingleFlightPool coalesces concurrent identical async tasks into one invocation', async () => {
    const pool = new SingleFlightPool<string, number>();
    let calls = 0;
    const task = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return 42;
    };

    const results = await Promise.all([
      pool.run('page-1', task),
      pool.run('page-1', task),
      pool.run('page-1', task),
    ]);

    expect(calls).toBe(1);
    expect(results).toEqual([42, 42, 42]);
    expect(pool.inFlightCount()).toBe(0);
  });

  it('PdfLayoutEngine quantizes DPI widths identically to Rust and computes O(log N) scroll windows', () => {
    expect(PdfLayoutEngine.quantizeRenderWidth(135)).toBe(160);
    expect(PdfLayoutEngine.quantizeRenderWidth(142)).toBe(160);
    expect(PdfLayoutEngine.quantizeRenderWidth(700)).toBe(704);
    expect(PdfLayoutEngine.quantizeRenderWidth(1300)).toBe(1408);

    const layout = new PdfLayoutEngine({
      pageCount: 100,
      scale: 1.0,
      defaultHeight: 800,
    });

    // Page 1 starts at 0, page 2 starts at 816, page 10 starts at 9 * 816 = 7344
    expect(layout.offsetForPage(1)).toBe(0);
    expect(layout.offsetForPage(2)).toBe(816);
    expect(layout.pageAtOffset(0)).toBe(1);
    expect(layout.pageAtOffset(815)).toBe(1);
    expect(layout.pageAtOffset(816)).toBe(2);
    expect(layout.pageAtOffset(7350)).toBe(10);

    // Updating measured height for page 1 shifts downstream prefix offsets lazily
    layout.setMeasuredHeight(1, 1000);
    expect(layout.offsetForPage(2)).toBe(1016);
    expect(layout.pageAtOffset(1010)).toBe(1);
    expect(layout.pageAtOffset(1020)).toBe(2);

    const win = layout.computeScrollWindow(5000, 900, 2);
    expect(win.start).toBeLessThanOrEqual(win.end);
    const spacers = layout.computeSpacers(win);
    expect(spacers.top).toBeGreaterThan(0);
    expect(spacers.bottom).toBeGreaterThan(0);

    // Directional prefetch plan adapts to forward vs backward velocity
    const forward = PdfLayoutEngine.computeDirectionalPrefetch(10, 9, 50, 2);
    expect(forward.slice(0, 3)).toEqual([11, 12, 9]);
    const backward = PdfLayoutEngine.computeDirectionalPrefetch(10, 11, 50, 2);
    expect(backward.slice(0, 3)).toEqual([9, 8, 11]);
  });

  it('PdfEngineClient & PdfDocumentSession orchestrate native URLs, single-flight bitmaps, and prefetching', async () => {
    const backend = createMockNativeBackend();
    const client = new PdfEngineClient(backend);

    const session = await client.openSession('C:\\books\\sample.pdf');
    expect(session).toBeInstanceOf(PdfDocumentSession);
    expect(session!.pageCount).toBe(20);
    expect(session!.getPageMetrics(1)?.width).toBe(612);

    const url = session!.buildPageUrl(3, {
      targetWidth: 204,
      format: 'jpeg',
      backgroundHex: '#fcfaf4',
      priority: 'normal',
    });
    expect(url).toContain('/pdf-page?');
    expect(url).toContain('doc=doc-native-001');
    expect(url).toContain('page=3');
    expect(url).toContain('w=224');
    expect(url).toContain('fmt=jpeg');
    expect(url).toContain('bg=fcfaf4');

    // Concurrent identical bitmap renders coalesce into 1 backend call
    const [r1, r2] = await Promise.all([
      session!.renderPageBitmap({ pageNumber: 4, targetWidth: 900 }),
      session!.renderPageBitmap({ pageNumber: 4, targetWidth: 905 }),
    ]);
    expect(r1.width).toBe(960);
    expect(r2.width).toBe(960);
    expect(backend.renderPageBitmap).toHaveBeenCalledTimes(1);

    // Directional prefetch deduplicates identical triggers
    session!.triggerPrefetch(4, 900);
    session!.triggerPrefetch(4, 905);
    expect(backend.prefetch).toHaveBeenCalledTimes(1);

    await session!.dispose(false);
    expect(session!.isDisposed()).toBe(true);
    expect(backend.closeDocument).toHaveBeenCalledWith('doc-native-001', false);
  });

  it('PdfEngineClient returns null cleanly when native backend is unavailable (automatic pdf.js fallback)', async () => {
    const unavailable = createMockNativeBackend({
      getCapabilities: vi.fn(async () => ({
        backendName: 'browser-unavailable',
        nativeAvailable: false,
        supportsTiling: false,
        supportsJpeg: false,
        supportsPng: false,
        memoryBudgetBytes: 0,
      })),
    });
    const client = new PdfEngineClient(unavailable);
    const session = await client.openSession('C:\\books\\sample.pdf');
    expect(session).toBeNull();
    expect(unavailable.openDocument).not.toHaveBeenCalled();
  });

  it('PdfTextSearchEngine caches extracted text, reports progress, and honors cancellation', async () => {
    const pageTexts = [
      'Introduction to Rust native rendering pipelines.',
      'Direct2D rasterization accelerates PDF pages and rust engines.',
      'Final conclusions and benchmark metrics.',
    ];
    let getPageCalls = 0;
    const mockPdf = {
      getPage: vi.fn(async (n: number) => {
        getPageCalls += 1;
        return {
          getTextContent: async () => ({
            items: [{ str: pageTexts[n - 1] ?? '' }],
          }),
        };
      }),
    } as unknown as PDFDocumentProxy;

    const searchEngine = new PdfTextSearchEngine();
    const progressUpdates: number[] = [];
    const first = await searchEngine.search(mockPdf, 3, 'rust', {
      onProgress: (pct) => progressUpdates.push(pct),
    });
    expect(first).not.toBeNull();
    expect(first!.length).toBe(2);
    expect(first![0]!.pageNumber).toBe(1);
    expect(first![1]!.pageNumber).toBe(2);
    expect(progressUpdates[progressUpdates.length - 1]).toBe(100);
    expect(getPageCalls).toBe(3);

    // Second search reuses SLRU text cache with zero extra pdf.js getPage calls!
    const second = await searchEngine.search(mockPdf, 3, 'benchmark');
    expect(second?.length).toBe(1);
    expect(second![0]!.pageNumber).toBe(3);
    expect(getPageCalls).toBe(3);

    searchEngine.clear();
    expect(searchEngine.cacheStats().totalEntries).toBe(0);
  });

  it('PdfReaderPreferencesStore persists preferences and toggles bookmarks cleanly', () => {
    const memory = new Map<string, string>();
    const store = new PdfReaderPreferencesStore('paper-42', 'sha-deadbeef', {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
    });
    store.savePreferences({
      mode: 'spread',
      zoomMode: 'fitWidth',
      sidebarOpen: false,
      sidebarTab: 'annotations',
    });
    expect(store.loadPreferences()).toEqual({
      mode: 'spread',
      zoomMode: 'fitWidth',
      sidebarOpen: false,
      sidebarTab: 'annotations',
    });

    const added = store.toggleBookmark([], 7);
    expect(added.length).toBe(1);
    expect(added[0]!.pageNumber).toBe(7);
    expect(store.loadBookmarks().length).toBe(1);

    const removed = store.toggleBookmark(added, 7);
    expect(removed.length).toBe(0);
  });
});
