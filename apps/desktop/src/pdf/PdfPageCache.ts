/**
 * Scan-Resistant Byte-Weighted Segmented LRU (SLRU) Cache & Single-Flight Request Coalescer.
 *
 * Mirrors the Rust `seamind-pdf` SLRU cache policy on the frontend:
 * - Splits memory budget into Probationary (25%) and Protected (75%) segments so
 *   rapid thumbnail scrolling never evicts active full-resolution reading pages.
 * - Invokes `onEvict` deterministically so GPU textures (`THREE.Texture`),
 *   `ImageBitmap` handles, or `blob:` URLs are cleanly released without leaks.
 */

export interface SegmentedLruStats {
  totalEntries: number;
  protectedEntries: number;
  probationaryEntries: number;
  totalBytes: number;
  budgetBytes: number;
  hits: number;
  misses: number;
  evictions: number;
}

interface CacheEntry<V> {
  value: V;
  weight: number;
}

export class SegmentedLruCache<K, V> {
  private readonly budgetBytes: number;
  private readonly protectedBudgetBytes: number;
  private readonly probationary = new Map<K, CacheEntry<V>>();
  private readonly protectedSeg = new Map<K, CacheEntry<V>>();
  private probationaryBytes = 0;
  private protectedBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(
    budgetBytes: number,
    private readonly onEvict?: (key: K, value: V) => void,
  ) {
    this.budgetBytes = Math.max(1024, budgetBytes);
    this.protectedBudgetBytes = Math.max(
      512,
      Math.floor((this.budgetBytes * 3) / 4),
    );
  }

  get(key: K): V | undefined {
    const prot = this.protectedSeg.get(key);
    if (prot) {
      this.hits += 1;
      // Refresh MRU order within protected segment
      this.protectedSeg.delete(key);
      this.protectedSeg.set(key, prot);
      return prot.value;
    }

    const prob = this.probationary.get(key);
    if (prob) {
      this.hits += 1;
      // Promote second hit from Probationary -> Protected
      this.probationary.delete(key);
      this.probationaryBytes -= prob.weight;
      this.protectedSeg.set(key, prob);
      this.protectedBytes += prob.weight;
      this.enforceProtectedCap();
      this.enforceTotalCap();
      return prob.value;
    }

    this.misses += 1;
    return undefined;
  }

  has(key: K): boolean {
    return this.protectedSeg.has(key) || this.probationary.has(key);
  }

  set(key: K, value: V, weightBytes: number, promoteImmediately = false): void {
    const weight = Math.max(1, Math.round(weightBytes));
    if (weight > this.budgetBytes) {
      this.delete(key);
      this.onEvict?.(key, value);
      return;
    }

    // Replace existing value cleanly
    const existingProt = this.protectedSeg.get(key);
    if (existingProt) {
      this.protectedSeg.delete(key);
      this.protectedBytes -= existingProt.weight;
      if (existingProt.value !== value) {
        this.onEvict?.(key, existingProt.value);
      }
      this.protectedSeg.set(key, { value, weight });
      this.protectedBytes += weight;
      this.enforceProtectedCap();
      this.enforceTotalCap();
      return;
    }

    const existingProb = this.probationary.get(key);
    if (existingProb) {
      this.probationary.delete(key);
      this.probationaryBytes -= existingProb.weight;
      if (existingProb.value !== value) {
        this.onEvict?.(key, existingProb.value);
      }
    }

    if (promoteImmediately && weight <= this.protectedBudgetBytes) {
      this.protectedSeg.set(key, { value, weight });
      this.protectedBytes += weight;
      this.enforceProtectedCap();
    } else {
      this.probationary.set(key, { value, weight });
      this.probationaryBytes += weight;
    }
    this.enforceTotalCap();
  }

  delete(key: K): boolean {
    const prot = this.protectedSeg.get(key);
    if (prot) {
      this.protectedSeg.delete(key);
      this.protectedBytes -= prot.weight;
      this.onEvict?.(key, prot.value);
      return true;
    }
    const prob = this.probationary.get(key);
    if (prob) {
      this.probationary.delete(key);
      this.probationaryBytes -= prob.weight;
      this.onEvict?.(key, prob.value);
      return true;
    }
    return false;
  }

  deleteWhere(predicate: (key: K, value: V) => boolean): number {
    let removed = 0;
    for (const [k, entry] of Array.from(this.protectedSeg.entries())) {
      if (predicate(k, entry.value)) {
        this.protectedSeg.delete(k);
        this.protectedBytes -= entry.weight;
        this.onEvict?.(k, entry.value);
        removed += 1;
      }
    }
    for (const [k, entry] of Array.from(this.probationary.entries())) {
      if (predicate(k, entry.value)) {
        this.probationary.delete(k);
        this.probationaryBytes -= entry.weight;
        this.onEvict?.(k, entry.value);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    for (const [k, entry] of this.protectedSeg.entries()) {
      this.onEvict?.(k, entry.value);
    }
    for (const [k, entry] of this.probationary.entries()) {
      this.onEvict?.(k, entry.value);
    }
    this.protectedSeg.clear();
    this.probationary.clear();
    this.protectedBytes = 0;
    this.probationaryBytes = 0;
  }

  stats(): SegmentedLruStats {
    return {
      totalEntries: this.protectedSeg.size + this.probationary.size,
      protectedEntries: this.protectedSeg.size,
      probationaryEntries: this.probationary.size,
      totalBytes: this.protectedBytes + this.probationaryBytes,
      budgetBytes: this.budgetBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  private enforceProtectedCap(): void {
    while (this.protectedBytes > this.protectedBudgetBytes) {
      const oldestKey = this.protectedSeg.keys().next().value;
      if (oldestKey === undefined) break;
      const entry = this.protectedSeg.get(oldestKey)!;
      this.protectedSeg.delete(oldestKey);
      this.protectedBytes -= entry.weight;
      // Demote to MRU head of probationary for a second chance
      this.probationary.set(oldestKey, entry);
      this.probationaryBytes += entry.weight;
    }
  }

  private enforceTotalCap(): void {
    while (this.probationaryBytes + this.protectedBytes > this.budgetBytes) {
      const probVictim = this.probationary.keys().next().value;
      if (probVictim !== undefined) {
        const entry = this.probationary.get(probVictim)!;
        this.probationary.delete(probVictim);
        this.probationaryBytes -= entry.weight;
        this.evictions += 1;
        this.onEvict?.(probVictim, entry.value);
        continue;
      }
      const protVictim = this.protectedSeg.keys().next().value;
      if (protVictim !== undefined) {
        const entry = this.protectedSeg.get(protVictim)!;
        this.protectedSeg.delete(protVictim);
        this.protectedBytes -= entry.weight;
        this.evictions += 1;
        this.onEvict?.(protVictim, entry.value);
        continue;
      }
      break;
    }
  }
}

/**
 * Coalesces concurrent identical async operations into a single in-flight promise.
 */
export class SingleFlightPool<K, V> {
  private readonly inflight = new Map<K, Promise<V>>();

  run(key: K, task: () => Promise<V>): Promise<V> {
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = Promise.resolve()
      .then(task)
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });
    this.inflight.set(key, promise);
    return promise;
  }

  inFlightCount(): number {
    return this.inflight.size;
  }

  clear(): void {
    this.inflight.clear();
  }
}
