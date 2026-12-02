import { useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import WorkspaceModeSwitch from './WorkspaceModeSwitch';
import type { TaskStatus } from './types';

export const TASK_STATUS_NAMES: Record<TaskStatus, string> = {
  todo: '未开始',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
};

export function TaskCompletion({
  status,
  title,
  disabled,
  onClick,
}: {
  status: TaskStatus;
  title: string;
  disabled?: boolean;
  onClick(): void;
}) {
  const verb =
    status === 'done'
      ? '重新打开任务'
      : status === 'cancelled'
        ? '恢复任务'
        : '完成任务';
  return (
    <button
      type="button"
      className={`task-completion-toggle is-${status}`}
      aria-label={`${verb} ${title}`}
      aria-pressed={status === 'done'}
      title={verb}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="task-check-mark" aria-hidden="true">
        {status === 'done'
          ? '✓'
          : status === 'cancelled'
            ? '↻'
            : status === 'doing'
              ? '·'
              : ''}
      </span>
    </button>
  );
}

export function WorkspaceToolbar({
  mode,
  pendingHabits,
  onSwitch,
  query,
  onQueryChange,
  children,
  onCreate,
}: {
  mode: 'tasks' | 'habits';
  pendingHabits: number;
  onSwitch(): void;
  query: string;
  onQueryChange(query: string): void;
  children?: ReactNode;
  onCreate(): void;
}) {
  const tasks = mode === 'tasks';
  return (
    <header className="task-toolbar">
      <WorkspaceModeSwitch
        mode={mode}
        pendingHabits={pendingHabits}
        onSwitch={onSwitch}
      />
      <div className="task-toolbar-actions">
        <label className="workspace-search">
          <span className="workspace-search-icon" aria-hidden="true" />
          <input
            type="search"
            aria-label={tasks ? '搜索当前范围内的任务或资源' : '搜索习惯'}
            placeholder={tasks ? '搜索任务或资源' : '搜索习惯'}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                event.stopPropagation();
                onQueryChange('');
              }
            }}
          />
        </label>
        {children}
        <button type="button" className="task-primary" onClick={onCreate}>
          {tasks ? '+ 新建任务' : '+ 新建习惯'}
        </button>
      </div>
    </header>
  );
}

export function WorkspaceNotice({
  message,
  error = false,
  onDismiss,
  action,
}: {
  message: string;
  error?: boolean;
  onDismiss(): void;
  action?: ReactNode;
}) {
  if (!message) return null;
  return (
    <div
      className={`task-message${error ? ' is-error' : ''}`}
      role={error ? 'alert' : 'status'}
    >
      <span>{message}</span>
      <div className="workspace-notice-actions">
        {action}
        <button type="button" onClick={onDismiss}>
          关闭
        </button>
      </div>
    </div>
  );
}

// The native popover keeps the menu above clipped calendar cells and compact scroll containers.
export function WorkspaceMenu({
  label,
  trigger = '⋯',
  children,
}: {
  label: string;
  trigger?: string;
  children: ReactNode;
}) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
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
      menu.style.left = `${Math.max(8, Math.min(rect.right - menu.offsetWidth, width - menu.offsetWidth - 8))}px`;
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
      if (!open) return;
      place();
      resize = new ResizeObserver(place);
      resize.observe(menu);
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
      menu
        .querySelector<HTMLButtonElement>('button:not(:disabled)')
        ?.focus({ preventScroll: true });
    };
    menu.addEventListener('toggle', onToggle);
    return () => {
      menu.removeEventListener('toggle', onToggle);
      stop();
    };
  }, []);
  const close = () => {
    panel.current?.hidePopover();
    anchor.current?.focus({ preventScroll: true });
  };
  return (
    <div className="workspace-menu">
      <button
        ref={anchor}
        type="button"
        className={`workspace-menu-trigger${trigger === '⋯' ? ' is-icon' : ''}`}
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
        className="workspace-menu-panel"
        role="menu"
        aria-label={label}
        popover="auto"
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[role="menuitem"]')
          )
            close();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
            return;
          }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key))
            return;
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
        {children}
      </div>
    </div>
  );
}
