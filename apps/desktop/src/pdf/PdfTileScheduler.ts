/**
 * OOP High-Zoom Sub-Page PDF Tile Scheduler.
 *
 * When a user zooms past 220% (or target pixel width > 2048px), rendering a single
 * monolithic 4096×5400 PNG wastes RAM and stalls decode. `PdfTileScheduler` partitions
 * the page into crisp 2×2 or 3×3 normalized `PdfTileRect` cells mapped 1:1 onto Rust
 * WinRT `SetSourceRect` hardware sub-page rasterization and composites them onto `<canvas>`.
 */

import type { PdfDocumentSession } from './PdfDocumentSession';
import type { PdfTileRect } from './types';

export interface ScheduledTile {
  col: number;
  row: number;
  rect: PdfTileRect;
  destX: number;
  destY: number;
  destWidth: number;
  destHeight: number;
}

export class PdfTileScheduler {
  /** Threshold width (device pixels) above which sub-page hardware tiling activates. */
  static readonly TILE_THRESHOLD_PX = 2048;

  static shouldUseTiling(targetPixelWidth: number): boolean {
    return targetPixelWidth > PdfTileScheduler.TILE_THRESHOLD_PX;
  }

  static computeGrid(
    canvasWidth: number,
    canvasHeight: number,
  ): { cols: number; rows: number; tiles: ScheduledTile[] } {
    const cols = canvasWidth > 3200 ? 3 : 2;
    const rows = canvasHeight > 3200 ? 3 : 2;
    const tiles: ScheduledTile[] = [];

    for (let r = 0; r < rows; r += 1) {
      const y0 = r / rows;
      const y1 = (r + 1) / rows;
      const destY = Math.floor(y0 * canvasHeight);
      const destYEnd = Math.floor(y1 * canvasHeight);
      for (let c = 0; c < cols; c += 1) {
        const x0 = c / cols;
        const x1 = (c + 1) / cols;
        const destX = Math.floor(x0 * canvasWidth);
        const destXEnd = Math.floor(x1 * canvasWidth);
        tiles.push({
          col: c,
          row: r,
          rect: {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
          },
          destX,
          destY,
          destWidth: Math.max(1, destXEnd - destX),
          destHeight: Math.max(1, destYEnd - destY),
        });
      }
    }
    return { cols, rows, tiles };
  }

  /**
   * Renders all sub-page tiles concurrently via Rust `seamind-pdf` (`SetSourceRect`)
   * and composites each tile onto `context` as soon as it arrives.
   */
  static async renderTiledToCanvas(
    session: PdfDocumentSession,
    pageNumber: number,
    canvasWidth: number,
    canvasHeight: number,
    context: CanvasRenderingContext2D,
    options: {
      backgroundHex?: string;
      signal?: AbortSignal;
    } = {},
  ): Promise<void> {
    const { tiles } = PdfTileScheduler.computeGrid(canvasWidth, canvasHeight);
    const bg = options.backgroundHex ?? 'ffffff';
    context.fillStyle = bg.startsWith('#') ? bg : `#${bg}`;
    context.fillRect(0, 0, canvasWidth, canvasHeight);

    await Promise.all(
      tiles.map(async (tile) => {
        const rendered = await session.renderPageBitmap({
          pageNumber,
          targetWidth: tile.destWidth,
          format: 'png',
          backgroundHex: bg,
          priority: 'high',
          tile: tile.rect,
          signal: options.signal,
        });
        if (options.signal?.aborted) {
          rendered.bitmap.close();
          return;
        }
        context.drawImage(
          rendered.bitmap,
          tile.destX,
          tile.destY,
          tile.destWidth,
          tile.destHeight,
        );
        rendered.bitmap.close();
      }),
    );
  }
}
