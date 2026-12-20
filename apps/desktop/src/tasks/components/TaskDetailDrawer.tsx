import type { RefObject } from 'react';
import type { LibrarySnapshot } from '../../library/library';
import type { WatchState } from '../../player/types';
import { formatCalendarDay } from '../calendar-model';
import {
  resourceProgress,
  TASK_PRIORITY_LABELS,
  taskTargetsReached,
} from '../task-list-model';
import { formatMinutesCompact } from '../task-short-syntax';
import { TASK_STATUS_NAMES } from '../WorkspaceControls';
import WorkspaceDatePicker from '../WorkspaceDatePicker';
import { TASK_RESOURCE_LABELS } from '../types';
import type {
  LearningPlan,
  LearningTask,
  TaskResource,
  TaskStatus,
} from '../types';

interface Props {
  task: LearningTask;
  headingRef: RefObject<HTMLHeadingElement | null>;
  today: string;
  plans: readonly LearningPlan[];
  byId: ReadonlyMap<string, LearningTask>;
  subtasks: readonly LearningTask[];
  library: LibrarySnapshot | null;
  watch: Record<string, WatchState | null | 'error'>;
  busy: boolean;
  onClose(): void;
  onSelectTask(id: string): void;
  onToggleCompletion(task: LearningTask): void;
  onChangeStatus(task: LearningTask, status: TaskStatus): void;
  onMoveDate(task: LearningTask, date: string | null): void;
  onToggleTimer(task: LearningTask): void;
  onEnterFocus(task: LearningTask): void;
  onEdit(task: LearningTask): void;
  onDelete(task: LearningTask): void;
  onOpenResource(task: LearningTask, resource: TaskResource): void;
  onRetryVideoProgress(resourceId: string): void;
  ebookLinkNeedsRepair(resource: TaskResource): boolean;
}

