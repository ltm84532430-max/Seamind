/**
 * OOP Texture Provider bridging `PdfDocumentSession` (Rust Native Engine) and
 * `PDFDocumentProxy` (pdf.js fallback) to Three.js GPU textures for `FolioPdfBook3D`.
 *
 * Extracted out of `FolioPdfBook3D.tsx` to uphold Single Responsibility & Dependency
 * Inversion, while upgrading texture cache eviction to scan-resistant byte-weighted SLRU.
 */

import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import * as THREE from 'three';
import type { PdfDocumentSession } from './PdfDocumentSession';
import { SegmentedLruCache } from './PdfPageCache';

interface CachedPageTexture {
  texture: THREE.Texture;
  scale: number;
  width: number;
  height: number;
}

interface PendingTextureJob {
  scale: number;
  abortController: AbortController;
  pdfJsTask: RenderTask | null;
  cancelled: boolean;
}

/** 64 MiB GPU texture budget (~8–12 crisp HiDPI book pages kept warm in SLRU). */
const DEFAULT_TEXTURE_BUDGET_BYTES = 64 * 1024 * 1024;
const FOLIO_WARM_PAPER_HEX = 'fcfaf4';

export class PdfTextureProvider {
  private readonly cache: SegmentedLruCache<number, CachedPageTexture>;
  private readonly inflight = new Map<number, PendingTextureJob>();
  private disposed = false;

  constructor(
    private readonly pdf: PDFDocumentProxy,
    private readonly nativeSession: PdfDocumentSession | null,
    private readonly maxAnisotropy: number,
    private readonly onTextureReady: (pageNumber: number) => void,
    budgetBytes = DEFAULT_TEXTURE_BUDGET_BYTES,
  ) {
    this.cache = new SegmentedLruCache<number, CachedPageTexture>(
      budgetBytes,
      (_page, entry) => {
        const img = entry.texture.image as
          ImageBitmap | HTMLCanvasElement | undefined;
        entry.texture.dispose();
        if (img && 'close' in img && typeof img.close === 'function') {
          try {
            img.close();
          } catch {
            // Already closed
          }
        }
      },
    );
  }

  get(pageNumber: number): THREE.Texture | null {
    return this.cache.get(pageNumber)?.texture ?? null;
  }

  request(
    pageNumber: number,
    desiredScale: number,
    pageCount: number,
    promoteImmediately = false,
  ): void {
    if (this.disposed || pageNumber < 1 || pageNumber > pageCount) return;

    const existing = this.cache.get(pageNumber);
    if (existing && existing.scale >= desiredScale - 0.15) {
      return;
    }

    const pending = this.inflight.get(pageNumber);
    if (pending && pending.scale >= desiredScale - 0.15) return;
    if (pending) {
      pending.cancelled = true;
      pending.abortController.abort();
      try {
        pending.pdfJsTask?.cancel();
      } catch {
        // Ignore cancel errors
      }
      this.inflight.delete(pageNumber);
    }

    const job: PendingTextureJob = {
      scale: desiredScale,
      abortController: new AbortController(),
      pdfJsTask: null,
      cancelled: false,
    };
    this.inflight.set(pageNumber, job);

    void this.renderTexture(pageNumber, desiredScale, promoteImmediately, job);
  }

  private async renderTexture(
    pageNumber: number,
    scale: number,
    promoteImmediately: boolean,
    job: PendingTextureJob,
  ): Promise<void> {
    try {
      // Primary path: Rust Native Direct2D hardware rasterizer -> ImageBitmap -> THREE.Texture
      if (this.nativeSession && !this.nativeSession.isDisposed()) {
        const metric = this.nativeSession.getPageMetrics(pageNumber);
        const naturalWidth = metric?.width ?? 612;
        const targetWidth = Math.max(
          256,
          Math.min(2400, Math.round(naturalWidth * scale)),
        );
        try {
          const rendered = await this.nativeSession.renderPageBitmap({
            pageNumber,
            targetWidth,
            format: 'png',
            backgroundHex: FOLIO_WARM_PAPER_HEX,
            priority: promoteImmediately ? 'critical' : 'high',
            signal: job.abortController.signal,
          });
          if (this.disposed || job.cancelled) {
            rendered.bitmap.close();
            return;
          }
          const texture = new THREE.Texture(rendered.bitmap);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = Math.min(8, this.maxAnisotropy);
          texture.minFilter = THREE.LinearMipmapLinearFilter;
          texture.magFilter = THREE.LinearFilter;
          texture.generateMipmaps = true;
          texture.needsUpdate = true;

          const approxGpuBytes = rendered.width * rendered.height * 4;
          this.cache.set(
            pageNumber,
            {
              texture,
              scale,
              width: rendered.width,
              height: rendered.height,
            },
            approxGpuBytes,
            promoteImmediately,
          );
          this.onTextureReady(pageNumber);
          return;
        } catch (err) {
          if (this.disposed || job.cancelled) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          // Fall through seamlessly to pdf.js fallback below
        }
      }

      // Fallback path: pdf.js Canvas2D rasterization -> THREE.CanvasTexture
      const page = await this.pdf.getPage(pageNumber);
      if (this.disposed || job.cancelled) return;

      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, Math.floor(viewport.width));
      canvas.height = Math.max(2, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      ctx.fillStyle = `#${FOLIO_WARM_PAPER_HEX}`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const task = page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      });
      job.pdfJsTask = task;
      await task.promise;

      if (this.disposed || job.cancelled) {
        canvas.width = 1;
        canvas.height = 1;
        return;
      }

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, this.maxAnisotropy);
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;

      const approxGpuBytes = canvas.width * canvas.height * 4;
      this.cache.set(
        pageNumber,
        {
          texture,
          scale,
          width: canvas.width,
          height: canvas.height,
        },
        approxGpuBytes,
        promoteImmediately,
      );
      this.onTextureReady(pageNumber);
    } catch {
      // Cancelled render task or transient failure
    } finally {
      if (this.inflight.get(pageNumber) === job) {
        this.inflight.delete(pageNumber);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const pending of this.inflight.values()) {
      pending.cancelled = true;
      pending.abortController.abort();
      try {
        pending.pdfJsTask?.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
    this.inflight.clear();
    this.cache.clear();
  }
}
