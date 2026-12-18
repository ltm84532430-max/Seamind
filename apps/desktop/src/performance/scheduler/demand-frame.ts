import type { ActiveWorkspace } from '../../app/app-storage';
import { frames } from './frame-scheduler';
import { ResourceRegistry } from '../lifecycle/resource-registry';

export function demandFrame(
  scope: ActiveWorkspace,
  draw: () => boolean,
  scheduler = frames,
) {
  let id = 0;
  let disposed = false;
  const invalidate = () => {
    if (disposed || id) return;
    id = scheduler.request(scope, () => {
      id = 0;
      if (draw()) invalidate();
    });
  };
  return {
    invalidate,
    dispose() {
      disposed = true;
      scheduler.cancel(id);
    },
  };
}

export function bindViewport(host: HTMLElement, draw: () => boolean) {
  const resources = new ResourceRegistry();
  const frame = demandFrame('math', draw);
  resources.add(() => frame.dispose());
  // Capture before OrbitControls or an overlay can consume the event.
  for (const event of [
    'pointermove',
    'pointerdown',
    'pointerup',
    'pointerleave',
    'wheel',
    'click',
    'keydown',
  ]) {
    host.addEventListener(event, frame.invalidate, {
      capture: true,
      passive: true,
    });
    resources.add(() =>
      host.removeEventListener(event, frame.invalidate, true),
    );
  }
  frame.invalidate();
  return { invalidate: frame.invalidate, dispose: () => resources.dispose() };
}
