import { useMemo } from 'react';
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
  kbdSelectedId: string | null;
  activeTimerTaskId: string | null;
  activeTimerRunning: boolean;
  liveSecondsByTask(taskId: string): number;
  onOpenTask(id: string, opener: HTMLElement): void;
  onToggleCompletion(task: LearningTask): void;
  onToggleTimer(task: LearningTask): void;
  onEnterFocus(task: LearningTask): void;
  onMoveDate(task: LearningTask, date: string | null): void;
  onUpdateEstimate(task: LearningTask, minutes: number | null): void;
  onRenameTitle(task: LearningTask, title: string): void;
  onUpdateQuadrant(
    task: LearningTask,
    isUrgent: boolean,
    isImportant: boolean,
  ): Promise<void>;
  onQuickAdd(context: QuickAddContext): void;
}

const QUADRANTS: ReadonlyArray<{
  key: 'q1' | 'q2' | 'q3' | 'q4';
  title: string;
  urgent: boolean;
  important: boolean;
}> = [
  { key: 'q1', title: '重要且紧急', urgent: true, important: true },
  { key: 'q2', title: '重要不紧急', urgent: false, important: true },
  { key: 'q3', title: '紧急不重要', urgent: true, important: false },
  { key: 'q4', title: '收集箱 Inbox', urgent: false, important: false },
];

/**
 * 1:1 Eisenhower Matrix matching the Super Productivity reference screenshot:
 * - Four serene rounded panels separated by generous whitespace.
 * - Each panel has Title + Total Estimate + Count + In-place '+' quick add.
 * - Cards inside use hairline dividers; only the active timer card floats.
 */
export default function TaskMatrixView({
  tasks,
  plans,
  tags,
  today,
  busyTaskIds,
  selectedId,
  kbdSelectedId,
  activeTimerTaskId,
  activeTimerRunning,
  liveSecondsByTask,
  onOpenTask,
  onToggleCompletion,
  onToggleTimer,
  onEnterFocus,
  onMoveDate,
  onUpdateEstimate,
  onRenameTitle,
  onUpdateQuadrant,
  onQuickAdd,
}: Props) {
  const { draggingTaskId, activeDropZone, beginCardDrag, dragGhost } =
    useTaskPointerDrag((task, dropZone) => {
      const target = QUADRANTS.find((q) => q.key === dropZone);
      if (!target) return;
      if (
        Boolean(task.isUrgent) !== target.urgent ||
        Boolean(task.isImportant) !== target.important
      ) {
        void onUpdateQuadrant(task, target.urgent, target.important);
      }
    });

  const plansById = useMemo(
    () => new Map(plans.map((p) => [p.id, p])),
    [plans],
  );
  const tagsById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const activeTasks = useMemo(
    () => tasks.filter((t) => !t.archivedAt && t.status !== 'cancelled'),
    [tasks],
  );

  const grouped = useMemo(() => {
    const map: Record<'q1' | 'q2' | 'q3' | 'q4', LearningTask[]> = {
      q1: [],
      q2: [],
      q3: [],
      q4: [],
    };
    for (const task of activeTasks) {
      const urgent = Boolean(task.isUrgent);
      const important = Boolean(task.isImportant);
      if (urgent && important) map.q1.push(task);
      else if (important) map.q2.push(task);
      else if (urgent) map.q3.push(task);
      else map.q4.push(task);
    }
    // Keep completed tasks quietly anchored at the bottom just like reference screenshot
    for (const k of ['q1', 'q2', 'q3', 'q4'] as const) {
      map[k].sort((a, b) => {
        const doneDiff =
          (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0);
        if (doneDiff !== 0) return doneDiff;
        const aTimer = a.id === activeTimerTaskId ? -1 : 0;
        const bTimer = b.id === activeTimerTaskId ? -1 : 0;
        if (aTimer !== bTimer) return aTimer - bTimer;
        return b.priority - a.priority || a.position - b.position;
      });
    }
    return map;
  }, [activeTasks, activeTimerTaskId]);

  return (
    <section className="t-matrix" aria-label="艾森豪威尔四象限">
      {QUADRANTS.map((q) => {
        const list = grouped[q.key];
        const totalMinutes = list
          .filter((t) => t.status !== 'done')
          .reduce((acc, t) => acc + (t.estimateMinutes ?? 0), 0);
        return (
          <section
            key={q.key}
            className={`t-matrix-quadrant${activeDropZone === q.key ? ' is-drop-over' : ''}`}
            aria-label={q.title}
            data-drop-zone={q.key}
          >
            <TaskSectionHeader
              title={q.title}
              count={list.filter((t) => t.status !== 'done').length}
              totalMinutes={totalMinutes}
              onAdd={() =>
                onQuickAdd({
                  label: q.title,
                  isUrgent: q.urgent,
                  isImportant: q.important,
                })
              }
            />
            <div className="t-matrix-items">
              {list.length === 0 ? (
                <p className="t-panel-empty">拖拽任务至此，或点右上角 + 新建</p>
              ) : (
                list.map((task) => {
                  const taskTags = (task.tagIds ?? [])
                    .map((id) => tagsById.get(id))
                    .filter((t): t is TaskTag => Boolean(t));
                  const timerActive = activeTimerTaskId === task.id;
                  return (
                    <TaskCard
                      key={task.id}
                      task={task}
                      today={today}
                      planName={
                        task.planId ? plansById.get(task.planId)?.title : null
                      }
                      tags={taskTags}
                      selected={selectedId === task.id}
                      kbdSelected={kbdSelectedId === task.id}
                      busy={busyTaskIds.has(task.id)}
                      timerActive={timerActive}
                      timerRunning={timerActive && activeTimerRunning}
                      liveSeconds={liveSecondsByTask(task.id)}
                      isDragging={draggingTaskId === task.id}
                      onPointerDown={(event) =>
                        beginCardDrag(event, task, busyTaskIds.has(task.id))
                      }
                      onOpen={(opener) => onOpenTask(task.id, opener)}
                      onToggleCompletion={() => onToggleCompletion(task)}
                      onToggleTimer={() => onToggleTimer(task)}
                      onEnterFocus={() => onEnterFocus(task)}
                      onMoveToday={() => onMoveDate(task, today)}
                      onDateChange={(date) => onMoveDate(task, date)}
                      onRenameTitle={(nextTitle) =>
                        onRenameTitle(task, nextTitle)
                      }
                      onUpdateEstimate={(mins) => onUpdateEstimate(task, mins)}
                    />
                  );
                })
              )}
            </div>
          </section>
        );
      })}
      {dragGhost}
    </section>
  );
}
