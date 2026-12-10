import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import type { LearningTask } from './types';
import {
  CALENDAR_WEEKDAYS,
  computeCalendarCellVisibleCount,
  dateKey,
  formatAgendaDay,
  localToday,
  monthGrid,
  parseDateKey,
  shiftedDateByDays,
  weekGrid,
} from './calendar-model';
import { compareTasksBy, TASK_PRIORITY_LABELS } from './task-list-model';
import type { TaskSortBy } from './task-list-model';
import WorkspaceCalendarNav from './WorkspaceCalendarNav';
import type { CalendarMode } from './WorkspaceCalendarNav';
import WorkspaceDatePicker from './WorkspaceDatePicker';
import { TASK_STATUS_NAMES, TaskCompletion } from './WorkspaceControls';
import { useCalendarRowHeight } from './useCalendarRowHeight';
import './task-planner-calendar.css';

const CALENDAR_STATE_KEY = 'seamind:task-calendar:v1';
const CALENDAR_MODES = ['week', 'month', 'year'] as const;
type Agenda = 'date' | 'undated';
const DAY_OFFSETS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};
const MONTHS = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月',
];
const HOURS = Array.from(
  { length: 24 },
  (_, hour) => `${String(hour).padStart(2, '0')}:00`,
);
const STATUS_MARKS = { todo: '', doing: '·', done: '✓', cancelled: '×' };

function readCalendarState(): { date: string; mode: CalendarMode } {
  const fallback = { date: localToday(), mode: 'week' as const };
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(CALENDAR_STATE_KEY) ?? '{}',
    );
    return {
      date:
        typeof saved.date === 'string' && parseDateKey(saved.date)
          ? saved.date
          : fallback.date,
      mode:
        saved.mode === 'month' || saved.mode === 'year'
          ? saved.mode
          : fallback.mode,
    };
  } catch {
    return fallback;
  }
}

interface CalendarProps {
  tasks: LearningTask[];
  onOpenTask(id: string, opener: HTMLElement): void;
  onCloseTask(): void;
  onCreateTask(date: string): void;
  onMoveTask(task: LearningTask, date: string | null): void;
  onToggleTaskCompletion(task: LearningTask): void;
  busyTaskIds: ReadonlySet<string>;
  today: string;
  detailOpen: boolean;
  sortBy: TaskSortBy;
  onResetFilters?: () => void;
}

interface AgendaProps {
  id: string;
  kind: Agenda;
  date: string;
  today: string;
  tasks: LearningTask[];
  busyTaskIds: ReadonlySet<string>;
  dragActive: boolean;
  onClose(): void;
  onCreateTask(date: string): void;
  onOpenTask(id: string, opener: HTMLElement): void;
  onToggleTaskCompletion(task: LearningTask): void;
  onMoveTask(task: LearningTask, date: string | null): void;
  onDragTask(event: DragEvent<HTMLElement>, task: LearningTask): void;
  onDragEnd(): void;
  onDropUndated(): void;
}

