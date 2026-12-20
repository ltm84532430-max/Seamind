import { useState } from 'react';
import { nextCheckStatus } from '../habit-list-model';
import { parseDateKey } from '../calendar-model';
import { WorkspaceMenu } from '../WorkspaceControls';
import type { Habit, HabitOccurrence, HabitOccurrenceStatus } from '../types';
import { IconCheck, IconMore } from './TaskIcons';

function repeatLabel(intervalDays: number): string {
  return intervalDays === 1 ? '每天' : `每 ${intervalDays} 天`;
}

function formatShortDate(value: string): string {
  const parsed = parseDateKey(value);
  return parsed ? `${parsed.month}/${parsed.day}` : value;
}

function formatCompletionTime(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface CheckCardProps {
  mode: 'check';
  habit: Habit;
  categoryName: string;
  categoryColor: string | null;
  occurrence?: HabitOccurrence;
  canMark: boolean;
  busy: boolean;
  targeted?: boolean;
  kbdSelected?: boolean;
  onMark(status: HabitOccurrenceStatus | null): void;
  onEdit(): void;
  onRenameTitle?(nextTitle: string): void;
  onSetActive(active: boolean): void;
  onDelete(): void;
}

interface ManageCardProps {
  mode: 'manage';
  habit: Habit;
  categoryName: string;
  categoryColor: string | null;
  today: string;
  nextDue: string;
  busy: boolean;
  kbdSelected?: boolean;
  onEdit(): void;
  onRenameTitle?(nextTitle: string): void;
  onSetActive(active: boolean): void;
  onDelete(): void;
}

type Props = CheckCardProps | ManageCardProps;

/**
 * Compact single-row HabitCard mirroring TaskCard's exact 3-column .t-card grid:
 * - Leading: 18px checkbox (check mode) or interactive status dot toggle (manage mode).
 * - Body: Title (click to edit, double-click for inline rename) + concise metadata.
 * - End: Hover/focus-revealed .t-card-ops + right status/date tag + far-right WorkspaceMenu.
 */
export default function HabitCard(props: Props) {
  const {
    habit,
    categoryName,
    categoryColor,
    busy,
    kbdSelected = false,
  } = props;
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(habit.title);

  const commitRename = () => {
    setRenaming(false);
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== habit.title && props.onRenameTitle) {
      props.onRenameTitle(trimmed);
    } else {
      setRenameDraft(habit.title);
    }
  };

  const renderTitle = () =>
    renaming ? (
      <input
        type="text"
        className="t-card-title-input"
        value={renameDraft}
        autoFocus
        maxLength={120}
        aria-label="重命名习惯"
        onChange={(event) => setRenameDraft(event.target.value)}
        onBlur={commitRename}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            commitRename();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setRenameDraft(habit.title);
            setRenaming(false);
          }
        }}
      />
    ) : (
      <button
        type="button"
        className="t-card-title-btn"
        data-habit-open={habit.id}
        title={
          props.onRenameTitle ? `${habit.title}（双击快速改名）` : habit.title
        }
        onClick={props.onEdit}
        onDoubleClick={(event) => {
          if (!props.onRenameTitle || busy) return;
          event.preventDefault();
          event.stopPropagation();
          setRenameDraft(habit.title);
          setRenaming(true);
        }}
      >
        {habit.title}
      </button>
    );

  if (props.mode === 'manage') {
    const isDueToday = habit.active && props.nextDue === props.today;
    const cardClasses = [
      't-card',
      !habit.active ? 'is-cancelled' : '',
      kbdSelected ? 'is-kbd-selected' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <article className={cardClasses} data-habit-card={habit.id}>
        <div className="t-card-leading">
          <button
            type="button"
            className={`h-status-toggle${habit.active ? ' is-active' : ''}`}
            disabled={busy}
            aria-pressed={habit.active}
            aria-label={
              habit.active
                ? `暂停习惯 ${habit.title}`
                : `启用习惯 ${habit.title}`
            }
            title={habit.active ? '启用中 · 点击暂停' : '已暂停 · 点击启用'}
            onClick={() => props.onSetActive(!habit.active)}
          >
            <span className="h-status-dot" aria-hidden="true" />
          </button>
        </div>

        <div className="t-card-body">
          {renderTitle()}
          <div className="t-card-meta">
            <span className="t-card-meta-item">
              <i
                className="t-tag-dot"
                style={
                  categoryColor ? { backgroundColor: categoryColor } : undefined
                }
                aria-hidden="true"
              />
              <span>{categoryName}</span>
            </span>
            <span className="t-card-meta-item">
              {repeatLabel(habit.intervalDays)}
            </span>
            {habit.note && (
              <span
                className="t-card-meta-item t-card-meta-note"
                title={habit.note}
              >
                <span>{habit.note}</span>
              </span>
            )}
          </div>
        </div>

        <div className="t-card-end">
          <div className="t-card-ops" role="group" aria-label="习惯快捷操作">
            <button
              type="button"
              className="t-card-op-btn"
              disabled={busy}
              onClick={() => props.onSetActive(!habit.active)}
            >
              {habit.active ? '暂停' : '启用'}
            </button>
            <button
              type="button"
              className="t-card-op-btn"
              disabled={busy}
              onClick={props.onEdit}
            >
              编辑
            </button>
          </div>

          <div className="t-card-right">
            <span
              className={`t-card-status-tag${isDueToday ? ' is-today' : ''}`}
              title={
                habit.active
                  ? `下次打卡日期 ${props.nextDue}`
                  : '习惯当前已暂停'
              }
            >
              {habit.active
                ? isDueToday
                  ? '今天'
                  : `下次 ${formatShortDate(props.nextDue)}`
                : '已暂停'}
            </span>
          </div>

          <WorkspaceMenu
            trigger={<IconMore size={16} />}
            triggerClassName="is-icon"
            label={`${habit.title}的更多操作`}
          >
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={props.onEdit}
            >
              编辑习惯
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => props.onSetActive(!habit.active)}
            >
              {habit.active ? '暂停习惯' : '启用习惯'}
            </button>
            <button
              type="button"
              role="menuitem"
              className="workspace-menu-danger"
              disabled={busy}
              onClick={props.onDelete}
            >
              删除习惯
            </button>
          </WorkspaceMenu>
        </div>
      </article>
    );
  }

  const {
    occurrence,
    canMark,
    targeted,
    onMark,
    onEdit,
    onSetActive,
    onDelete,
  } = props;
  const status = occurrence?.status;
  const isDone = status === 'done';
  const isSkipped = status === 'skipped';

  const cardClasses = [
    't-card',
    isDone ? 'is-done' : '',
    isSkipped ? 'is-cancelled' : '',
    targeted ? 'is-targeted' : '',
    kbdSelected ? 'is-kbd-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const checkClasses = [
    't-check',
    isDone ? 'is-done' : isSkipped ? 'is-skipped' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const rightStatus = isDone
    ? occurrence?.completedAt != null
      ? formatCompletionTime(occurrence.completedAt)
      : '已打卡'
    : isSkipped
      ? '已跳过'
      : canMark
        ? ''
        : habit.active
          ? '未到日期'
          : '已暂停';

  return (
    <article
      className={cardClasses}
      data-habit-agenda={habit.id}
      data-habit-card={habit.id}
    >
      <div className="t-card-leading">
        <button
          type="button"
          className={checkClasses}
          disabled={busy || !canMark}
          aria-pressed={isDone}
          aria-label={
            isDone ? `撤销打卡 ${habit.title}` : `打卡 ${habit.title}`
          }
          title={
            !canMark
              ? habit.active
                ? '尚未到达打卡日期'
                : '习惯已暂停'
              : isDone
                ? '点击撤销打卡 (d)'
                : '点击打卡 (d)'
          }
          onClick={() => onMark(nextCheckStatus(status))}
        >
          {isDone ? <IconCheck size={11} /> : isSkipped ? '–' : null}
        </button>
      </div>

      <div className="t-card-body">
        {renderTitle()}
        <div className="t-card-meta">
          <span className="t-card-meta-item">
            <i
              className="t-tag-dot"
              style={
                categoryColor ? { backgroundColor: categoryColor } : undefined
              }
              aria-hidden="true"
            />
            <span>{categoryName}</span>
          </span>
          <span className="t-card-meta-item">
            {repeatLabel(habit.intervalDays)}
          </span>
          {habit.note && (
            <span
              className="t-card-meta-item t-card-meta-note"
              title={habit.note}
            >
              <span>{habit.note}</span>
            </span>
          )}
        </div>
      </div>

      <div className="t-card-end">
        <div className="t-card-ops" role="group" aria-label="打卡快捷操作">
          {canMark && !isSkipped && (
            <button
              type="button"
              className="t-card-op-btn"
              disabled={busy}
              title="跳过本次打卡 (x)"
              onClick={() => onMark('skipped')}
            >
              跳过
            </button>
          )}
          {canMark && status != null && (
            <button
              type="button"
              className="t-card-op-btn"
              disabled={busy}
              title="清除本次打卡记录"
              onClick={() => onMark(null)}
            >
              撤销
            </button>
          )}
          <button
            type="button"
            className="t-card-op-btn"
            disabled={busy}
            title="编辑习惯 (e)"
            onClick={onEdit}
          >
            编辑
          </button>
        </div>

        {rightStatus && (
          <div className="t-card-right">
            <span
              className={`t-card-status-tag${isDone ? ' is-done' : isSkipped ? ' is-skipped' : ''}`}
            >
              {rightStatus}
            </span>
          </div>
        )}

        <WorkspaceMenu
          trigger={<IconMore size={16} />}
          triggerClassName="is-icon"
          label={`${habit.title}的更多操作`}
        >
          {canMark && (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => onMark(nextCheckStatus(status))}
            >
              {isDone ? '撤销打卡' : '标记已打卡'}
            </button>
          )}
          {canMark && !isSkipped && (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => onMark('skipped')}
            >
              跳过本次
            </button>
          )}
          {canMark && status != null && (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => onMark(null)}
            >
              清除记录
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={onEdit}
          >
            编辑习惯
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => onSetActive(!habit.active)}
          >
            {habit.active ? '暂停习惯' : '启用习惯'}
          </button>
          <button
            type="button"
            role="menuitem"
            className="workspace-menu-danger"
            disabled={busy}
            onClick={onDelete}
          >
            删除习惯
          </button>
        </WorkspaceMenu>
      </div>
    </article>
  );
}
