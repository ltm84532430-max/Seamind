import { listen } from '@tauri-apps/api/event';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  computePomodoroTargetSeconds,
  computeSessionElapsedSeconds,
  useTaskTimerStore,
} from '../stores/use-task-timer-store';
import {
  FOCUS_LOCK_OPTIONS,
  FOCUS_WHITELIST_PRESETS,
} from './focus-heatmap-model';
import { focusApi } from './task-api';
import { formatElapsedClock } from './task-short-syntax';
import { TASK_RESOURCE_LABELS } from './types';
import type {
  FocusDistractionEvent,
  FocusWhitelistItem,
  LearningPlan,
  LearningTask,
  TaskResource,
  TimerMode,
} from './types';

interface Props {
  task: LearningTask | null;
  tasks: readonly LearningTask[];
  plans: readonly LearningPlan[];
  subtasks: readonly LearningTask[];
  planTitle: string | null;
  today: string;
  onClose(): void;
  onToggleSubtask(subtask: LearningTask): void;
  onCompleteTask(task: LearningTask): void;
  onSaveNote(task: LearningTask, note: string): void;
  onOpenResource(task: LearningTask, resource: TaskResource): void;
}

const RING_RADIUS = 112;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const HOLD_UNLOCK_MS = 3000;
const POMODORO_PRESETS = [15, 25, 45, 60] as const;

