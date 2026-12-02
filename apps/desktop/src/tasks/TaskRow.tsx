import { formatCalendarDay, parseDateKey } from './calendar-model';
import { TASK_PRIORITY_LABELS } from './task-list-model';
import { TASK_STATUS_NAMES, TaskCompletion } from './WorkspaceControls';
import WorkspaceDatePicker from './WorkspaceDatePicker';
import type { ReactNode, DragEvent } from 'react';
import type { LearningTask } from './types';

export default function TaskRow({
  task,
  today,
  variant = 'list',
  depth = 0,
  context = false,
  selected,
  busy,
  blocked,
  expanded,
  onExpand,
  childrenProgress,
  resourceSummary,
  location,
  actions,
  onOpen,
  onShowPrerequisites,
  onToggleCompletion,
  onDateChange,
  onDragStart,
  onDragEnd,
}: {
  task: LearningTask;
  today: string;
  variant?: 'list' | 'board' | 'today';
  depth?: number;
  context?: boolean;
  selected: boolean;
  busy: boolean;
  blocked: boolean;
  expanded?: boolean;
  onExpand?(): void;
  childrenProgress?: string;
  resourceSummary?: string;
  location?: string;
  actions: ReactNode;
  onOpen(opener: HTMLElement): void;
  onShowPrerequisites(opener: HTMLElement): void;
  onToggleCompletion(): void;
  onDateChange(date: string | null): void;
  onDragStart?(event: DragEvent<HTMLElement>): void;
  onDragEnd?(): void;
}) {
  const due = task.dueDate && parseDateKey(task.dueDate) ? task.dueDate : null;
  const overdue = Boolean(
    due && due < today && task.status !== 'done' && task.status !== 'cancelled',
  );
  const dateLabel =
    due === today
      ? '今天'
      : due
        ? formatCalendarDay(due, due.slice(0, 4) !== today.slice(0, 4))
        : '—';
  const stage = childrenProgress != null || expanded != null;

  return (
    <article
      className={`task-row is-${variant} is-${task.status}${stage ? ' is-stage' : ''}${context ? ' is-context' : ''}${selected ? ' is-selected' : ''}`}
      draggable={Boolean(onDragStart && !busy)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <div
        className="task-row-title-cell"
        style={{ paddingInlineStart: Math.min(depth, 5) * 12 }}
      >
        {variant !== 'today' &&
          (expanded == null ? (
            <span className="task-row-branch" aria-hidden="true" />
          ) : (
            <button
              type="button"
              className="task-row-branch"
              aria-label={`${expanded ? '收起' : '展开'} ${task.title}`}
              aria-expanded={expanded}
              disabled={!onExpand}
              onClick={onExpand}
            >
              <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
            </button>
          ))}
        <TaskCompletion
          status={task.status}
          title={task.title}
          disabled={busy}
          onClick={onToggleCompletion}
        />
        <button
          type="button"
          className="task-title-link task-row-title"
          data-task-open={task.id}
          title={task.title}
          aria-current={selected ? 'true' : undefined}
          onClick={(event) => onOpen(event.currentTarget)}
        >
          {task.title}
        </button>
      </div>
      <div className="task-row-state">
        {blocked ? (
          <button
            type="button"
            className="task-state-chip is-blocked"
            aria-label={`查看 ${task.title} 的前置任务`}
            onClick={(event) => onShowPrerequisites(event.currentTarget)}
          >
            前置未完成
          </button>
        ) : (
          <span
            className={`task-state-chip is-${task.status}`}
            title={TASK_STATUS_NAMES[task.status]}
          >
            {TASK_STATUS_NAMES[task.status]}
          </span>
        )}
        {task.priority > 0 && (
          <span
            className={`task-priority-badge is-p${task.priority}`}
            title={`${TASK_PRIORITY_LABELS[task.priority]}优先级`}
          >
            {TASK_PRIORITY_LABELS[task.priority]}
          </span>
        )}
      </div>
      <div className={`task-row-date${overdue ? ' is-overdue' : ''}`}>
        <WorkspaceDatePicker
          label={`${task.title}的截止日期${due ? '' : '，未设置'}`}
          value={due}
          today={today}
          display={overdue ? `逾期 ${dateLabel}` : dateLabel}
          clearable
          disabled={busy}
          onChange={onDateChange}
        />
      </div>
      <div
        className="task-row-progress"
        title={childrenProgress ?? resourceSummary ?? location}
      >
        {childrenProgress ?? resourceSummary ?? location}
      </div>
      <div className="task-row-actions">{actions}</div>
      {variant === 'board' && location && (
        <small className="task-row-location" title={location}>
          {location}
        </small>
      )}
    </article>
  );
}
