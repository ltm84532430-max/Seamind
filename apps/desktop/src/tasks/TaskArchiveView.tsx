import { useEffect, useState } from 'react';
import { downloadTextFile } from '../player/download';
import { formatCalendarDay, shiftedDateByDays } from './calendar-model';
import { taskApi } from './task-api';
import TaskArchiveActivity from './TaskArchiveActivity';
import { formatTimestamp } from './task-list-model';
import type { ArchiveGroup } from './task-list-model';
import { TASK_RESOURCE_LABELS } from './types';
import type {
  LearningPlan,
  LearningTask,
  TaskResource,
  WorklogSummary,
} from './types';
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

function formatDurationHuman(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  if (m > 0) return `${m}m`;
  return `${safe}s`;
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
  const [tab, setTab] = useState<'worklog' | 'archived'>('archived');
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(7);
  const [worklog, setWorklog] = useState<WorklogSummary | null>(null);
  const [worklogError, setWorklogError] = useState('');

  const fromDate = shiftedDateByDays(today, -(rangeDays - 1));

  useEffect(() => {
    let active = true;
    setWorklogError('');
    void taskApi
      .worklog(fromDate, today)
      .then((res) => {
        if (active) setWorklog(res);
      })
      .catch((err) => {
        if (active) setWorklogError(String(err));
      });
    return () => {
      active = false;
    };
  }, [fromDate, today, tasks.length]);

  const todaySeconds =
    worklog?.daily.find((d) => d.dateKey === today)?.durationSeconds ?? 0;
  const accuracy =
    worklog && worklog.estimatedMinutesTotal > 0
      ? Math.round(
          (worklog.trackedEstimateSeconds /
            (worklog.estimatedMinutesTotal * 60)) *
            100,
        )
      : null;

  const exportCsv = () => {
    if (!worklog) return;
    const rows = [
      [
        'date',
        'task_id',
        'mode',
        'duration_seconds',
        'started_at',
        'note',
      ].join(','),
      ...worklog.logs.map((log) =>
        [
          log.dateKey,
          log.taskId,
          log.mode,
          String(log.durationSeconds),
          String(log.startedAt),
          `"${(log.note ?? '').replace(/"/g, '""')}"`,
        ].join(','),
      ),
    ];
    downloadTextFile(
      `seamind-worklog-${fromDate}-${today}.csv`,
      rows.join('\n'),
      'text/csv;charset=utf-8',
    );
  };

  const exportJson = () => {
    if (!worklog) return;
    downloadTextFile(
      `seamind-worklog-${fromDate}-${today}.json`,
      JSON.stringify(worklog, null, 2),
      'application/json;charset=utf-8',
    );
  };

  const plansById = new Map(plans.map((plan) => [plan.id, plan.title]));
  const visibleCount = visibleGroups.reduce(
    (count, group) => count + group.tasks.length,
    0,
  );

  const maxDaily = Math.max(
    1,
    ...(worklog?.daily.map((d) => d.durationSeconds) ?? [1]),
  );
  const maxPlan = Math.max(
    1,
    ...(worklog?.byPlan.map((b) => b.durationSeconds) ?? [1]),
  );
  const maxTag = Math.max(
    1,
    ...(worklog?.byTag.map((b) => b.durationSeconds) ?? [1]),
  );

  return (
    <div className="task-archive-view">
      <div className="t-worklog-tabs" role="tablist" aria-label="复盘模式">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'archived'}
          className={tab === 'archived' ? 'is-active' : undefined}
          onClick={() => setTab('archived')}
        >
          已完成归档 ({tasks.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'worklog'}
          className={tab === 'worklog' ? 'is-active' : undefined}
          onClick={() => setTab('worklog')}
        >
          工时日志 Worklog
        </button>
      </div>

      <dl className="task-archive-metrics" aria-label="归档与工时概览">
        <div>
          <dt>今日专注</dt>
          <dd>
            {formatDurationHuman(todaySeconds)} <span>累计</span>
          </dd>
        </div>
        <div>
          <dt>近 {rangeDays} 日专注</dt>
          <dd>
            {formatDurationHuman(worklog?.totalSeconds ?? 0)}{' '}
            <span>{worklog?.totalSessions ?? 0} 次</span>
          </dd>
        </div>
        <div>
          <dt>预估偏差比</dt>
          <dd>
            {accuracy != null ? `${accuracy}%` : '—'} <span>实耗 / 预估</span>
          </dd>
        </div>
        <div>
          <dt>已归档任务</dt>
          <dd>
            {tasks.length.toLocaleString('zh-CN')} <span>项任务</span>
          </dd>
        </div>
      </dl>

      {tab === 'worklog' ? (
        <section
          className="task-worklog-panel"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          aria-label="工时统计面板"
        >
          <div className="t-planner-toolbar">
            <div className="t-planner-nav">
              {([7, 14, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  className={rangeDays === days ? 't-btn-primary' : 't-btn'}
                  onClick={() => setRangeDays(days)}
                >
                  近 {days} 天
                </button>
              ))}
              <span className="t-planner-range">
                {fromDate} 至 {today}
              </span>
            </div>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button
                type="button"
                className="t-btn"
                disabled={!worklog || worklog.logs.length === 0}
                onClick={exportCsv}
              >
                导出 CSV
              </button>
              <button
                type="button"
                className="t-btn"
                disabled={!worklog || worklog.logs.length === 0}
                onClick={exportJson}
              >
                导出 JSON
              </button>
            </div>
          </div>

          {worklogError && (
            <p className="task-error" role="alert">
              读取工时日志失败：{worklogError}
            </p>
          )}

          <div className="t-worklog-grid">
            <article className="t-worklog-card">
              <h3>按日期分布</h3>
              {worklog?.daily.length ? (
                worklog.daily.map((d) => (
                  <div key={d.dateKey} className="t-worklog-bar-row">
                    <span className="t-worklog-bar-label">{d.dateKey}</span>
                    <div className="t-worklog-bar-track">
                      <div
                        className="t-worklog-bar-fill"
                        style={{
                          width: `${Math.max(4, Math.round((d.durationSeconds / maxDaily) * 100))}%`,
                        }}
                      />
                    </div>
                    <span className="t-worklog-bar-val">
                      {formatDurationHuman(d.durationSeconds)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="task-muted">所选周期暂无计时记录。</p>
              )}
            </article>

            <article className="t-worklog-card">
              <h3>按计划分布</h3>
              {worklog?.byPlan.length ? (
                worklog.byPlan.map((b) => (
                  <div key={b.key} className="t-worklog-bar-row">
                    <span className="t-worklog-bar-label" title={b.label}>
                      {b.label}
                    </span>
                    <div className="t-worklog-bar-track">
                      <div
                        className="t-worklog-bar-fill"
                        style={{
                          width: `${Math.max(4, Math.round((b.durationSeconds / maxPlan) * 100))}%`,
                        }}
                      />
                    </div>
                    <span className="t-worklog-bar-val">
                      {formatDurationHuman(b.durationSeconds)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="task-muted">暂无计划工时数据。</p>
              )}
            </article>

            <article className="t-worklog-card">
              <h3>按标签分布</h3>
              {worklog?.byTag.length ? (
                worklog.byTag.map((b) => (
                  <div key={b.key} className="t-worklog-bar-row">
                    <span className="t-worklog-bar-label" title={b.label}>
                      #{b.label}
                    </span>
                    <div className="t-worklog-bar-track">
                      <div
                        className="t-worklog-bar-fill"
                        style={{
                          width: `${Math.max(4, Math.round((b.durationSeconds / maxTag) * 100))}%`,
                        }}
                      />
                    </div>
                    <span className="t-worklog-bar-val">
                      {formatDurationHuman(b.durationSeconds)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="task-muted">暂无标签工时数据。</p>
              )}
            </article>

            <article className="t-worklog-card">
              <h3>最近会话流水 ({worklog?.logs.length ?? 0})</h3>
              {worklog?.logs.length ? (
                worklog.logs.slice(0, 8).map((log) => (
                  <div key={log.id} className="t-worklog-bar-row">
                    <span className="t-worklog-bar-label">
                      {log.dateKey} · {log.mode}
                    </span>
                    <span className="t-worklog-bar-label">
                      {log.note || '专注计时'}
                    </span>
                    <span className="t-worklog-bar-val">
                      {formatDurationHuman(log.durationSeconds)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="task-muted">点击任意任务的 ▶ 开始记录工时。</p>
              )}
            </article>
          </div>
        </section>
      ) : (
        <>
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
                  {archiveDate
                    ? `${formatCalendarDay(archiveDate, true)} · `
                    : ''}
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
                          <time dateTime={group.dateKey}>
                            {group.dateLabel}
                          </time>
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
                              <p className="task-archive-task-note">
                                {task.note}
                              </p>
                            )}
                          </td>
                          <td className="task-archive-completed">
                            {formatTimestamp(task.completedAt) || '—'}
                          </td>
                          <td>
                            {task.resources.length === 0 ? (
                              <span className="task-archive-no-resource">
                                —
                              </span>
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
                                      onClick={() =>
                                        onOpenResource(task, resource)
                                      }
                                    >
                                      <span>
                                        {TASK_RESOURCE_LABELS[resource.kind] ??
                                          resource.kind}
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
        </>
      )}
    </div>
  );
}
