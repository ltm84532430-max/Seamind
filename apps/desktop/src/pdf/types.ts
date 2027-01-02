/**
 * Domain value types and interfaces for Seamind's OOP PDF rendering architecture.
 */

export type PdfBackendKind = 'rust-native' | 'pdfjs-fallback';

export type PdfImageFormat = 'png' | 'jpeg';

export type PdfRenderPriority = 'critical' | 'high' | 'normal' | 'prefetch';

export interface PdfTileRect {
  /** Normalized x in [0, 1] */
  x: number;
  /** Normalized y in [0, 1] */
  y: number;
  /** Normalized width in (0, 1] */
  width: number;
  /** Normalized height in (0, 1] */
  height: number;
}

export interface PdfPageMetrics {
  /** 1-based page number */
  pageNumber: number;
  /** Natural page width in PDF points (72 DPI) */
  width: number;
  /** Natural page height in PDF points (72 DPI) */
  height: number;
  rotationDeg: number;
}

export interface PdfOpenResult {
  docId: string;
  pageCount: number;
  isPasswordProtected: boolean;
  backendName: string;
  pages: PdfPageMetrics[];
  sha256: string;
}

export interface PdfEngineCapabilities {
  backendName: string;
  nativeAvailable: boolean;
  supportsTiling: boolean;
  supportsJpeg: boolean;
  supportsPng: boolean;
  memoryBudgetBytes: number;
}

export interface PdfEngineStats {
  backendName: string;
  nativeAvailable: boolean;
  openDocuments: number;
  memoryEntries: number;
  memoryBytes: number;
  memoryBudgetBytes: number;
  protectedEntries: number;
  probationaryEntries: number;
  memoryHits: number;
  diskHits: number;
  coalescedHits: number;
  misses: number;
  evictions: number;
  totalRenderMs: number;
  avgRenderMs: number;
}

export interface PdfRenderPageRequest {
  /** 1-based page number */
  pageNumber: number;
  /** Target output pixel width (will be quantized into DPI mip buckets) */
  targetWidth: number;
  format?: PdfImageFormat;
  /** Hex background color without or with `#`, e.g. `ffffff` or `fcfaf4` */
  backgroundHex?: string;
  priority?: PdfRenderPriority;
  tile?: PdfTileRect | null;
  signal?: AbortSignal;
}

export interface PdfRenderedBitmap {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  backend: PdfBackendKind;
  cacheHit: string;
}

export interface PdfScrollWindowRange {
  start: number;
  end: number;
}
