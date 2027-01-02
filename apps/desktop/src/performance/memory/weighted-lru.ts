// Only use for data that can be reconstructed, never for dirty edits or jobs.
export class WeightedLru<K, V> {
  private data = new Map<K, { value: V; bytes: number }>();
  private total = 0;
  private budget: number;
  private sizeOf: (value: V) => number;
  private maxEntries: number;
  constructor(
    budget: number,
    sizeOf: (value: V) => number,
    maxEntries = Infinity,
  ) {
    this.budget = budget;
    this.sizeOf = sizeOf;
    this.maxEntries = maxEntries;
  }
  get bytes() {
    return this.total;
  }
  get size() {
    return this.data.size;
  }
  keys() {
    return this.data.keys();
  }
  delete(key: K) {
    const entry = this.data.get(key);
    if (!entry) return false;
    this.total -= entry.bytes;
    return this.data.delete(key);
  }
  clear() {
    this.total = 0;
    this.data.clear();
  }
  get(key: K) {
    const entry = this.data.get(key);
    if (!entry) return;
    this.data.delete(key);
    this.data.set(key, entry);
    return entry.value;
  }
  set(key: K, value: V) {
    this.delete(key);
    const bytes = Math.ceil(this.sizeOf(value));
    if (
      !Number.isFinite(bytes) ||
      bytes < 0 ||
      bytes > this.budget ||
      this.maxEntries < 1
    )
      return;
    this.data.set(key, { value, bytes });
    this.total += bytes;
    while (this.total > this.budget || this.size > this.maxEntries)
      this.delete(this.data.keys().next().value!);
  }
}
