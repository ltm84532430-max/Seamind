import type { ReactNode } from 'react';
import WorkspaceModeSwitch from './WorkspaceModeSwitch';
import type { TaskStatus } from './types';

export { WorkspaceMenu } from '../components/WorkspaceMenu';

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
