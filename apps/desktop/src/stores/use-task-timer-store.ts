import { create } from 'zustand';
import { localToday } from '../tasks/calendar-model';
import { taskApi } from '../tasks/task-api';
import type { TimerMode } from '../tasks/types';

export const TASK_TIMER_STORAGE_KEY = 'seamind:task-timer:v1';
export const TASK_TIMER_EVENT = 'seamind:task-timer-event';

export interface ActiveTaskTimer {
  taskId: string;
  taskTitle: string;
  planTitle: string | null;
  estimateMinutes: number | null;
  baseSpentSeconds: number;
  mode: TimerMode;
  running: boolean;
  /** Current running segment start unix ms (null when paused) */
  segmentStartedAtMs: number | null;
  /** Unflushed elapsed seconds accumulated in paused segments */
  accumulatedSeconds: number;
  /** Pomodoro cycle metadata */
  pomodoroPhase: 'focus' | 'short-break' | 'long-break';
  pomodoroCycle: number;
  pomodoroFocusMinutes: number;
  pomodoroShortBreakMinutes: number;
  pomodoroLongBreakMinutes: number;
  startedWallClockMs: number;
}

export interface TaskTimerBroadcastDetail {
  type: 'started' | 'paused' | 'stopped' | 'phase-complete' | 'break-hint';
  taskId: string | null;
  taskTitle?: string;
  mode?: TimerMode;
  phase?: ActiveTaskTimer['pomodoroPhase'];
  suggestedBreakMinutes?: number;
}

function emitTimerEvent(detail: TaskTimerBroadcastDetail) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TASK_TIMER_EVENT, { detail }));
  }
}

