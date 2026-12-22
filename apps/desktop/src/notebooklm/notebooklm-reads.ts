type Section = 'sources' | 'notes' | 'artifacts' | 'overview';

// The current notebook already owns the data in React state. Only retain the
// freshness and identity of its four reads, never a second copy of the data.
export class NotebookReads {
  private current = new Map<Section, { until: number }>();

  clear() {
    this.current.clear();
  }

  invalidate(section: Section) {
    this.current.delete(section);
  }

  async read<T>(
    section: Section,
    load: () => Promise<T>,
    apply: (data: T) => void,
    onError: (err: unknown) => void,
    options: {
      force?: boolean;
      loading?: (busy: boolean) => void;
      freshMs?: number;
    } = {},
  ) {
    if (!options.force && (this.current.get(section)?.until ?? 0) > Date.now())
      return;
    const request = { until: Infinity };
    this.current.set(section, request);
    options.loading?.(true);
    try {
      const value = await load();
      if (this.current.get(section) !== request) return;
      request.until = Date.now() + (options.freshMs ?? 30_000);
      apply(value);
    } catch (err) {
      if (this.current.get(section) !== request) return;
      request.until = 0;
      onError(err);
    } finally {
      if (this.current.get(section) === request) options.loading?.(false);
    }
  }
}
