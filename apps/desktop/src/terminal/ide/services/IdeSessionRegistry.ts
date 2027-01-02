/**
 * OOP IDE Open-Tab & Diagnostics Session Registry.
 *
 * Encapsulates tab LRU ordering, dirty-state tracking, and per-file diagnostic
 * counters outside `ProjectIdeWorkspace.tsx`'s view layer.
 */

export interface IdeTabRecord {
  path: string;
  dirty: boolean;
  cursorLine: number;
  cursorColumn: number;
  lastActivatedAt: number;
}

export class IdeSessionRegistry {
  private readonly tabs = new Map<string, IdeTabRecord>();
  private activePath: string | null = null;
  private readonly errorCounts = new Map<string, number>();

  openTab(path: string): IdeTabRecord {
    const existing = this.tabs.get(path);
    if (existing) {
      existing.lastActivatedAt = Date.now();
      this.activePath = path;
      return existing;
    }
    const created: IdeTabRecord = {
      path,
      dirty: false,
      cursorLine: 1,
      cursorColumn: 1,
      lastActivatedAt: Date.now(),
    };
    this.tabs.set(path, created);
    this.activePath = path;
    return created;
  }

  closeTab(path: string): string | null {
    this.tabs.delete(path);
    if (this.activePath === path) {
      let best: IdeTabRecord | null = null;
      for (const tab of this.tabs.values()) {
        if (!best || tab.lastActivatedAt > best.lastActivatedAt) {
          best = tab;
        }
      }
      this.activePath = best?.path ?? null;
    }
    return this.activePath;
  }

  markDirty(path: string, dirty: boolean): void {
    const tab = this.tabs.get(path);
    if (tab) tab.dirty = dirty;
  }

  setDiagnosticCount(path: string, count: number): void {
    if (count <= 0) this.errorCounts.delete(path);
    else this.errorCounts.set(path, count);
  }

  totalDiagnostics(): number {
    let sum = 0;
    for (const c of this.errorCounts.values()) sum += c;
    return sum;
  }

  getActivePath(): string | null {
    return this.activePath;
  }

  listTabs(): IdeTabRecord[] {
    return Array.from(this.tabs.values());
  }
}