function CalendarAgenda({
  id,
  kind,
  date,
  today,
  tasks,
  busyTaskIds,
  dragActive,
  onClose,
  onCreateTask,
  onOpenTask,
  onToggleTaskCompletion,
  onMoveTask,
  onDragTask,
  onDragEnd,
  onDropUndated,
}: AgendaProps) {
  const [completedOpen, setCompletedOpen] = useState(false);
  const completedId = useId();
  const pending = tasks.filter(
    (task) => task.status === 'todo' || task.status === 'doing',
  );
  const cancelled = tasks.filter((task) => task.status === 'cancelled');
  const completed = tasks.filter((task) => task.status === 'done');
  const rows = (entries: LearningTask[]) =>
    entries.map((task) => (
      <article
        className={`task-agenda-row is-${task.status}`}
        key={task.id}
        draggable={!busyTaskIds.has(task.id)}
        onDragStart={(event) => onDragTask(event, task)}
        onDragEnd={onDragEnd}
      >
        <div className="task-agenda-row-main">
          <TaskCompletion
            status={task.status}
            title={task.title}
            disabled={busyTaskIds.has(task.id)}
            onClick={() => onToggleTaskCompletion(task)}
          />
          <button
            type="button"
            className="task-calendar-item-open"
            title={task.title}
            data-task-open={task.id}
            onClick={(event) => onOpenTask(task.id, event.currentTarget)}
          >
            <span className="task-calendar-item-title">{task.title}</span>
          </button>
        </div>
        <div className="task-agenda-row-meta">
          <span>
            {TASK_STATUS_NAMES[task.status]}
            {task.priority > 0
              ? ` · ${TASK_PRIORITY_LABELS[task.priority]}`
              : ''}
          </span>
          <WorkspaceDatePicker
            label={`${task.title}的截止日期`}
            display={task.dueDate ? '改期' : '设截止日期'}
            today={today}
            value={task.dueDate}
            clearable
            disabled={busyTaskIds.has(task.id)}
            onChange={(nextDate) => onMoveTask(task, nextDate)}
          />
        </div>
      </article>
    ));

  return (
    <aside
      id={id}
      className="task-calendar-agenda"
      aria-label={kind === 'date' ? '当天任务' : '无截止日期的任务'}
    >
      <div className="task-calendar-agenda-head">
        <div>
          <strong>
            {kind === 'date' ? formatAgendaDay(date) : '无截止日期'}
          </strong>
          <small aria-live="polite">{pending.length} 项待处理</small>
        </div>
        <button
          type="button"
          className="task-panel-close"
          aria-label="关闭日程"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {kind === 'date' && (
        <div className="task-agenda-actions">
          <button type="button" onClick={() => onCreateTask(date)}>
            <span aria-hidden="true">+</span> 添加任务
          </button>
        </div>
      )}
      <div
        className="task-calendar-agenda-list task-agenda-rows"
        onDragOver={(event) => {
          if (dragActive && kind === 'undated') event.preventDefault();
        }}
        onDrop={(event) => {
          if (!dragActive || kind !== 'undated') return;
          event.preventDefault();
          onDropUndated();
        }}
      >
        {pending.length === 0 && (
          <p className="task-agenda-empty">
            {tasks.length
              ? '没有待处理任务'
              : kind === 'date'
                ? '这一天还没有任务'
                : '没有无截止日期的待处理任务'}
          </p>
        )}
        {rows(pending)}
        {rows(cancelled)}
        {completedOpen && (
          <div id={completedId} className="task-agenda-completed">
            {rows(completed)}
          </div>
        )}
      </div>
      {completed.length > 0 && (
        <button
          type="button"
          className="task-agenda-completed-toggle"
          aria-expanded={completedOpen}
          aria-controls={completedOpen ? completedId : undefined}
          onClick={() => setCompletedOpen((open) => !open)}
        >
          <span aria-hidden="true">{completedOpen ? '⌄' : '›'}</span>
          已完成 <span>{completed.length}</span>
        </button>
      )}
    </aside>
  );
}

