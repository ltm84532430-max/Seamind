import { useEffect, useState } from 'react';
import {
  computePomodoroTargetSeconds,
  computeSessionElapsedSeconds,
  useTaskTimerStore,
} from '../stores/use-task-timer-store';
import { formatElapsedClock } from './task-short-syntax';
import { TASK_RESOURCE_LABELS } from './types';
import type { LearningTask, TaskResource, TimerMode } from './types';

interface Props {
  task: LearningTask | null;
  subtasks: readonly LearningTask[];
  planTitle: string | null;
  onClose(): void;
  onToggleSubtask(subtask: LearningTask): void;
  onCompleteTask(task: LearningTask): void;
  onSaveNote(task: LearningTask, note: string): void;
  onOpenResource(task: LearningTask, resource: TaskResource): void;
}

const RING_RADIUS = 112;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export default function TaskFocusOverlay({
  task,
  subtasks,
  planTitle,
  onClose,
  onToggleSubtask,
  onCompleteTask,
  onSaveNote,
  onOpenResource,
}: Props) {
  const active = useTaskTimerStore((s) => s.active);
  const lastNotice = useTaskTimerStore((s) => s.lastNotice);
  const pause = useTaskTimerStore((s) => s.pause);
  const resume = useTaskTimerStore((s) => s.resume);
  const setMode = useTaskTimerStore((s) => s.setMode);
  const skipPomodoroPhase = useTaskTimerStore((s) => s.skipPomodoroPhase);
  const stopAndFlush = useTaskTimerStore((s) => s.stopAndFlush);
  const clearNotice = useTaskTimerStore((s) => s.clearNotice);
  const tickCheck = useTaskTimerStore((s) => s.tickCheck);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [noteDraft, setNoteDraft] = useState(task?.note ?? '');

  useEffect(() => {
    setNoteDraft(task?.note ?? '');
  }, [task?.id, task?.note]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      tickCheck(now);
    }, 500);
    return () => window.clearInterval(id);
  }, [tickCheck]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!active || !task) return null;

  const elapsed = computeSessionElapsedSeconds(active, nowMs);
  const isPomodoro = active.mode === 'pomodoro';
  const isBreak = isPomodoro && active.pomodoroPhase !== 'focus';
  const targetSec = isPomodoro
    ? computePomodoroTargetSeconds(active)
    : (active.estimateMinutes ?? 25) * 60;
  const displaySec = isPomodoro ? Math.max(0, targetSec - elapsed) : elapsed;
  const progress = targetSec > 0 ? Math.min(1, elapsed / targetSec) : 0;
  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);
  const flowBreakMin = Math.max(1, Math.round(elapsed / 60 / 5));

  const phaseLabel = !isPomodoro
    ? active.mode === 'flowtime'
      ? `心流正计时 · 建议休息 ${flowBreakMin}m`
      : '自由正计时'
    : active.pomodoroPhase === 'focus'
      ? `番茄专注 · 第 ${active.pomodoroCycle} 轮`
      : active.pomodoroPhase === 'long-break'
        ? '长休息'
        : '短休息';

  return (
    <div
      className="task-focus-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`专注模式：${task.title}`}
    >
      <header className="task-focus-header">
        <div className="task-focus-breadcrumb">
          <span>专注模式</span>
          <span aria-hidden="true">/</span>
          <span>{planTitle || '收集箱'}</span>
        </div>

        <div
          className="task-focus-mode-switch"
          role="group"
          aria-label="计时模式"
        >
          {(
            [
              ['pomodoro', '番茄钟 25/5'],
              ['flowtime', '心流 Flowtime'],
              ['stopwatch', '正计时'],
            ] as [TimerMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={active.mode === mode ? 'is-active' : undefined}
              onClick={() => setMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="task-focus-close-btn"
          onClick={onClose}
        >
          返回工作台 (Esc)
        </button>
      </header>

      <div className="task-focus-main">
        <div className="task-focus-dial-pane">
          <span className="task-focus-phase">{phaseLabel}</span>
          <h2 className="task-focus-title">{task.title}</h2>

          <div className="task-focus-ring-wrap">
            <svg className="task-focus-ring-svg" viewBox="0 0 248 248">
              <circle
                className="task-focus-ring-bg"
                cx="124"
                cy="124"
                r={RING_RADIUS}
              />
              <circle
                className={`task-focus-ring-fg${isBreak ? ' is-break' : ''}`}
                cx="124"
                cy="124"
                r={RING_RADIUS}
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="task-focus-clock">
              <strong>{formatElapsedClock(displaySec)}</strong>
              <span>
                {isPomodoro
                  ? isBreak
                    ? '休息剩余'
                    : '专注剩余'
                  : '本轮已专注'}
              </span>
            </div>
          </div>

          {lastNotice && (
            <div className="task-focus-notice" role="status">
              <span>{lastNotice}</span>{' '}
              <button
                type="button"
                className="global-timer-btn"
                onClick={clearNotice}
              >
                知道了
              </button>
            </div>
          )}

          <div className="task-focus-controls">
            <button
              type="button"
              className="is-primary"
              onClick={() => (active.running ? void pause() : resume())}
            >
              {active.running ? '❚❚ 暂停' : '▶ 继续'}
            </button>
            {isPomodoro && (
              <button type="button" onClick={() => void skipPomodoroPhase()}>
                {isBreak ? '跳过休息' : '结束本轮去休息'}
              </button>
            )}
            <button
              type="button"
              className="is-success"
              onClick={() => {
                void stopAndFlush().then(() => onCompleteTask(task));
              }}
            >
              ✓ 完成任务并结算
            </button>
            <button type="button" onClick={() => void stopAndFlush()}>
              结束计时
            </button>
          </div>
        </div>

        <aside className="task-focus-side-pane">
          <section className="task-focus-card">
            <h3>
              子任务 ({subtasks.filter((s) => s.status === 'done').length}/
              {subtasks.length})
            </h3>
            {subtasks.length === 0 ? (
              <span className="task-muted">暂无子任务</span>
            ) : (
              <ul className="task-focus-subtasks">
                {subtasks.map((sub) => (
                  <li
                    key={sub.id}
                    className={sub.status === 'done' ? 'is-done' : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={sub.status === 'done'}
                      onChange={() => onToggleSubtask(sub)}
                    />
                    <span>{sub.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="task-focus-card">
            <h3>关联资源（边学边计时）</h3>
            {task.resources.length === 0 ? (
              <span className="task-muted">暂无关联资源</span>
            ) : (
              task.resources.map((res) => (
                <button
                  key={`${res.kind}:${res.resourceId}`}
                  type="button"
                  className="task-focus-resource-btn"
                  onClick={() => {
                    onClose();
                    onOpenResource(task, res);
                  }}
                >
                  <span>
                    {TASK_RESOURCE_LABELS[res.kind] ?? res.kind} · {res.title}
                  </span>
                  <span aria-hidden="true">↗</span>
                </button>
              ))
            )}
          </section>

          <section className="task-focus-card">
            <h3>速记备注</h3>
            <textarea
              className="task-focus-note"
              value={noteDraft}
              placeholder="记录专注中的疑问、公式或下一步思路…"
              onChange={(event) => setNoteDraft(event.target.value)}
              onBlur={() => {
                if (noteDraft !== (task.note ?? '')) {
                  onSaveNote(task, noteDraft);
                }
              }}
            />
          </section>
        </aside>
      </div>
    </div>
  );
}
