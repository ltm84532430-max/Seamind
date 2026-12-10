import { formatCalendarDay } from './calendar-model';
import TaskArchiveActivity from './TaskArchiveActivity';
import { formatTimestamp } from './task-list-model';
import type { ArchiveGroup } from './task-list-model';
import type { LearningPlan, LearningTask, TaskResource } from './types';
import './task-archive-view.css';

interface Props {
  tasks: readonly LearningTask[];
  plans: readonly LearningPlan[];
  groups: readonly ArchiveGroup[];
  visibleGroups: readonly ArchiveGroup[];
  archiveDate: string | null;
  today: string;
  searching: boolean;
  selectedId: string | null;
  onArchiveDate(date: string | null): void;
  onExport(): void;
  onOpenTask(id: string, opener: HTMLElement): void;
  onRestore(task: LearningTask): void;
  onOpenResource(task: LearningTask, resource: TaskResource): void;
}

export default function TaskArchiveView({
  tasks,
  plans,
  groups,
  visibleGroups,
  archiveDate,
  today,
  searching,
  selectedId,
  onArchiveDate,
  onExport,
  onOpenTask,
  onRestore,
  onOpenResource,
}: Props) {
  const counts = [
    { label: '已归档任务', count: tasks.length },
    {
      label: '关联电子书',
      count: tasks.filter((task) =>
        task.resources.some((r) => r.kind === 'ebook'),
      ).length,
    },
    {
      label: '关联视频',
      count: tasks.filter((task) =>
        task.resources.some((r) => r.kind === 'youtube'),
      ).length,
    },
  ];
  const plansById = new Map(plans.map((plan) => [plan.id, plan.title]));
  const visibleCount = visibleGroups.reduce(
    (count, group) => count + group.tasks.length,
    0,
  );

  return (
    <div className="task-archive-view">
      <dl className="task-archive-metrics" aria-label="归档概览">
        {counts.map(({ label, count }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {count.toLocaleString('zh-CN')} <span>项任务</span>
            </dd>
          </div>
        ))}
      </dl>

      <TaskArchiveActivity
        groups={groups}
        today={today}
        archiveDate={archiveDate}
        onArchiveDate={onArchiveDate}
      />

      <section className="task-archive-records" aria-label="归档明细">
        <header className="task-archive-records-head">
          <div>
            <h2>归档明细</h2>
            <span>
              {archiveDate ? `${formatCalendarDay(archiveDate, true)} · ` : ''}
              {visibleCount} 项
            </span>
          </div>
          <button
            type="button"
            className="task-archive-export-btn"
            onClick={onExport}
            disabled={visibleCount === 0}
          >
            导出复盘导图
          </button>
        </header>
        {visibleGroups.length === 0 ? (
          <p className="task-archive-records-empty" role="status">
            {archiveDate
              ? '这一天没有归档任务。'
              : searching
                ? '没有符合搜索条件的归档任务。'
                : '暂无归档任务。'}
          </p>
        ) : (
          <div
            className="task-archive-table-scroll"
            role="region"
            aria-label="任务记录表"
            tabIndex={0}
          >
            <table
              className="task-archive-table"
              aria-label="按归档日期分组的任务"
            >
              <colgroup>
                <col className="task-archive-col-task" />
                <col className="task-archive-col-completed" />
                <col className="task-archive-col-resources" />
                <col className="task-archive-col-action" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">任务</th>
                  <th scope="col">完成时间</th>
                  <th scope="col">关联资源</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              {visibleGroups.map((group) => (
                <tbody key={group.dateKey}>
                  <tr className="task-archive-date-row">
                    <th colSpan={4} scope="rowgroup">
                      <time dateTime={group.dateKey}>{group.dateLabel}</time>
                      <span>{group.tasks.length} 项</span>
                    </th>
                  </tr>
                  {group.tasks.map((task) => (
                    <tr
                      key={task.id}
                      className={
                        selectedId === task.id ? 'is-selected' : undefined
                      }
                    >
                      <td>
                        <button
                          type="button"
                          className="task-title-link task-archive-task-title"
                          data-task-open={task.id}
                          onClick={(event) =>
                            onOpenTask(task.id, event.currentTarget)
                          }
                        >
                          {task.title}
                        </button>
                        {task.planId && (
                          <div className="task-archive-task-plan">
                            {plansById.get(task.planId) ?? '已删除计划'}
                          </div>
                        )}
                        {task.note && (
                          <p className="task-archive-task-note">{task.note}</p>
                        )}
                      </td>
                      <td className="task-archive-completed">
                        {formatTimestamp(task.completedAt) || '—'}
                      </td>
                      <td>
                        {task.resources.length === 0 ? (
                          <span className="task-archive-no-resource">—</span>
                        ) : (
                          <ul className="task-archive-resource-list">
                            {task.resources.map((resource) => (
                              <li
                                key={`${resource.kind}:${resource.resourceId}`}
                              >
                                <button
                                  className="task-archive-resource-link"
                                  type="button"
                                  title={resource.title}
                                  aria-label={`打开资源 ${resource.title}`}
                                  onClick={() => onOpenResource(task, resource)}
                                >
                                  <span>
                                    {resource.kind === 'ebook'
                                      ? '电子书'
                                      : 'YouTube'}
                                  </span>
                                  <span>{resource.title}</span>
                                  <span aria-hidden="true">↗</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="task-archive-unarchive-btn"
                          onClick={() => onRestore(task)}
                        >
                          取消归档
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
