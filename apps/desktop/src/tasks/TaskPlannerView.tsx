import { useMemo, useState } from 'react';
import { formatAgendaDay, shiftedDateByDays } from './calendar-model';
import { formatMinutesCompact } from './task-short-syntax';
import { useTaskPointerDrag } from './useTaskPointerDrag';
import TaskCard from './components/TaskCard';
import TaskSectionHeader from './components/TaskSectionHeader';
import type { QuickAddContext } from './components/TaskInlineQuickAdd';
import type { LearningPlan, LearningTask, TaskTag } from './types';

interface Props {
  tasks: readonly LearningTask[];
  plans: readonly LearningPlan[];
  tags: readonly TaskTag[];
  today: string;
  busyTaskIds: ReadonlySet<string>;
  selectedId: string | null;
  activeTimerTaskId: string | null;
  activeTimerRunning: boolean;
  liveSecondsByTask(taskId: string): number;
  onOpenTask(id: string, opener: HTMLElement): void;
  onToggleCompletion(task: LearningTask): void;
  onMoveDate(task: LearningTask, date: string | null): void;
  onScheduleTask(
    task: LearningTask,
    scheduledDate: string | null,
    scheduledStartMinute?: number | null,
    clearDueDate?: boolean,
  ): Promise<void>;
  onToggleTimer(task: LearningTask): void;
  onEnterFocus(task: LearningTask): void;
  onUpdateEstimate(task: LearningTask, minutes: number | null): void;
  onQuickAdd(context: QuickAddContext): void;
}

const DAY_COUNT = 7;

