import { create } from 'zustand';
import { localToday } from '../tasks/calendar-model';
import { focusApi, taskApi } from '../tasks/task-api';
import type { FocusLockMode, TimerMode } from '../tasks/types';

export const TASK_TIMER_STORAGE_KEY = 'seamind:task-timer:v1';
export const FOCUS_LOCK_PREF_KEY = 'seamind:focus-lock-mode:v1';
export const TASK_TIMER_EVENT = 'seamind:task-timer-event';
export const FREE_FOCUS_TASK_ID = '__free_focus__';

export interface ActiveTaskTimer {
  taskId: string;
  taskTitle: string;
  planTitle: string | null;
  estimateMinutes: number | null;
  baseSpentSeconds: number;
  isFreeFocus?: boolean;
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

export interface LastDistractionInfo {
  appName: string;
  windowTitle: string;
  at: number;
}

function emitTimerEvent(detail: TaskTimerBroadcastDetail) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TASK_TIMER_EVENT, { detail }));
  }
}

function readPersistedLockMode(): FocusLockMode {
  try {
    const raw = localStorage.getItem(FOCUS_LOCK_PREF_KEY);
    if (raw === 'off' || raw === 'gentle' || raw === 'strict') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'strict';
}

function persistLockMode(mode: FocusLockMode) {
  try {
    localStorage.setItem(FOCUS_LOCK_PREF_KEY, mode);
  } catch {
    // Ignore storage errors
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
      isFreeFocus: Boolean(
        parsed.isFreeFocus || parsed.taskId === FREE_FOCUS_TASK_ID,
      ),
      mode:
        parsed.mode === 'pomodoro' || parsed.mode === 'flowtime'
          ? parsed.mode
          : 'stopwatch',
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

function syncBackendFocusActive(active: boolean) {
  try {
    void focusApi?.setSessionActive?.(active)?.catch(() => undefined);
  } catch {
    // Ignore non-Tauri runtime
  }
}

export interface TaskTimerState {
  active: ActiveTaskTimer | null;
  focusOverlayOpen: boolean;
  lastNotice: string;
  lockMode: FocusLockMode;
  lockActive: boolean;
  distractionCount: number;
  lastDistraction: LastDistractionInfo | null;
  startTask: (args: {
    taskId: string;
    taskTitle: string;
    planTitle?: string | null;
    estimateMinutes?: number | null;
    baseSpentSeconds?: number;
    mode?: TimerMode;
    pomodoroMinutes?: number;
    openFocus?: boolean;
    engageLockMode?: FocusLockMode;
  }) => Promise<void>;
  startFreeFocus: (args?: {
    title?: string;
    mode?: TimerMode;
    pomodoroMinutes?: number;
    engageLockMode?: FocusLockMode;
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
  setPomodoroFocusMinutes: (minutes: number) => void;
  skipPomodoroPhase: () => Promise<void>;
  setFocusOverlayOpen: (open: boolean) => void;
  setLockMode: (mode: FocusLockMode) => Promise<void>;
  engageLock: (mode?: FocusLockMode) => Promise<void>;
  releaseLock: () => Promise<void>;
  recordDistraction: (info: {
    appName: string;
    windowTitle: string;
    distractionCount: number;
  }) => void;
  clearNotice: () => void;
  tickCheck: (nowMs?: number) => void;
}

async function flushSegmentToDb(
  timer: ActiveTaskTimer,
  durationSeconds: number,
  nowMs: number,
  lockMode: FocusLockMode,
  distractionCount: number,
  note?: string,
): Promise<boolean> {
  if (durationSeconds < 1) return false;
  if (timer.mode === 'pomodoro' && timer.pomodoroPhase !== 'focus') {
    return false;
  }
  const endedAt = Math.floor(nowMs / 1000);
  const startedAt = Math.max(0, endedAt - durationSeconds);
  const dateKey = localToday(new Date(nowMs));
  const isFree = Boolean(
    timer.isFreeFocus || timer.taskId === FREE_FOCUS_TASK_ID,
  );

  if (isFree) {
    try {
      await focusApi?.recordSession?.({
        taskId: null,
        timeLogId: null,
        title: timer.taskTitle || '自由专注',
        mode: timer.mode === 'stopwatch' ? 'free' : timer.mode,
        lockMode,
        startedAt,
        endedAt,
        durationSeconds,
        dateKey,
        distractionCount,
        note: note ?? null,
      });
      return true;
    } catch {
      return false;
    }
  }

  try {
    const log = await taskApi.recordTimeLog({
      taskId: timer.taskId,
      startedAt,
      endedAt,
      durationSeconds,
      mode: timer.mode,
      dateKey,
      note: note ?? null,
    });
    // Mirror metadata into focus_sessions (linked by timeLogId so heatmap never double-counts)
    try {
      await focusApi?.recordSession?.({
        taskId: timer.taskId,
        timeLogId: log?.id ?? null,
        title: timer.taskTitle,
        mode: timer.mode,
        lockMode,
        startedAt,
        endedAt,
        durationSeconds,
        dateKey,
        distractionCount,
        note: note ?? null,
      });
    } catch {
      // Ignore in mocked/non-Tauri test environments
    }
    return true;
  } catch {
    return false;
  }
}

export const useTaskTimerStore = create<TaskTimerState>((set, get) => ({
  active: typeof window !== 'undefined' ? readPersistedTimer() : null,
  focusOverlayOpen: false,
  lastNotice: '',
  lockMode: typeof window !== 'undefined' ? readPersistedLockMode() : 'strict',
  lockActive: false,
  distractionCount: 0,
  lastDistraction: null,

  startTask: async ({
    taskId,
    taskTitle,
    planTitle = null,
    estimateMinutes = null,
    baseSpentSeconds = 0,
    mode,
    pomodoroMinutes,
    openFocus = false,
    engageLockMode,
  }) => {
    const nowMs = Date.now();
    const state = get();
    const current = state.active;
    if (current && current.taskId === taskId) {
      if (!current.running) {
        const next: ActiveTaskTimer = {
          ...current,
          taskTitle,
          planTitle,
          estimateMinutes,
          mode: mode ?? current.mode,
          pomodoroFocusMinutes: pomodoroMinutes ?? current.pomodoroFocusMinutes,
          running: true,
          segmentStartedAtMs: nowMs,
        };
        persistTimer(next);
        set({
          active: next,
          focusOverlayOpen: openFocus ? true : get().focusOverlayOpen,
        });
        syncBackendFocusActive(true);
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
      if (engageLockMode && engageLockMode !== 'off') {
        await get().engageLock(engageLockMode);
      }
      return;
    }

    // Flush previously active task automatically (single active task rule)
    if (current) {
      const elapsed = computeSessionElapsedSeconds(current, nowMs);
      if (elapsed >= 1) {
        await flushSegmentToDb(
          current,
          elapsed,
          nowMs,
          state.lockActive ? state.lockMode : 'off',
          state.distractionCount,
        );
      }
    }

    const nextMode: TimerMode = mode ?? current?.mode ?? 'pomodoro';
    const next: ActiveTaskTimer = {
      taskId,
      taskTitle,
      planTitle,
      estimateMinutes,
      baseSpentSeconds,
      isFreeFocus: false,
      mode: nextMode,
      running: true,
      segmentStartedAtMs: nowMs,
      accumulatedSeconds: 0,
      pomodoroPhase: 'focus',
      pomodoroCycle: 1,
      pomodoroFocusMinutes: Math.max(1, pomodoroMinutes ?? 25),
      pomodoroShortBreakMinutes: 5,
      pomodoroLongBreakMinutes: 15,
      startedWallClockMs: nowMs,
    };
    persistTimer(next);
    set({
      active: next,
      focusOverlayOpen: openFocus ? true : get().focusOverlayOpen,
      lastNotice: '',
      distractionCount: 0,
      lastDistraction: null,
    });
    syncBackendFocusActive(true);
    emitTimerEvent({
      type: 'started',
      taskId,
      taskTitle,
      mode: nextMode,
      phase: 'focus',
    });
    if (engageLockMode && engageLockMode !== 'off') {
      await get().engageLock(engageLockMode);
    }
  },

  startFreeFocus: async ({
    title = '自由专注',
    mode = 'pomodoro',
    pomodoroMinutes = 25,
    engageLockMode,
  } = {}) => {
    const nowMs = Date.now();
    const state = get();
    const current = state.active;
    if (current) {
      const elapsed = computeSessionElapsedSeconds(current, nowMs);
      if (elapsed >= 1) {
        await flushSegmentToDb(
          current,
          elapsed,
          nowMs,
          state.lockActive ? state.lockMode : 'off',
          state.distractionCount,
        );
      }
    }
    const cleanTitle = title.trim() || '自由专注';
    const next: ActiveTaskTimer = {
      taskId: FREE_FOCUS_TASK_ID,
      taskTitle: cleanTitle,
      planTitle: '专注工坊',
      estimateMinutes: pomodoroMinutes,
      baseSpentSeconds: 0,
      isFreeFocus: true,
      mode,
      running: true,
      segmentStartedAtMs: nowMs,
      accumulatedSeconds: 0,
      pomodoroPhase: 'focus',
      pomodoroCycle: 1,
      pomodoroFocusMinutes: Math.max(1, pomodoroMinutes),
      pomodoroShortBreakMinutes: 5,
      pomodoroLongBreakMinutes: 15,
      startedWallClockMs: nowMs,
    };
    persistTimer(next);
    set({
      active: next,
      focusOverlayOpen: true,
      lastNotice: '',
      distractionCount: 0,
      lastDistraction: null,
    });
    syncBackendFocusActive(true);
    emitTimerEvent({
      type: 'started',
      taskId: null,
      taskTitle: cleanTitle,
      mode,
      phase: 'focus',
    });
    if (engageLockMode && engageLockMode !== 'off') {
      await get().engageLock(engageLockMode);
    }
  },

  pause: async () => {
    const state = get();
    const current = state.active;
    if (!current || !current.running) return;
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    const flushed = await flushSegmentToDb(
      current,
      elapsed,
      nowMs,
      state.lockActive ? state.lockMode : 'off',
      state.distractionCount,
    );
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
    set({
      active: next,
      distractionCount: flushed ? 0 : state.distractionCount,
    });
    syncBackendFocusActive(false);
    emitTimerEvent({
      type: 'paused',
      taskId: current.isFreeFocus ? null : current.taskId,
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
    syncBackendFocusActive(true);
    emitTimerEvent({
      type: 'started',
      taskId: current.isFreeFocus ? null : current.taskId,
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
    const state = get();
    const current = state.active;
    if (state.lockActive) {
      await get().releaseLock();
    }
    if (!current) {
      set({ focusOverlayOpen: false });
      return;
    }
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    if (elapsed >= 1) {
      await flushSegmentToDb(
        current,
        elapsed,
        nowMs,
        state.lockActive ? state.lockMode : 'off',
        state.distractionCount,
        note,
      );
    }
    persistTimer(null);
    syncBackendFocusActive(false);
    set({
      active: null,
      focusOverlayOpen: false,
      distractionCount: 0,
      lastDistraction: null,
    });
    emitTimerEvent({
      type: 'stopped',
      taskId: current.isFreeFocus ? null : current.taskId,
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

  setPomodoroFocusMinutes: (minutes) => {
    const safe = Math.max(5, Math.min(180, Math.round(minutes)));
    const current = get().active;
    if (!current) return;
    const next: ActiveTaskTimer = {
      ...current,
      pomodoroFocusMinutes: safe,
    };
    persistTimer(next);
    set({ active: next });
  },

  skipPomodoroPhase: async () => {
    const state = get();
    const current = state.active;
    if (!current || current.mode !== 'pomodoro') return;
    const nowMs = Date.now();
    const elapsed = computeSessionElapsedSeconds(current, nowMs);
    let added = 0;
    if (current.pomodoroPhase === 'focus' && elapsed >= 1) {
      const ok = await flushSegmentToDb(
        current,
        elapsed,
        nowMs,
        state.lockActive ? state.lockMode : 'off',
        state.distractionCount,
      );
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
      distractionCount: added > 0 ? 0 : state.distractionCount,
      lastNotice:
        nextPhase === 'focus'
          ? '休息结束，开始新一轮番茄专注！'
          : `本轮专注完成并已记入热力图，建议休息 ${nextPhase === 'long-break' ? next.pomodoroLongBreakMinutes : next.pomodoroShortBreakMinutes} 分钟。`,
    });
    emitTimerEvent({
      type: 'phase-complete',
      taskId: next.isFreeFocus ? null : next.taskId,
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

  setFocusOverlayOpen: (open) => {
    if (!open && get().lockActive) {
      void get().releaseLock();
    }
    set({ focusOverlayOpen: open });
  },

  setLockMode: async (mode) => {
    persistLockMode(mode);
    set({ lockMode: mode });
    if (get().lockActive) {
      if (mode === 'off') {
        await get().releaseLock();
      } else {
        await get().engageLock(mode);
      }
    }
  },

  engageLock: async (requestedMode) => {
    const mode = requestedMode ?? get().lockMode;
    persistLockMode(mode);
    if (mode === 'off') {
      await get().releaseLock();
      return;
    }
    try {
      const status = await focusApi?.startLock?.(mode);
      set({
        lockMode: mode,
        lockActive: status ? status.active : true,
        distractionCount: status?.distractionCount ?? get().distractionCount,
      });
    } catch {
      set({ lockMode: mode, lockActive: true });
    }
  },

  releaseLock: async () => {
    try {
      await focusApi?.stopLock?.();
    } catch {
      // Ignore in non-Tauri env
    }
    set({ lockActive: false });
  },

  recordDistraction: ({ appName, windowTitle, distractionCount }) => {
    set({
      distractionCount,
      lastDistraction: { appName, windowTitle, at: Date.now() },
      lastNotice: `专注守卫已记录切屏：${appName}${windowTitle ? `（${windowTitle.slice(0, 32)}）` : ''} · 本轮第 ${distractionCount} 次`,
    });
  },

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
