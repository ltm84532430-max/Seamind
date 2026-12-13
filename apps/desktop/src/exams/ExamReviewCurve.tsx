import type { ExamReviewSchedule } from './review-schedule';
import { localToday, formatCalendarDay } from '../tasks/calendar-model';

interface Props {
  schedule: ExamReviewSchedule;
  now: number;
  lastCompletedAt?: number | null;
}

export function ExamReviewCurve({ schedule, now, lastCompletedAt }: Props) {
  if (!schedule.intervalDays || !lastCompletedAt || !schedule.dueAt) {
    return (
      <p className="exam-curve-empty">
        首次交卷后，根据复习间隔显示这份试卷的预估曲线。
      </p>
    );
  }

  const interval = schedule.intervalDays;
  const elapsed = Math.max(0, (now - lastCompletedAt) / 86_400_000);
  const span = 2 * Math.ceil(Math.max(interval * 1.1, elapsed * 0.55, 2));
  // Use the same estimate for the curve, its marker and the readout.
  const retention = (days: number) =>
    Math.max(0.1, Math.pow(0.8, days / interval));
  const marker = retention(elapsed) * 100;
  const current = Math.round(marker);
  const points = Array.from({ length: 121 }, (_, i) => {
    const x = (i / 120) ** 2;
    return `${(x * 100).toFixed(2)},${((1 - retention(x * span)) * 100).toFixed(2)}`;
  }).join(' ');
  const due = formatCalendarDay(localToday(new Date(schedule.dueAt)), true);
  const overdue = schedule.urgency === 'overdue';
  const dueText = overdue
    ? `逾期 ${Math.abs(schedule.daysUntil ?? 0)} 天`
    : schedule.urgency === 'today'
      ? '今日到期'
      : `间隔 ${interval} 天`;
  return (
    <>
      <div className="exam-curve-meta">
        <span>
          当前预估留存 <strong>{current}%</strong>
        </span>
        <span className={overdue ? 'is-overdue' : ''}>{dueText}</span>
      </div>
      <div
        className="exam-curve-plot"
        role="img"
        aria-label={`上次交卷至今 ${Math.floor(elapsed)} 天，预估留存 ${current}%，建议 ${due} 复习`}
      >
        {[100, 80, 60, 0].map((pct) => (
          <span
            className="exam-curve-tick"
            key={pct}
            style={{ top: `${100 - pct}%` }}
          >
            {pct}%
          </span>
        ))}
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {[0, 20, 40].map((y) => (
            <line
              key={y}
              x1={0}
              x2={100}
              y1={y}
              y2={y}
              stroke="var(--exam-border-subtle)"
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <line
            x1={(interval / span) * 100}
            x2={(interval / span) * 100}
            y1={0}
            y2={100}
            stroke="var(--exam-muted)"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={points}
            stroke="currentColor"
            strokeWidth="2"
            fill="none"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
        <svg
          className="exam-curve-point"
          aria-hidden="true"
          viewBox="0 0 12 12"
          style={{
            left: `${(elapsed / span) * 100}%`,
            top: `${100 - marker}%`,
          }}
        >
          <circle
            cx="6"
            cy="6"
            r="5"
            fill="var(--exam-surface)"
            stroke="var(--desk-tone)"
          />
          <circle cx="6" cy="6" r="3" fill="var(--desk-tone)" />
        </svg>
        <div className="exam-curve-axis">
          <span>上次交卷</span>
          <span>第 {Math.floor(span / 2)} 天</span>
          <span>第 {span} 天</span>
        </div>
      </div>
      <p
        className="exam-curve-caption"
        title="按上次交卷时间和复习间隔估算，最低显示 10%。掌握后间隔依次为 1、3、7、14、30、60 天。"
      >
        虚线为建议复习日 · {due}，圆点为当前预估。
      </p>
    </>
  );
}
