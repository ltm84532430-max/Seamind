import { useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

// Keep window transitions ordered even if a book is closed while entering fullscreen.
let windowTransition = Promise.resolve();

function expandDesktopWindow() {
  const appWindow = getCurrentWindow();
  let released = false;
  let owned = false;
  windowTransition = windowTransition
    .then(async () => {
      if ((await appWindow.isFullscreen()) || released) return;
      await appWindow.setFullscreen(true);
      owned = true;
    })
    .catch(() => {
      // The reader can still fill the workspace if window controls are unavailable.
    });
  return () => {
    released = true;
    windowTransition = windowTransition
      .then(async () => {
        if (owned) await appWindow.setFullscreen(false);
      })
      .catch((error) => console.warn('恢复阅读窗口失败', error));
  };
}

export function usePdfBookFullscreen(active: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'window' | 'element' | null>(null);
  const fullscreen = active && mode !== null;
  const toggle = () => {
    const node = host.current;
    if (!active || !node) return;
    if (mode) {
      setMode(null);
    } else if (
      isTauri() ||
      !document.fullscreenEnabled ||
      !node.requestFullscreen
    ) {
      setMode('window');
    } else {
      setMode('element');
      void node.requestFullscreen().catch(() => {
        setMode((current) => (current === 'element' ? 'window' : current));
      });
    }
  };

  useLayoutEffect(() => {
    if (!active) {
      setMode(null);
      return;
    }
    const node = host.current;
    if (!mode || !node) return;
    // Lift the existing reader out of clipped split panes without remounting PDF pages.
    if (mode === 'window' && node.showPopover) {
      node.popover = 'manual';
      node.showPopover();
    }
    const restore =
      mode === 'window' && isTauri() ? expandDesktopWindow() : null;
    const sync = () => {
      if (mode === 'element' && document.fullscreenElement !== node)
        setMode(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        node.querySelector('.pdf-book-menu:popover-open, dialog[open]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setMode(null);
    };
    const focus = () =>
      node
        .querySelector<HTMLElement>('.paper-reader-shell')
        ?.focus({ preventScroll: true });
    focus();
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      document.removeEventListener('fullscreenchange', sync);
      if (mode === 'element' && document.fullscreenElement === node)
        void document.exitFullscreen().catch(() => {});
      if (node.popover === 'manual') {
        node.hidePopover();
        node.removeAttribute('popover');
      }
      restore?.();
      if (node.isConnected && node.getClientRects().length) focus();
    };
  }, [active, mode]);

  return { host, fullscreen, toggle };
}
