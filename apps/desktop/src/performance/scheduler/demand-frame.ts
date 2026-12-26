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

export function bindViewport(
  host: HTMLElement,
  draw: () => boolean,
  { invalidateOnHover = true } = {},
) {
  const resources = new ResourceRegistry();
  const frame = demandFrame('math', draw);
  resources.add(() => frame.dispose());
  const invalidateForInput = (event: Event) => {
    if (
      !invalidateOnHover &&
      event.type === 'pointermove' &&
      !(event as PointerEvent).buttons
    )
      return;
    frame.invalidate();
  };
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
    host.addEventListener(event, invalidateForInput, {
      capture: true,
      passive: true,
    });
    resources.add(() =>
      host.removeEventListener(event, invalidateForInput, true),
    );
  }
  frame.invalidate();
  return { invalidate: frame.invalidate, dispose: () => resources.dispose() };
}
