import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import {
  CALENDAR_WEEKDAYS,
  formatCalendarDay,
  monthGrid,
  parseDateInput,
  parseDateKey,
  shiftedDateByDays,
  shiftedDateByMonth,
  weekGrid,
} from './calendar-model';

const dayOffsets: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

export default function WorkspaceDatePicker({
  value,
  today,
  label,
  display,
  triggerIcon,
  emptyLabel = '设置日期',
  clearable = false,
  presets = true,
  disabled = false,
  onChange,
}: {
  value: string | null;
  today: string;
  label: string;
  display?: string;
  triggerIcon?: ReactNode;
  emptyLabel?: string;
  clearable?: boolean;
  presets?: boolean;
  disabled?: boolean;
  onChange(date: string | null): void;
}) {
  const id = useId();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value ?? today);
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);
  const month = parseDateKey(cursor) ?? parseDateKey(today)!;
  const shown =
    display ?? (value ? formatCalendarDay(value, true) : emptyLabel);

  useLayoutEffect(() => {
    const panel = panelRef.current!;
    const onToggle = () => setOpen(panel.matches(':popover-open'));
    panel.addEventListener('toggle', onToggle);
    return () => panel.removeEventListener('toggle', onToggle);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current!;
    const position = () => {
      const anchor = anchorRef.current!.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const maxLeft = clientWidth - panel.offsetWidth - 8;
      const maxTop = clientHeight - panel.offsetHeight - 8;
      panel.style.left = `${Math.max(8, Math.min(anchor.left, maxLeft))}px`;
      panel.style.top = `${Math.max(8, anchor.bottom + 5 <= maxTop ? anchor.bottom + 5 : Math.min(anchor.top - panel.offsetHeight - 5, maxTop))}px`;
    };
    position();
    inputRef.current?.focus({ preventScroll: true });
    const resize = new ResizeObserver(position);
    resize.observe(panel);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);

  const close = () => {
    panelRef.current?.hidePopover();
    setOpen(false);
    anchorRef.current?.focus({ preventScroll: true });
  };
  const select = (date: string | null) => {
    close();
    onChange(date);
  };
  const applyText = () => {
    const date = parseDateInput(input);
    if (date) select(date);
    else setInvalid(true);
  };
  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const offset = dayOffsets[event.key];
    const monthStep =
      event.key === 'PageUp' ? -1 : event.key === 'PageDown' ? 1 : 0;
    if (offset == null && !monthStep) return;
    event.preventDefault();
    const next = monthStep
      ? shiftedDateByMonth(date, monthStep)
      : shiftedDateByDays(date, offset);
    setCursor(next);
    requestAnimationFrame(() => {
      panelRef.current
        ?.querySelector<HTMLButtonElement>(`[data-picker-day="${next}"]`)
        ?.focus();
    });
  };

  return (
    <div className="workspace-date-field">
      <button
        ref={anchorRef}
        type="button"
        className="workspace-date-trigger"
        aria-label={`${label}，${shown}`}
        title={label}
        aria-haspopup="dialog"
        aria-controls={id}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          const panel = panelRef.current!;
          if (panel.matches(':popover-open')) {
            close();
            return;
          }
          setCursor(value && parseDateKey(value) ? value : today);
          setInput(value ?? '');
          setInvalid(false);
          panel.showPopover();
          setOpen(true);
        }}
      >
        {triggerIcon}
        <span>{shown}</span>
        {!triggerIcon && <span aria-hidden="true">⌄</span>}
      </button>
      <div
        ref={panelRef}
        id={id}
        className="workspace-date-popover"
        popover="auto"
        role="dialog"
        aria-label={label}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
      >
        {open && (
          <>
            <div className="workspace-date-entry">
              <input
                ref={inputRef}
                aria-label={`${label}，年-月-日`}
                aria-invalid={invalid}
                placeholder="YYYY-MM-DD"
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  setInvalid(false);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing)
                    return;
                  event.preventDefault();
                  applyText();
                }}
              />
              <button type="button" onClick={applyText}>
                确定
              </button>
            </div>
            {invalid && (
              <span className="workspace-date-error" role="alert">
                请输入有效日期，例如 {today}。
              </span>
            )}
            {presets && (
              <div className="workspace-date-presets">
                <button type="button" onClick={() => select(today)}>
                  今天
                </button>
                <button
                  type="button"
                  onClick={() => select(shiftedDateByDays(today, 1))}
                >
                  明天
                </button>
                <button
                  type="button"
                  onClick={() =>
                    select(weekGrid(shiftedDateByDays(today, 7))[0].date)
                  }
                >
                  下周一
                </button>
              </div>
            )}
            <div className="workspace-date-month">
              <button
                type="button"
                aria-label="上个月"
                onClick={() => setCursor(shiftedDateByMonth(cursor, -1))}
              >
                ‹
              </button>
              <strong aria-live="polite">
                {month.year}年{month.month}月
              </strong>
              <button
                type="button"
                aria-label="下个月"
                onClick={() => setCursor(shiftedDateByMonth(cursor, 1))}
              >
                ›
              </button>
            </div>
            <div className="workspace-date-grid">
              {CALENDAR_WEEKDAYS.map((day) => (
                <span key={day}>{day}</span>
              ))}
              {monthGrid(month.year, month.month).map((day) => (
                <button
                  key={day.date}
                  type="button"
                  data-picker-day={day.date}
                  className={day.inMonth ? undefined : 'is-outside'}
                  disabled={!parseDateKey(day.date)}
                  tabIndex={day.date === cursor ? 0 : -1}
                  aria-label={formatCalendarDay(day.date, true)}
                  aria-current={day.date === today ? 'date' : undefined}
                  aria-pressed={day.date === value}
                  onKeyDown={(event) => moveFocus(event, day.date)}
                  onClick={() => select(day.date)}
                >
                  {day.day}
                </button>
              ))}
            </div>
            {clearable && value && (
              <button
                type="button"
                className="workspace-date-clear"
                onClick={() => select(null)}
              >
                清除日期
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
