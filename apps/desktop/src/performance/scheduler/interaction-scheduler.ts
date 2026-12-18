import { useEffect, useMemo, type RefObject } from 'react';
import { frames } from './frame-scheduler';

// Pointer positions are replaceable. Ordered stream events are not.
export class FrameBatch<T> {
  private queue: T[] = [];
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private consume: (items: T[]) => void,
    private scheduler = frames,
  ) {}
  add(item: T) {
    this.queue.push(item);
    if (this.frame) return;
    this.frame = this.scheduler.request(null, this.flush, 0);
    // A hidden WebView may never get another animation frame.
    this.timer = setTimeout(this.flush, 100);
  }
  clear = () => {
    this.scheduler.cancel(this.frame);
    this.frame = 0;
    clearTimeout(this.timer);
    this.queue = [];
  };
  flush = () => {
    const batch = this.queue;
    this.clear();
    if (batch.length) this.consume(batch);
  };
}

export function latestFrame<T>(write: (value: T) => void, scheduler = frames) {
  let id = 0;
  let pending: T | undefined;
  const paint = () => {
    id = 0;
    if (pending !== undefined) write(pending);
  };
  const cancel = () => {
    scheduler.cancel(id);
    id = 0;
    pending = undefined;
  };
  return {
    update(value: T) {
      pending = value;
      if (!id) id = scheduler.request(null, paint, 0);
    },
    finish() {
      const last = pending;
      if (id) {
        scheduler.cancel(id);
        paint();
      }
      cancel();
      return last;
    },
    cancel,
  };
}

export function useLayoutPreview(root: RefObject<HTMLElement | null>) {
  const preview = useMemo(
    () =>
      latestFrame(
        ({
          key,
          value,
          unit = '',
        }: {
          key: string;
          value: number;
          unit?: string;
        }) => {
          const style = root.current?.style;
          style?.setProperty(key, value + unit);
        },
      ),
    [root],
  );
  useEffect(() => preview.cancel, [preview]);
  return preview;
}

const settled = new Set<() => void>();
export function afterInteraction(fn: () => void) {
  settled.add(fn);
  return () => {
    settled.delete(fn);
  };
}
let interacting = false;
export const isInteracting = () => interacting;
export function watchInteractions() {
  const root = document.documentElement;
  let timer: number | undefined;
  const settle = () => {
    if (!interacting) return;
    interacting = false;
    delete root.dataset.seamindInteracting;
    for (const fn of settled) fn();
  };
  const mark = (event: Event) => {
    if (event.type === 'pointermove' && !(event as PointerEvent).buttons)
      return;
    if (!interacting) {
      interacting = true;
      root.dataset.seamindInteracting = 'true';
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(settle, 130);
  };
  const types = ['scroll', 'wheel', 'pointermove', 'resize'];
  for (const type of types)
    window.addEventListener(type, mark, { capture: true, passive: true });
  return () => {
    for (const type of types) window.removeEventListener(type, mark, true);
    window.clearTimeout(timer);
    settle();
  };
}
