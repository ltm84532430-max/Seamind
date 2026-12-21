import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AtlasIcon } from './ArchitectureIcon';

export function ArchMenu({
  label,
  trigger,
  children,
  align = 'end',
  active = false,
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'end';
  active?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    function leave(e: Event) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        ref.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('pointerdown', leave, true);
    document.addEventListener('focusin', leave);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', leave, true);
      document.removeEventListener('focusin', leave);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={ref} className={'arch-menu' + (active ? ' has-filter' : '')}>
      <button
        type="button"
        className="arch-trigger"
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          role="group"
          aria-label={label}
          className={'arch-popup align-' + align}
          onClick={(e) => {
            if ((e.target as Element).closest('button:not([data-keep-open])'))
              setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export const PanelState = createContext<ReturnType<typeof usePanelState>>({
  workspace: { current: null },
  hidden: false,
  setHidden: () => {},
  width: 292,
  setWidth: () => {},
});
export function usePanelState() {
  const workspace = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // A temporarily collapsed narrow drawer does not change desktop preferences.
  useLayoutEffect(() => {
    const target = workspace.current;
    if (!target) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0)
        setCompact(entry.contentRect.width <= 940);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const [collapsed, update] = useState(() => {
    try {
      return (
        localStorage.getItem('seamind.architecture.inspectorHidden') === '1'
      );
    } catch {
      return false;
    }
  });
  function setHidden(value: boolean) {
    if (compact) {
      setDrawerOpen(!value);
      return;
    }
    update(value);
    try {
      localStorage.setItem(
        'seamind.architecture.inspectorHidden',
        value ? '1' : '0',
      );
    } catch {
      /* session only */
    }
  }
  const [width, setWidth] = useState(savedWidth);
  return {
    workspace,
    hidden: compact ? !drawerOpen : collapsed,
    setHidden,
    width,
    setWidth,
  };
}
export function PanelToggle() {
  const { hidden, setHidden } = useContext(PanelState);
  const label = hidden ? '展开侧栏' : '收起侧栏';
  return (
    <button
      type="button"
      className="arch-side-toggle"
      aria-expanded={!hidden}
      title={label}
      aria-label={label}
      onClick={() => setHidden(!hidden)}
    >
      <AtlasIcon name="panel" />
    </button>
  );
}
const widthKey = 'seamind.architecture.inspectorWidth';
const clamp = (value: number) => Math.min(460, Math.max(248, value));
function savedWidth() {
  try {
    const n = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(n) && n > 0) return clamp(n);
  } catch {
    /* default */
  }
  return 292;
}
export function ArchPanel({ children }: { children: ReactNode }) {
  const { hidden, width, setWidth } = useContext(PanelState);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; initial: number } | null>(null);
  function commit(n: number) {
    const next = clamp(Math.round(n));
    setWidth(next);
    try {
      localStorage.setItem(widthKey, String(next));
    } catch {
      /* session only */
    }
  }
  return (
    <aside
      className="arch-inspector"
      hidden={hidden}
      ref={panel}
      style={{ width }}
      aria-label="架构侧栏"
    >
      <div
        className="arch-resize"
        tabIndex={0}
        role="separator"
        aria-label="调整架构侧栏宽度"
        aria-valuenow={width}
        aria-valuemin={248}
        aria-valuemax={460}
        aria-orientation="vertical"
        onDoubleClick={() => commit(292)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            commit(width + (e.key === 'ArrowLeft' ? 12 : -12));
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            initial: panel.current?.offsetWidth ?? width,
          };
        }}
        onPointerMove={(e) => {
          if (drag.current && panel.current)
            panel.current.style.width =
              clamp(drag.current.initial + drag.current.x - e.clientX) + 'px';
        }}
        onLostPointerCapture={() => {
          if (drag.current && panel.current)
            commit(parseFloat(panel.current.style.width));
          drag.current = null;
        }}
      />
      {children}
    </aside>
  );
}