export default function TaskDetailDrawer({
  task,
  headingRef,
  today,
  plans,
  byId,
  subtasks,
  library,
  watch,
  busy,
  onClose,
  onSelectTask,
  onToggleCompletion,
  onChangeStatus,
  onMoveDate,
  onToggleTimer,
  onEnterFocus,
  onEdit,
  onDelete,
  onOpenResource,
  onRetryVideoProgress,
  ebookLinkNeedsRepair,
}: Props) {
  const planTitle = plans.find((p) => p.id === task.planId)?.title || '收集箱';

  return (
    <aside className="t-drawer" aria-label="任务详情">
      <div className="t-drawer-head">
        <strong>任务详情</strong>
        <button type="button" className="t-btn-ghost" onClick={onClose}>
          关闭 ×
        </button>
      </div>
      <div className="t-drawer-body">
        <h2 ref={headingRef} tabIndex={-1} className="t-drawer-title">
          {task.title}
        </h2>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="t-btn-primary"
            disabled={busy}
            onClick={() => onToggleCompletion(task)}
          >
            {task.status === 'done' || task.status === 'cancelled'
              ? '重新打开'
              : '✓ 标记完成'}
          </button>
          {!task.archivedAt && (
            <>
              <button
                type="button"
                className="t-btn"
                onClick={() => onToggleTimer(task)}
              >
                ▶ 计时
              </button>
              <button
                type="button"
                className="t-btn"
                onClick={() => onEnterFocus(task)}
              >
                ⚡ 专注
              </button>
            </>
          )}
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">状态</span>
          <select
            className="t-field"
            style={{ height: 28 }}
            value={task.status}
            disabled={busy}
            onChange={(event) =>
              onChangeStatus(task, event.target.value as TaskStatus)
            }
          >
            {Object.entries(TASK_STATUS_NAMES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">截止日期</span>
          {task.archivedAt ? (
            <span>
              {task.dueDate ? formatCalendarDay(task.dueDate, true) : '无'}
            </span>
          ) : (
            <WorkspaceDatePicker
              key={task.id}
              label="修改截止日期"
              value={task.dueDate}
              today={today}
              clearable
              disabled={busy}
              onChange={(date) => onMoveDate(task, date)}
            />
          )}
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">所属计划</span>
          <span>{planTitle}</span>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">优先级</span>
          <span>
            {TASK_PRIORITY_LABELS[task.priority] ?? `P${task.priority}`}
          </span>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">预估 / 实耗</span>
          <span>
            {formatMinutesCompact(task.estimateMinutes) || '未设定'} /{' '}
            {formatMinutesCompact(
              Math.round((task.timeSpentSeconds ?? 0) / 60),
            ) || '0m'}
          </span>
        </div>

        {task.parentId && (
          <div className="t-drawer-kv">
            <span className="t-drawer-label">父任务</span>
            <button
              type="button"
              className="t-link-btn"
              onClick={() => onSelectTask(task.parentId!)}
            >
              {byId.get(task.parentId)?.title ?? '父任务不存在'}
            </button>
          </div>
        )}

        {task.resources.length > 0 && (
          <section className="t-drawer-section" aria-label="关联资源">
            <strong>关联资源</strong>
            {task.resources.map((resource) => (
              <div
                key={`${resource.kind}:${resource.resourceId}`}
                className="t-drawer-resource"
              >
                <strong>
                  {TASK_RESOURCE_LABELS[resource.kind] ?? resource.kind} ·{' '}
                  {resource.title}
                </strong>
                <span style={{ color: 'var(--ui-ink-muted)', fontSize: 11 }}>
                  {resourceProgress(resource, library, watch)}
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="t-btn-primary"
                    style={{ height: 26 }}
                    onClick={() => onOpenResource(task, resource)}
                  >
                    打开资源
                  </button>
                  {ebookLinkNeedsRepair(resource) && (
                    <button
                      type="button"
                      className="t-btn"
                      style={{ height: 26 }}
                      onClick={() => onEdit(task)}
                    >
                      重绑书籍
                    </button>
                  )}
                  {resource.kind === 'youtube' &&
                    watch[resource.resourceId] === 'error' && (
                      <button
                        type="button"
                        className="t-btn"
                        style={{ height: 26 }}
                        onClick={() =>
                          onRetryVideoProgress(resource.resourceId)
                        }
                      >
                        重试进度
                      </button>
                    )}
                </div>
              </div>
            ))}
          </section>
        )}

        {task.prerequisiteIds.length > 0 && (
          <section className="t-drawer-section" aria-label="前置任务">
            <strong>前置任务</strong>
            <ul className="t-drawer-links">
              {task.prerequisiteIds.map((id) => {
                const dep = byId.get(id);
                return (
                  <li key={id}>
                    {dep ? (
                      <>
                        <span
                          style={{ fontSize: 11, color: 'var(--ui-ink-muted)' }}
                        >
                          {TASK_STATUS_NAMES[dep.status]}
                        </span>
                        <button
                          type="button"
                          className="t-link-btn"
                          onClick={() => onSelectTask(id)}
                        >
                          {dep.title}
                        </button>
                      </>
                    ) : (
                      <span>前置任务已移除</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {subtasks.length > 0 && (
          <section className="t-drawer-section" aria-label="子任务">
            <strong>子任务 ({subtasks.length})</strong>
            <ul className="t-drawer-links">
              {subtasks.map((sub) => (
                <li key={sub.id}>
                  <span style={{ fontSize: 11, color: 'var(--ui-ink-muted)' }}>
                    {TASK_STATUS_NAMES[sub.status]}
                  </span>
                  <button
                    type="button"
                    className="t-link-btn"
                    onClick={() => onSelectTask(sub.id)}
                  >
                    {sub.title}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {task.note && (
          <section className="t-drawer-section" aria-label="备注">
            <strong>备注</strong>
            <p
              style={{
                margin: 0,
                whiteSpace: 'pre-wrap',
                color: 'var(--ui-ink-secondary)',
                lineHeight: 1.5,
              }}
            >
              {task.note}
            </p>
          </section>
        )}

        {taskTargetsReached(task, library, watch) && task.status !== 'done' && (
          <div className="t-drawer-resource">
            <span>已达成关联资源目标</span>
            <button
              type="button"
              className="t-btn-primary"
              style={{ height: 26, alignSelf: 'flex-start' }}
              onClick={() => onChangeStatus(task, 'done')}
            >
              确认标记完成
            </button>
          </div>
        )}

        <div
          className="t-drawer-section"
          style={{ flexDirection: 'row', gap: 8 }}
        >
          <button type="button" className="t-btn" onClick={() => onEdit(task)}>
            完整编辑
          </button>
          <button
            type="button"
            className="t-btn-ghost"
            style={{ color: 'var(--ui-danger)' }}
            onClick={() => onDelete(task)}
          >
            删除任务
          </button>
        </div>
      </div>
    </aside>
  );
}
