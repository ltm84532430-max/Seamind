import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

export function useCompactTaskWorkspace(ref: RefObject<HTMLDivElement | null>) {
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const resize = () => {
      const width = root.clientWidth;
      if (width > 0) setCompact(width < 800);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    return () => observer.disconnect();
  }, [ref]);
  return compact;
}

export function useTaskSidebarLayout(
  compact: boolean,
  collapsed: boolean,
  toggleSaved: () => void,
) {
  const [overlay, setOverlay] = useState(false);
  useEffect(() => {
    if (!compact) setOverlay(false);
  }, [compact]);
  const closeOverlay = useCallback(() => setOverlay(false), []);
  const expand = useCallback(() => {
    if (compact) setOverlay(true);
    else if (collapsed) toggleSaved();
  }, [compact, collapsed, toggleSaved]);
  const toggle = useCallback(() => {
    if (compact) setOverlay((open) => !open);
    else toggleSaved();
  }, [compact, toggleSaved]);
  return {
    showRail: compact || collapsed,
    showSidebar: compact ? overlay : !collapsed,
    overlay: compact && overlay,
    closeOverlay,
    expand,
    toggle,
  };
}
