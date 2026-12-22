import { useState } from 'react';
import type { DragEvent, PointerEventHandler, ReactNode } from 'react';
import { formatCalendarDay, parseDateKey } from '../calendar-model';
import { formatElapsedClock, formatMinutesCompact } from '../task-short-syntax';
import { computeDateSpanDays, formatIntradayRange } from '../timeline-sync';
import WorkspaceDatePicker from '../WorkspaceDatePicker';
import type { LearningTask, TaskTag } from '../types';
import {
  IconBriefcase,
  IconCalendar,
  IconCheck,
  IconClock,
  IconFocus,
  IconPlus,
  IconInbox,
  IconLink,
  IconPause,
  IconPlay,
  IconSubtask,
  IconTag,
} from './TaskIcons';

interface Props {
  task: LearningTask;
  today: string;
  planName?: string | null;
  tags?: readonly TaskTag[];
  depth?: number;
  selected?: boolean;
  kbdSelected?: boolean;
  busy?: boolean;
  blocked?: boolean;
  expanded?: boolean;
  hasChildren?: boolean;
  childrenTotal?: number;
  childrenDone?: number;
  resourceSummary?: string;
  timerActive?: boolean;
  timerRunning?: boolean;
  liveSeconds?: number;
  editingEstimate?: boolean;
  draggable?: boolean;
  isDragging?: boolean;
  onExpand?(): void;
  onOpen(opener: HTMLElement): void;
  onShowPrerequisites?(opener: HTMLElement): void;
  onToggleCompletion(): void;
  onToggleTimer?(): void;
  onEnterFocus?(): void;
  onMoveToday?(): void;
  addingSubtask?: boolean;
  onQuickAddSubtask?(): void;
  onOpenFirstResource?(): void;
  onRenameTitle?(nextTitle: string): void;
  onUpdateEstimate?(minutes: number | null): void;
  onCancelEstimateEdit?(): void;
  onDateChange(date: string | null): void;
  onPointerDown?: PointerEventHandler<HTMLElement>;
  onDragStart?(event: DragEvent<HTMLElement>): void;
  onDragEnd?(): void;
  moreMenu?: ReactNode;
}

function formatMiniDate(due: string, today: string): string {
  if (due === today) return '今天';
  const parsed = parseDateKey(due);
  if (!parsed) return formatCalendarDay(due, false);
  return `${parsed.month}/${parsed.day}`;
}

