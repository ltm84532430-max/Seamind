/**
 * OOP Viewport, Prefix-Sum Virtualization & Directional Prefetch Layout Engine.
 *
 * Encapsulates:
 * - DPI mip-bucket width quantization matching Rust `seamind_pdf::quantize_render_width`
 * - O(log N) binary-search page offset lookups over a Float64 cumulative prefix array
 * - Asymmetric directional prefetch planning driven by reading velocity
 */

import type { PdfPageMetrics, PdfScrollWindowRange } from './types';

export const DEFAULT_PDF_PAGE_GAP = 16;
export const DEFAULT_PDF_TOP_PADDING = 20;

export class PdfLayoutEngine {
  private pageCount: number;
  private scale: number;
  private defaultHeight: number;
  private readonly gap: number;
  private readonly topPadding: number;
  private readonly pageHeights: Float64Array;
  private readonly prefixOffsets: Float64Array;
  private dirtyFromIndex = 0;

  constructor(options: {
    pageCount: number;
    scale: number;
    defaultHeight: number;
    pages?: readonly PdfPageMetrics[];
    gap?: number;
    topPadding?: number;
  }) {
    this.pageCount = Math.max(0, options.pageCount);
    this.scale = Math.max(0.1, options.scale);
    this.defaultHeight = Math.max(1, options.defaultHeight);
    this.gap = options.gap ?? DEFAULT_PDF_PAGE_GAP;
    this.topPadding = options.topPadding ?? DEFAULT_PDF_TOP_PADDING;
    this.pageHeights = new Float64Array(this.pageCount);
    this.prefixOffsets = new Float64Array(this.pageCount + 1);

    for (let i = 0; i < this.pageCount; i += 1) {
      const metric = options.pages?.[i];
      this.pageHeights[i] =
        metric && metric.height > 0 ? metric.height : this.defaultHeight;
    }
    this.rebuildOffsets(0);
  }

  /**
   * Matches `seamind_pdf::quantize_render_width` 1:1 so frontend and Rust SLRU
   * caches hit the exact same bucket keys across minor viewport resizes.
   */
  static quantizeRenderWidth(requestedPx: number): number {
    const clamped = Math.max(64, Math.min(4096, Math.round(requestedPx)));
    if (clamped <= 256) {
      return Math.ceil(clamped / 32) * 32;
    }
    if (clamped <= 1024) {
      return Math.ceil(clamped / 64) * 64;
    }
    return Math.ceil(clamped / 128) * 128;
  }

  /**
   * Asymmetric directional prefetch plan (1-based page numbers).
   * Reading forward prioritizes `[cur+1, cur+2, cur-1, ...]`;
   * reading backward prioritizes `[cur-1, cur-2, cur+1, ...]`.
   */
  static computeDirectionalPrefetch(
    currentPage: number,
    previousPage: number | null,
    pageCount: number,
    radius = 2,
  ): number[] {
    if (pageCount <= 0 || radius <= 0) return [];
    const cur = Math.max(1, Math.min(pageCount, currentPage));
    const dir = previousPage !== null && previousPage > cur ? -1 : 1;
    const plan: number[] = [];
    const add = (candidate: number) => {
      if (
        candidate >= 1 &&
        candidate <= pageCount &&
        candidate !== cur &&
        !plan.includes(candidate)
      ) {
        plan.push(candidate);
      }
    };

    add(cur + dir);
    if (radius >= 2) add(cur + dir * 2);
    add(cur - dir);
    for (let step = 3; step <= radius + 1; step += 1) {
      add(cur + dir * step);
    }
    if (radius >= 2) add(cur - dir * 2);
    return plan;
  }

  setScale(scale: number): void {
    const clamped = Math.max(0.1, scale);
    if (Math.abs(clamped - this.scale) < 1e-6) return;
    this.scale = clamped;
    this.dirtyFromIndex = 0;
  }

  setMeasuredHeight(pageNumber: number, naturalHeight: number): void {
    const idx = pageNumber - 1;
    if (idx < 0 || idx >= this.pageCount || naturalHeight <= 0) return;
    if (Math.abs(this.pageHeights[idx]! - naturalHeight) < 0.25) return;
    this.pageHeights[idx] = naturalHeight;
    if (idx < this.dirtyFromIndex) {
      this.dirtyFromIndex = idx;
    }
  }

  getTotalHeight(): number {
    this.ensureFresh();
    if (this.pageCount === 0) return 0;
    return Math.max(0, this.prefixOffsets[this.pageCount]! - this.gap);
  }

  offsetForPage(pageNumber: number): number {
    this.ensureFresh();
    if (this.pageCount === 0) return 0;
    const idx = Math.max(0, Math.min(this.pageCount - 1, pageNumber - 1));
    return this.prefixOffsets[idx]!;
  }

  /** O(log N) binary search locating the 1-based page covering `offsetPx`. */
  pageAtOffset(offsetPx: number): number {
    this.ensureFresh();
    if (this.pageCount <= 0) return 1;
    let lo = 0;
    let hi = this.pageCount - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.prefixOffsets[mid]! <= offsetPx) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  computeScrollWindow(
    scrollTop: number,
    viewportHeight: number,
    overscan = 3,
  ): PdfScrollWindowRange {
    this.ensureFresh();
    if (this.pageCount <= 0) return { start: 1, end: 0 };
    const first = this.pageAtOffset(Math.max(0, scrollTop - this.topPadding));
    const last = this.pageAtOffset(
      Math.max(0, scrollTop - this.topPadding + viewportHeight),
    );
    return {
      start: Math.max(1, first - overscan),
      end: Math.min(this.pageCount, last + overscan),
    };
  }

  computeSpacers(windowRange: PdfScrollWindowRange): {
    top: number;
    bottom: number;
  } {
    this.ensureFresh();
    if (this.pageCount <= 0 || windowRange.end < windowRange.start) {
      return { top: 0, bottom: 0 };
    }
    const total = this.prefixOffsets[this.pageCount]! - this.gap;
    const lastEnd = this.prefixOffsets[windowRange.end]! - this.gap;
    return {
      top: this.prefixOffsets[windowRange.start - 1]!,
      bottom: Math.max(0, total - lastEnd),
    };
  }

  private ensureFresh(): void {
    if (this.dirtyFromIndex < this.pageCount) {
      this.rebuildOffsets(this.dirtyFromIndex);
    }
  }

  private rebuildOffsets(fromIndex: number): void {
    const start = Math.max(0, fromIndex);
    if (start === 0) {
      this.prefixOffsets[0] = 0;
    }
    for (let i = start; i < this.pageCount; i += 1) {
      const scaledH = Math.max(1, this.pageHeights[i]! * this.scale);
      this.prefixOffsets[i + 1] = this.prefixOffsets[i]! + scaledH + this.gap;
    }
    this.dirtyFromIndex = this.pageCount;
  }
}
