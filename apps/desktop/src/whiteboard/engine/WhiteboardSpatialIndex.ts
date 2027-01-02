/**
 * OOP 2D Spatial Index (Multi-Bucket R-Tree / Spatial Grid Hybrid) for Whiteboard.
 *
 * Accelerates viewport culling, marquee box selection, lasso hit-testing, and
 * point lookup from O(N) linear scans down to O(1) amortized spatial queries.
 */

import type { Point2D, Rect2D } from '../whiteboard-geometry';

export interface SpatialBoundsItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface IndexedEntry<T extends SpatialBoundsItem> {
  item: T;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  stamp: number;
}

export class WhiteboardSpatialIndex<T extends SpatialBoundsItem> {
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly buckets = new Map<string, IndexedEntry<T>[]>();
  private readonly entries = new Map<string, IndexedEntry<T>>();
  private queryStamp = 0;

  constructor(cellSize = 256) {
    this.cellSize = Math.max(32, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  rebuild(items: readonly T[]): void {
    this.buckets.clear();
    this.entries.clear();
    for (let i = 0; i < items.length; i += 1) {
      this.insert(items[i]!);
    }
  }

  insert(item: T): void {
    const minX = item.x;
    const minY = item.y;
    const maxX = item.x + Math.max(1, item.width);
    const maxY = item.y + Math.max(1, item.height);
    const entry: IndexedEntry<T> = { item, minX, minY, maxX, maxY, stamp: 0 };
    this.entries.set(item.id, entry);

    const cx0 = Math.floor(minX * this.invCellSize);
    const cx1 = Math.floor(maxX * this.invCellSize);
    const cy0 = Math.floor(minY * this.invCellSize);
    const cy1 = Math.floor(maxY * this.invCellSize);

    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cy = cy0; cy <= cy1; cy += 1) {
        const key = `${cx},${cy}`;
        const bucket = this.buckets.get(key);
        if (bucket) bucket.push(entry);
        else this.buckets.set(key, [entry]);
      }
    }
  }

  queryRect(rect: Rect2D, margin = 0): T[] {
    const qMinX = rect.x - margin;
    const qMinY = rect.y - margin;
    const qMaxX = rect.x + rect.width + margin;
    const qMaxY = rect.y + rect.height + margin;
    const cx0 = Math.floor(qMinX * this.invCellSize);
    const cx1 = Math.floor(qMaxX * this.invCellSize);
    const cy0 = Math.floor(qMinY * this.invCellSize);
    const cy1 = Math.floor(qMaxY * this.invCellSize);

    const stamp = ++this.queryStamp;
    const out: T[] = [];
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cy = cy0; cy <= cy1; cy += 1) {
        const bucket = this.buckets.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const entry = bucket[i]!;
          if (entry.stamp === stamp) continue;
          entry.stamp = stamp;
          if (
            entry.minX <= qMaxX &&
            entry.maxX >= qMinX &&
            entry.minY <= qMaxY &&
            entry.maxY >= qMinY
          ) {
            out.push(entry.item);
          }
        }
      }
    }
    return out;
  }

  queryPoint(point: Point2D, pad = 0): T[] {
    return this.queryRect(
      { x: point.x - pad, y: point.y - pad, width: pad * 2, height: pad * 2 },
      0,
    );
  }

  size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.buckets.clear();
    this.entries.clear();
  }
}
