import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computePomodoroTargetSeconds,
  computeSessionElapsedSeconds,
  TASK_TIMER_STORAGE_KEY,
  useTaskTimerStore,
} from '../src/stores/use-task-timer-store';

const recordTimeLogMock = vi.fn().mockResolvedValue({
  id: 'log-1',
  taskId: 't-1',
  startedAt: 0,
  endedAt: 10,
  durationSeconds: 10,
  mode: 'pomodoro',
  dateKey: '2026-12-20',
  note: null,
});

vi.mock('../src/tasks/task-api', () => ({
  taskApi: {
    recordTimeLog: (...args: unknown[]) => recordTimeLogMock(...args),
  },
}));

const memoryStorage = new Map<string, string>();
const localStorageStub = {
  getItem: (k: string) => memoryStorage.get(k) ?? null,
  setItem: (k: string, v: string) => void memoryStorage.set(k, v),
  removeItem: (k: string) => void memoryStorage.delete(k),
  clear: () => memoryStorage.clear(),
};

vi.stubGlobal('localStorage', localStorageStub);

describe('useTaskTimerStore', () => {
  beforeEach(() => {
    recordTimeLogMock.mockClear();
    memoryStorage.clear();
    useTaskTimerStore.setState({
      active: null,
      focusOverlayOpen: false,
      lastNotice: '',
    });
  });

  it('enforces single active task and flushes elapsed time when switching tasks', async () => {
    const now = Date.now();
    await useTaskTimerStore.getState().startTask({
      taskId: 't-1',
      taskTitle: '线性代数第一章',
      estimateMinutes: 45,
      baseSpentSeconds: 0,
      mode: 'stopwatch',
    });

    // Simulate 12 seconds elapsed on t-1
    useTaskTimerStore.setState((s) => ({
      active: s.active
        ? { ...s.active, segmentStartedAtMs: now - 12_000 }
        : null,
    }));

    await useTaskTimerStore.getState().startTask({
      taskId: 't-2',
      taskTitle: '概率论习题',
      estimateMinutes: 30,
      baseSpentSeconds: 0,
      mode: 'stopwatch',
    });

    expect(recordTimeLogMock).toHaveBeenCalledTimes(1);
    expect(recordTimeLogMock.mock.calls[0][0]).toMatchObject({
      taskId: 't-1',
      mode: 'stopwatch',
    });
    expect(useTaskTimerStore.getState().active?.taskId).toBe('t-2');
    expect(useTaskTimerStore.getState().active?.running).toBe(true);
  });

  it('computes elapsed seconds and pomodoro phase durations accurately', async () => {
    await useTaskTimerStore.getState().startTask({
      taskId: 't-1',
      taskTitle: 'Pomodoro Task',
      mode: 'pomodoro',
    });
    const active = useTaskTimerStore.getState().active!;
    expect(computePomodoroTargetSeconds(active)).toBe(25 * 60);

    const start = active.segmentStartedAtMs!;
    expect(computeSessionElapsedSeconds(active, start + 9500)).toBe(9);

    await useTaskTimerStore.getState().skipPomodoroPhase();
    const afterBreak = useTaskTimerStore.getState().active!;
    expect(afterBreak.pomodoroPhase).toBe('short-break');
    expect(computePomodoroTargetSeconds(afterBreak)).toBe(5 * 60);
  });

  it('flushes and clears active timer on stopAndFlush', async () => {
    await useTaskTimerStore.getState().startTask({
      taskId: 't-1',
      taskTitle: 'Task Stop',
      mode: 'flowtime',
    });
    useTaskTimerStore.setState((s) => ({
      active: s.active
        ? { ...s.active, segmentStartedAtMs: Date.now() - 5_000 }
        : null,
    }));

    await useTaskTimerStore.getState().stopAndFlush('done segment');
    expect(recordTimeLogMock).toHaveBeenCalledTimes(1);
    expect(recordTimeLogMock.mock.calls[0][0].note).toBe('done segment');
    expect(useTaskTimerStore.getState().active).toBeNull();
    expect(localStorage.getItem(TASK_TIMER_STORAGE_KEY)).toBeNull();
  });
});
