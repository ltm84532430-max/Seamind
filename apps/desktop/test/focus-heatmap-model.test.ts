import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildFocusHeatmapModel,
  focusHeatmapLevel,
  formatFocusDuration,
} from '../src/tasks/focus-heatmap-model';
import {
  FREE_FOCUS_TASK_ID,
  useTaskTimerStore,
} from '../src/stores/use-task-timer-store';

const recordTimeLogMock = vi.fn().mockResolvedValue({
  id: 'tl-1',
  taskId: 'task-1',
  startedAt: 100,
  endedAt: 200,
  durationSeconds: 100,
  mode: 'pomodoro',
  dateKey: '2026-12-20',
  note: null,
});
const recordSessionMock = vi.fn().mockResolvedValue({
  id: 'fs-1',
  taskId: null,
  timeLogId: null,
  title: '自由专注',
  mode: 'pomodoro',
  lockMode: 'strict',
  startedAt: 100,
  endedAt: 200,
  durationSeconds: 100,
  dateKey: '2026-12-20',
  distractionCount: 2,
  note: null,
});
const startLockMock = vi.fn().mockResolvedValue({
  active: true,
  mode: 'strict',
  distractionCount: 0,
  lastDistractionApp: null,
  lastDistractionTitle: null,
  whitelistCount: 1,
});
const stopLockMock = vi.fn().mockResolvedValue({
  active: false,
  mode: 'off',
  distractionCount: 2,
  lastDistractionApp: null,
  lastDistractionTitle: null,
  whitelistCount: 1,
});
const setSessionActiveMock = vi.fn().mockResolvedValue(undefined);

vi.mock('../src/tasks/task-api', () => ({
  taskApi: {
    recordTimeLog: (...args: unknown[]) => recordTimeLogMock(...args),
  },
  focusApi: {
    recordSession: (...args: unknown[]) => recordSessionMock(...args),
    startLock: (...args: unknown[]) => startLockMock(...args),
    stopLock: (...args: unknown[]) => stopLockMock(...args),
    setSessionActive: (...args: unknown[]) => setSessionActiveMock(...args),
  },
}));

const memoryStorage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memoryStorage.get(k) ?? null,
  setItem: (k: string, v: string) => void memoryStorage.set(k, v),
  removeItem: (k: string) => void memoryStorage.delete(k),
  clear: () => memoryStorage.clear(),
});

describe('focus heatmap model & Option B focus lock flow', () => {
  beforeEach(() => {
    recordTimeLogMock.mockClear();
    recordSessionMock.mockClear();
    startLockMock.mockClear();
    stopLockMock.mockClear();
    setSessionActiveMock.mockClear();
    memoryStorage.clear();
    useTaskTimerStore.setState({
      active: null,
      focusOverlayOpen: false,
      lastNotice: '',
      lockMode: 'strict',
      lockActive: false,
      distractionCount: 0,
      lastDistraction: null,
    });
  });

  it('maps focus duration minutes into 5 heatmap levels', () => {
    expect(focusHeatmapLevel(0)).toBe(0);
    expect(focusHeatmapLevel(1)).toBe(1);
    expect(focusHeatmapLevel(29)).toBe(1);
    expect(focusHeatmapLevel(30)).toBe(2);
    expect(focusHeatmapLevel(59)).toBe(2);
    expect(focusHeatmapLevel(60)).toBe(3);
    expect(focusHeatmapLevel(119)).toBe(3);
    expect(focusHeatmapLevel(120)).toBe(4);
    expect(focusHeatmapLevel(300)).toBe(4);
  });

  it('formats durations cleanly across seconds, minutes, and hours', () => {
    expect(formatFocusDuration(0)).toBe('0s');
    expect(formatFocusDuration(45)).toBe('45s');
    expect(formatFocusDuration(1500)).toBe('25m');
    expect(formatFocusDuration(3600)).toBe('1h');
    expect(formatFocusDuration(8100)).toBe('2h 15m');
  });

  it('builds calendar heatmap days and records short non-zero focus sessions at level 1', () => {
    const model = buildFocusHeatmapModel(
      '2026-12-18',
      '2026-12-22',
      '2026-12-20',
      {
        fromDate: '2026-12-18',
        toDate: '2026-12-20',
        totalSeconds: 3620,
        totalSessions: 2,
        activeDays: 2,
        totalDistractions: 1,
        days: [
          {
            dateKey: '2026-12-19',
            durationSeconds: 20, // short 20s focus should still light up at 1 min (level 1)
            sessionCount: 1,
            distractionCount: 0,
          },
          {
            dateKey: '2026-12-20',
            durationSeconds: 3600,
            sessionCount: 1,
            distractionCount: 1,
          },
        ],
        entries: [
          {
            id: 'e-1',
            taskId: null,
            title: '自由专注',
            mode: 'pomodoro',
            lockMode: 'strict',
            startedAt: 100,
            endedAt: 3700,
            durationSeconds: 3600,
            dateKey: '2026-12-20',
            distractionCount: 1,
            note: '推导矩阵分解',
          },
        ],
      },
    );

    expect(model.days).toHaveLength(5);
    expect(model.days.find((d) => d.date === '2026-12-18')?.done).toBe(0);
    expect(model.days.find((d) => d.date === '2026-12-19')?.done).toBe(1);
    expect(model.days.find((d) => d.date === '2026-12-20')?.done).toBe(60);
    // Future date after today stays 0
    expect(model.days.find((d) => d.date === '2026-12-21')?.done).toBe(0);
    expect(model.entriesByDate.get('2026-12-20')).toHaveLength(1);
  });

  it('starts free focus with Option B strict lock, tracks distractions, and records into focus heatmap on stop', async () => {
    await useTaskTimerStore.getState().startFreeFocus({
      title: '线性代数深度复习',
      mode: 'pomodoro',
      pomodoroMinutes: 45,
      engageLockMode: 'strict',
    });

    expect(startLockMock).toHaveBeenCalledWith('strict');
    expect(useTaskTimerStore.getState().active?.taskId).toBe(
      FREE_FOCUS_TASK_ID,
    );
    expect(useTaskTimerStore.getState().lockActive).toBe(true);
    expect(useTaskTimerStore.getState().focusOverlayOpen).toBe(true);

    // Simulate Option B distraction event
    useTaskTimerStore.getState().recordDistraction({
      appName: '微信',
      windowTitle: '微信',
      distractionCount: 2,
    });
    expect(useTaskTimerStore.getState().distractionCount).toBe(2);

    // Simulate 120 seconds elapsed
    useTaskTimerStore.setState((s) => ({
      active: s.active
        ? { ...s.active, segmentStartedAtMs: Date.now() - 120_000 }
        : null,
    }));

    await useTaskTimerStore.getState().stopAndFlush('完成特征值总结');

    expect(stopLockMock).toHaveBeenCalledTimes(1);
    expect(recordSessionMock).toHaveBeenCalledTimes(1);
    expect(recordSessionMock.mock.calls[0][0]).toMatchObject({
      taskId: null,
      title: '线性代数深度复习',
      lockMode: 'strict',
      distractionCount: 2,
      note: '完成特征值总结',
    });
    expect(useTaskTimerStore.getState().active).toBeNull();
    expect(useTaskTimerStore.getState().lockActive).toBe(false);
    expect(useTaskTimerStore.getState().focusOverlayOpen).toBe(false);
  });
});