export default function TaskPlannerView({
  tasks,
  plans,
  tags,
  today,
  busyTaskIds,
  selectedId,
  activeTimerTaskId,
  activeTimerRunning,
  liveSecondsByTask,
  onOpenTask,
  onToggleCompletion,
  onMoveDate,
  onScheduleTask,
  onToggleTimer,
  onEnterFocus,
  onUpdateEstimate,
  onQuickAdd,
}: Props) {
  const [startDate, setStartDate] = useState(today);
  const [dailyCapacityHours, setDailyCapacityHours] = useState(6);
  const [backlogOpen, setBacklogOpen] = useState(true);

  const { draggingTaskId, activeDropZone, beginCardDrag, dragGhost } =
    useTaskPointerDrag((task, dropZone) => {
      if (dropZone === 'backlog') {
        if (task.scheduledDate || task.dueDate) {
          void onScheduleTask(task, null, null, true);
        }
        return;
      }
      const currentTarget = task.scheduledDate || task.dueDate;
      if (currentTarget !== dropZone) {
        void onScheduleTask(task, dropZone, task.scheduledStartMinute ?? null);
      }
    });

  const plansById = useMemo(
    () => new Map(plans.map((p) => [p.id, p])),
    [plans],
  );
  const tagsById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const days = useMemo(
    () =>
      Array.from({ length: DAY_COUNT }, (_, idx) =>
        shiftedDateByDays(startDate, idx),
      ),
    [startDate],
  );

  const { byDate, backlog } = useMemo(() => {
    const map = new Map<string, LearningTask[]>();
    const unscheduled: LearningTask[] = [];
    for (const d of days) map.set(d, []);

    for (const task of tasks) {
      if (task.archivedAt || task.status === 'cancelled') continue;
      const targetDate = task.scheduledDate || task.dueDate;
      if (targetDate && map.has(targetDate)) {
        map.get(targetDate)!.push(task);
      } else if (
        !task.scheduledDate &&
        !task.dueDate &&
        task.status !== 'done'
      ) {
        unscheduled.push(task);
      }
    }

    for (const list of map.values()) {
      list.sort((a, b) => {
        const doneDiff =
          (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0);
        if (doneDiff !== 0) return doneDiff;
        const ma = a.scheduledStartMinute ?? 9999;
        const mb = b.scheduledStartMinute ?? 9999;
        if (ma !== mb) return ma - mb;
        return b.priority - a.priority || a.position - b.position;
      });
    }
    unscheduled.sort(
      (a, b) => b.priority - a.priority || a.position - b.position,
    );
    return { byDate: map, backlog: unscheduled };
  }, [days, tasks]);

  const capacityMinutes = dailyCapacityHours * 60;

  const renderTask = (task: LearningTask) => {
    const taskTags = (task.tagIds ?? [])
      .map((id) => tagsById.get(id))
      .filter((t): t is TaskTag => Boolean(t));
    const timerActive = activeTimerTaskId === task.id;
    const busy = busyTaskIds.has(task.id);
    return (
      <TaskCard
        key={task.id}
        task={task}
        today={today}
        planName={task.planId ? plansById.get(task.planId)?.title : null}
        tags={taskTags}
        selected={selectedId === task.id}
        busy={busy}
        timerActive={timerActive}
        timerRunning={timerActive && activeTimerRunning}
        liveSeconds={liveSecondsByTask(task.id)}
        isDragging={draggingTaskId === task.id}
        onPointerDown={(event) => beginCardDrag(event, task, busy)}
        onOpen={(opener) => onOpenTask(task.id, opener)}
        onToggleCompletion={() => onToggleCompletion(task)}
        onToggleTimer={() => onToggleTimer(task)}
        onEnterFocus={() => onEnterFocus(task)}
        onDateChange={(date) => onMoveDate(task, date)}
        onUpdateEstimate={(mins) => onUpdateEstimate(task, mins)}
      />
    );
  };

  return (
    <section className="t-planner" aria-label="多日规划视图">
      <div className="t-planner-toolbar">
        <div className="t-planner-nav">
          <button
            type="button"
            className="t-btn"
            onClick={() => setStartDate((d) => shiftedDateByDays(d, -7))}
          >
            ← 上一周
          </button>
          <button
            type="button"
            className="t-btn"
            onClick={() => setStartDate(today)}
          >
            今天
          </button>
          <button
            type="button"
            className="t-btn"
            onClick={() => setStartDate((d) => shiftedDateByDays(d, 7))}
          >
            下一周 →
          </button>
          <span className="t-planner-range">
            {startDate} 至 {days[days.length - 1]}
          </span>
        </div>
        <label className="t-section-stat">
          <span>日容量基准</span>
          <select
            className="t-field"
            style={{ height: 28, marginLeft: 6 }}
            value={dailyCapacityHours}
            onChange={(event) =>
              setDailyCapacityHours(Number(event.target.value))
            }
          >
            {[4, 5, 6, 7, 8, 10, 12].map((h) => (
              <option key={h} value={h}>
                {h}h
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="t-planner-body">
        <aside
          className={`t-planner-backlog${backlogOpen ? '' : ' is-collapsed'}${activeDropZone === 'backlog' ? ' is-drop-over' : ''}`}
          aria-label="未排期待办"
          data-drop-zone="backlog"
        >
          {backlogOpen ? (
            <>
              <TaskSectionHeader
                title="未排期"
                count={backlog.length}
                onAdd={() => onQuickAdd({ label: '未排期' })}
                extra={
                  <button
                    type="button"
                    className="t-section-add"
                    title="收起未排期栏"
                    onClick={() => setBacklogOpen(false)}
                  >
                    ‹
                  </button>
                }
              />
              <div className="t-planner-list">
                {backlog.length === 0 ? (
                  <p className="t-panel-empty">拖入取消排期</p>
                ) : (
                  backlog.map(renderTask)
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              className="t-icon-btn"
              title="展开未排期栏"
              onClick={() => setBacklogOpen(true)}
            >
              ›
            </button>
          )}
        </aside>

        <div className="t-planner-days">
          {days.map((dateKey) => {
            const list = byDate.get(dateKey) ?? [];
            const plannedMinutes = list.reduce(
              (acc, t) =>
                t.status === 'done' ? acc : acc + (t.estimateMinutes ?? 30),
              0,
            );
            const over = plannedMinutes > capacityMinutes;
            const pct = Math.min(
              100,
              Math.round((plannedMinutes / capacityMinutes) * 100),
            );
            const isToday = dateKey === today;
            return (
              <section
                key={dateKey}
                className={`t-planner-day${isToday ? ' is-today' : ''}${activeDropZone === dateKey ? ' is-drop-over' : ''}`}
                aria-label={formatAgendaDay(dateKey)}
                data-drop-zone={dateKey}
              >
                <TaskSectionHeader
                  title={isToday ? '今天' : formatAgendaDay(dateKey)}
                  count={list.length}
                  totalMinutes={plannedMinutes}
                  onAdd={() =>
                    onQuickAdd({
                      label: isToday ? '今天' : dateKey.slice(5),
                      scheduledDate: dateKey,
                      dueDate: dateKey,
                    })
                  }
                />
                <div className="t-planner-cap-wrap">
                  <div
                    className={`t-planner-cap-meta${over ? ' is-over' : ''}`}
                  >
                    <span>
                      {formatMinutesCompact(plannedMinutes) || '0m'} /{' '}
                      {dailyCapacityHours}h
                    </span>
                    {over && <span>超额</span>}
                  </div>
                  <div className="t-planner-cap-track">
                    <div
                      className={`t-planner-cap-fill${over ? ' is-over' : ''}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
                <div className="t-planner-list">
                  {list.length === 0 ? (
                    <p className="t-panel-empty">拖拽至此排期</p>
                  ) : (
                    list.map(renderTask)
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      {dragGhost}
    </section>
  );
}