function persistTimer(active: ActiveTaskTimer | null) {
  try {
    if (!active) {
      localStorage.removeItem(TASK_TIMER_STORAGE_KEY);
    } else {
      localStorage.setItem(TASK_TIMER_STORAGE_KEY, JSON.stringify(active));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function readPersistedTimer(): ActiveTaskTimer | null {
  try {
    const raw = localStorage.getItem(TASK_TIMER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveTaskTimer>;
    if (!parsed || typeof parsed.taskId !== 'string' || !parsed.taskTitle) {
      return null;
    }
    return {
      taskId: parsed.taskId,
      taskTitle: parsed.taskTitle,
      planTitle: parsed.planTitle ?? null,
      estimateMinutes: parsed.estimateMinutes ?? null,
      baseSpentSeconds: Number(parsed.baseSpentSeconds) || 0,
      mode:
        parsed.mode === 'pomodoro' || parsed.mode === 'flowtime'
          ? parsed.mode
          : 'stopwatch',
      // Recover safely as paused after unexpected restart unless explicitly running
      running: Boolean(parsed.running && parsed.segmentStartedAtMs),
      segmentStartedAtMs: parsed.segmentStartedAtMs ?? null,
      accumulatedSeconds: Math.max(0, Number(parsed.accumulatedSeconds) || 0),
      pomodoroPhase:
        parsed.pomodoroPhase === 'short-break' ||
        parsed.pomodoroPhase === 'long-break'
          ? parsed.pomodoroPhase
          : 'focus',
      pomodoroCycle: Math.max(1, Number(parsed.pomodoroCycle) || 1),
      pomodoroFocusMinutes: Math.max(
        1,
        Number(parsed.pomodoroFocusMinutes) || 25,
      ),
      pomodoroShortBreakMinutes: Math.max(
        1,
        Number(parsed.pomodoroShortBreakMinutes) || 5,
      ),
      pomodoroLongBreakMinutes: Math.max(
        1,
        Number(parsed.pomodoroLongBreakMinutes) || 15,
      ),
      startedWallClockMs: Number(parsed.startedWallClockMs) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function computeSessionElapsedSeconds(
  timer: ActiveTaskTimer | null,
  nowMs: number = Date.now(),
): number {
  if (!timer) return 0;
  const live =
    timer.running && timer.segmentStartedAtMs
      ? Math.max(0, Math.floor((nowMs - timer.segmentStartedAtMs) / 1000))
      : 0;
  return timer.accumulatedSeconds + live;
}

export function computePomodoroTargetSeconds(timer: ActiveTaskTimer): number {
  if (timer.pomodoroPhase === 'short-break') {
    return timer.pomodoroShortBreakMinutes * 60;
  }
  if (timer.pomodoroPhase === 'long-break') {
    return timer.pomodoroLongBreakMinutes * 60;
  }
  return timer.pomodoroFocusMinutes * 60;
}

export interface TaskTimerState {
  active: ActiveTaskTimer | null;
  focusOverlayOpen: boolean;
  lastNotice: string;
  startTask: (args: {
    taskId: string;
    taskTitle: string;
    planTitle?: string | null;
    estimateMinutes?: number | null;
    baseSpentSeconds?: number;
    mode?: TimerMode;
    openFocus?: boolean;
  }) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => void;
  toggleTask: (args: {
    taskId: string;
    taskTitle: string;
    planTitle?: string | null;
    estimateMinutes?: number | null;
    baseSpentSeconds?: number;
    mode?: TimerMode;
  }) => Promise<void>;
  stopAndFlush: (note?: string) => Promise<void>;
  setMode: (mode: TimerMode) => void;
  skipPomodoroPhase: () => Promise<void>;
  setFocusOverlayOpen: (open: boolean) => void;
  clearNotice: () => void;
  tickCheck: (nowMs?: number) => void;
}

async function flushSegmentToDb(
  timer: ActiveTaskTimer,
  durationSeconds: number,
  nowMs: number,
  note?: string,
): Promise<boolean> {
  if (durationSeconds < 1) return false;
  if (timer.mode === 'pomodoro' && timer.pomodoroPhase !== 'focus') {
    return false;
  }
  const endedAt = Math.floor(nowMs / 1000);
  const startedAt = Math.max(0, endedAt - durationSeconds);
  try {
    await taskApi.recordTimeLog({
      taskId: timer.taskId,
      startedAt,
      endedAt,
      durationSeconds,
      mode: timer.mode,
      dateKey: localToday(new Date(nowMs)),
      note: note ?? null,
    });
    return true;
  } catch {
    return false;
  }
}

export const useTaskTimerStore = create<TaskTimerState>((set, get) => ({
  active: typeof window !== 'undefined' ? readPersistedTimer() : null,
  focusOverlayOpen: false,
  lastNotice: '',

  startTask: async ({
    taskId,
    taskTitle,
    planTitle = null,
    estimateMinutes = null,
    baseSpentSeconds = 0,
    mode,
    openFocus = false,
  }) => {
    const nowMs = Date.now();
    const current = get().active;
    if (current && current.taskId === taskId) {
      if (!current.running) {
        const next: ActiveTaskTimer = {
          ...current,
          taskTitle,
          planTitle,
          estimateMinutes,
          mode: mode ?? current.mode,
          running: true,
          segmentStartedAtMs: nowMs,
        };
        persistTimer(next);
        set({
          active: next,
          focusOverlayOpen: openFocus ? true : get().focusOverlayOpen,
        });
        emitTimerEvent({
          type: 'started',
          taskId,
          taskTitle,
          mode: next.mode,
          phase: next.pomodoroPhase,
        });
      } else if (openFocus) {
        set({ focusOverlayOpen: true });
      }
      return;
    }

    // Flush previously active task automatically (single active task rule)
    if (current) {
      const elapsed = computeSessionElapsedSeconds(current, nowMs);
      if (elapsed >= 1) {
        await flushSegmentToDb(current, elapsed, nowMs);
      }
    }

    const nextMode: TimerMode = mode ?? current?.mode ?? 'pomodoro';
    const next: ActiveTaskTimer = {
      taskId,
      taskTitle,
      planTitle,
      estimateMinutes,
      baseSpentSeconds,
      mode: nextMode,
      running: true,
      segmentStartedAtMs: nowMs,
      accumulatedSeconds: 0,
      pomodoroPhase: 'focus',
      pomodoroCycle: 1,
      pomodoroFocusMinutes: 25,
      pomodoroShortBreakMinutes: 5,
      pomodoroLongBreakMinutes: 15,
      startedWallClockMs: nowMs,
    };
    persistTimer(next);
    set({
      active: next,
      focusOverlayOpen: openFocus ? true : get().focusOverlayOpen,
      lastNotice: '',
    });
    emitTimerEvent({
      type: 'started',
      taskId,
      taskTitle,
      mode: nextMode,
      phase: 'focus',
    });
  },

  pause: async () => {
    const current = get().active;
    if (!current || !current.running) return;
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    const flushed = await flushSegmentToDb(current, elapsed, nowMs);
    const next: ActiveTaskTimer = {
      ...current,
      running: false,
      segmentStartedAtMs: null,
      accumulatedSeconds: flushed ? 0 : elapsed,
      baseSpentSeconds: flushed
        ? current.baseSpentSeconds + elapsed
        : current.baseSpentSeconds,
    };
    persistTimer(next);
    set({ active: next });
    emitTimerEvent({
      type: 'paused',
      taskId: current.taskId,
      taskTitle: current.taskTitle,
      mode: current.mode,
    });
  },

  resume: () => {
    const current = get().active;
    if (!current || current.running) return;
    const next: ActiveTaskTimer = {
      ...current,
      running: true,
      segmentStartedAtMs: Date.now(),
    };
    persistTimer(next);
    set({ active: next });
    emitTimerEvent({
      type: 'started',
      taskId: current.taskId,
      taskTitle: current.taskTitle,
      mode: current.mode,
      phase: current.pomodoroPhase,
    });
  },

  toggleTask: async (args) => {
    const current = get().active;
    if (current && current.taskId === args.taskId && current.running) {
      await get().pause();
    } else {
      await get().startTask(args);
    }
  },

  stopAndFlush: async (note) => {
    const current = get().active;
    if (!current) return;
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    if (elapsed >= 1) {
      await flushSegmentToDb(current, elapsed, nowMs, note);
    }
    persistTimer(null);
    set({ active: null, focusOverlayOpen: false });
    emitTimerEvent({
      type: 'stopped',
      taskId: current.taskId,
      taskTitle: current.taskTitle,
    });
  },

  setMode: (mode) => {
    const current = get().active;
    if (!current) return;
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    const next: ActiveTaskTimer = {
      ...current,
      mode,
      pomodoroPhase: 'focus',
      accumulatedSeconds: mode === 'pomodoro' ? 0 : elapsed,
      segmentStartedAtMs: current.running ? nowMs : null,
    };
    persistTimer(next);
    set({ active: next });
  },

  skipPomodoroPhase: async () => {
    const current = get().active;
    if (!current || current.mode !== 'pomodoro') return;
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    let added = 0;
    if (current.pomodoroPhase === 'focus' && elapsed >= 1) {
      const ok = await flushSegmentToDb(current, elapsed, nowMs);
      if (ok) added = elapsed;
    }
    const wasFocus = current.pomodoroPhase === 'focus';
    const nextCycle = wasFocus
      ? current.pomodoroCycle
      : current.pomodoroCycle + 1;
    const nextPhase: ActiveTaskTimer['pomodoroPhase'] = wasFocus
      ? current.pomodoroCycle % 4 === 0
        ? 'long-break'
        : 'short-break'
      : 'focus';
    const next: ActiveTaskTimer = {
      ...current,
      pomodoroPhase: nextPhase,
      pomodoroCycle: nextCycle,
      accumulatedSeconds: 0,
      segmentStartedAtMs: current.running ? nowMs : null,
      baseSpentSeconds: current.baseSpentSeconds + added,
    };
    persistTimer(next);
    set({
      active: next,
      lastNotice:
        nextPhase === 'focus'
          ? '休息结束，开始新一轮番茄专注！'
          : `本轮专注完成，建议休息 ${nextPhase === 'long-break' ? next.pomodoroLongBreakMinutes : next.pomodoroShortBreakMinutes} 分钟。`,
    });
    emitTimerEvent({
      type: 'phase-complete',
      taskId: next.taskId,
      taskTitle: next.taskTitle,
      mode: next.mode,
      phase: nextPhase,
      suggestedBreakMinutes:
        nextPhase === 'long-break'
          ? next.pomodoroLongBreakMinutes
          : nextPhase === 'short-break'
            ? next.pomodoroShortBreakMinutes
            : undefined,
    });
  },

  setFocusOverlayOpen: (open) => set({ focusOverlayOpen: open }),
  clearNotice: () => set({ lastNotice: '' }),

  tickCheck: (nowMs = Date.now()) => {
    const current = get().active;
    if (!current || !current.running || current.mode !== 'pomodoro') return;
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    const target = computePomodoroTargetSeconds(current);
    if (elapsed >= target) {
      void get().skipPomodoroPhase();
    }
  },
}));
