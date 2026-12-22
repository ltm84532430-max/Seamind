import { useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { IconFocus } from './components/TaskIcons';
import { formatCalendarDay, parseDateKey } from './calendar-model';
import { formatElapsedClock, formatMinutesCompact } from './task-short-syntax';
import { TASK_PRIORITY_LABELS } from './task-list-model';
import { TaskCompletion } from './WorkspaceControls';
import WorkspaceDatePicker from './WorkspaceDatePicker';
import type { LearningTask, TaskTag } from './types';

function tagDotClass(color?: string | null): string {
  const safe = color || 'accent';
  return safe === 'accent' ? 'task-tag-dot' : `task-tag-dot is-${safe}`;
}

export default function TaskRow({
  task,
  today,
  variant = 'list',
  depth = 0,
  context = false,
  selected,
  kbdSelected = false,
  busy,
  blocked,
  expanded,
  onExpand,
  childrenTotal = 0,
  childrenDone = 0,
  childrenProgress,
  resourceSummary,
  location,
  tags = [],
  timerActive = false,
  timerRunning = false,
  liveSeconds = 0,
  editingEstimate = false,
  onToggleTimer,
  onEnterFocus,
  onMoveToday,
  onQuickAddSubtask,
  onOpenFirstResource,
  onRenameTitle,
  onUpdateEstimate,
  onCancelEstimateEdit,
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
  kbdSelected?: boolean;
  busy: boolean;
  blocked: boolean;
  expanded?: boolean;
  onExpand?(): void;
  childrenTotal?: number;
  childrenDone?: number;
  childrenProgress?: string;
  resourceSummary?: string;
  location?: string;
  tags?: readonly TaskTag[];
  timerActive?: boolean;
  timerRunning?: boolean;
  liveSeconds?: number;
  editingEstimate?: boolean;
  onToggleTimer?(): void;
  onEnterFocus?(): void;
  onMoveToday?(): void;
  onQuickAddSubtask?(): void;
  onOpenFirstResource?(): void;
  onRenameTitle?(nextTitle: string): void;
  onUpdateEstimate?(minutes: number | null): void;
  onCancelEstimateEdit?(): void;
  actions: ReactNode;
  onOpen(opener: HTMLElement): void;
  onShowPrerequisites(opener: HTMLElement): void;
  onToggleCompletion(): void;
  onDateChange(date: string | null): void;
  onDragStart?(event: DragEvent<HTMLElement>): void;
  onDragEnd?(): void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(task.title);
  const [localEstEdit, setLocalEstEdit] = useState(false);
  const [estDraft, setEstDraft] = useState(
    task.estimateMinutes ? String(task.estimateMinutes) : '',
  );

  const showEstInput = editingEstimate || localEstEdit;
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
  const spentSec = timerActive
    ? liveSeconds
    : Math.max(0, task.timeSpentSeconds ?? 0);
  const spentLabel = timerActive
    ? formatElapsedClock(spentSec)
    : spentSec >= 60
      ? formatMinutesCompact(Math.round(spentSec / 60))
      : '';
  const estLabel = formatMinutesCompact(task.estimateMinutes);
  const timeText =
    spentLabel && estLabel
      ? `${spentLabel} / ${estLabel}`
      : spentLabel || (estLabel ? `预估 ${estLabel}` : '');

  const commitRename = () => {
    setRenaming(false);
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== task.title && onRenameTitle) {
      onRenameTitle(trimmed);
    } else {
      setRenameDraft(task.title);
    }
  };

  const commitEstimate = () => {
    setLocalEstEdit(false);
    onCancelEstimateEdit?.();
    if (!onUpdateEstimate) return;
    const raw = estDraft.trim();
    if (!raw) {
      if (task.estimateMinutes != null) onUpdateEstimate(null);
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 10080) {
      const next = Math.round(parsed);
      if (next !== task.estimateMinutes) onUpdateEstimate(next);
    }
  };

  const priorityClass =
    task.priority > 0 ? ` is-priority-${task.priority}` : '';
  const pct =
    childrenTotal > 0 ? Math.round((childrenDone / childrenTotal) * 100) : 0;

  return (
    <article
      className={`task-row is-sp-card is-${variant} is-${task.status}${priorityClass}${stage ? ' is-stage' : ''}${context ? ' is-context' : ''}${selected ? ' is-selected' : ''}${kbdSelected ? ' is-kbd-selected' : ''}${timerActive ? ' is-timer-active' : ''}`}
      draggable={Boolean(onDragStart && !busy)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <div
        className="task-row-title-cell"
        style={{ paddingInlineStart: Math.min(depth, 5) * 14 }}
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
        {renaming ? (
          <input
            type="text"
            className="task-row-title-input"
            value={renameDraft}
            autoFocus
            maxLength={240}
            aria-label="重命名任务"
            onChange={(event) => setRenameDraft(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitRename();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setRenameDraft(task.title);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="task-title-link task-row-title"
            data-task-open={task.id}
            title={`${task.title}（双击可快速改名）`}
            aria-current={selected ? 'true' : undefined}
            onClick={(event) => onOpen(event.currentTarget)}
            onDoubleClick={(event) => {
              if (!onRenameTitle || busy) return;
              event.preventDefault();
              event.stopPropagation();
              setRenameDraft(task.title);
              setRenaming(true);
            }}
          >
            {task.title}
          </button>
        )}
        {tags.length > 0 && (
          <span className="task-tag-pill-list" aria-label="标签">
            {tags.slice(0, 3).map((tag) => (
              <span key={tag.id} className="task-tag-pill" title={tag.title}>
                <i className={tagDotClass(tag.color)} aria-hidden="true" />
                <span>{tag.title}</span>
              </span>
            ))}
          </span>
        )}
      </div>

      <div className="task-row-state task-row-inline-meta">
        {blocked && (
          <button
            type="button"
            className="task-state-chip is-blocked"
            aria-label={`查看 ${task.title} 的前置任务`}
            onClick={(event) => onShowPrerequisites(event.currentTarget)}
          >
            前置未完成
          </button>
        )}
        {childrenTotal > 0 && (
          <button
            type="button"
            className="task-row-subtask-bar"
            title={`子任务完成 ${childrenDone} / ${childrenTotal}`}
            onClick={onExpand}
          >
            <span className="task-row-subtask-track" aria-hidden="true">
              <span
                className="task-row-subtask-fill"
                style={{ width: `${pct}%` }}
              />
            </span>
            <span>
              {childrenDone}/{childrenTotal}
            </span>
          </button>
        )}
        {showEstInput ? (
          <input
            type="number"
            min={1}
            max={10080}
            className="task-row-time-edit"
            value={estDraft}
            autoFocus
            placeholder="分钟"
            aria-label="编辑预估分钟数"
            onChange={(event) => setEstDraft(event.target.value)}
            onBlur={commitEstimate}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitEstimate();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setLocalEstEdit(false);
                onCancelEstimateEdit?.();
              }
            }}
          />
        ) : (
          (timeText || onUpdateEstimate) && (
            <button
              type="button"
              className={`task-row-time-pill${timerRunning ? ' is-running' : ''}`}
              title={
                timerActive
                  ? '正在计时，点击编辑预估分钟数'
                  : '点击编辑预估时长（分钟）'
              }
              onClick={() => {
                if (!onUpdateEstimate) return;
                setEstDraft(
                  task.estimateMinutes ? String(task.estimateMinutes) : '',
                );
                setLocalEstEdit(true);
              }}
            >
              {timerRunning ? '● ' : ''}
              {timeText || '+估算'}
            </button>
          )
        )}
        {task.priority > 0 && variant === 'board' && (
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

      <div className="task-row-progress" title={resourceSummary ?? location}>
        {resourceSummary ?? (variant !== 'board' ? location : undefined)}
      </div>

      <div className="task-row-actions task-row-quick-ops">
        {onToggleTimer && task.status !== 'cancelled' && !task.archivedAt && (
          <button
            type="button"
            className={`task-row-op-btn${timerRunning ? ' is-active' : ''}`}
            title={timerRunning ? '暂停计时 (s)' : '开始计时 (s)'}
            aria-label={
              timerRunning ? `暂停 ${task.title}` : `开始计时 ${task.title}`
            }
            disabled={busy}
            onClick={onToggleTimer}
          >
            {timerRunning ? '❚❚' : '▶'}
          </button>
        )}
        {onEnterFocus && task.status !== 'cancelled' && !task.archivedAt && (
          <button
            type="button"
            className="task-row-op-btn"
            title="进入专注模式 (f)"
            aria-label={`专注 ${task.title}`}
            disabled={busy}
            onClick={onEnterFocus}
          >
            <IconFocus size={13} />
          </button>
        )}
        {onMoveToday &&
          due !== today &&
          task.scheduledDate !== today &&
          task.status !== 'done' &&
          !task.archivedAt && (
            <button
              type="button"
              className="task-row-op-btn"
              title="移到今日"
              aria-label={`将 ${task.title} 移到今日`}
              disabled={busy}
              onClick={onMoveToday}
            >
              今日
            </button>
          )}
        {onQuickAddSubtask && !task.archivedAt && (
          <button
            type="button"
            className="task-row-op-btn"
            title="快速添加子任务 (a)"
            aria-label={`给 ${task.title} 添加子任务`}
            disabled={busy}
            onClick={onQuickAddSubtask}
          >
            +子
          </button>
        )}
        {onOpenFirstResource && task.resources.length > 0 && (
          <button
            type="button"
            className="task-row-op-btn"
            title={`打开资源：${task.resources[0].title}`}
            aria-label={`打开 ${task.title} 的关联资源`}
            onClick={onOpenFirstResource}
          >
            ↗
          </button>
        )}
        {actions}
      </div>

      {variant === 'board' && location && (
        <small className="task-row-location" title={location}>
          {location}
        </small>
      )}
    </article>
  );
}