export default function TaskCard({
  task,
  today,
  planName,
  tags = [],
  depth = 0,
  selected = false,
  kbdSelected = false,
  busy = false,
  blocked = false,
  expanded,
  hasChildren = false,
  childrenTotal = 0,
  childrenDone = 0,
  resourceSummary,
  timerActive = false,
  timerRunning = false,
  liveSeconds = 0,
  editingEstimate = false,
  draggable = false,
  isDragging = false,
  onExpand,
  onOpen,
  onShowPrerequisites,
  onToggleCompletion,
  onToggleTimer,
  onEnterFocus,
  onMoveToday,
  addingSubtask = false,
  onQuickAddSubtask,
  onOpenFirstResource,
  onRenameTitle,
  onUpdateEstimate,
  onCancelEstimateEdit,
  onDateChange,
  onPointerDown,
  onDragStart,
  onDragEnd,
  moreMenu,
}: Props) {
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(task.title);
  const [localEstEdit, setLocalEstEdit] = useState(false);
  const [estDraft, setEstDraft] = useState(
    task.estimateMinutes ? String(task.estimateMinutes) : '',
  );

  const showEstInput = editingEstimate || localEstEdit;
  const due = task.dueDate && parseDateKey(task.dueDate) ? task.dueDate : null;
  const scheduled =
    task.scheduledDate && parseDateKey(task.scheduledDate)
      ? task.scheduledDate
      : null;
  const displayDate = scheduled ?? due;
  const spanDays = computeDateSpanDays(scheduled, due);
  const intradayRange = formatIntradayRange(
    task.scheduledStartMinute,
    task.estimateMinutes,
  );
  const isToday = displayDate === today;
  const overdue = Boolean(
    due && due < today && task.status !== 'done' && task.status !== 'cancelled',
  );

  const estLabel = formatMinutesCompact(task.estimateMinutes);
  const spentSec = timerActive
    ? liveSeconds
    : Math.max(0, task.timeSpentSeconds ?? 0);
  const timeDisplay = timerActive
    ? formatElapsedClock(spentSec)
    : estLabel ||
      (spentSec >= 60 ? formatMinutesCompact(Math.round(spentSec / 60)) : '');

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

  const isDone = task.status === 'done';
  const isCancelled = task.status === 'cancelled';

  const cardClasses = [
    't-card',
    addingSubtask ? 'is-adding-subtask' : '',
    isDone ? 'is-done' : '',
    isCancelled ? 'is-cancelled' : '',
    selected ? 'is-selected' : '',
    kbdSelected ? 'is-kbd-selected' : '',
    timerActive ? 'is-timer-active' : '',
    draggable || onPointerDown ? 'is-draggable' : '',
    isDragging ? 'is-dragging' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const checkClasses = [
    't-check',
    timerActive
      ? 'is-timer'
      : isDone
        ? 'is-done'
        : task.status === 'doing'
          ? 'is-doing'
          : task.priority === 3
            ? 'is-priority-3'
            : task.priority === 2
              ? 'is-priority-2'
              : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      className={cardClasses}
      style={
        depth > 0
          ? { paddingInlineStart: 12 + Math.min(depth, 4) * 18 }
          : undefined
      }
      draggable={Boolean(!onPointerDown && draggable && onDragStart && !busy)}
      onPointerDown={busy ? undefined : onPointerDown}
      onDragStart={!onPointerDown ? onDragStart : undefined}
      onDragEnd={!onPointerDown ? onDragEnd : undefined}
    >
      {/* Left: branch chevron (if nested) + rounded checkbox or active play circle */}
      <div className="t-card-leading">
        {hasChildren && onExpand && (
          <button
            type="button"
            className="t-card-branch"
            aria-label={`${expanded ? '收起' : '展开'} ${task.title}`}
            aria-expanded={expanded}
            onClick={onExpand}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="m6 3 5 5-5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={checkClasses}
          aria-label={
            timerActive
              ? timerRunning
                ? `暂停计时 ${task.title}`
                : `继续计时 ${task.title}`
              : isDone
                ? `重新打开 ${task.title}`
                : `完成 ${task.title}`
          }
          disabled={busy}
          onClick={() => {
            if (timerActive && onToggleTimer) {
              onToggleTimer();
            } else {
              onToggleCompletion();
            }
          }}
        >
          {timerActive ? (
            timerRunning ? (
              <IconPause size={10} />
            ) : (
              <IconPlay size={10} />
            )
          ) : isDone ? (
            <IconCheck size={11} />
          ) : null}
        </button>
      </div>

      {/* Center: Double-row title + calm icon metadata */}
      <div className="t-card-body">
        {renaming ? (
          <input
            type="text"
            className="t-card-title-input"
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
            className="t-card-title-btn"
            data-task-open={task.id}
            title={`${task.title}（双击快速改名）`}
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

        <div className="t-card-meta">
          <span className="t-card-meta-item">
            {planName ? <IconBriefcase size={11} /> : <IconInbox size={11} />}
            <span>{planName || '收集箱'}</span>
          </span>
          {tags.slice(0, 2).map((tag) => (
            <span key={tag.id} className="t-card-meta-item">
              <IconTag size={11} />
              <span>{tag.title}</span>
            </span>
          ))}
          {spanDays != null && spanDays > 1 && scheduled && due && (
            <span
              className="t-card-meta-item"
              title={`时间线跨度：${scheduled} → ${due}`}
            >
              <IconCalendar size={11} />
              <span>
                {formatMiniDate(scheduled, today)}–{formatMiniDate(due, today)}{' '}
                · {spanDays}天
              </span>
            </span>
          )}
          {intradayRange && (
            <span
              className="t-card-meta-item"
              title="日内时间轴时段（与时间线/日历同步）"
            >
              <IconClock size={11} />
              <span>{intradayRange}</span>
            </span>
          )}
          {task.prerequisiteIds.length > 0 && (
            <span
              className="t-card-meta-item"
              title={`已连线 ${task.prerequisiteIds.length} 个关联任务`}
            >
              <IconLink size={11} />
              <span>连线 {task.prerequisiteIds.length}</span>
            </span>
          )}
          {resourceSummary && (
            <span className="t-card-meta-item">
              <IconLink size={11} />
              <span>{resourceSummary}</span>
            </span>
          )}
          {blocked && onShowPrerequisites && (
            <button
              type="button"
              className="t-card-meta-item is-blocked"
              onClick={(event) => onShowPrerequisites(event.currentTarget)}
            >
              前置未完
            </button>
          )}
        </div>
      </div>

      <div className="t-card-end">
        <div className="t-card-ops" role="group" aria-label="快捷操作">
          {onToggleTimer && !isCancelled && !task.archivedAt && (
            <button
              type="button"
              className={`t-card-op-btn${timerRunning ? ' is-active' : ''}`}
              title={timerRunning ? '暂停计时 (s)' : '开始计时 (s)'}
              aria-label={
                timerRunning ? `暂停 ${task.title}` : `计时 ${task.title}`
              }
              disabled={busy}
              onClick={onToggleTimer}
            >
              {timerRunning ? <IconPause size={14} /> : <IconPlay size={14} />}
            </button>
          )}
          {onEnterFocus && !isCancelled && !task.archivedAt && (
            <button
              type="button"
              className="t-card-op-btn"
              title="专注模式 (f)"
              aria-label={`专注 ${task.title}`}
              disabled={busy}
              onClick={onEnterFocus}
            >
              <IconFocus size={15} />
            </button>
          )}
          {onMoveToday && !isToday && !isDone && !task.archivedAt && (
            <button
              type="button"
              className="t-card-op-btn"
              title="移到今日"
              aria-label="移到今日"
              disabled={busy}
              onClick={onMoveToday}
            >
              今日
            </button>
          )}
          {onQuickAddSubtask && !task.archivedAt && (
            <button
              type="button"
              className="t-card-op-btn"
              title="添加子任务 (A)"
              aria-label={'为「' + task.title + '」添加子任务'}
              data-add-subtask={task.id}
              aria-expanded={addingSubtask}
              disabled={busy}
              onClick={onQuickAddSubtask}
            >
              <IconPlus size={13} />
              <span>子任务</span>
            </button>
          )}
          {onOpenFirstResource && task.resources.length > 0 && (
            <button
              type="button"
              className="t-card-op-btn"
              title={`打开：${task.resources[0].title}`}
              aria-label={'打开资源 ' + task.resources[0].title}
              disabled={busy}
              onClick={onOpenFirstResource}
            >
              <IconLink size={14} />
            </button>
          )}
        </div>
        {/* Right: Estimate (+ subtask branch count) & Mini Calendar Date Badge */}
        <div className="t-card-right">
          <div className="t-card-time-col">
            {showEstInput ? (
              <input
                type="number"
                min={1}
                max={10080}
                className="t-card-time-input"
                value={estDraft}
                autoFocus
                placeholder="min"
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
            ) : onUpdateEstimate || timeDisplay ? (
              <button
                type="button"
                disabled={busy || !onUpdateEstimate}
                aria-label={
                  timeDisplay
                    ? '工时 ' + timeDisplay + '，修改预估分钟数'
                    : '设置预估分钟数'
                }
                data-empty={!timeDisplay || undefined}
                className={`t-card-time-btn${timerRunning ? ' is-running' : ''}`}
                title={
                  timerActive
                    ? '正在计时，点击修改预估分钟数'
                    : '点击修改预估分钟数 (t)'
                }
                onClick={() => {
                  if (!onUpdateEstimate) return;
                  setEstDraft(
                    task.estimateMinutes ? String(task.estimateMinutes) : '',
                  );
                  setLocalEstEdit(true);
                }}
              >
                {timeDisplay || <IconClock size={13} />}
              </button>
            ) : null}
            {childrenTotal > 0 && (
              <button
                type="button"
                className="t-card-subtask-meta"
                title={`子任务 ${childrenDone}/${childrenTotal}`}
                aria-expanded={hasChildren ? expanded : undefined}
                onClick={(event) =>
                  hasChildren && onExpand
                    ? onExpand()
                    : onOpen(event.currentTarget)
                }
              >
                <IconSubtask size={12} />
                <span>
                  {childrenDone}/{childrenTotal}
                </span>
              </button>
            )}
          </div>

          <div
            className={`t-card-date-badge${overdue ? ' is-overdue' : isToday ? ' is-today' : ''}`}
          >
            <WorkspaceDatePicker
              label={`${task.title}的日期`}
              value={displayDate}
              today={today}
              triggerIcon={<IconCalendar size={13} />}
              display={
                displayDate ? formatMiniDate(displayDate, today) : '日期'
              }
              clearable
              disabled={busy}
              onChange={onDateChange}
            />
          </div>
        </div>

        {moreMenu}
      </div>
    </article>
  );
}
