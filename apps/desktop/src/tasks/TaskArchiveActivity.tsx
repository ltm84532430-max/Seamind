import { useEffect, useMemo, useState } from 'react';
import ActivityHeatmap from './ActivityHeatmap';
import { dateKey, formatCalendarDay, parseDateKey } from './calendar-model';
import { habitDateFromOrdinal, habitDateOrdinal } from './habit-list-model';
import { summarizeHabitDays } from './habit-statistics-model';
import { habitApi, TASKS_CHANGED_EVENT } from './task-api';
import { errorText, formatTimestamp } from './task-list-model';
import type { ArchiveGroup } from './task-list-model';
import type { HabitOccurrence, HabitSnapshot } from './types';
import './task-archive-activity.css';

type Source = 'archive' | 'habits';
type HabitResult =
  { range: string; snapshot: HabitSnapshot } | { range: string; error: string };

function habitEntriesByDate(snapshot?: HabitSnapshot) {
  const entries = new Map<string, HabitOccurrence[]>();
  for (const occurrence of snapshot?.occurrences ?? []) {
    const current = entries.get(occurrence.dueDate) ?? [];
    current.push(occurrence);
    entries.set(occurrence.dueDate, current);
  }
  return entries;
}

export default function TaskArchiveActivity({
  groups,
  today,
  archiveDate,
  onArchiveDate,
}: {
  groups: readonly ArchiveGroup[];
  today: string;
  archiveDate: string | null;
  onArchiveDate(date: string | null): void;
}) {
  const thisYear = parseDateKey(today)!.year;
  const [year, setYear] = useState(
    () => parseDateKey(archiveDate ?? today)!.year,
  );
  const [source, setSource] = useState<Source>('archive');
  const [habitDate, setHabitDate] = useState<string | null>(null);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [habitResult, setHabitResult] = useState<HabitResult | null>(null);
  const [retry, setRetry] = useState(0);
  const from = dateKey(year, 1, 1);
  const yearEnd = dateKey(year, 12, 31);
  const to = yearEnd < today ? yearEnd : today;
  const range = `${from}:${to}:${retry}`;
  const showingHabits = source === 'habits';
  const activeResult = habitResult?.range === range ? habitResult : null;
  const snapshot =
    activeResult && 'snapshot' in activeResult
      ? activeResult.snapshot
      : undefined;
  const error =
    activeResult && 'error' in activeResult ? activeResult.error : null;

  useEffect(() => {
    if (!showingHabits) return;
    let live = true;
    let request = 0;
    const reload = async () => {
      const version = ++request;
      try {
        const snapshot = await habitApi.snapshot(from, to);
        if (live && request === version) setHabitResult({ range, snapshot });
      } catch (reason) {
        if (live && request === version)
          setHabitResult({ range, error: errorText(reason) });
      }
    };
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') void reload();
    };
    void reload();
    window.addEventListener(TASKS_CHANGED_EVENT, reload);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      window.removeEventListener(TASKS_CHANGED_EVENT, reload);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [from, range, showingHabits, to]);

  const occurrences = useMemo(() => habitEntriesByDate(snapshot), [snapshot]);
  const days = useMemo(() => {
    const archiveCounts = new Map(
      groups.map((group) => [group.dateKey, group.tasks.length]),
    );
    const first = habitDateOrdinal(from)!;
    const count = habitDateOrdinal(yearEnd)! - first + 1;
    return Array.from({ length: count }, (_, index) => {
      const date = habitDateFromOrdinal(first + index);
      if (date > today) return { date, done: 0, skipped: 0 };
      if (!showingHabits)
        return { date, done: archiveCounts.get(date) ?? 0, skipped: 0 };
      const records = occurrences.get(date) ?? [];
      const done = records.filter((record) => record.status === 'done').length;
      return { date, done, skipped: records.length - done };
    });
  }, [groups, from, yearEnd, today, showingHabits, occurrences]);
  const totals = summarizeHabitDays(days);
  const selectedDate = showingHabits ? habitDate : archiveDate;
  const preview = days.find((day) => day.date === hoveredDate);
  const selectedDay = days.find((day) => day.date === selectedDate);
  const label = showingHabits ? '习惯打卡热力图' : '任务归档热力图';
  const describe = ({ done, skipped }: { done: number; skipped: number }) =>
    showingHabits ? `完成 ${done} 次 · 跳过 ${skipped} 次` : `归档 ${done} 项`;
  const changeYear = (next: number) => {
    setYear(next);
    setHabitDate(null);
    setHoveredDate(null);
    onArchiveDate(null);
  };
  const changeSource = (next: Source) => {
    if (next === source) return;
    setSource(next);
    setHoveredDate(null);
    onArchiveDate(null);
  };
  const selectDay = (date: string) => {
    const next = date === selectedDate ? null : date;
    if (showingHabits) setHabitDate(next);
    else onArchiveDate(next);
  };
  const selectedOccurrences = habitDate
    ? (occurrences.get(habitDate) ?? [])
    : [];
  const habitNames = new Map(
    snapshot?.habits.map(({ id, title }) => [id, title]),
  );

  return (
    <section className="task-archive-activity" aria-label="历史活动热力图">
      <header className="task-archive-activity-head">
        <h2>年度活动热力图</h2>
        <div className="task-archive-activity-controls">
          <div
            className="task-workspace-switch"
            role="group"
            aria-label="热力图数据"
          >
            <button
              type="button"
              className={!showingHabits ? 'is-active' : ''}
              aria-pressed={!showingHabits}
              onClick={() => changeSource('archive')}
            >
              归档任务
            </button>
            <button
              type="button"
              className={showingHabits ? 'is-active' : ''}
              aria-pressed={showingHabits}
              onClick={() => changeSource('habits')}
            >
              习惯打卡
            </button>
          </div>
          <div
            className="task-archive-year-nav"
            role="group"
            aria-label="热力图年份"
          >
            <button
              type="button"
              aria-label="上一归档年"
              title="上一年"
              disabled={year <= 1}
              onClick={() => changeYear(year - 1)}
            >
              ‹
            </button>
            <strong>{year} 年</strong>
            <button
              type="button"
              aria-label="下一归档年"
              title="下一年"
              disabled={year >= thisYear}
              onClick={() => changeYear(year + 1)}
            >
              ›
            </button>
          </div>
        </div>
      </header>

      {showingHabits && !snapshot ? (
        error !== null ? (
          <div className="task-archive-activity-state" role="alert">
            <span>无法读取打卡记录。{error}</span>
            <button
              type="button"
              onClick={() => setRetry((count) => count + 1)}
            >
              重试
            </button>
          </div>
        ) : (
          <p className="task-archive-activity-state" role="status">
            正在读取打卡记录…
          </p>
        )
      ) : (
        <div className="task-archive-activity-body">
          <div className="task-archive-chart">
            <ActivityHeatmap
              days={days}
              label={label}
              describe={describe}
              selectedDate={selectedDate}
              today={today}
              onSelectDate={selectDay}
              onPreviewDate={setHoveredDate}
            />
            <footer className="task-archive-activity-foot">
              <span>
                {preview
                  ? `${formatCalendarDay(preview.date, true)} · ${preview.date > today ? '尚未到来' : describe(preview)}`
                  : showingHabits
                    ? '选择日期查看打卡明细'
                    : '选择日期筛选归档任务'}
              </span>
              <div
                className="habit-heatmap-scale"
                role="group"
                aria-label="每格表示一天，颜色越深数量越多"
              >
                <span>0</span>
                {[0, 1, 2, 3, 4].map((level) => (
                  <i
                    key={level}
                    className={`habit-heatmap-cell level-${level}`}
                    aria-hidden="true"
                  />
                ))}
                <span>4+</span>
                {showingHabits && (
                  <>
                    <i
                      className="habit-heatmap-cell is-skipped"
                      aria-hidden="true"
                    />
                    <span>仅跳过</span>
                  </>
                )}
              </div>
            </footer>
          </div>
          <aside
            className="task-archive-activity-inspector"
            aria-label="年度活动统计"
          >
            <h3>{year} 年统计</h3>
            <dl className="task-archive-activity-summary">
              <div>
                <dt>{showingHabits ? '完成打卡' : '归档任务'}</dt>
                <dd>
                  {totals.done.toLocaleString('zh-CN')}{' '}
                  <span>{showingHabits ? '次' : '项'}</span>
                </dd>
              </div>
              <div>
                <dt>有记录</dt>
                <dd>
                  {totals.recordedDays.toLocaleString('zh-CN')} <span>天</span>
                </dd>
              </div>
              {showingHabits && (
                <div>
                  <dt>跳过打卡</dt>
                  <dd>
                    {totals.skipped.toLocaleString('zh-CN')} <span>次</span>
                  </dd>
                </div>
              )}
            </dl>
            {selectedDay && (
              <section
                className="task-archive-activity-day"
                aria-label="选中日期"
              >
                <div className="task-archive-day-heading">
                  <strong>{formatCalendarDay(selectedDay.date, true)}</strong>
                  <button
                    type="button"
                    className="task-archive-clear-day"
                    onClick={() => selectDay(selectedDay.date)}
                  >
                    {showingHabits ? '清除日期' : '显示全部'}
                  </button>
                </div>
                <p>{describe(selectedDay)}</p>
                {showingHabits && selectedOccurrences.length > 0 && (
                  <ul className="task-archive-habit-day">
                    {selectedOccurrences.map((record) => (
                      <li key={record.habitId}>
                        <span>
                          {habitNames.get(record.habitId) ?? '已删除习惯'}
                        </span>
                        <span
                          className={`task-archive-record-state is-${record.status}`}
                        >
                          {record.status === 'done' ? '已完成' : '已跳过'}
                        </span>
                        {record.status === 'done' &&
                          record.completedAt !== null && (
                            <span>{formatTimestamp(record.completedAt)}</span>
                          )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
