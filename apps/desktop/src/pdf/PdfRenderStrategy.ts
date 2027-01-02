/**
 * OOP Strategy Pattern for PDF Rasterization Backends.
 *
 * Defines `IPdfRenderBackend` and concrete implementations:
 * - `RustNativePdfBackend`: Zero-copy Tauri IPC + `seamind-media://localhost/pdf-page`
 *   hardware rasterization backed by `crates/seamind-pdf` (WinRT Direct2D + SLRU + disk cache).
 * - `PdfJsFallbackBackend`: Portable browser/test fallback delegating to `pdfjs-dist`.
 */

import { invoke } from '@tauri-apps/api/core';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { buildSeamindPdfPageUrl } from '../library/media-protocol';
import { PdfLayoutEngine } from './PdfLayoutEngine';
import type {
  PdfBackendKind,
  PdfEngineCapabilities,
  PdfEngineStats,
  PdfImageFormat,
  PdfOpenResult,
  PdfRenderedBitmap,
  PdfRenderPageRequest,
} from './types';

export interface IPdfRenderBackend {
  readonly kind: PdfBackendKind;
  getCapabilities(): Promise<PdfEngineCapabilities>;
  openDocument(path: string, password?: string): Promise<PdfOpenResult>;
  closeDocument(docId: string, evictCache?: boolean): Promise<void>;
  evictDocument(docId: string): Promise<number>;
  buildPageUrl(docId: string, req: PdfRenderPageRequest): string | null;
  renderPageBitmap(
    docId: string,
    req: PdfRenderPageRequest,
  ): Promise<PdfRenderedBitmap>;
  prefetch(
    docId: string,
    currentPage: number,
    targetWidth: number,
    format: PdfImageFormat,
    backgroundHex: string,
    radius: number,
  ): Promise<number[]>;
  getStats(): Promise<PdfEngineStats | null>;
}

export function isTauriDesktopRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

/**
 * Concrete Strategy: Hardware-accelerated Rust Native PDF Engine (`seamind-pdf`).
 */
export class RustNativePdfBackend implements IPdfRenderBackend {
  readonly kind: PdfBackendKind = 'rust-native';
  private cachedCapabilities: Promise<PdfEngineCapabilities> | null = null;

  getCapabilities(): Promise<PdfEngineCapabilities> {
    if (!isTauriDesktopRuntime()) {
      return Promise.resolve({
        backendName: 'browser-unavailable',
        nativeAvailable: false,
        supportsTiling: false,
        supportsJpeg: false,
        supportsPng: false,
        memoryBudgetBytes: 0,
      });
    }
    if (!this.cachedCapabilities) {
      this.cachedCapabilities = invoke<PdfEngineCapabilities>(
        'pdf_engine_capabilities',
      ).catch(() => ({
        backendName: 'ipc-error',
        nativeAvailable: false,
        supportsTiling: false,
        supportsJpeg: false,
        supportsPng: false,
        memoryBudgetBytes: 0,
      }));
    }
    return this.cachedCapabilities;
  }

  openDocument(path: string, password?: string): Promise<PdfOpenResult> {
    return invoke<PdfOpenResult>('pdf_engine_open', {
      path,
      password: password ?? null,
    });
  }

  async closeDocument(docId: string, evictCache = false): Promise<void> {
    if (!isTauriDesktopRuntime()) return;
    try {
      await invoke<boolean>('pdf_engine_close', {
        docId,
        evictCache,
      });
    } catch {
      // Ignore shutdown races
    }
  }

  async evictDocument(docId: string): Promise<number> {
    if (!isTauriDesktopRuntime()) return 0;
    try {
      return await invoke<number>('pdf_engine_evict_document', { docId });
    } catch {
      return 0;
    }
  }

  buildPageUrl(docId: string, req: PdfRenderPageRequest): string | null {
    if (!docId) return null;
    const quantizedWidth = PdfLayoutEngine.quantizeRenderWidth(req.targetWidth);
    return buildSeamindPdfPageUrl({
      docId,
      pageNumber: req.pageNumber,
      width: quantizedWidth,
      format: req.format ?? 'png',
      backgroundHex: req.backgroundHex ?? 'ffffff',
      priority: req.priority ?? 'normal',
      tile: req.tile ?? null,
      diskCache: quantizedWidth <= 384 && !req.tile,
    });
  }

  async renderPageBitmap(
    docId: string,
    req: PdfRenderPageRequest,
  ): Promise<PdfRenderedBitmap> {
    const url = this.buildPageUrl(docId, req);
    if (!url) {
      throw new Error('无法构建原生 PDF 页面流式地址');
    }
    const response = await fetch(url, { signal: req.signal });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(
        `原生 PDF 渲染失败 (${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }
    const cacheHit = response.headers.get('X-Seamind-Pdf-Cache') ?? 'miss';
    const blob = await response.blob();
    if (req.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const bitmap = await createImageBitmap(blob);
    return {
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      backend: this.kind,
      cacheHit,
    };
  }

  async prefetch(
    docId: string,
    currentPage: number,
    targetWidth: number,
    format: PdfImageFormat,
    backgroundHex: string,
    radius: number,
  ): Promise<number[]> {
    if (!isTauriDesktopRuntime()) return [];
    const quantizedWidth = PdfLayoutEngine.quantizeRenderWidth(targetWidth);
    try {
      return await invoke<number[]>('pdf_engine_prefetch', {
        docId,
        currentPage,
        targetWidth: quantizedWidth,
        format,
        backgroundHex: backgroundHex.replace(/^#/, ''),
        radius,
      });
    } catch {
      return [];
    }
  }

  async getStats(): Promise<PdfEngineStats | null> {
    if (!isTauriDesktopRuntime()) return null;
    try {
      return await invoke<PdfEngineStats>('pdf_engine_stats');
    } catch {
      return null;
    }
  }
}

/**
 * Concrete Strategy: Portable pdf.js fallback renderer for web previews,
 * Vitest environments, or unsupported encrypted streams.
 */
export class PdfJsFallbackRenderer {
  readonly kind: PdfBackendKind = 'pdfjs-fallback';

  async renderToCanvas(
    pdf: PDFDocumentProxy,
    pageNumber: number,
    scale: number,
    canvas: HTMLCanvasElement,
    options: {
      outputScale?: number;
      backgroundHex?: string;
      disableAnnotations?: boolean;
    } = {},
  ): Promise<{ width: number; height: number; cancel: () => void }> {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const outputScale =
      options.outputScale ?? Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
    canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('无法创建 PDF 页面画布上下文');
    }
    if (options.backgroundHex) {
      context.fillStyle = options.backgroundHex.startsWith('#')
        ? options.backgroundHex
        : `#${options.backgroundHex}`;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }

    const renderTask = page.render({
      canvas,
      viewport,
      transform:
        outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
      annotationMode: options.disableAnnotations ? 0 : undefined,
    });
    await renderTask.promise;
    return {
      width: viewport.width,
      height: viewport.height,
      cancel: () => renderTask.cancel(),
    };
  }
}
