import type { ReactNode } from 'react';
import {
  formatCalendarPeriod,
  parseDateKey,
  shiftedDateByDays,
  shiftedDateByMonth,
  weekGrid,
} from './calendar-model';
import WorkspaceDatePicker from './WorkspaceDatePicker';

export type CalendarMode = 'week' | 'month' | 'year';

const labels: Record<
  CalendarMode,
  { mode: string; previous: string; next: string }
> = {
  week: { mode: '周', previous: '上周', next: '下周' },
  month: { mode: '月', previous: '上个月', next: '下个月' },
  year: { mode: '年', previous: '上一年', next: '下一年' },
};

export default function WorkspaceCalendarNav<Mode extends CalendarMode>({
  date,
  today,
  mode,
  modes,
  onDateChange,
  onJumpDate,
  onModeChange,
  actions,
}: {
  date: string;
  today: string;
  mode: Mode;
  modes: readonly Mode[];
  onDateChange(date: string): void;
  onJumpDate(date: string): void;
  onModeChange(mode: Mode): void;
  actions?: ReactNode;
}) {
  const week = mode === 'week' ? weekGrid(date) : [];
  const period = formatCalendarPeriod(
    mode,
    parseDateKey(date)!,
    week[0]?.date,
    week[6]?.date,
    true,
  );
  const move = (delta: number) =>
    onDateChange(
      mode === 'week'
        ? shiftedDateByDays(date, 7 * delta)
        : shiftedDateByMonth(date, mode === 'year' ? 12 * delta : delta),
    );

  return (
    <div className="task-calendar-topbar">
      <div className="task-calendar-nav">
        <button
          type="button"
          className="task-calendar-nav-button task-calendar-today"
          onClick={() => onJumpDate(today)}
        >
          今天
        </button>
        <button
          type="button"
          className="task-calendar-nav-button"
          onClick={() => move(-1)}
          aria-label={labels[mode].previous}
        >
          ‹
        </button>
        <button
          type="button"
          className="task-calendar-nav-button"
          onClick={() => move(1)}
          aria-label={labels[mode].next}
        >
          ›
        </button>
        <WorkspaceDatePicker
          label="跳转日期"
          value={date}
          display={period}
          today={today}
          presets={false}
          onChange={(next) => {
            if (next) onJumpDate(next);
          }}
        />
      </div>
      <div className="task-calendar-view-actions">
        {actions}
        <div
          className="task-workspace-switch"
          role="group"
          aria-label="日历范围"
        >
          {modes.map((option) => (
            <button
              key={option}
              type="button"
              className={mode === option ? 'is-active' : ''}
              aria-pressed={mode === option}
              onClick={() => onModeChange(option)}
            >
              {labels[option].mode}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
