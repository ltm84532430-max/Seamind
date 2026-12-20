import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

export function readPreference(key: string, fallback: number) {
  try {
    const value = localStorage.getItem('seamind.stepTutor.' + key);
    return value != null && Number.isFinite(Number(value))
      ? Number(value)
      : fallback;
  } catch {
    return fallback;
  }
}
export function savePreference(key: string, value: number) {
  try {
    localStorage.setItem('seamind.stepTutor.' + key, String(value));
  } catch {
    /* Private browsing */
  }
}

export function usePanelWidth(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, ref]);
  return width;
}

export function useStoredWidth(key: string, fallback: number) {
  const [width, setWidth] = useState(() => readPreference(key, fallback));
  useEffect(() => {
    const timer = window.setTimeout(() => savePreference(key, width), 180);
    return () => window.clearTimeout(timer);
  }, [key, width]);
  return [width, setWidth] as const;
}

export function SplitGrip({
  right = false,
  value,
  min,
  max,
  onChange,
}: {
  right?: boolean;
  value: number;
  min: number;
  max: number;
  onChange: (w: number) => void;
}) {
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);
  const apply = (delta: number) =>
    onChange(
      Math.min(
        max,
        Math.max(min, (drag?.width ?? value) + (right ? -delta : delta)),
      ),
    );
  return (
    <div
      role="separator"
      aria-label={right ? '调整助教宽度' : '调整代码栏宽度'}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className={'st-split-grip' + (drag ? ' is-moving' : '')}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x: e.clientX, width: value });
      }}
      onPointerMove={(e) => {
        if (drag) apply(e.clientX - drag.x);
      }}
      onLostPointerCapture={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        apply(e.key === 'ArrowLeft' ? -16 : 16);
      }}
      onDoubleClick={() => onChange(right ? 380 : 0)}
      title="拖动调整宽度，双击重置"
    />
  );
}
