import type { DailyHabitStats } from './habit-statistics-model';
import { habitDateFromOrdinal, habitDateOrdinal } from './habit-list-model';
import type {
  FocusHeatmapDay,
  FocusHeatmapEntry,
  FocusHeatmapSummary,
  FocusLockMode,
} from './types';

export interface FocusWhitelistPreset {
  processName: string;
  displayName: string;
}

export const FOCUS_WHITELIST_PRESETS: readonly FocusWhitelistPreset[] = [
  { processName: 'code.exe', displayName: 'VS Code' },
  { processName: 'msedge.exe', displayName: 'Microsoft Edge' },
  { processName: 'chrome.exe', displayName: 'Google Chrome' },
  { processName: 'obsidian.exe', displayName: 'Obsidian' },
  { processName: 'windowsterminal.exe', displayName: 'Windows Terminal' },
  { processName: 'explorer.exe', displayName: '文件资源管理器' },
];

export const FOCUS_LOCK_OPTIONS: ReadonlyArray<{
  mode: FocusLockMode;
  label: string;
  desc: string;
}> = [
  {
    mode: 'off',
    label: '仅沉浸',
    desc: '全屏专注界面，不限制切屏',
  },
  {
    mode: 'gentle',
    label: '切屏提醒',
    desc: '窗口全屏，记录切屏分心次数与提醒',
  },
  {
    mode: 'strict',
    label: '强锁定 · 方案B',
    desc: '零权限全屏置顶 + 非白名单应用自动拉回 + 长按 3 秒解锁',
  },
];

export const FOCUS_MODE_LABELS: Record<string, string> = {
  pomodoro: '番茄钟',
  flowtime: '心流',
  stopwatch: '正计时',
  free: '自由专注',
  manual: '手动录入',
};

export const FOCUS_LOCK_BADGES: Record<string, string> = {
  off: '沉浸',
  gentle: '切屏提醒',
  strict: '强锁定',
};

/**
 * Maps focus duration in minutes onto the 5 heatmap intensity levels (0..4).
 * 0 -> 0, 1..29m -> 1, 30..59m -> 2, 60..119m -> 3, 120m+ -> 4.
 */
export function focusHeatmapLevel(minutes: number): 0 | 1 | 2 | 3 | 4 {
  if (minutes <= 0) return 0;
  if (minutes < 30) return 1;
  if (minutes < 60) return 2;
  if (minutes < 120) return 3;
  return 4;
}

export function formatFocusDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function buildFocusHeatmapModel(
  from: string,
  yearEnd: string,
  today: string,
  summary: FocusHeatmapSummary | undefined,
): {
  days: DailyHabitStats[];
  byDate: Map<string, FocusHeatmapDay>;
  entriesByDate: Map<string, FocusHeatmapEntry[]>;
} {
  const byDate = new Map<string, FocusHeatmapDay>();
  for (const day of summary?.days ?? []) {
    byDate.set(day.dateKey, day);
  }
  const entriesByDate = new Map<string, FocusHeatmapEntry[]>();
  for (const entry of summary?.entries ?? []) {
    const list = entriesByDate.get(entry.dateKey) ?? [];
    list.push(entry);
    entriesByDate.set(entry.dateKey, list);
  }

  const first = habitDateOrdinal(from);
  const last = habitDateOrdinal(yearEnd);
  if (first == null || last == null || last < first) {
    return { days: [], byDate, entriesByDate };
  }

  const count = last - first + 1;
  const days: DailyHabitStats[] = Array.from({ length: count }, (_, index) => {
    const date = habitDateFromOrdinal(first + index);
    if (date > today) return { date, done: 0, skipped: 0 };
    const record = byDate.get(date);
    if (!record || record.durationSeconds <= 0) {
      return { date, done: 0, skipped: 0 };
    }
    // Store minutes in `done` (at least 1 minute for any non-zero focus day)
    const minutes = Math.max(1, Math.round(record.durationSeconds / 60));
    return { date, done: minutes, skipped: 0 };
  });

  return { days, byDate, entriesByDate };
}
