/**
 * OOP Aggregate Root representing one open native PDF rendering session.
 *
 * Encapsulates:
 * - Native `docId` lifecycle & idempotent disposal
 * - Instant page dimension lookups (zero async round-trip after open)
 * - Quantized streaming URL builders for `<img>` thumbnails & canvases
 * - Single-flight deduplicated `ImageBitmap` decoding
 * - Debounced directional background prefetching in Rust
 */

import { PdfLayoutEngine } from './PdfLayoutEngine';
import { SingleFlightPool } from './PdfPageCache';
import type { IPdfRenderBackend } from './PdfRenderStrategy';
import type {
  PdfBackendKind,
  PdfImageFormat,
  PdfOpenResult,
  PdfPageMetrics,
  PdfRenderedBitmap,
  PdfRenderPageRequest,
} from './types';

export class PdfDocumentSession {
  readonly docId: string;
  readonly pageCount: number;
  readonly isPasswordProtected: boolean;
  readonly backendName: string;
  readonly backendKind: PdfBackendKind;
  readonly sha256: string;
  readonly pages: readonly PdfPageMetrics[];

  private readonly backend: IPdfRenderBackend;
  private readonly inflightBitmaps = new SingleFlightPool<
    string,
    PdfRenderedBitmap
  >();
  private disposed = false;
  private lastPrefetchKey = '';

  constructor(backend: IPdfRenderBackend, opened: PdfOpenResult) {
    this.backend = backend;
    this.backendKind = backend.kind;
    this.docId = opened.docId;
    this.pageCount = opened.pageCount;
    this.isPasswordProtected = opened.isPasswordProtected;
    this.backendName = opened.backendName;
    this.sha256 = opened.sha256;
    this.pages = opened.pages;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  getPageMetrics(pageNumber: number): PdfPageMetrics | null {
    if (pageNumber < 1 || pageNumber > this.pages.length) return null;
    return this.pages[pageNumber - 1] ?? null;
  }

  buildPageUrl(
    pageNumber: number,
    options: Omit<PdfRenderPageRequest, 'pageNumber' | 'signal'>,
  ): string | null {
    if (this.disposed || pageNumber < 1 || pageNumber > this.pageCount) {
      return null;
    }
    return this.backend.buildPageUrl(this.docId, {
      ...options,
      pageNumber,
    });
  }

  /**
   * Renders a page through the native Rust backend and decodes an `ImageBitmap`.
   * Note: Caller owns and should `bitmap.close()` once drawn to canvas / uploaded to WebGL,
   * unless sharing across consumers.
   */
  async renderPageBitmap(
    req: PdfRenderPageRequest,
  ): Promise<PdfRenderedBitmap> {
    if (this.disposed) {
      throw new Error('PDF 会话已关闭');
    }
    if (req.pageNumber < 1 || req.pageNumber > this.pageCount) {
      throw new RangeError(
        `页码 ${req.pageNumber} 超出范围 (1..${this.pageCount})`,
      );
    }
    const qWidth = PdfLayoutEngine.quantizeRenderWidth(req.targetWidth);
    const fmt = req.format ?? 'png';
    const bg = (req.backgroundHex ?? 'ffffff').replace(/^#/, '');
    const tileKey = req.tile
      ? `${req.tile.x.toFixed(3)},${req.tile.y.toFixed(3)},${req.tile.width.toFixed(3)},${req.tile.height.toFixed(3)}`
      : 'full';
    const flightKey = `${req.pageNumber}:${qWidth}:${fmt}:${bg}:${tileKey}`;

    // When AbortSignal is provided, run directly so one caller's abort doesn't cancel another;
    // otherwise coalesce identical concurrent requests through SingleFlightPool.
    if (req.signal) {
      return this.backend.renderPageBitmap(this.docId, {
        ...req,
        targetWidth: qWidth,
        format: fmt,
        backgroundHex: bg,
      });
    }
    return this.inflightBitmaps.run(flightKey, () =>
      this.backend.renderPageBitmap(this.docId, {
        ...req,
        targetWidth: qWidth,
        format: fmt,
        backgroundHex: bg,
      }),
    );
  }

  /**
   * Triggers asynchronous directional prefetch in Rust without blocking the UI thread.
   */
  triggerPrefetch(
    currentPage: number,
    targetWidth: number,
    options: {
      format?: PdfImageFormat;
      backgroundHex?: string;
      radius?: number;
    } = {},
  ): void {
    if (this.disposed || this.pageCount <= 1) return;
    const qWidth = PdfLayoutEngine.quantizeRenderWidth(targetWidth);
    const fmt = options.format ?? 'png';
    const bg = (options.backgroundHex ?? 'ffffff').replace(/^#/, '');
    const radius = options.radius ?? 2;
    const key = `${currentPage}:${qWidth}:${fmt}:${bg}`;
    if (key === this.lastPrefetchKey) return;
    this.lastPrefetchKey = key;
    void this.backend.prefetch(
      this.docId,
      currentPage,
      qWidth,
      fmt,
      bg,
      radius,
    );
  }

  async dispose(evictCache = false): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.inflightBitmaps.clear();
    await this.backend.closeDocument(this.docId, evictCache);
  }
}
