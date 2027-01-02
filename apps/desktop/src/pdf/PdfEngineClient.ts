/**
 * Facade coordinating Seamind's Native Rust PDF Engine on the frontend.
 *
 * Consumers (PaperPdfReader, PaperPdfPreview, PdfBookCover, FolioPdfBook3D)
 * interact strictly with `PdfEngineClient` and `PdfDocumentSession` instead of
 * touching raw Tauri IPC or pdf.js worker wiring directly.
 */

import { PdfDocumentSession } from './PdfDocumentSession';
import {
  RustNativePdfBackend,
  type IPdfRenderBackend,
} from './PdfRenderStrategy';
import type { PdfEngineCapabilities, PdfEngineStats } from './types';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('无法编码 PDF 封面图片'));
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error('读取封面数据失败'));
    reader.readAsDataURL(blob);
  });
}

export class PdfEngineClient {
  private readonly backend: IPdfRenderBackend;

  constructor(backend: IPdfRenderBackend = new RustNativePdfBackend()) {
    this.backend = backend;
  }

  getCapabilities(): Promise<PdfEngineCapabilities> {
    return this.backend.getCapabilities();
  }

  async isNativeAvailable(): Promise<boolean> {
    const caps = await this.backend.getCapabilities();
    return caps.nativeAvailable;
  }

  /**
   * Opens a native Rust PDF rendering session for `filePath`.
   * Returns `null` cleanly if native rendering is unavailable or unsupported for this file,
   * signaling the caller to continue seamlessly with pdf.js fallback.
   */
  async openSession(
    filePath: string,
    password?: string,
  ): Promise<PdfDocumentSession | null> {
    if (!filePath.trim()) return null;
    const available = await this.isNativeAvailable();
    if (!available) return null;
    try {
      const opened = await this.backend.openDocument(filePath, password);
      return new PdfDocumentSession(this.backend, opened);
    } catch {
      return null;
    }
  }

  /**
   * Renders page 1 of a local PDF natively into a JPEG Data URL (for bookshelf covers)
   * using Rust's hardware Direct2D/WIC encoder + persistent disk cache without ever
   * loading `pdfjs-dist` in JavaScript.
   */
  async renderCoverDataUrl(
    filePath: string,
    targetWidth = 320,
  ): Promise<string | null> {
    const session = await this.openSession(filePath);
    if (!session) return null;
    try {
      const url = session.buildPageUrl(1, {
        targetWidth,
        format: 'jpeg',
        backgroundHex: 'ffffff',
        priority: 'normal',
      });
      if (!url) return null;
      const response = await fetch(url);
      if (!response.ok) return null;
      const blob = await response.blob();
      return await blobToDataUrl(blob);
    } catch {
      return null;
    } finally {
      // Keep persistent disk cache warm while releasing the open handle ref
      await session.dispose(false);
    }
  }

  getStats(): Promise<PdfEngineStats | null> {
    return this.backend.getStats();
  }
}

export const pdfEngineClient = new PdfEngineClient();
