import { useEffect, useState } from 'react';
import {
  computePomodoroTargetSeconds,
  computeSessionElapsedSeconds,
  useTaskTimerStore,
} from '../stores/use-task-timer-store';
import { IconFocus } from './components/TaskIcons';
import { formatElapsedClock, formatMinutesCompact } from './task-short-syntax';

export const TASK_TIMER_ACTION_EVENT = 'seamind:task-timer-action';

export interface TaskTimerActionDetail {
  action: 'open-focus' | 'open-task';
  taskId: string;
}

function dispatchTimerAction(detail: TaskTimerActionDetail) {
  window.dispatchEvent(new CustomEvent(TASK_TIMER_ACTION_EVENT, { detail }));
}

export function GlobalTimerBar() {
  const active = useTaskTimerStore((s) => s.active);
  const pause = useTaskTimerStore((s) => s.pause);
  const resume = useTaskTimerStore((s) => s.resume);
  const stopAndFlush = useTaskTimerStore((s) => s.stopAndFlush);
  const tickCheck = useTaskTimerStore((s) => s.tickCheck);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      tickCheck(now);
    }, 1000);
    return () => window.clearInterval(id);
  }, [active, tickCheck]);

  useEffect(() => {
    const onBeforeUnload = () => {
      const current = useTaskTimerStore.getState().active;
      if (current?.running) {
        void useTaskTimerStore.getState().pause();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  if (!active) return null;

  const elapsed = computeSessionElapsedSeconds(active, nowMs);
  const isPomodoro = active.mode === 'pomodoro';
  const target = isPomodoro ? computePomodoroTargetSeconds(active) : 0;
  const clockSec = isPomodoro ? Math.max(0, target - elapsed) : elapsed;
  const est = formatMinutesCompact(active.estimateMinutes);

  return (
    <div className="global-timer-bar" role="region" aria-label="当前任务计时器">
      <span
        className={`global-timer-dot${active.running ? '' : ' is-paused'}`}
        aria-hidden="true"
      />
      <button
        type="button"
        className="global-timer-title"
        title={
          active.isFreeFocus
            ? `打开专注模式：${active.taskTitle}`
            : `点击跳转到任务：${active.taskTitle}`
        }
        onClick={() =>
          dispatchTimerAction({
            action: active.isFreeFocus ? 'open-focus' : 'open-task',
            taskId: active.taskId,
          })
        }
      >
        {active.taskTitle}
      </button>
      <span className="global-timer-clock">
        {formatElapsedClock(clockSec)}
        {!isPomodoro && est ? ` / ${est}` : ''}
      </span>
      <button
        type="button"
        className="global-timer-btn"
        title={active.running ? '暂停计时' : '继续计时'}
        onClick={() => (active.running ? void pause() : resume())}
      >
        {active.running ? '❚❚' : '▶'}
      </button>
      <button
        type="button"
        className="global-timer-btn"
        title="打开沉浸专注模式"
        aria-label="打开沉浸专注模式"
        onClick={() =>
          dispatchTimerAction({ action: 'open-focus', taskId: active.taskId })
        }
      >
        <IconFocus size={12} />
      </button>
      <button
        type="button"
        className="global-timer-btn"
        title="结束并记录工时"
        onClick={() => void stopAndFlush()}
      >
        ■
      </button>
    </div>
  );
}