export default function TaskCalendar({
  tasks,
  onOpenTask,
  onCloseTask,
  onCreateTask,
  onMoveTask,
  onToggleTaskCompletion,
  busyTaskIds,
  today,
  detailOpen,
  sortBy,
  onResetFilters,
}: CalendarProps) {
  const [saved] = useState(readCalendarState);
  const [selectedDate, setSelectedDate] = useState(saved.date);
  const [mode, setMode] = useState<CalendarMode>(saved.mode);
  const [agenda, setAgenda] = useState<Agenda | null>('date');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const previousToday = useRef(today);
  const gridRef = useRef<HTMLDivElement>(null);
  const datesRef = useRef<HTMLDivElement>(null);
  const agendaId = useId();
  const { year, month } = parseDateKey(selectedDate)!;
  const cells = useMemo(
    () => (mode === 'week' ? weekGrid(selectedDate) : monthGrid(year, month)),
    [mode, selectedDate, year, month],
  );
  const rowHeight = useCalendarRowHeight(
    gridRef,
    cells.length / 7,
    mode === 'month',
  );
  const yearMonths = useMemo(
    () =>
      MONTHS.map((label, index) => ({
        label,
        first: dateKey(year, index + 1, 1),
        days: monthGrid(year, index + 1),
      })),
    [year],
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(
        CALENDAR_STATE_KEY,
        JSON.stringify({ date: selectedDate, mode }),
      );
    } catch {
      // The current view is still available when session storage is inaccessible.
    }
  }, [mode, selectedDate]);

  useEffect(() => {
    const previous = previousToday.current;
    previousToday.current = today;
    if (previous !== today)
      setSelectedDate((date) => (date === previous ? today : date));
  }, [today]);

  const { byDate, undated } = useMemo(() => {
    const byDate = new Map<string, LearningTask[]>();
    const undated: LearningTask[] = [];
    const sorted = [...tasks].sort((left, right) =>
      compareTasksBy(left, right, sortBy),
    );
    for (const task of sorted) {
      if (!task.dueDate || !parseDateKey(task.dueDate)) {
        undated.push(task);
        continue;
      }
      const entries = byDate.get(task.dueDate) ?? [];
      entries.push(task);
      byDate.set(task.dueDate, entries);
    }
    return { byDate, undated };
  }, [sortBy, tasks]);

  const openAgenda = (next: Agenda) => {
    onCloseTask();
    setAgenda(next);
  };
  const selectDate = (date: string) => {
    if (!parseDateKey(date)) return;
    setSelectedDate(date);
    openAgenda('date');
  };
  const moveTask = (task: LearningTask, date: string | null) => {
    setDraggingId(null);
    if (task.dueDate !== date) onMoveTask(task, date);
  };
  const dropOn = (date: string | null) => {
    const task = tasks.find((entry) => entry.id === draggingId);
    if (task) moveTask(task, date);
  };
  const dragTask = (event: DragEvent<HTMLElement>, task: LearningTask) => {
    event.dataTransfer.setData('text/plain', task.id);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(task.id);
  };
  const endDrag = () => setDraggingId(null);
  const dropProps = (date: string) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (draggingId && parseDateKey(date)) event.preventDefault();
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!draggingId || !parseDateKey(date)) return;
      event.preventDefault();
      dropOn(date);
    },
  });
  const navigateDay = (
    event: KeyboardEvent<HTMLButtonElement>,
    date: string,
  ) => {
    const offset = DAY_OFFSETS[event.key];
    if (offset == null) return;
    event.preventDefault();
    const next = shiftedDateByDays(date, offset);
    selectDate(next);
    requestAnimationFrame(() =>
      datesRef.current
        ?.querySelector<HTMLButtonElement>(`[data-calendar-day="${next}"]`)
        ?.focus(),
    );
  };
  const dateButton = (cell: { date: string; day: number }) => (
    <button
      type="button"
      className={`task-calendar-day-number${cell.date === today ? ' is-today' : ''}`}
      data-calendar-day={cell.date}
      disabled={!parseDateKey(cell.date)}
      aria-label={`${cell.date}，${byDate.get(cell.date)?.length ?? 0} 项任务`}
      aria-current={cell.date === today ? 'date' : undefined}
      aria-pressed={cell.date === selectedDate}
      tabIndex={cell.date === selectedDate ? 0 : -1}
      onClick={() => selectDate(cell.date)}
      onKeyDown={(event) => navigateDay(event, cell.date)}
      data-has-tasks={(byDate.get(cell.date)?.length ?? 0) > 0 || undefined}
    >
      {cell.day}
    </button>
  );
  const renderItems = (date: string, max: number) => {
    const entries = byDate.get(date) ?? [];
    return (
      <div className="task-calendar-day-items">
        {entries.slice(0, max).map((task) => (
          <div
            key={task.id}
            className={`task-calendar-item is-compact is-${task.status}`}
            draggable={!busyTaskIds.has(task.id)}
            onDragStart={(event) => dragTask(event, task)}
            onDragEnd={endDrag}
          >
            <button
              type="button"
              className="task-calendar-item-open"
              title={`${task.title} · ${TASK_STATUS_NAMES[task.status]}`}
              data-task-open={task.id}
              onClick={(event) => {
                setSelectedDate(date);
                setAgenda('date');
                onOpenTask(task.id, event.currentTarget);
              }}
            >
              <span className="task-calendar-status-mark" aria-hidden="true">
                {STATUS_MARKS[task.status]}
              </span>
              <span className="task-calendar-item-title">{task.title}</span>
            </button>
          </div>
        ))}
        {entries.length > max && (
          <button
            type="button"
            className="task-calendar-more"
            onClick={() => selectDate(date)}
          >
            +{entries.length - max} 项
          </button>
        )}
      </div>
    );
  };
  const agendaVisible = agenda !== null && !detailOpen;
  const agendaTasks =
    agenda === 'undated' ? undated : (byDate.get(selectedDate) ?? []);

  return (
    <section
      className={`task-calendar task-planner-calendar is-${mode}`}
      aria-label="任务日历"
    >
      <WorkspaceCalendarNav
        date={selectedDate}
        mode={mode}
        modes={CALENDAR_MODES}
        today={today}
        onDateChange={setSelectedDate}
        onJumpDate={selectDate}
        onModeChange={setMode}
        actions={
          <div className="task-calendar-actions">
            <button
              type="button"
              className="task-calendar-nav-button"
              aria-controls={
                agendaVisible && agenda === 'date' ? agendaId : undefined
              }
              aria-pressed={agendaVisible && agenda === 'date'}
              onClick={() =>
                agendaVisible && agenda === 'date'
                  ? setAgenda(null)
                  : openAgenda('date')
              }
            >
              当天任务
            </button>
            <button
              type="button"
              className="task-calendar-nav-button"
              aria-controls={
                agendaVisible && agenda === 'undated' ? agendaId : undefined
              }
              aria-pressed={agendaVisible && agenda === 'undated'}
              onClick={() =>
                agendaVisible && agenda === 'undated'
                  ? setAgenda(null)
                  : openAgenda('undated')
              }
            >
              无截止日期 <span>{undated.length}</span>
            </button>
          </div>
        }
      />
      {tasks.length === 0 && onResetFilters && (
        <div className="task-calendar-filter-empty">
          没有符合当前筛选的任务。
          <button type="button" onClick={onResetFilters}>
            清除筛选
          </button>
        </div>
      )}
      <div className="task-calendar-content">
        <div className="task-calendar-grid-wrap" ref={datesRef}>
          {mode === 'week' ? (
            <div
              className="task-week-board"
              role="region"
              aria-label="任务周历"
            >
              <div className="task-week-board-sticky">
                <div className="task-week-row task-week-date-row">
                  <span className="task-week-gutter" aria-hidden="true" />
                  {cells.map((cell, index) => (
                    <div
                      key={cell.date}
                      className="task-week-date"
                      {...dropProps(cell.date)}
                    >
                      <span>{CALENDAR_WEEKDAYS[index]}</span>
                      {dateButton(cell)}
                    </div>
                  ))}
                </div>
                <div className="task-week-row task-week-all-day">
                  <span className="task-week-gutter">全天</span>
                  {cells.map((cell) => (
                    <div
                      key={cell.date}
                      className={`task-week-all-day-cell${cell.date === selectedDate ? ' is-selected' : ''}`}
                      {...dropProps(cell.date)}
                    >
                      {renderItems(cell.date, 3)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="task-week-hours" aria-hidden="true">
                {HOURS.map((hour) => (
                  <div className="task-week-row task-week-hour" key={hour}>
                    <span className="task-week-gutter">{hour}</span>
                    {cells.map((cell) => (
                      <span
                        className={
                          cell.date === selectedDate ? 'is-selected' : ''
                        }
                        key={cell.date}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ) : mode === 'year' ? (
            <div
              className="task-year-board"
              role="region"
              aria-label="任务年历"
            >
              {yearMonths.map(({ label, first, days }) => (
                <section className="task-year-month" key={first}>
                  <h3>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(first);
                        setMode('month');
                      }}
                    >
                      {label}
                    </button>
                  </h3>
                  <div className="task-year-month-grid">
                    {CALENDAR_WEEKDAYS.map((day) => (
                      <span
                        key={day}
                        className="task-year-weekday"
                        aria-hidden="true"
                      >
                        {day.slice(1)}
                      </span>
                    ))}
                    {days.map((cell) =>
                      cell.inMonth ? (
                        <div
                          className="task-year-day"
                          key={cell.date}
                          {...dropProps(cell.date)}
                        >
                          {dateButton(cell)}
                        </div>
                      ) : (
                        <span key={cell.date} aria-hidden="true" />
                      ),
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <>
              <div className="task-calendar-weekdays" aria-hidden="true">
                {CALENDAR_WEEKDAYS.map((day) => (
                  <div className="task-calendar-weekday" key={day}>
                    {day}
                  </div>
                ))}
              </div>
              <div
                ref={gridRef}
                className="task-calendar-grid"
                style={{
                  gridTemplateRows: `repeat(${cells.length / 7}, minmax(84px, 1fr))`,
                }}
                role="region"
                aria-label="任务月历"
              >
                {cells.map((cell) => (
                  <div
                    key={cell.date}
                    className={`task-calendar-day${!cell.inMonth ? ' is-outside' : ''}${cell.date === today ? ' is-today' : ''}${cell.date === selectedDate ? ' is-selected' : ''}${draggingId ? ' is-drop-target' : ''}`}
                    {...dropProps(cell.date)}
                    onClick={(event) => {
                      if (
                        event.target instanceof Element &&
                        !event.target.closest('button, .task-calendar-item')
                      )
                        selectDate(cell.date);
                    }}
                  >
                    <div className="task-calendar-day-head">
                      {dateButton(cell)}
                      <button
                        type="button"
                        className="task-calendar-day-add"
                        aria-label={`在 ${cell.date} 新建任务`}
                        title="在这一天新建任务"
                        disabled={!parseDateKey(cell.date)}
                        onClick={() => {
                          selectDate(cell.date);
                          onCreateTask(cell.date);
                        }}
                      >
                        +
                      </button>
                    </div>
                    {renderItems(
                      cell.date,
                      computeCalendarCellVisibleCount(
                        'month',
                        rowHeight,
                        byDate.get(cell.date)?.length ?? 0,
                      ),
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        {agendaVisible && (
          <CalendarAgenda
            key={agenda === 'date' ? selectedDate : 'undated'}
            id={agendaId}
            kind={agenda}
            date={selectedDate}
            today={today}
            tasks={agendaTasks}
            busyTaskIds={busyTaskIds}
            dragActive={draggingId !== null}
            onCreateTask={onCreateTask}
            onOpenTask={onOpenTask}
            onToggleTaskCompletion={onToggleTaskCompletion}
            onClose={() => setAgenda(null)}
            onMoveTask={moveTask}
            onDragTask={dragTask}
            onDragEnd={endDrag}
            onDropUndated={() => dropOn(null)}
          />
        )}
      </div>
    </section>
  );
}
