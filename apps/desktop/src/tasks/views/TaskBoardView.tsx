import type { PointerEventHandler, ReactNode } from 'react';
import { useTaskPointerDrag } from '../useTaskPointerDrag';
import TaskSectionHeader from '../components/TaskSectionHeader';
import type { QuickAddContext } from '../components/TaskInlineQuickAdd';
import type { LearningTask, TaskStatus } from '../types';
import type { TaskTreeEntry } from '../task-list-model';

export interface BoardDragHandlers {
  onPointerDown: PointerEventHandler<HTMLElement>;
  isDragging: boolean;
}

export interface TaskBoardColumn {
  status: TaskStatus;
  entries: TaskTreeEntry[];
  count: number;
  totalMinutes: number;
}

interface Props {
  columns: readonly TaskBoardColumn[];
  renderCard(entry: TaskTreeEntry, drag: BoardDragHandlers): ReactNode;
  onChangeStatus(task: LearningTask, status: TaskStatus): void;
  onArchiveDone(): void;
  onQuickAdd(context: QuickAddContext): void;
}

const labels: Record<TaskStatus, string> = {
  todo: '未开始',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
};

export default function TaskBoardView({
  columns,
  renderCard,
  onChangeStatus,
  onArchiveDone,
  onQuickAdd,
}: Props) {
  const { draggingTaskId, activeDropZone, beginCardDrag, dragGhost } =
    useTaskPointerDrag((task, dropZone) => {
      const nextStatus = dropZone as TaskStatus;
      if (nextStatus in labels && task.status !== nextStatus) {
        onChangeStatus(task, nextStatus);
      }
    });

  return (
    <section
      className={'t-board' + (columns.length === 4 ? ' has-cancelled' : '')}
      aria-label="看板视图"
    >
      {columns.map(({ status, entries, count, totalMinutes }) => {
        const label = labels[status];
        return (
          <section
            key={status}
            aria-label={label}
            data-drop-zone={status}
            className={
              't-board-col t-panel' +
              (activeDropZone === status ? ' is-drop-over' : '')
            }
          >
            <TaskSectionHeader
              title={label}
              count={count}
              totalMinutes={status !== 'done' ? totalMinutes : 0}
              onAdd={
                status === 'todo' || status === 'doing'
                  ? () => onQuickAdd({ label, status })
                  : undefined
              }
              extra={
                status === 'done' && count > 0 ? (
                  <button
                    type="button"
                    className="t-btn-ghost"
                    style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                    onClick={onArchiveDone}
                  >
                    归档
                  </button>
                ) : undefined
              }
            />
            <div className="t-panel-list t-board-items">
              {entries.length === 0 ? (
                <p className="t-panel-empty">拖拽任务至此</p>
              ) : (
                entries.map((entry) =>
                  renderCard(entry, {
                    onPointerDown: (event) => beginCardDrag(event, entry.task),
                    isDragging: draggingTaskId === entry.task.id,
                  }),
                )
              )}
            </div>
          </section>
        );
      })}
      {dragGhost}
    </section>
  );
}
