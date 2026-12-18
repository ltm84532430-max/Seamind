// Own cancellable resources, including jobs still waiting for their first frame.
export class ResourceRegistry {
  private cleanups = new Set<() => void>();
  private closed = false;
  add(dispose: () => void) {
    if (this.closed) dispose();
    else this.cleanups.add(dispose);
    return () => this.cleanups.delete(dispose);
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const fn of [...this.cleanups].reverse()) {
      try {
        fn();
      } catch (error) {
        console.error('Resource cleanup failed', error);
      }
    }
    this.cleanups.clear();
  }
}
