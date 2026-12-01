/** Serializes writes, including manual flushes and board switches. A failed write
 * rejects its caller without preventing later retries. */
export class WhiteboardSaveQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(write: () => Promise<T>): Promise<T> {
    const next = this.tail.then(write);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
