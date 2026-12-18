import { frames } from '../scheduler/frame-scheduler';
import { ResourceRegistry } from '../lifecycle/resource-registry';
import { runtime } from '../lifecycle/workspace-runtime';
import { useWorkspaceStore } from '../../stores/use-workspace-store';
export function installPerformanceReport() {
  const resources = new ResourceRegistry();
  const metrics = new Map<string, number[]>();
  const add = (name: string, value: number) => {
    let samples = metrics.get(name);
    if (!samples) {
      samples = [];
      metrics.set(name, samples);
    }
    if (samples.length >= 1024) samples.splice(0, 256);
    samples.push(value);
  };
  for (const type of ['longtask', 'event', 'measure']) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        add(type === 'measure' ? e.name : type, e.duration);
    });
    observer.observe({
      type,
      durationThreshold: 16,
    } as PerformanceObserverInit);
    resources.add(() => observer.disconnect());
  }
  let handle = 0,
    last = 0;
  const sample = (now: number) => {
    if (last && now - last < 1000) add('frame', now - last);
    last = now;
    handle = requestAnimationFrame(sample);
  };
  const start = () => {
    if (!handle) handle = requestAnimationFrame(sample);
  };
  const stop = () => {
    cancelAnimationFrame(handle);
    handle = last = 0;
  };
  resources.add(stop);
  const api = {
    start,
    stop,
    reset: () => metrics.clear(),
    report: () => {
      const result = Object.fromEntries(
        [...metrics].map(([key, times]) => {
          const t = times.slice().sort((a, b) => a - b);
          return [
            key,
            {
              count: t.length,
              p95: t[Math.ceil(t.length * 0.95) - 1],
              max: t[t.length - 1],
              average: t.reduce((a, b) => a + b, 0) / t.length,
            },
          ];
        }),
      );
      return {
        result,
        activeFrames: frames.pending,
        canvases: document.querySelectorAll('canvas').length,
        domNodes: document.getElementsByTagName('*').length,
        heapBytes: (
          performance as Performance & { memory?: { usedJSHeapSize: number } }
        ).memory?.usedJSHeapSize,
        workspaces: Object.fromEntries(
          Object.keys(useWorkspaceStore.getState().opened).map((id) => [
            id,
            runtime.phase(id as Parameters<typeof runtime.phase>[0]),
          ]),
        ),
      };
    },
  };
  const host = window as Window & { seamindPerformance?: typeof api };
  host.seamindPerformance = api;
  return () => {
    resources.dispose();
    delete host.seamindPerformance;
  };
}
