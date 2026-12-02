import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { LearningTask } from './types';
import {
  CALENDAR_WEEKDAYS,
  computeCalendarCellVisibleCount,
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

const CALENDAR_STATE_KEY = 'seamind:task-calendar:v1';
type Agenda = 'date' | 'undated';
const DAY_OFFSETS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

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
      mode: saved.mode === 'month' ? ('month' as const) : ('week' as const),
    };
  } catch {
    return fallback;
  }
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
}: {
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
}) {
  const [saved] = useState(readCalendarState);
  const [selectedDate, setSelectedDate] = useState(saved.date);
  const [mode, setMode] = useState<CalendarMode>(saved.mode);
  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const previousToday = useRef(today);
  const gridRef = useRef<HTMLDivElement>(null);
  const agendaId = useId();
  const month = parseDateKey(selectedDate)!;
  const cells = useMemo(
    () =>
      mode === 'week'
        ? weekGrid(selectedDate)
        : monthGrid(month.year, month.month),
    [mode, selectedDate, month.year, month.month],
  );
  const rowHeight = useCalendarRowHeight(
    gridRef,
    cells.length / 7,
    mode === 'month',
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(
        CALENDAR_STATE_KEY,
        JSON.stringify({ date: selectedDate, mode }),
      );
    } catch {
      // 日期和视图仍保留在当前工作区。
    }
  }, [mode, selectedDate]);

  useEffect(() => {
    const previous = previousToday.current;
    previousToday.current = today;
    if (previous === today) return;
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
    if (task.dueDate === date) return;
    onMoveTask(task, date);
  };
  const dropOn = (date: string | null) => {
    const task = tasks.find((entry) => entry.id === draggingId);
    if (task) moveTask(task, date);
  };
  const agendaTasks =
    agenda === 'undated' ? undated : (byDate.get(selectedDate) ?? []);
  const agendaVisible = agenda != null && !detailOpen;

  return (
    <section
      className={`task-calendar${mode === 'week' ? ' is-week' : ''}`}
      aria-label="任务日历"
    >
      <WorkspaceCalendarNav
        date={selectedDate}
        mode={mode}
        today={today}
        onDateChange={setSelectedDate}
        onJumpDate={selectDate}
        onModeChange={setMode}
        actions={
          <div className="task-calendar-actions">
            <button
              type="button"
              className="task-calendar-nav-button"
              aria-controls={agendaVisible ? agendaId : undefined}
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
              aria-controls={agendaVisible ? agendaId : undefined}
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
        <div className="task-calendar-grid-wrap">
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
            aria-label={mode === 'week' ? '任务周历' : '任务月历'}
          >
            {cells.map((cell) => {
              const entries = byDate.get(cell.date) ?? [];
              const limit = computeCalendarCellVisibleCount(
                mode,
                rowHeight,
                entries.length,
              );
              const valid = Boolean(parseDateKey(cell.date));
              return (
                <div
                  key={cell.date}
                  className={`task-calendar-day${mode === 'month' && !cell.inMonth ? ' is-outside' : ''}${cell.date === today ? ' is-today' : ''}${cell.date === selectedDate ? ' is-selected' : ''}${draggingId ? ' is-drop-target' : ''}`}
                  onClick={(event) => {
                    if (
                      valid &&
                      event.target instanceof Element &&
                      !event.target.closest('button, .task-calendar-item')
                    )
                      selectDate(cell.date);
                  }}
                  onDragOver={(event) => {
                    if (draggingId && valid) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggingId && valid) dropOn(cell.date);
                  }}
                >
                  <div className="task-calendar-day-head">
                    <button
                      type="button"
                      className="task-calendar-day-number"
                      data-calendar-day={cell.date}
                      disabled={!valid}
                      aria-label={`${cell.date}，${entries.length} 项任务`}
                      aria-current={cell.date === today ? 'date' : undefined}
                      aria-pressed={cell.date === selectedDate}
                      tabIndex={cell.date === selectedDate ? 0 : -1}
                      onClick={() => selectDate(cell.date)}
                      onKeyDown={(event) => {
                        const offset = DAY_OFFSETS[event.key];
                        if (offset == null) return;
                        event.preventDefault();
                        const next = shiftedDateByDays(cell.date, offset);
                        selectDate(next);
                        requestAnimationFrame(() =>
                          gridRef.current
                            ?.querySelector<HTMLButtonElement>(
                              `[data-calendar-day="${next}"]`,
                            )
                            ?.focus(),
                        );
                      }}
                    >
                      {cell.day}
                    </button>
                    <button
                      type="button"
                      className="task-calendar-day-add"
                      aria-label={`在 ${cell.date} 新建任务`}
                      title="在这一天新建任务"
                      disabled={!valid}
                      onClick={() => {
                        selectDate(cell.date);
                        onCreateTask(cell.date);
                      }}
                    >
                      +
                    </button>
                  </div>
                  <div className="task-calendar-day-items">
                    {entries.slice(0, limit).map((task) => (
                      <div
                        key={task.id}
                        className={`task-calendar-item is-compact is-${task.status}`}
                        draggable={!busyTaskIds.has(task.id)}
                        onDragStart={(event) => {
                          event.dataTransfer.setData('text/plain', task.id);
                          event.dataTransfer.effectAllowed = 'move';
                          setDraggingId(task.id);
                        }}
                        onDragEnd={() => setDraggingId(null)}
                      >
                        <button
                          type="button"
                          className="task-calendar-item-open"
                          title={`${task.title} · ${TASK_STATUS_NAMES[task.status]}`}
                          data-task-open={task.id}
                          onClick={(event) => {
                            setSelectedDate(cell.date);
                            setAgenda('date');
                            onOpenTask(task.id, event.currentTarget);
                          }}
                        >
                          <span className="task-calendar-item-title">
                            {task.title}
                          </span>
                        </button>
                      </div>
                    ))}
                    {entries.length > limit && (
                      <button
                        type="button"
                        className="task-calendar-more"
                        onClick={() => selectDate(cell.date)}
                      >
                        另有 {entries.length - limit} 项
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        {agendaVisible && (
          <aside
            id={agendaId}
            className="task-calendar-agenda"
            aria-label={agenda === 'date' ? '当天任务' : '无截止日期的任务'}
          >
            <div className="task-calendar-agenda-head">
              <strong>
                {agenda === 'date'
                  ? formatAgendaDay(selectedDate)
                  : '无截止日期'}{' '}
                <small>{agendaTasks.length} 项</small>
              </strong>
              {agenda === 'date' && (
                <button
                  type="button"
                  onClick={() => onCreateTask(selectedDate)}
                >
                  + 新建
                </button>
              )}
              <button
                type="button"
                className="task-panel-close"
                aria-label="关闭日程"
                onClick={() => setAgenda(null)}
              >
                ×
              </button>
            </div>
            <div
              className="task-calendar-agenda-list task-agenda-rows"
              onDragOver={(event) => {
                if (draggingId && agenda === 'undated') event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (draggingId && agenda === 'undated') dropOn(null);
              }}
            >
              {agendaTasks.length === 0 && (
                <p className="task-muted">
                  {agenda === 'date'
                    ? '这一天没有截止任务。'
                    : '当前没有无截止日期的任务。'}
                </p>
              )}
              {agendaTasks.map((task) => (
                <div
                  className={`task-agenda-row is-${task.status}`}
                  key={task.id}
                  draggable={!busyTaskIds.has(task.id)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData('text/plain', task.id);
                    event.dataTransfer.effectAllowed = 'move';
                    setDraggingId(task.id);
                  }}
                  onDragEnd={() => setDraggingId(null)}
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
                      onClick={(event) =>
                        onOpenTask(task.id, event.currentTarget)
                      }
                    >
                      <span className="task-calendar-item-title">
                        {task.title}
                      </span>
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
                      onChange={(date) => moveTask(task, date)}
                    />
                  </div>
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
