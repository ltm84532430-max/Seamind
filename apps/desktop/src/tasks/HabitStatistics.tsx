import { useEffect, useMemo, useRef, useState } from 'react';
import { habitApi, TASKS_CHANGED_EVENT } from './task-api';
import type { HabitSnapshot } from './types';
import ActivityHeatmap from './ActivityHeatmap';
import { parseDateKey } from './calendar-model';
import { habitDateFromOrdinal, habitDateOrdinal } from './habit-list-model';
import {
  computeHabitStreaksAndRate,
  summarizeHabitDays,
} from './habit-statistics-model';
import type { DailyHabitStats } from './habit-statistics-model';

const PERIODS = [7, 30, 90, 365] as const;

function shortDate(value: string): string {
  const parsed = parseDateKey(value);
  return parsed ? `${parsed.month}/${parsed.day}` : value;
}

function fullDate(value: string): string {
  const parsed = parseDateKey(value);
  return parsed ? `${parsed.year}年${parsed.month}月${parsed.day}日` : value;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function linePath(
  days: DailyHabitStats[],
  key: 'done' | 'skipped',
  xFor: (index: number) => number,
  yFor: (value: number) => number,
): string {
  return days
    .map(
      (day, index) =>
        `${index === 0 ? 'M' : 'L'}${xFor(index)},${yFor(day[key])}`,
    )
    .join(' ');
}

function HabitTrendChart({
  days,
  onSelectDate,
}: {
  days: DailyHabitStats[];
  onSelectDate(date: string): void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setContainerWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const width = Math.max(640, days.length * 4, containerWidth);
  const height = 200;
  const left = 40;
  const right = 14;
  const top = 14;
  const bottom = 28;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const maxValue = Math.max(
    1,
    ...days.flatMap((day) => [day.done, day.skipped]),
  );
  const xFor = (index: number) =>
    left + (index / Math.max(1, days.length - 1)) * plotWidth;
  const yFor = (value: number) =>
    top + plotHeight - (value / maxValue) * plotHeight;
  const yTicks = [...new Set([0, Math.round(maxValue / 2), maxValue])];
  const xTicks = days.flatMap((day, index) => {
    const parsed = parseDateKey(day.date);
    if (
      !parsed ||
      (index !== 0 && index !== days.length - 1 && parsed.day !== 1)
    ) {
      return [];
    }
    return [{ index, label: shortDate(day.date) }];
  });
  const hasDone = days.some((day) => day.done > 0);
  const hasSkipped = days.some((day) => day.skipped > 0);

  return (
    <div className="habit-trend-scroll" ref={scrollRef}>
      <svg
        className="habit-trend-chart"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="img"
        aria-label="每日完成和跳过习惯次数趋势图，横轴为日期，纵轴为次数"
      >
        {yTicks.map((tick) => {
          const y = yFor(tick);
          return (
            <g className="habit-chart-grid" key={tick}>
              <line x1={left} y1={y} x2={width - right} y2={y} />
              <text x={left - 8} y={y + 4} textAnchor="end">
                {tick}
              </text>
            </g>
          );
        })}
        {hasDone && (
          <path
            className="habit-trend-line is-done"
            d={linePath(days, 'done', xFor, yFor)}
          />
        )}
        {hasSkipped && (
          <path
            className="habit-trend-line is-skipped"
            d={linePath(days, 'skipped', xFor, yFor)}
          />
        )}
        {days.map((day, index) => {
          const active = day.done > 0 || day.skipped > 0;
          return (
            <g
              key={day.date}
              className={`habit-trend-point${active ? ' is-clickable' : ''}`}
              onClick={active ? () => onSelectDate(day.date) : undefined}
            >
              <title>
                {`${fullDate(day.date)} · 完成 ${day.done} 次 · 跳过 ${day.skipped} 次${active ? '（点击查看当天）' : ''}`}
              </title>
              {active && (
                <circle
                  className="is-hit"
                  cx={xFor(index)}
                  cy={yFor(day.done > 0 ? day.done : day.skipped)}
                  r="8"
                />
              )}
              {day.done > 0 && (
                <circle
                  className="is-done"
                  cx={xFor(index)}
                  cy={yFor(day.done)}
                  r="2.5"
                />
              )}
            </g>
          );
        })}
        {xTicks.map((tick) => (
          <text
            className="habit-chart-date"
            key={`${tick.index}:${tick.label}`}
            x={xFor(tick.index)}
            y={height - 8}
            textAnchor={
              tick.index === 0
                ? 'start'
                : tick.index === days.length - 1
                  ? 'end'
                  : 'middle'
            }
          >
            {tick.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

export default function HabitStatistics({
  today,
  categoryFilter,
  habitIds,
  onSelectDate,
}: {
  today: string;
  categoryFilter: string;
  habitIds: string[];
  onSelectDate(date: string): void;
}) {
  const [periodDays, setPeriodDays] = useState<(typeof PERIODS)[number]>(365);
  const [habitFilter, setHabitFilter] = useState('all');
  const [snapshot, setSnapshot] = useState<HabitSnapshot | null>(null);
  const [snapshotRange, setSnapshotRange] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const todayOrdinal = habitDateOrdinal(today) ?? 0;
  const fromDate = habitDateFromOrdinal(todayOrdinal - periodDays + 1);
  const currentRange = `${fromDate}:${today}`;
  const activeSnapshot = snapshotRange === currentRange ? snapshot : null;

  useEffect(() => {
    let disposed = false;
    let requestId = 0;
    const load = async () => {
      const currentRequest = ++requestId;
      setLoading(true);
      try {
        const next = await habitApi.snapshot(fromDate, today);
        if (!disposed && currentRequest === requestId) {
          setSnapshot(next);
          setSnapshotRange(currentRange);
          setError('');
        }
      } catch (reason) {
        if (!disposed && currentRequest === requestId)
          setError(errorText(reason));
      } finally {
        if (!disposed && currentRequest === requestId) setLoading(false);
      }
    };
    const onChanged = () => void load();
    const onReturn = () => {
      if (document.visibilityState !== 'hidden') void load();
    };

    void load();
    window.addEventListener(TASKS_CHANGED_EVENT, onChanged);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      disposed = true;
      requestId += 1;
      window.removeEventListener(TASKS_CHANGED_EVENT, onChanged);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [fromDate, today, currentRange]);

  useEffect(() => setHabitFilter('all'), [categoryFilter]);
  useEffect(() => {
    if (habitFilter !== 'all' && !habitIds.includes(habitFilter))
      setHabitFilter('all');
  }, [habitFilter, habitIds]);

  const availableHabits = useMemo(() => {
    const allowed = new Set(habitIds);
    return (activeSnapshot?.habits ?? []).filter((habit) =>
      allowed.has(habit.id),
    );
  }, [habitIds, activeSnapshot?.habits]);
  const selectedHabits = useMemo(
    () =>
      availableHabits.filter(
        (habit) => habitFilter === 'all' || habit.id === habitFilter,
      ),
    [availableHabits, habitFilter],
  );
  const days = useMemo(() => {
    const startOrdinal = habitDateOrdinal(fromDate) ?? 0;
    const selectedIds = new Set(selectedHabits.map((habit) => habit.id));
    const occurrencesByDate = new Map<
      string,
      { done: number; skipped: number }
    >();
    // 统计只依据已保存的打卡记录，暂停区间不会被推算成计划或遗漏次数。
    for (const occurrence of activeSnapshot?.occurrences ?? []) {
      if (!selectedIds.has(occurrence.habitId)) continue;
      const current = occurrencesByDate.get(occurrence.dueDate) ?? {
        done: 0,
        skipped: 0,
      };
      current[occurrence.status] += 1;
      occurrencesByDate.set(occurrence.dueDate, current);
    }

    return Array.from({ length: periodDays }, (_, index) => {
      const date = habitDateFromOrdinal(startOrdinal + index);
      const counts = occurrencesByDate.get(date);
      return {
        date,
        done: counts?.done ?? 0,
        skipped: counts?.skipped ?? 0,
      };
    });
  }, [fromDate, periodDays, selectedHabits, activeSnapshot?.occurrences]);

  const totals = useMemo(() => summarizeHabitDays(days), [days]);
  const selectedHabitIds = useMemo(
    () => new Set(selectedHabits.map((habit) => habit.id)),
    [selectedHabits],
  );
  const selectedOccurrences = useMemo(
    () =>
      (activeSnapshot?.occurrences ?? []).filter((occurrence) =>
        selectedHabitIds.has(occurrence.habitId),
      ),
    [activeSnapshot?.occurrences, selectedHabitIds],
  );
  const streakAndRate = useMemo(
    () =>
      computeHabitStreaksAndRate({
        habits: selectedHabits,
        occurrences: selectedOccurrences,
        fromDate,
        today,
      }),
    [selectedHabits, selectedOccurrences, fromDate, today],
  );
  const recordedDaysDesc = useMemo(
    () =>
      days
        .filter((day) => day.done + day.skipped > 0)
        .slice()
        .reverse(),
    [days],
  );
  const habitsWithRecords = new Set(
    selectedOccurrences.map((occurrence) => occurrence.habitId),
  ).size;
  const focusedHabit =
    habitFilter !== 'all'
      ? (availableHabits.find((habit) => habit.id === habitFilter) ?? null)
      : null;
  const categoryName =
    categoryFilter === 'all'
      ? '全部分类'
      : (activeSnapshot?.categories.find(
          (category) => category.id === categoryFilter,
        )?.name ?? '所选分类');

  return (
    <section className="habit-stats-view" aria-label="习惯打卡统计">
      <div className="habit-stats-inner">
        <div className="habit-stats-toolbar">
          <div className="habit-stats-scope">
            <select
              className="t-field"
              aria-label="选择统计习惯"
              value={habitFilter}
              onChange={(event) => setHabitFilter(event.target.value)}
            >
              <option value="all">{categoryName}</option>
              {availableHabits.map((habit) => (
                <option key={habit.id} value={habit.id}>
                  {habit.title}
                  {habit.active ? '' : ' · 已暂停'}
                </option>
              ))}
            </select>
            <div
              className="t-header-view-switcher"
              role="group"
              aria-label="统计时间范围"
            >
              {PERIODS.map((period) => (
                <button
                  type="button"
                  className={`t-header-view-btn${periodDays === period ? ' is-active' : ''}`}
                  key={period}
                  onClick={() => setPeriodDays(period)}
                >
                  近 {period} 天
                </button>
              ))}
            </div>
          </div>
          <span className="habit-stats-range">
            {fromDate} — {today}
          </span>
        </div>

        {error && (
          <div className="t-notice is-error" role="alert" style={{ margin: 0 }}>
            <span>{error}</span>
            <button
              type="button"
              className="t-btn-ghost"
              onClick={() =>
                window.dispatchEvent(new Event(TASKS_CHANGED_EVENT))
              }
            >
              重试
            </button>
          </div>
        )}

        <div className="habit-stats-cards">
          <article className="habit-stats-metric">
            <span className="habit-stats-metric-label">完成打卡</span>
            <div className="habit-stats-metric-val">
              <strong>{activeSnapshot ? totals.done : '—'}</strong>
              <small>次</small>
            </div>
            <span className="habit-stats-metric-sub">
              {activeSnapshot ? `覆盖 ${totals.completedDays} 天` : '—'}
            </span>
          </article>

          <article className="habit-stats-metric">
            <span className="habit-stats-metric-label">计划完成率</span>
            <div className="habit-stats-metric-val">
              <strong>
                {activeSnapshot && streakAndRate.completionRate != null
                  ? `${streakAndRate.completionRate}%`
                  : '—'}
              </strong>
            </div>
            <span className="habit-stats-metric-sub">
              {activeSnapshot && streakAndRate.scheduledCount > 0
                ? `${streakAndRate.completedScheduledCount} / ${streakAndRate.scheduledCount} 应打卡`
                : '暂无计划打卡'}
            </span>
          </article>

          <article className="habit-stats-metric">
            <span className="habit-stats-metric-label">当前连续</span>
            <div className="habit-stats-metric-val">
              <strong>
                {activeSnapshot ? streakAndRate.currentStreak : '—'}
              </strong>
              <small>天</small>
            </div>
            <span className="habit-stats-metric-sub">
              {activeSnapshot ? `最长连续 ${streakAndRate.bestStreak} 天` : '—'}
            </span>
          </article>

          <article className="habit-stats-metric">
            <span className="habit-stats-metric-label">跳过记录</span>
            <div className="habit-stats-metric-val">
              <strong>{activeSnapshot ? totals.skipped : '—'}</strong>
              <small>次</small>
            </div>
            <span className="habit-stats-metric-sub">
              {activeSnapshot ? `有记录习惯 ${habitsWithRecords} 项` : '—'}
            </span>
          </article>
        </div>

        {focusedHabit?.note && (
          <p className="habit-stats-note">备注：{focusedHabit.note}</p>
        )}

        {!activeSnapshot ? (
          <div className="t-empty-state">
            {error
              ? '当前时段的统计记录暂不可用。'
              : loading
                ? '正在载入统计记录…'
                : '当前时段没有统计记录。'}
          </div>
        ) : (
          <>
            <section className="habit-stats-panel">
              <header className="habit-stats-panel-head">
                <div className="habit-stats-panel-title">
                  <strong>每日打卡趋势</strong>
                  <span>点击数据点可跳转至当天</span>
                </div>
                <div className="habit-stats-legend">
                  <span className="is-done">已完成</span>
                  <span className="is-skipped">已跳过</span>
                </div>
              </header>
              <HabitTrendChart days={days} onSelectDate={onSelectDate} />
            </section>

            <section className="habit-stats-panel">
              <header className="habit-stats-panel-head">
                <div className="habit-stats-panel-title">
                  <strong>打卡热力图</strong>
                  <span>点击日期查看当天习惯</span>
                </div>
                <div
                  className="habit-heatmap-scale"
                  aria-label="完成打卡次数图例"
                >
                  <span>少</span>
                  {[0, 1, 2, 3, 4].map((level) => (
                    <i
                      key={level}
                      className={`habit-heatmap-cell level-${level}`}
                    />
                  ))}
                  <i
                    className="habit-heatmap-cell is-skipped"
                    title="仅有跳过记录"
                  />
                  <span>多</span>
                </div>
              </header>
              <ActivityHeatmap
                days={days}
                label="习惯打卡热力图"
                describe={({ done, skipped }) =>
                  `完成 ${done} 次 · 跳过 ${skipped} 次`
                }
                onSelectDate={onSelectDate}
              />
            </section>

            <details className="habit-stats-records">
              <summary>查看每日记录 · {totals.recordedDays} 天</summary>
              {recordedDaysDesc.length ? (
                <div className="habit-stats-records-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">日期</th>
                        <th scope="col">完成</th>
                        <th scope="col">跳过</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recordedDaysDesc.map((day) => (
                        <tr key={day.date}>
                          <th scope="row">
                            <button
                              type="button"
                              className="habit-stats-date-btn"
                              onClick={() => onSelectDate(day.date)}
                            >
                              {fullDate(day.date)}
                            </button>
                          </th>
                          <td>{day.done}</td>
                          <td>{day.skipped}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="t-panel-empty">所选时段没有打卡记录。</p>
              )}
            </details>

            <p className="habit-stats-note">
              完成日期仅计入实际完成的日期；跳过单独统计。未打卡日期不推断为遗漏。
            </p>
          </>
        )}
      </div>
    </section>
  );
}