export default function TaskFocusOverlay({
  task,
  tasks,
  plans,
  subtasks,
  planTitle,
  today,
  onClose,
  onToggleSubtask,
  onCompleteTask,
  onSaveNote,
  onOpenResource,
}: Props) {
  const active = useTaskTimerStore((s) => s.active);
  const lastNotice = useTaskTimerStore((s) => s.lastNotice);
  const lockMode = useTaskTimerStore((s) => s.lockMode);
  const lockActive = useTaskTimerStore((s) => s.lockActive);
  const distractionCount = useTaskTimerStore((s) => s.distractionCount);
  const startTask = useTaskTimerStore((s) => s.startTask);
  const startFreeFocus = useTaskTimerStore((s) => s.startFreeFocus);
  const pause = useTaskTimerStore((s) => s.pause);
  const resume = useTaskTimerStore((s) => s.resume);
  const setMode = useTaskTimerStore((s) => s.setMode);
  const setPomodoroFocusMinutes = useTaskTimerStore(
    (s) => s.setPomodoroFocusMinutes,
  );
  const skipPomodoroPhase = useTaskTimerStore((s) => s.skipPomodoroPhase);
  const stopAndFlush = useTaskTimerStore((s) => s.stopAndFlush);
  const setLockMode = useTaskTimerStore((s) => s.setLockMode);
  const engageLock = useTaskTimerStore((s) => s.engageLock);
  const releaseLock = useTaskTimerStore((s) => s.releaseLock);
  const recordDistraction = useTaskTimerStore((s) => s.recordDistraction);
  const clearNotice = useTaskTimerStore((s) => s.clearNotice);
  const tickCheck = useTaskTimerStore((s) => s.tickCheck);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [noteDraft, setNoteDraft] = useState(task?.note ?? '');
  const [freeNote, setFreeNote] = useState('');

  // Launcher state (used when no timer is active yet)
  const [launchTarget, setLaunchTarget] = useState<string>('free');
  const [freeTitle, setFreeTitle] = useState('');
  const [launchMode, setLaunchMode] = useState<TimerMode>('pomodoro');
  const [launchMinutes, setLaunchMinutes] = useState<number>(25);

  // Whitelist management state
  const [whitelist, setWhitelist] = useState<FocusWhitelistItem[]>([]);
  const [customProcess, setCustomProcess] = useState('');
  const [whitelistError, setWhitelistError] = useState('');

  // Hold-to-unlock progress (0..1) for strict Option B lock
  const [holdProgress, setHoldProgress] = useState(0);
  const [strictHint, setStrictHint] = useState('');
  const holdStartRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);

  const isStrictLocked = Boolean(lockActive && lockMode === 'strict');

  const plansById = useMemo(
    () => new Map(plans.map((p) => [p.id, p.title])),
    [plans],
  );

  const selectableTasks = useMemo(() => {
    const candidates = tasks.filter(
      (t) => !t.archivedAt && t.status !== 'done' && t.status !== 'cancelled',
    );
    return [...candidates].sort((a, b) => {
      const aToday = a.dueDate === today || a.scheduledDate === today ? 0 : 1;
      const bToday = b.dueDate === today || b.scheduledDate === today ? 0 : 1;
      if (aToday !== bToday) return aToday - bToday;
      return b.priority - a.priority;
    });
  }, [tasks, today]);

  useEffect(() => {
    setNoteDraft(task?.note ?? '');
  }, [task?.id, task?.note]);

  useEffect(() => {
    let alive = true;
    void focusApi
      .listWhitelist()
      .then((items) => {
        if (alive) setWhitelist(items);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Listen to Rust Option B distraction events
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void listen<FocusDistractionEvent>('seamind:focus-distraction', (event) => {
      recordDistraction({
        appName: event.payload.appName,
        windowTitle: event.payload.windowTitle,
        distractionCount: event.payload.distractionCount,
      });
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      unlisten?.();
    };
  }, [recordDistraction]);

  // Safety guarantee: release OS lock if overlay unmounts unexpectedly
  useEffect(() => {
    return () => {
      if (holdRafRef.current != null) {
        cancelAnimationFrame(holdRafRef.current);
      }
      if (useTaskTimerStore.getState().lockActive) {
        void useTaskTimerStore.getState().releaseLock();
      }
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      tickCheck(now);
    }, 500);
    return () => window.clearInterval(id);
  }, [active, tickCheck]);

  // Keyboard guard: Esc closes normally, blocked in strict mode; Ctrl+Shift+Alt+Esc ALWAYS unlocks
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        event.ctrlKey &&
        event.shiftKey &&
        event.altKey
      ) {
        event.preventDefault();
        void releaseLock().then(() => onClose());
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (isStrictLocked) {
          setStrictHint(
            '强锁定（方案B）生效中：请长按右上角按钮 3 秒解锁，或按紧急组合键 Ctrl+Shift+Alt+Esc。',
          );
        } else {
          void releaseLock().then(() => onClose());
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isStrictLocked, onClose, releaseLock]);

  const cancelHoldUnlock = () => {
    holdStartRef.current = null;
    if (holdRafRef.current != null) {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setHoldProgress(0);
  };

  const beginHoldUnlock = () => {
    cancelHoldUnlock();
    holdStartRef.current = performance.now();
    const step = (now: number) => {
      if (holdStartRef.current == null) return;
      const ratio = Math.min(1, (now - holdStartRef.current) / HOLD_UNLOCK_MS);
      setHoldProgress(ratio);
      if (ratio >= 1) {
        holdStartRef.current = null;
        holdRafRef.current = null;
        setHoldProgress(0);
        void releaseLock().then(() => onClose());
      } else {
        holdRafRef.current = requestAnimationFrame(step);
      }
    };
    holdRafRef.current = requestAnimationFrame(step);
  };

  const handleLaunchFocus = async () => {
    setStrictHint('');
    if (launchTarget === 'free') {
      await startFreeFocus({
        title: freeTitle.trim() || '自由专注',
        mode: launchMode,
        pomodoroMinutes: launchMinutes,
        engageLockMode: lockMode,
      });
      return;
    }
    const chosen = selectableTasks.find((t) => t.id === launchTarget);
    if (!chosen) {
      await startFreeFocus({
        title: freeTitle.trim() || '自由专注',
        mode: launchMode,
        pomodoroMinutes: launchMinutes,
        engageLockMode: lockMode,
      });
      return;
    }
    await startTask({
      taskId: chosen.id,
      taskTitle: chosen.title,
      planTitle: chosen.planId ? (plansById.get(chosen.planId) ?? null) : null,
      estimateMinutes: chosen.estimateMinutes ?? null,
      baseSpentSeconds: chosen.timeSpentSeconds ?? 0,
      mode: launchMode,
      pomodoroMinutes: launchMinutes,
      openFocus: true,
      engageLockMode: lockMode,
    });
  };

  const addWhitelistProcess = async (
    processName: string,
    displayName?: string,
  ) => {
    const trimmed = processName.trim();
    if (!trimmed) return;
    setWhitelistError('');
    try {
      const saved = await focusApi.saveWhitelist(trimmed, displayName ?? null);
      setWhitelist((cur) => [
        saved,
        ...cur.filter((item) => item.processName !== saved.processName),
      ]);
      setCustomProcess('');
    } catch (err) {
      setWhitelistError(String(err));
    }
  };

  const removeWhitelistProcess = async (processName: string) => {
    setWhitelistError('');
    try {
      await focusApi.deleteWhitelist(processName);
      setWhitelist((cur) =>
        cur.filter((item) => item.processName !== processName),
      );
    } catch (err) {
      setWhitelistError(String(err));
    }
  };

  const handleWhitelistSubmit = (event: FormEvent) => {
    event.preventDefault();
    void addWhitelistProcess(customProcess);
  };

  const whitelistSet = useMemo(
    () => new Set(whitelist.map((item) => item.processName.toLowerCase())),
    [whitelist],
  );

  // Active timer derived metrics
  const elapsed = active ? computeSessionElapsedSeconds(active, nowMs) : 0;
  const isPomodoro = active?.mode === 'pomodoro';
  const isBreak = Boolean(isPomodoro && active?.pomodoroPhase !== 'focus');
  const targetSec = active
    ? isPomodoro
      ? computePomodoroTargetSeconds(active)
      : (active.estimateMinutes ?? 25) * 60
    : launchMinutes * 60;
  const displaySec = active
    ? isPomodoro
      ? Math.max(0, targetSec - elapsed)
      : elapsed
    : launchMode === 'pomodoro'
      ? launchMinutes * 60
      : 0;
  const progress =
    active && targetSec > 0 ? Math.min(1, elapsed / targetSec) : 0;
  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);
  const flowBreakMin = Math.max(1, Math.round(elapsed / 60 / 5));

  const phaseLabel = !active
    ? '准备进入专注 · 每次结算将自动记入热力图'
    : !isPomodoro
      ? active.mode === 'flowtime'
        ? `心流正计时 · 建议休息 ${flowBreakMin}m`
        : '自由正计时'
      : active.pomodoroPhase === 'focus'
        ? `番茄专注 · 第 ${active.pomodoroCycle} 轮`
        : active.pomodoroPhase === 'long-break'
          ? '长休息'
          : '短休息';

  const activeTitle = active
    ? active.taskTitle
    : launchTarget === 'free'
      ? freeTitle.trim() || '自由专注'
      : (selectableTasks.find((t) => t.id === launchTarget)?.title ??
        '自由专注');

  return (
    <div
      className="task-focus-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`专注模式：${activeTitle}`}
    >
      <header className="task-focus-header">
        <div className="task-focus-breadcrumb">
          <span>专注模式</span>
          <span aria-hidden="true">/</span>
          <span>
            {active ? active.planTitle || planTitle || '专注工坊' : '启动配置'}
          </span>
          {lockActive && (
            <span className={`task-focus-lock-pill is-${lockMode}`}>
              {lockMode === 'strict' ? '强锁定 · 方案B' : '切屏提醒中'}
              {distractionCount > 0 ? ` · 拦截 ${distractionCount} 次` : ''}
            </span>
          )}
        </div>

        <div
          className="task-focus-mode-switch"
          role="group"
          aria-label="计时模式"
        >
          {(
            [
              ['pomodoro', '番茄钟'],
              ['flowtime', '心流 Flowtime'],
              ['stopwatch', '正计时'],
            ] as [TimerMode, string][]
          ).map(([mode, label]) => {
            const selected = active
              ? active.mode === mode
              : launchMode === mode;
            return (
              <button
                key={mode}
                type="button"
                className={selected ? 'is-active' : undefined}
                onClick={() => (active ? setMode(mode) : setLaunchMode(mode))}
              >
                {label}
              </button>
            );
          })}
        </div>

        {isStrictLocked ? (
          <button
            type="button"
            className="task-focus-hold-btn"
            title="长按 3 秒解除强锁定并退出；或按 Ctrl+Shift+Alt+Esc 紧急解锁"
            onPointerDown={beginHoldUnlock}
            onPointerUp={cancelHoldUnlock}
            onPointerLeave={cancelHoldUnlock}
            onPointerCancel={cancelHoldUnlock}
          >
            <span
              className="task-focus-hold-fill"
              style={{ width: `${Math.round(holdProgress * 100)}%` }}
              aria-hidden="true"
            />
            <span className="task-focus-hold-label">
              {holdProgress > 0
                ? `解锁中 ${Math.ceil((1 - holdProgress) * 3)}s…`
                : '长按 3 秒解锁退出'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="task-focus-close-btn"
            onClick={() => void releaseLock().then(() => onClose())}
          >
            返回工作台 (Esc)
          </button>
        )}
      </header>

      <div className="task-focus-main">
        <div className="task-focus-dial-pane">
          <span className="task-focus-phase">{phaseLabel}</span>
          <h2 className="task-focus-title">{activeTitle}</h2>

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
                {!active
                  ? launchMode === 'pomodoro'
                    ? '目标专注时长'
                    : '点击下方开始'
                  : isPomodoro
                    ? isBreak
                      ? '休息剩余'
                      : '专注剩余'
                    : '本轮已专注'}
              </span>
            </div>
          </div>

          {((!active && launchMode === 'pomodoro') ||
            (active && isPomodoro && !active.running)) && (
            <div className="task-focus-preset-row" aria-label="番茄时长预设">
              {POMODORO_PRESETS.map((mins) => {
                const currentMins = active
                  ? active.pomodoroFocusMinutes
                  : launchMinutes;
                return (
                  <button
                    key={mins}
                    type="button"
                    className={`task-focus-chip${currentMins === mins ? ' is-active' : ''}`}
                    onClick={() =>
                      active
                        ? setPomodoroFocusMinutes(mins)
                        : setLaunchMinutes(mins)
                    }
                  >
                    {mins} 分钟
                  </button>
                );
              })}
            </div>
          )}

          {/* Option B Focus Lock Level Selector */}
          <div
            className="task-focus-lock-panel"
            role="group"
            aria-label="方案 B 专注锁定模式"
          >
            <div className="task-focus-lock-options">
              {FOCUS_LOCK_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  className={`task-focus-lock-opt${lockMode === opt.mode ? ' is-active' : ''}`}
                  title={opt.desc}
                  onClick={() => void setLockMode(opt.mode)}
                >
                  <strong>{opt.label}</strong>
                  <span>{opt.desc}</span>
                </button>
              ))}
            </div>
            {active && lockMode !== 'off' && (
              <div className="task-focus-lock-action-row">
                <span className="task-focus-lock-meta">
                  {lockActive
                    ? '专注守卫已开启 · 零管理员权限 · 紧急解锁 Ctrl+Shift+Alt+Esc'
                    : '点击右侧立即启用全屏与防切屏守卫'}
                </span>
                {lockActive ? (
                  lockMode === 'gentle' && (
                    <button
                      type="button"
                      className="t-btn"
                      onClick={() => void releaseLock()}
                    >
                      暂停切屏提醒
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    className="t-btn-primary"
                    onClick={() => void engageLock(lockMode)}
                  >
                    立即开启{lockMode === 'strict' ? '强锁定' : '切屏提醒'}
                  </button>
                )}
              </div>
            )}
          </div>

          {strictHint && (
            <div className="task-focus-notice is-warn" role="status">
              <span>{strictHint}</span>{' '}
              <button
                type="button"
                className="global-timer-btn"
                onClick={() => setStrictHint('')}
              >
                知道了
              </button>
            </div>
          )}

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

          {!active ? (
            <div className="task-focus-launcher">
              <div className="task-focus-launcher-fields">
                <label className="t-form-label">
                  <span>专注目标（可选任务或自由专注）</span>
                  <select
                    className="t-field"
                    value={launchTarget}
                    onChange={(event) => setLaunchTarget(event.target.value)}
                  >
                    <option value="free">自由专注（不绑定具体任务）</option>
                    {selectableTasks.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.dueDate === today || item.scheduledDate === today
                          ? '[今日] '
                          : ''}
                        {item.title}
                      </option>
                    ))}
                  </select>
                </label>
                {launchTarget === 'free' && (
                  <label className="t-form-label">
                    <span>专注主题（记录在专注热力图明细中）</span>
                    <input
                      className="t-field"
                      value={freeTitle}
                      maxLength={100}
                      placeholder="例如：线性代数特征值推导 / 刷算法题"
                      onChange={(event) => setFreeTitle(event.target.value)}
                    />
                  </label>
                )}
              </div>

              <div className="task-focus-controls">
                <button
                  type="button"
                  className="is-primary"
                  onClick={() => void handleLaunchFocus()}
                >
                  ▶ 开始专注
                  {lockMode === 'strict'
                    ? '（并强锁定）'
                    : lockMode === 'gentle'
                      ? '（含切屏提醒）'
                      : ''}
                </button>
              </div>
            </div>
          ) : (
            <div className="task-focus-controls">
              <button
                type="button"
                className="is-primary"
                onClick={() => (active.running ? void pause() : resume())}
              >
                {active.running ? '❚❚ 暂停并记入热力图' : '▶ 继续'}
              </button>
              {isPomodoro && (
                <button type="button" onClick={() => void skipPomodoroPhase()}>
                  {isBreak ? '跳过休息' : '结束本轮去休息'}
                </button>
              )}
              {task && !active.isFreeFocus && (
                <button
                  type="button"
                  className="is-success"
                  onClick={() => {
                    void stopAndFlush().then(() => onCompleteTask(task));
                  }}
                >
                  ✓ 完成任务并结算
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  void stopAndFlush(
                    active.isFreeFocus && freeNote.trim()
                      ? freeNote.trim()
                      : undefined,
                  )
                }
              >
                结束并记入热力图
              </button>
            </div>
          )}
        </div>

        <aside className="task-focus-side-pane">
          {/* Option B App Whitelist Card */}
          <section className="task-focus-card">
            <h3>方案 B 白名单应用（强锁定时允许切换）</h3>
            <p className="task-focus-card-hint">
              Seamind 始终允许；以下应用在强锁定时不会被拉回：
            </p>
            <div className="task-focus-wl-tags">
              <span className="task-focus-wl-tag is-system">Seamind</span>
              {whitelist.map((item) => (
                <span key={item.processName} className="task-focus-wl-tag">
                  <span>{item.displayName}</span>
                  <button
                    type="button"
                    aria-label={`移出白名单 ${item.displayName}`}
                    onClick={() =>
                      void removeWhitelistProcess(item.processName)
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            <div className="task-focus-wl-presets">
              {FOCUS_WHITELIST_PRESETS.filter(
                (p) => !whitelistSet.has(p.processName.toLowerCase()),
              ).map((preset) => (
                <button
                  key={preset.processName}
                  type="button"
                  className="task-focus-chip"
                  onClick={() =>
                    void addWhitelistProcess(
                      preset.processName,
                      preset.displayName,
                    )
                  }
                >
                  + {preset.displayName}
                </button>
              ))}
            </div>

            <form
              className="task-focus-wl-form"
              onSubmit={handleWhitelistSubmit}
            >
              <input
                className="t-field"
                value={customProcess}
                placeholder="自定义进程名，如 pycharm64.exe"
                onChange={(event) => setCustomProcess(event.target.value)}
              />
              <button
                type="submit"
                className="t-btn"
                disabled={!customProcess.trim()}
              >
                添加
              </button>
            </form>
            {whitelistError && (
              <span className="task-focus-wl-err">{whitelistError}</span>
            )}
          </section>

          {task && active && !active.isFreeFocus ? (
            <>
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
                        className={
                          sub.status === 'done' ? 'is-done' : undefined
                        }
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
                        void releaseLock().then(() => {
                          onClose();
                          onOpenResource(task, res);
                        });
                      }}
                    >
                      <span>
                        {TASK_RESOURCE_LABELS[res.kind] ?? res.kind} ·{' '}
                        {res.title}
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
            </>
          ) : (
            <section className="task-focus-card">
              <h3>本次专注速记</h3>
              <textarea
                className="task-focus-note"
                value={freeNote}
                placeholder="记录本轮专注收获、卡点或灵感，结算时将一同存入专注热力图明细…"
                onChange={(event) => setFreeNote(event.target.value)}
              />
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
