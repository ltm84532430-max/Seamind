import { useRef, useState } from 'react';
import { formatCalendarDay, parseDateKey } from './calendar-model';
import { habitDateOrdinal } from './habit-list-model';
import type { DailyHabitStats } from './habit-statistics-model';
import './styles/habit-views.css';

const WEEKDAY_LABELS = ['一', '', '三', '', '五', '', '日'];
const KEY_OFFSETS: Record<string, number> = {
  ArrowLeft: -7,
  ArrowRight: 7,
  ArrowUp: -1,
  ArrowDown: 1,
};

export default function ActivityHeatmap({
  days,
  label,
  describe,
  levelForCount = (count) => Math.min(4, count),
  selectedDate,
  today,
  onSelectDate,
  onPreviewDate,
}: {
  days: readonly DailyHabitStats[];
  label: string;
  describe(day: DailyHabitStats): string;
  levelForCount?(count: number): number;
  selectedDate?: string | null;
  today?: string;
  onSelectDate(date: string): void;
  onPreviewDate?(date: string | null): void;
}) {
  const [focusedDate, setFocusedDate] = useState('');
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  const pastEnd = today ? days.findIndex((day) => day.date > today) : -1;
  const lastAvailable = (pastEnd < 0 ? days.length : pastEnd) - 1;
  const selectable = (day: DailyHabitStats) => !today || day.date <= today;
  const tabDate = days.some(
    (day) => day.date === focusedDate && selectable(day),
  )
    ? focusedDate
    : (selectedDate ?? days[lastAvailable]?.date);
  const firstOrdinal = days[0] ? habitDateOrdinal(days[0].date) : null;
  const mondayOffset =
    firstOrdinal == null
      ? 0
      : (new Date(firstOrdinal * 86_400_000).getUTCDay() + 6) % 7;
  const weekCount = Math.ceil((mondayOffset + days.length) / 7);
  const columns = `repeat(${weekCount}, var(--activity-cell-size, 20px))`;
  const monthTicks = new Map<number, string>();
  for (const [index, day] of days.entries()) {
    const parsed = parseDateKey(day.date);
    if (parsed && (index === 0 || parsed.day === 1)) {
      monthTicks.set(
        Math.floor((mondayOffset + index) / 7) + 1,
        `${parsed.month}月`,
      );
    }
  }

  return (
    <div className="habit-heatmap-layout">
      <div className="habit-heatmap-weekdays" aria-hidden="true">
        {WEEKDAY_LABELS.map((name, index) => (
          <span key={index}>{name}</span>
        ))}
      </div>
      <div
        className="habit-heatmap-scroll"
        onMouseLeave={() => onPreviewDate?.(null)}
      >
        <div
          className="habit-heatmap-months"
          style={{ gridTemplateColumns: columns }}
          aria-hidden="true"
        >
          {Array.from(monthTicks, ([week, title]) => (
            <span key={week} style={{ gridColumn: week }}>
              {title}
            </span>
          ))}
        </div>
        <div
          className="habit-heatmap-grid"
          role="group"
          aria-label={label}
          style={{ gridTemplateColumns: columns }}
        >
          {days.map((day, index) => {
            const position = mondayOffset + index;
            const available = selectable(day);
            const summary = available ? describe(day) : '尚未到来';
            const text = `${formatCalendarDay(day.date, true)} · ${summary}`;
            return (
              <button
                type="button"
                className={`habit-heatmap-cell level-${levelForCount(day.done)}${day.done === 0 && day.skipped > 0 ? ' is-skipped' : ''}`}
                key={day.date}
                style={{
                  gridColumn: Math.floor(position / 7) + 1,
                  gridRow: (position % 7) + 1,
                }}
                title={text}
                aria-label={text}
                aria-current={day.date === today ? 'date' : undefined}
                aria-pressed={
                  selectedDate === undefined
                    ? undefined
                    : day.date === selectedDate
                }
                disabled={!available}
                tabIndex={available && day.date === tabDate ? 0 : -1}
                ref={(node) => {
                  if (node) cellRefs.current.set(day.date, node);
                  else cellRefs.current.delete(day.date);
                }}
                onMouseEnter={() => onPreviewDate?.(day.date)}
                onFocus={() => {
                  setFocusedDate(day.date);
                  onPreviewDate?.(day.date);
                }}
                onBlur={() => onPreviewDate?.(null)}
                onKeyDown={(event) => {
                  const offset = KEY_OFFSETS[event.key];
                  const target =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? lastAvailable
                        : offset == null
                          ? -1
                          : index + offset;
                  if (target < 0 || target > lastAvailable) return;
                  event.preventDefault();
                  cellRefs.current.get(days[target].date)?.focus();
                }}
                onClick={() => onSelectDate(day.date)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
