import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import ActivityHeatmap from '../tasks/ActivityHeatmap';
import {
  dateKey,
  formatAgendaDay,
  formatCalendarDay,
  localToday,
} from '../tasks/calendar-model';
import type { EpubExamSummary } from './epub-exams';
import type { ExamEntry } from './exam-flow';
import {
  collectExamActivity,
  examYear,
  heatLevel,
  heatThresholds,
  type ActivitySelection,
} from './exam-activity';
import { ExamReviewCurve } from './ExamReviewCurve';
import './exam-activity.css';

interface Props {
  now: number;
  entries: ExamEntry[];
  selection: ActivitySelection;
  onChange: (selection: ActivitySelection) => void;
  onOpen: (exam: EpubExamSummary) => void;
}

export function ExamActivity({
  now,
  entries,
  selection,
  onChange,
  onOpen,
}: Props) {
  const today = localToday(new Date(now));
  const thisYear = Number(today.slice(0, 4));
  const { byDay, undated } = useMemo(
    () =>
      collectExamActivity(
        entries.map(({ exam }) => exam),
        today,
      ),
    [entries, today],
  );
  const dates = useMemo(
    () => Array.from(byDay.keys()).sort().reverse(),
    [byDay],
  );
  const selectedDate =
    selection.date ??
    dates.find((date) =>
      selection.examId
        ? byDay.get(date)?.papers.has(selection.examId)
        : date.startsWith(String(thisYear)),
    ) ??
    today;
  const year = Number(selectedDate.slice(0, 4));
  const { days, total, activeDays, estimated } = useMemo(
    () => examYear(byDay, year),
    [byDay, year],
  );
  const [preview, setPreview] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const day = byDay.get(selectedDate);
  const papers = entries.filter(({ exam }) => day?.papers.has(exam.id));
  const selected =
    entries.find(({ exam }) => exam.id === selection.examId) ??
    papers.find(({ schedule }) => schedule.dueAt) ??
    papers[0] ??
    entries.find(({ schedule }) => schedule.dueAt) ??
    entries[0];

  // Moving across the heatmap should only update the preview, not rebuild every cell.
  const calendar = useMemo(
    () => (
      <ActivityHeatmap
        key={year}
        days={days}
        label={`${year} 年每日刷题量`}
        today={today}
        selectedDate={selectedDate}
        onSelectDate={(date) => onChange({ date })}
        levelForCount={heatLevel}
        onPreviewDate={setPreview}
        describe={({ done, date }) =>
          `作答 ${done} 题${byDay.get(date)?.estimated ? '，含按交卷日估算的记录' : ''}`
        }
      />
    ),
    [year, days, today, selectedDate, onChange, byDay],
  );

  useLayoutEffect(() => {
    const viewport = grid.current?.querySelector<HTMLElement>(
      '.habit-heatmap-scroll',
    );
    const cell = viewport?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!viewport || !cell) return;
    const reveal = () => {
      const area = viewport.getBoundingClientRect();
      const rect = cell.getBoundingClientRect();
      if (rect.left < area.left || rect.right > area.right)
        viewport.scrollLeft += rect.left - area.left - area.width / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [selectedDate]);

  const changeYear = (next: number) => {
    setPreview(null);
    onChange({
      date:
        dates.find((date) => Number(date.slice(0, 4)) === next) ??
        (next === thisYear ? today : dateKey(next, 12, 31)),
    });
  };
  const peek =
    preview && preview <= today && preview.startsWith(String(year))
      ? preview
      : selectedDate;
  return (
    <article className="exam-activity">
      <header className="exam-activity-heading">
        <div>
          <h2>刷题热力图</h2>
          <p>
            全年作答 <b>{total}</b> 题 · 活跃 <b>{activeDays}</b> 天
            {year === thisYear && (
              <>
                {' '}
                · 今日 <b>{byDay.get(today)?.total ?? 0}</b> 题
              </>
            )}
          </p>
        </div>
        <div className="exam-activity-year">
          <button
            type="button"
            onClick={() => {
              setPreview(null);
              onChange({ date: today });
            }}
          >
            今天
          </button>
          <button
            type="button"
            aria-label="上一年"
            disabled={year <= 1}
            onClick={() => changeYear(year - 1)}
          >
            ‹
          </button>
          <strong>{year} 年</strong>
          <button
            type="button"
            aria-label="下一年"
            disabled={year >= thisYear}
            onClick={() => changeYear(year + 1)}
          >
            ›
          </button>
        </div>
      </header>
      <section className="exam-heat-panel" aria-label="刷题热力图面板">
        <div ref={grid} className="exam-heat">
          {calendar}
        </div>
        <div className="exam-activity-foot">
          <span>
            {formatAgendaDay(peek)} · {byDay.get(peek)?.total ?? 0} 题
          </span>
          <div className="exam-heat-legend" aria-label="每日题量">
            {[0, ...heatThresholds].map((n) => (
              <span key={n}>
                <i className={`level-${heatLevel(n)}`} />
                {n}
                {n === 0 ? '' : '+'}
              </span>
            ))}{' '}
            题
          </div>
        </div>
        <p className="exam-activity-note">
          每轮每题按首次有效作答日计一次，清空后移除，重做另计。
          {estimated > 0 && `本年 ${estimated} 题按交卷日估算。`}
          {undated > 0 && `另有 ${undated} 题缺少有效日期，未计入。`}
        </p>
      </section>
      <div className="exam-activity-columns">
        <section aria-label="当日刷题明细">
          <h3>
            {formatCalendarDay(selectedDate, true)}{' '}
            <small>{day?.total ?? 0} 题</small>
          </h3>
          {papers.length === 0 && (
            <p>
              {activeDays
                ? '当天暂无作答记录，可选择热力图中的其他日期。'
                : '本年暂无作答记录。'}
            </p>
          )}
          {papers.map(({ exam }) => (
            <div key={exam.id} className="exam-activity-paper">
              <button
                type="button"
                aria-pressed={exam.id === selected?.exam.id}
                title="查看本卷复习曲线"
                onClick={() =>
                  onChange({ date: selectedDate, examId: exam.id })
                }
              >
                <strong>{exam.sourceSectionLabel}</strong>
                <span>
                  {exam.bookTitle} · {day?.papers.get(exam.id)} 题
                </span>
              </button>
              <button type="button" onClick={() => onOpen(exam)}>
                {exam.status === 'submitted'
                  ? '查看复盘'
                  : (exam.answeredCount ?? 0) > 0
                    ? '继续作答'
                    : '开始作答'}{' '}
                →
              </button>
            </div>
          ))}
          {day && day.estimated > 0 && (
            <p>其中 {day.estimated} 题按交卷日估算。</p>
          )}
        </section>
        <section aria-label="试卷复习曲线">
          <h3>复习曲线</h3>
          {selected ? (
            <>
              <select
                aria-label="选择复习曲线对应的试卷"
                value={selected.exam.id}
                onChange={(event) =>
                  onChange({
                    date: day?.papers.has(event.target.value)
                      ? selectedDate
                      : undefined,
                    examId: event.target.value,
                  })
                }
              >
                {entries.map(({ exam }) => (
                  <option key={exam.id} value={exam.id}>
                    {exam.sourceSectionLabel} · {exam.bookTitle}
                  </option>
                ))}
              </select>
              <ExamReviewCurve
                schedule={selected.schedule}
                now={now}
                lastCompletedAt={selected.exam.lastCompletedAt}
              />
            </>
          ) : (
            <p>首次交卷后，这里将显示复习曲线。</p>
          )}
        </section>
      </div>
    </article>
  );
}
