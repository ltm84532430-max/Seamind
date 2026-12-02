import type { ReactNode } from 'react';
import {
  formatCalendarPeriod,
  parseDateKey,
  shiftedDateByDays,
  shiftedDateByMonth,
  weekGrid,
} from './calendar-model';
import WorkspaceDatePicker from './WorkspaceDatePicker';

export type CalendarMode = 'week' | 'month';

export default function WorkspaceCalendarNav({
  date,
  today,
  mode,
  onDateChange,
  onJumpDate,
  onModeChange,
  actions,
}: {
  date: string;
  today: string;
  mode: CalendarMode;
  onDateChange(date: string): void;
  onJumpDate(date: string): void;
  onModeChange(mode: CalendarMode): void;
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
        : shiftedDateByMonth(date, delta),
    );

  return (
    <div className="task-calendar-topbar">
      <div className="task-calendar-nav">
        <button
          type="button"
          className="task-calendar-nav-button"
          onClick={() => move(-1)}
          aria-label={mode === 'week' ? '上周' : '上个月'}
        >
          ‹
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
        <button
          type="button"
          className="task-calendar-nav-button"
          onClick={() => move(1)}
          aria-label={mode === 'week' ? '下周' : '下个月'}
        >
          ›
        </button>
        <button
          type="button"
          className="task-calendar-nav-button task-calendar-today"
          onClick={() => onJumpDate(today)}
        >
          回到今天
        </button>
      </div>
      <div className="task-calendar-view-actions">
        {actions}
        <div
          className="task-workspace-switch"
          role="group"
          aria-label="日历范围"
        >
          {(['week', 'month'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={mode === option ? 'is-active' : ''}
              aria-pressed={mode === option}
              onClick={() => onModeChange(option)}
            >
              {option === 'week' ? '周' : '月'}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
