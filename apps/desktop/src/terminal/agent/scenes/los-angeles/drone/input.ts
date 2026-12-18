import type { WorldHandle } from '../../core/contracts';
const codes = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'Space',
  'KeyR',
  'KeyH',
  'Escape',
]);

// Scope the controls to this stage. A click captures the mouse, dragging also works in WebViews without pointer lock.
export function flightControls(
  stage: HTMLElement,
  engine: WorldHandle,
  exit: () => void,
  toggle: () => void,
  lock: (on: boolean) => void,
) {
  let holding = false,
    locked = false;
  const onLock = () => {
    if (document.pointerLockElement === stage) {
      locked = true;
      lock(true);
    } else if (locked) {
      locked = false;
      lock(false);
      if (!document.hidden && document.hasFocus()) exit();
    }
  };
  const onMouse = (e: MouseEvent) => {
    if (!locked) return;
    engine.orbitBy(
      e.movementX / Math.max(1, stage.clientWidth),
      e.movementY / Math.max(1, stage.clientHeight),
    );
  };
  const onClick = (e: MouseEvent) => {
    if (
      locked ||
      holding ||
      !document.hasFocus() ||
      (e.target as HTMLElement).closest('button,.ag-rio-hud')
    )
      return;
    try {
      stage.requestPointerLock?.()?.catch(() => lock(false));
    } catch {
      lock(false);
    }
  };
  const onDown = () => {
    holding = false;
  };
  const onDrag = (e: PointerEvent) => {
    if (e.buttons === 1 && Math.abs(e.movementX) + Math.abs(e.movementY) > 1)
      holding = true;
  };
  const clear = () => {
    engine.hover?.();
    if (locked) {
      locked = false;
      lock(false);
      document.exitPointerLock?.();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const down = e.type === 'keydown';
    if (
      e.isComposing ||
      !codes.has(e.code) ||
      (down && (e.altKey || e.metaKey))
    )
      return;
    if (e.code === 'Space' && (e.target as HTMLElement).closest('button'))
      return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.code === 'Escape') {
      if (down) exit();
    } else if (e.code === 'KeyH') {
      if (down) toggle();
    } else engine.droneInput?.(e.code, down);
  };
  const controller = new AbortController();
  const { signal } = controller;
  stage.addEventListener('keydown', onKey, { capture: true, signal });
  stage.addEventListener('keyup', onKey, { capture: true, signal });
  stage.addEventListener('pointerdown', onDown, { signal });
  stage.addEventListener('pointermove', onDrag, { signal });
  stage.addEventListener('click', onClick, { signal });
  stage.addEventListener('focusout', clear, { signal });
  window.addEventListener('blur', clear, { signal });
  document.addEventListener('pointerlockchange', onLock, { signal });
  document.addEventListener('mousemove', onMouse, { signal });
  return () => {
    controller.abort();
    clear();
  };
}
