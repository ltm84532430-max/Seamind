export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
type Entry<T> = { bounds: Bounds; item: T; order: number };
const touches = (a: Bounds, b: Bounds) =>
  a.minX <= b.maxX && a.minY <= b.maxY && a.maxX >= b.minX && a.maxY >= b.minY;
export class ViewportIndex<T> {
  private cells = new Map<string, Entry<T>[]>();
  private entries: Entry<T>[] = [];
  private wide: Entry<T>[] = [];
  constructor(private size = 512) {}
  private eachCell(b: Bounds, visit: (key: string) => void) {
    const x = Math.floor(b.minX / this.size),
      y = Math.floor(b.minY / this.size);
    const w = Math.floor(b.maxX / this.size) - x + 1,
      h = Math.floor(b.maxY / this.size) - y + 1;
    if (!(w > 0 && h > 0 && w * h <= 256)) return false;
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) visit(x + i + ',' + (y + j));
    return true;
  }
  insert(bounds: Bounds, item: T) {
    const entry = { bounds, item, order: this.entries.length };
    this.entries.push(entry);
    if (
      !this.eachCell(bounds, (key) => {
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(entry);
        else this.cells.set(key, [entry]);
      })
    )
      this.wide.push(entry);
  }
  query(bounds: Bounds) {
    const result = new Set<Entry<T>>();
    const collect = (list: Entry<T>[] | undefined) => {
      if (list)
        for (const entry of list)
          if (touches(bounds, entry.bounds)) result.add(entry);
    };
    if (this.eachCell(bounds, (key) => collect(this.cells.get(key))))
      collect(this.wide);
    else collect(this.entries);
    return Array.from(result)
      .sort((a, b) => a.order - b.order)
      .map((entry) => entry.item);
  }
}
