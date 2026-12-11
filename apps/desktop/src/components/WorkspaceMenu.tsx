import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './workspace-menu.css';

// The native popover stays above clipped calendars and split document panes.
export function WorkspaceMenu({
  label,
  trigger = '⋯',
  triggerClassName,
  align = 'end',
  panelClassName,
  details,
  children,
}: {
  label: string;
  trigger?: ReactNode;
  triggerClassName?: string;
  align?: 'start' | 'end';
  panelClassName?: string;
  details?: ReadonlyArray<{ label: string; content: ReactNode }>;
  children: ReactNode;
}) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const detailBack = useRef<HTMLButtonElement>(null);
  const previousDetail = useRef<string | null>(null);
  const [detailLabel, setDetailLabel] = useState<string | null>(null);
  const detail = details?.find(({ label }) => label === detailLabel);
  const activeDetailLabel = detail?.label;

  useLayoutEffect(() => {
    const button = anchor.current!;
    const menu = panel.current!;
    let resize: ResizeObserver | null = null;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const { clientWidth: width, clientHeight: height } =
        document.documentElement;
      const top =
        rect.bottom + menu.offsetHeight + 13 <= height
          ? rect.bottom + 5
          : rect.top - menu.offsetHeight - 5;
      const left =
        align === 'start' ? rect.left : rect.right - menu.offsetWidth;
      menu.style.left = `${Math.max(8, Math.min(left, width - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(top, height - menu.offsetHeight - 8))}px`;
    };
    const stop = () => {
      resize?.disconnect();
      resize = null;
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
    const onToggle = () => {
      const open = menu.matches(':popover-open');
      button.setAttribute('aria-expanded', String(open));
      stop();
      if (!open) {
        setDetailLabel(null);
        previousDetail.current = null;
        return;
      }
      place();
      resize = new ResizeObserver(place);
      resize.observe(menu);
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
      const current = menu.querySelector<HTMLButtonElement>(
        'button[role="menuitemradio"][aria-checked="true"]:not(:disabled)',
      );
      (
        current ??
        menu.querySelector<HTMLButtonElement>('button:not(:disabled)')
      )?.focus({ preventScroll: true });
    };
    menu.addEventListener('toggle', onToggle);
    return () => {
      menu.removeEventListener('toggle', onToggle);
      stop();
    };
  }, [align]);

  useLayoutEffect(() => {
    const menu = panel.current;
    if (!menu?.matches(':popover-open')) return;
    if (activeDetailLabel) {
      previousDetail.current = activeDetailLabel;
      detailBack.current?.focus({ preventScroll: true });
    } else if (previousDetail.current) {
      [...menu.querySelectorAll<HTMLButtonElement>('[data-menu-detail]')]
        .find((button) => button.dataset.menuDetail === previousDetail.current)
        ?.focus({ preventScroll: true });
    }
  }, [activeDetailLabel]);

  const close = () => {
    panel.current?.hidePopover();
    anchor.current?.focus({ preventScroll: true });
  };

  return (
    <div className="workspace-menu">
      <button
        ref={anchor}
        type="button"
        className={[
          'workspace-menu-trigger',
          trigger === '⋯' && 'is-icon',
          triggerClassName,
        ]
          .filter(Boolean)
          .join(' ')}
        aria-haspopup="menu"
        aria-expanded={false}
        aria-controls={id}
        aria-label={label}
        title={label}
        onClick={() => {
          if (panel.current?.matches(':popover-open')) close();
          else panel.current?.showPopover();
        }}
      >
        {trigger}
      </button>
      <div
        ref={panel}
        id={id}
        className={['workspace-menu-panel', panelClassName]
          .filter(Boolean)
          .join(' ')}
        role={detail ? 'dialog' : 'menu'}
        aria-label={activeDetailLabel ?? label}
        popover="auto"
        onClick={(event) => {
          if (
            !event.defaultPrevented &&
            event.target instanceof Element &&
            event.target.closest('[role="menuitem"], [role="menuitemradio"]')
          ) {
            close();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
            return;
          }
          if (
            detail ||
            !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
          ) {
            return;
          }
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              'button:not(:disabled)',
            ),
          );
          if (!items.length) return;
          event.preventDefault();
          const index = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? items.length - 1
                : (index +
                    (event.key === 'ArrowDown' ? 1 : -1) +
                    items.length) %
                  items.length;
          items[next].focus();
        }}
      >
        {detail ? (
          <>
            <button
              ref={detailBack}
              className="workspace-menu-detail-back"
              type="button"
              aria-label="返回更多操作"
              onClick={() => setDetailLabel(null)}
            >
              <span aria-hidden="true">‹</span>
              {detail.label}
            </button>
            {detail.content}
          </>
        ) : (
          <>
            {details?.map(({ label: detailName }) => (
              <button
                key={detailName}
                className="workspace-menu-detail-trigger"
                data-menu-detail={detailName}
                type="button"
                role="menuitem"
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.preventDefault();
                  setDetailLabel(detailName);
                }}
              >
                {detailName}
                <span aria-hidden="true">›</span>
              </button>
            ))}
            {children}
          </>
        )}
      </div>
    </div>
  );
}
