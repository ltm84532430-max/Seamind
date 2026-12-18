type Job = {
  payload: unknown;
  priority: number;
  done: (result: unknown) => void;
};
type Slot = {
  worker: Worker;
  job?: Job;
  timer?: ReturnType<typeof setTimeout>;
};

// One owner per graph. Replacing a graph or disposing its view invalidates
// both waiting and in-flight work. Idle workers don't pin WebView heaps.
export class WorkerPool {
  private slots = new Set<Slot>();
  private queue: Job[] = [];
  constructor(
    private create: () => Worker,
    private capacity = 3,
  ) {}
  submit(payload: unknown, done: Job['done'], priority = 1) {
    const job = { payload, done, priority };
    this.queue.push(job);
    this.queue.sort((a, b) => a.priority - b.priority);
    this.pump();
    return () => {
      this.queue = this.queue.filter((item) => item !== job);
      for (const slot of this.slots) if (slot.job === job) this.drop(slot);
      this.pump();
    };
  }
  private drop(slot: Slot) {
    clearTimeout(slot.timer);
    slot.worker.terminate();
    this.slots.delete(slot);
  }
  private finish(slot: Slot, result?: unknown) {
    const job = slot.job;
    if (!job || !this.slots.has(slot)) return;
    clearTimeout(slot.timer);
    slot.job = undefined;
    if (result == null) this.drop(slot);
    else slot.timer = setTimeout(() => this.drop(slot), 15000);
    job.done(result);
    this.pump();
  }
  private pump() {
    while (this.queue.length) {
      let slot = Array.from(this.slots).find((s) => !s.job);
      if (!slot && this.slots.size >= this.capacity) return;
      const job = this.queue.shift()!;
      if (!slot) {
        try {
          const created: Slot = { worker: this.create() };
          created.worker.onmessage = (e) => this.finish(created, e.data);
          created.worker.onerror = () => this.finish(created);
          created.worker.onmessageerror = () => this.finish(created);
          slot = created;
          this.slots.add(created);
        } catch {
          job.done(undefined);
          continue;
        }
      }
      clearTimeout(slot.timer);
      slot.job = job;
      const current = slot;
      current.timer = setTimeout(() => this.finish(current), 5000);
      try {
        current.worker.postMessage(job.payload);
      } catch {
        this.finish(current);
      }
    }
  }
}
