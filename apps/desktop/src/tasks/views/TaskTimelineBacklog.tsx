import { useMemo, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { formatCalendarDay } from '../calendar-model';
import { IconBriefcase, IconClose } from '../components/TaskIcons';
import {
  formatIntradayRange,
  timelineDropSlot,
  timelineDuration,
  type TimelineBranch,
} from '../timeline-sync';
import { TASK_RESOURCE_LABELS, type LearningTask } from '../types';
import { useTaskPointerDrag } from '../useTaskPointerDrag';
import type { TimelineScheduleCommit } from './TaskTimelineView';

interface Props {
  groups: ReadonlyMap<
    string | null,
    { branches: TimelineBranch[]; count: number }
  >;
  planNames: ReadonlyMap<string, string>;
  busyTaskIds: ReadonlySet<string>;
  selectedId: string | null;
  canvasRef: RefObject<HTMLDivElement | null>;
  dayWidth: number;
  hourHeight: number;
  days: readonly { key: string }[];
  onSelectTask(id: string): void;
  onUpdateSchedule(
    task: LearningTask,
    commit: TimelineScheduleCommit,
  ): Promise<void>;
  onClose(): void;
}

export default function TaskTimelineBacklog({
  groups,
  planNames,
  busyTaskIds,
  selectedId,
  canvasRef,
  dayWidth,
  hourHeight,
  days,
  onSelectTask,
  onUpdateSchedule,
  onClose,
}: Props) {
  const [collapsed, setCollapsed] = useState(new Set<string>());

  function dropAt(x: number, y: number) {
    const canvas = canvasRef.current;
    // The sticky hour ruler and calendar headers can cover the scrolled canvas.
    if (!canvas || !canvas.contains(document.elementFromPoint(x, y)))
      return null;
    const rect = canvas.getBoundingClientRect();
    const slot = timelineDropSlot(
      x - rect.left,
      y - rect.top,
      dayWidth,
      hourHeight,
      days,
    );
    if (!slot) return null;
    // Anchor the label at the pointer even when only part of a day is visible.
    const viewport = canvas.closest('.t-tl-scroll')?.getBoundingClientRect();
    return {
      ...slot,
      labelX: x - rect.left - slot.column * dayWidth,
      alignEnd: viewport && viewport.right - x < 160,
      below: viewport && y - viewport.top < 100,
    };
  }

  const { beginCardDrag, draggingTaskId, activeDrag, dragGhost } =
    useTaskPointerDrag((task, zone, point) => {
      if (zone !== 'timeline' || busyTaskIds.has(task.id)) return;
      const slot = dropAt(point.x, point.y);
      if (!slot) return;
      void onUpdateSchedule(task, {
        scheduledDate: slot.date,
        dueDate: slot.date,
        scheduledStartMinute: slot.minute,
        estimateMinutes: timelineDuration(task),
        deltaDays: 0,
        mode: 'move',
      });
    });

  // Pointer moves only update the drop preview, not the plan tree or timeline.
  const tree = useMemo(() => {
    function toggle(key: string) {
      setCollapsed((previous) => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    }
    function renderBranch(branch: TimelineBranch): React.ReactNode {
      if (!branch.pendingCount) return null;
      const { task, children, slot } = branch;
      const pending = !slot && task.status !== 'done';
      const childCount = branch.pendingCount - Number(pending);
      const open = !collapsed.has(task.id);
      const kind = task.resources[0]?.kind;
      return (
        <li key={task.id}>
          <div className="t-tl-pending-row">
            {childCount > 0 && (
              <button
                type="button"
                className="t-tl-branch-toggle"
                aria-label={task.title + ' 的子任务'}
                aria-expanded={open}
                onClick={() => toggle(task.id)}
              >
                <span className="t-tl-chevron" />
              </button>
            )}
            <button
              type="button"
              className="t-tl-pending-task"
              data-pending={pending}
              data-dragging={draggingTaskId === task.id || undefined}
              aria-current={selectedId === task.id || undefined}
              disabled={busyTaskIds.has(task.id)}
              title={
                task.title +
                (pending ? ' · 拖到时间线排期，点击查看详情' : ' · 展开子任务')
              }
              onPointerDown={(event) => beginCardDrag(event, task, !pending)}
              onClick={() =>
                pending ? onSelectTask(task.id) : toggle(task.id)
              }
            >
              {pending && <span className="t-tl-grip" aria-hidden="true" />}
              <span className="t-tl-pending-title">{task.title}</span>
              {childCount > 0 ? (
                <small>{childCount} 步</small>
              ) : (
                kind && <small>{TASK_RESOURCE_LABELS[kind]}</small>
              )}
            </button>
          </div>
          {open && childCount > 0 && <ul>{children.map(renderBranch)}</ul>}
        </li>
      );
    }
    return Array.from(groups, ([planId, group]) => {
      const key = 'plan:' + (planId ?? '');
      const open = !collapsed.has(key);
      return (
        <section key={key}>
          <button
            type="button"
            className="t-tl-pending-plan"
            aria-expanded={open}
            onClick={() => toggle(key)}
          >
            <span className="t-tl-chevron" />
            <IconBriefcase size={13} />
            <span className="t-tl-pending-title">
              {planId ? (planNames.get(planId) ?? '其他计划') : '收集箱'}
            </span>
            <small>{group.count}</small>
          </button>
          {open && <ul>{group.branches.map(renderBranch)}</ul>}
        </section>
      );
    });
  }, [
    groups,
    planNames,
    collapsed,
    selectedId,
    busyTaskIds,
    beginCardDrag,
    draggingTaskId,
    onSelectTask,
  ]);

  const preview =
    activeDrag?.dropZone === 'timeline' && dropAt(activeDrag.x, activeDrag.y);
  return (
    <aside className="t-tl-backlog" aria-label="未排期任务">
      <header>
        <strong>未排期</strong>
        <button
          type="button"
          className="t-tl-branch-toggle"
          aria-label="收起未排期任务"
          onClick={onClose}
        >
          <IconClose />
        </button>
      </header>
      <p>拖到时间线排期 · 点击任务查看详情</p>
      <div className="t-tl-pending-list">
        {tree.length ? tree : <p>当前范围没有未排期任务</p>}
      </div>
      {preview && activeDrag && canvasRef.current
        ? createPortal(
            <div
              className="t-tl-drop-column"
              aria-hidden="true"
              style={{ left: preview.column * dayWidth, width: dayWidth }}
            >
              <div
                className="t-tl-drop-slot"
                style={{
                  top: (preview.minute * hourHeight) / 60,
                  height:
                    (Math.min(
                      1440 - preview.minute,
                      timelineDuration(activeDrag.task),
                    ) *
                      hourHeight) /
                    60,
                }}
              >
                <span
                  style={{
                    left: preview.labelX,
                    transform: preview.alignEnd
                      ? 'translateX(-100%)'
                      : undefined,
                    bottom: preview.below ? 'auto' : undefined,
                    top: preview.below ? 8 : undefined,
                  }}
                >
                  {formatCalendarDay(preview.date, false)} ·{' '}
                  {formatIntradayRange(
                    preview.minute,
                    timelineDuration(activeDrag.task),
                  )}
                </span>
              </div>
            </div>,
            canvasRef.current,
          )
        : dragGhost}
    </aside>
  );
}
