import { useEffect, useState } from 'react';
import { useTaskTimerStore } from '../stores/use-task-timer-store';
import { TASKS_CHANGED_EVENT, taskApi } from './task-api';
import type { LearningTask, TaskResourceKind, TaskStatus } from './types';

const labels: Record<TaskStatus, string> = {
  todo: '未开始',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
};

/** Show the canonical task state beside its source without changing reading or playback state. */
export default function ResourceTaskLinks({
  kind,
  identity,
  bookId,
  onOpenTask,
}: {
  kind: TaskResourceKind;
  identity: string;
  bookId?: string;
  onOpenTask(id: string): void;
}) {
  const [tasks, setTasks] = useState<LearningTask[]>([]);
  const activeTimer = useTaskTimerStore((s) => s.active);
  const toggleTask = useTaskTimerStore((s) => s.toggleTask);

  useEffect(() => {
    let active = true;
    const load = () => {
      void taskApi
        .snapshot()
        .then((snapshot) => {
          if (active)
            setTasks(
              snapshot.tasks.filter((task) =>
                task.resources.some(
                  (resource) =>
                    resource.kind === kind &&
                    (kind === 'ebook'
                      ? (bookId && resource.bookId === bookId) ||
                        resource.progressKey === identity
                      : resource.resourceId === identity ||
                        resource.relativePath === identity),
                ),
              ),
            );
        })
        .catch(() => {
          if (active) setTasks([]);
        });
    };
    load();
    window.addEventListener(TASKS_CHANGED_EVENT, load);
    return () => {
      active = false;
      window.removeEventListener(TASKS_CHANGED_EVENT, load);
    };
  }, [bookId, identity, kind]);

  if (!tasks.length) return null;
  const firstActive =
    tasks.find((t) => t.status !== 'done' && t.status !== 'cancelled') ??
    tasks[0];
  const isRunning =
    activeTimer?.taskId === firstActive.id && activeTimer.running;

  return (
    <span
      className="resource-task-links"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
    >
      <button
        type="button"
        title={
          isRunning
            ? `暂停计时：${firstActive.title}`
            : `开始计时：${firstActive.title}`
        }
        onClick={() =>
          void toggleTask({
            taskId: firstActive.id,
            taskTitle: firstActive.title,
            estimateMinutes: firstActive.estimateMinutes ?? null,
            baseSpentSeconds: firstActive.timeSpentSeconds ?? 0,
          })
        }
        style={{
          padding: '1px 5px',
          fontSize: 11,
          cursor: 'pointer',
        }}
      >
        {isRunning ? '❚❚' : '▶'}
      </button>
      <select
        aria-label="查看关联任务"
        value=""
        onChange={(event) => {
          if (event.target.value) onOpenTask(event.target.value);
        }}
        style={{ maxWidth: 180 }}
      >
        <option value="">关联任务 {tasks.length} 项</option>
        {tasks.map((task) => (
          <option key={task.id} value={task.id}>
            {labels[task.status]} · {task.title}
          </option>
        ))}
      </select>
    </span>
  );
}
