import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { LabCheckIcon } from '../CodeLabIcons';

/* ==========================================================================
   Seamind CodeLab — Institutional Dropdown / Popover Menu Primitive
   Replaces raw browser <select> controls and button-wall action bars.
   ========================================================================== */

export interface CodeLabDropdownProps {
  trigger: ReactNode;
  triggerClassName?: string;
  triggerTitle?: string;
  triggerAriaLabel?: string;
  disabled?: boolean;
  align?: 'left' | 'right';
  placement?: 'down' | 'up';
  menuMinWidth?: number;
  menuClassName?: string;
  onOpenChange?: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}

export function CodeLabDropdown({
  trigger,
  triggerClassName = 'cl-btn',
  triggerTitle,
  triggerAriaLabel,
  disabled = false,
  align = 'left',
  placement = 'down',
  menuMinWidth = 156,
  menuClassName,
  onOpenChange,
  children,
}: CodeLabDropdownProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const setOpenSafe = useCallback(
    (next: boolean) => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  const close = useCallback(() => setOpenSafe(false), [setOpenSafe]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) {
        setOpenSafe(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setOpenSafe(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, setOpenSafe]);

  return (
    <div
      ref={rootRef}
      className={`cl-dropdown-root${open ? ' is-open' : ''}`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`${triggerClassName}${open ? ' is-open' : ''}`}
        disabled={disabled}
        title={triggerTitle}
        aria-label={triggerAriaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => {
          e.stopPropagation();
          setOpenSafe(!open);
        }}
      >
        {trigger}
      </button>

      {open && (
        <div
          className={`cl-menu-popover is-align-${align} is-place-${placement}${menuClassName ? ` ${menuClassName}` : ''}`}
          role="menu"
          style={{ minWidth: `${menuMinWidth}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export interface CodeLabMenuItemProps {
  label: string;
  hint?: string;
  icon?: ReactNode;
  dotColor?: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export function CodeLabMenuItem({
  label,
  hint,
  icon,
  dotColor,
  active = false,
  danger = false,
  disabled = false,
  onSelect,
}: CodeLabMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={`cl-menu-item${active ? ' is-active' : ''}${danger ? ' is-danger' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <span className="cl-menu-item-lead">
        {dotColor && (
          <span
            className="cl-menu-dot"
            style={{ backgroundColor: dotColor }}
            aria-hidden="true"
          />
        )}
        {icon && <span className="cl-menu-icon">{icon}</span>}
        <span className="cl-menu-label">{label}</span>
      </span>
      <span className="cl-menu-item-trail">
        {hint && <span className="cl-menu-hint">{hint}</span>}
        {active && <LabCheckIcon size={11} />}
      </span>
    </button>
  );
}
