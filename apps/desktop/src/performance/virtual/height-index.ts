// Fenwick tree. Offsets are half-open so a row on the leading boundary
// is counted exactly once, even when fractional CSS pixels accumulate.
export class HeightIndex {
  private tree: Float64Array;
  private values: Float64Array;
  constructor(
    readonly count: number,
    estimate: number,
  ) {
    this.tree = new Float64Array(count + 1);
    this.values = new Float64Array(count).fill(estimate);
    for (let i = 1; i <= count; i++) this.tree[i] = (i & -i) * estimate;
  }
  set(index: number, height: number) {
    if (
      index < 0 ||
      index >= this.count ||
      height <= 0 ||
      !Number.isFinite(height)
    )
      return 0;
    const delta = height - this.values[index];
    if (!delta) return 0;
    this.values[index] = height;
    for (let i = index + 1; i <= this.count; i += i & -i) this.tree[i] += delta;
    return delta;
  }
  offset(end: number) {
    let sum = 0;
    for (let i = Math.min(this.count, end); i > 0; i -= i & -i)
      sum += this.tree[i];
    return sum;
  }
  at(pixel: number) {
    let index = 0;
    for (
      let bit = 2 ** Math.floor(Math.log2(this.count));
      bit >= 1;
      bit >>= 1
    ) {
      const next = index + bit;
      if (next <= this.count && this.tree[next] <= pixel) {
        index = next;
        pixel -= this.tree[next];
      }
    }
    return index;
  }
}
