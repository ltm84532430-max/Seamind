import { invoke } from '@tauri-apps/api/core';
import type {
  ActivityTrackerSettings,
  ActivityTrackerStatus,
  ActivityUsageSummary,
  FocusHeatmapSummary,
  FocusLockMode,
  FocusLockStatus,
  FocusSessionInput,
  FocusSessionRecord,
  FocusWhitelistItem,
  ImportPlan,
  ImportResult,
  Habit,
  HabitCategory,
  HabitCategoryInput,
  HabitInput,
  HabitOccurrenceInput,
  HabitSnapshot,
  LearningTask,
  PlanInput,
  TaskInput,
  TaskOrderUpdate,
  TaskSnapshot,
  TaskTag,
  TaskTagInput,
  TimeLog,
  TimeLogInput,
  WorklogSummary,
} from './types';

export const TASKS_CHANGED_EVENT = 'seamind:tasks-changed';
export const RESOURCE_PROGRESS_EVENT = 'seamind:resource-progress';

export function notifyResourceProgress() {
  window.dispatchEvent(new Event(RESOURCE_PROGRESS_EVENT));
}

function tasksChanged() {
  window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
}

export const taskApi = {
  snapshot: () => invoke<TaskSnapshot>('learning_tasks_snapshot'),
  savePlan: async (input: PlanInput) => {
    const result = await invoke<TaskSnapshot>('learning_tasks_save_plan', {
      input,
    });
    tasksChanged();
    return result;
  },
  deletePlan: async (id: string) => {
    const result = await invoke<TaskSnapshot>('learning_tasks_delete_plan', {
      id,
    });
    tasksChanged();
    return result;
  },
  saveTask: async (input: TaskInput) => {
    const result = await invoke<LearningTask>('learning_tasks_save_task', {
      input,
    });
    tasksChanged();
    return result;
  },
  deleteTask: async (id: string) => {
    await invoke<void>('learning_tasks_delete_task', { id });
    tasksChanged();
  },
  importPlan: async (draft: ImportPlan) => {
    const result = await invoke<ImportResult>('learning_tasks_import_plan', {
      draft,
    });
    tasksChanged();
    return result;
  },
  syncPlan: async (
    source: ImportPlan,
    targetPlanId: string | null,
    newPlanTitle: string | null,
    createNew: boolean,
    sourceOrder?: number,
  ) => {
    const result = await invoke<ImportResult>('learning_tasks_sync_plan', {
      request: { source, targetPlanId, newPlanTitle, createNew, sourceOrder },
    });
    tasksChanged();
    return result;
  },
  archiveDone: async (planId?: string | null) => {
    const count = await invoke<number>('learning_tasks_archive_done', {
      planId: planId ?? null,
    });
    tasksChanged();
    return count;
  },
  unarchiveTask: async (id: string) => {
    await invoke<void>('learning_tasks_unarchive_task', { id });
    tasksChanged();
  },
  archiveTask: async (id: string) => {
    await invoke<void>('learning_tasks_archive_task', { id });
    tasksChanged();
  },
  saveTag: async (input: TaskTagInput) => {
    const result = await invoke<TaskTag>('learning_tasks_save_tag', { input });
    tasksChanged();
    return result;
  },
  deleteTag: async (id: string) => {
    await invoke<void>('learning_tasks_delete_tag', { id });
    tasksChanged();
  },
  recordTimeLog: async (input: TimeLogInput) => {
    const result = await invoke<TimeLog>('learning_tasks_record_time_log', {
      input,
    });
    tasksChanged();
    return result;
  },
  worklog: (fromDate: string, toDate: string) =>
    invoke<WorklogSummary>('learning_tasks_worklog', { fromDate, toDate }),
  reorder: async (updates: TaskOrderUpdate[]) => {
    await invoke<void>('learning_tasks_reorder', { updates });
    tasksChanged();
  },
};

export const habitApi = {
  snapshot: (fromDate: string, toDate: string) =>
    invoke<HabitSnapshot>('learning_tasks_habits_snapshot', {
      fromDate,
      toDate,
    }),
  save: async (input: HabitInput) => {
    const habit = await invoke<Habit>('learning_tasks_habits_save', { input });
    tasksChanged();
    return habit;
  },
  setActive: async (id: string, active: boolean) => {
    await invoke<void>('learning_tasks_habits_set_active', { id, active });
    tasksChanged();
  },
  setOccurrence: async (input: HabitOccurrenceInput) => {
    await invoke<void>('learning_tasks_habits_set_occurrence', { input });
    tasksChanged();
  },
  saveCategory: async (input: HabitCategoryInput) => {
    const category = await invoke<HabitCategory>(
      'learning_tasks_habits_save_category',
      { input },
    );
    tasksChanged();
    return category;
  },
  deleteCategory: async (id: string) => {
    await invoke<void>('learning_tasks_habits_delete_category', { id });
    tasksChanged();
  },
  delete: async (id: string) => {
    await invoke<void>('learning_tasks_habits_delete', { id });
    tasksChanged();
  },
};

export const focusApi = {
  recordSession: async (input: FocusSessionInput) => {
    const result = await invoke<FocusSessionRecord>('focus_record_session', {
      input,
    });
    tasksChanged();
    return result;
  },
  heatmap: (fromDate: string, toDate: string) =>
    invoke<FocusHeatmapSummary>('focus_heatmap', { fromDate, toDate }),
  startLock: (mode: FocusLockMode) =>
    invoke<FocusLockStatus>('focus_lock_start', { mode }),
  stopLock: () => invoke<FocusLockStatus>('focus_lock_stop'),
  lockStatus: () => invoke<FocusLockStatus>('focus_lock_status'),
  setSessionActive: (active: boolean) =>
    invoke<void>('focus_set_session_active', { active }),
  listWhitelist: () => invoke<FocusWhitelistItem[]>('focus_whitelist_list'),
  saveWhitelist: (processName: string, displayName?: string | null) =>
    invoke<FocusWhitelistItem>('focus_whitelist_save', {
      processName,
      displayName: displayName ?? null,
    }),
  deleteWhitelist: (processName: string) =>
    invoke<void>('focus_whitelist_delete', { processName }),
};

export const activityApi = {
  usageSummary: (fromDate: string, toDate: string) =>
    invoke<ActivityUsageSummary>('activity_usage_summary', {
      fromDate,
      toDate,
    }),
  status: () => invoke<ActivityTrackerStatus>('activity_tracker_status'),
  saveSettings: (settings: ActivityTrackerSettings) =>
    invoke<ActivityTrackerSettings>('activity_tracker_save_settings', {
      settings,
    }),
  clearUsage: (beforeDate?: string | null) =>
    invoke<number>('activity_usage_clear', { beforeDate: beforeDate ?? null }),
};
