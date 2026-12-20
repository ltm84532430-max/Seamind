export type TaskStatus = 'todo' | 'doing' | 'done' | 'cancelled';

export type TaskResourceKind =
  'ebook' | 'youtube' | 'doc' | 'mindmap' | 'math' | 'literature' | 'codelab';

export const TASK_RESOURCE_LABELS: Record<TaskResourceKind, string> = {
  ebook: '电子书',
  youtube: 'YouTube',
  doc: '知识库文档',
  mindmap: '思维导图',
  math: '数学工坊',
  literature: '论文',
  codelab: 'CodeLab',
};

export type TaskTagColor =
  'accent' | 'teal' | 'amber' | 'coral' | 'violet' | 'green' | 'slate';

export const TASK_TAG_COLORS: readonly {
  id: TaskTagColor;
  label: string;
}[] = [
  { id: 'accent', label: '品牌' },
  { id: 'teal', label: '青绿' },
  { id: 'amber', label: '琥珀' },
  { id: 'coral', label: '珊瑚' },
  { id: 'violet', label: '紫罗兰' },
  { id: 'green', label: '森绿' },
  { id: 'slate', label: '岩灰' },
];

export type TimerMode = 'stopwatch' | 'pomodoro' | 'flowtime';

export type FocusLockMode = 'off' | 'gentle' | 'strict';

export interface FocusSessionInput {
  taskId?: string | null;
  timeLogId?: string | null;
  title: string;
  mode: TimerMode | 'free';
  lockMode: FocusLockMode;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  dateKey: string;
  distractionCount?: number;
  note?: string | null;
}

export interface FocusSessionRecord {
  id: string;
  taskId: string | null;
  timeLogId: string | null;
  title: string;
  mode: string;
  lockMode: FocusLockMode;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  dateKey: string;
  distractionCount: number;
  note: string | null;
}

export interface FocusHeatmapDay {
  dateKey: string;
  durationSeconds: number;
  sessionCount: number;
  distractionCount: number;
}

export interface FocusHeatmapEntry {
  id: string;
  taskId: string | null;
  title: string;
  mode: string;
  lockMode: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  dateKey: string;
  distractionCount: number;
  note: string | null;
}

export interface FocusHeatmapSummary {
  fromDate: string;
  toDate: string;
  totalSeconds: number;
  totalSessions: number;
  activeDays: number;
  totalDistractions: number;
  days: FocusHeatmapDay[];
  entries: FocusHeatmapEntry[];
}

export interface FocusLockStatus {
  active: boolean;
  mode: FocusLockMode;
  distractionCount: number;
  lastDistractionApp: string | null;
  lastDistractionTitle: string | null;
  whitelistCount: number;
}

export interface FocusDistractionEvent {
  appName: string;
  processName: string;
  windowTitle: string;
  distractionCount: number;
  mode: FocusLockMode;
  refocused: boolean;
}

export interface FocusWhitelistItem {
  processName: string;
  displayName: string;
  addedAt: number;
}

export interface ActivityAppItem {
  processName: string;
  appName: string;
  category: string;
  categoryLabel: string;
  durationSeconds: number;
  focusDurationSeconds: number;
  switchCount: number;
  lastTitle: string | null;
}

export interface ActivityWebItem {
  domain: string;
  siteTitle: string | null;
  browser: string;
  durationSeconds: number;
  focusDurationSeconds: number;
  visitCount: number;
}

export interface ActivityHourlyItem {
  hour: number;
  activeSeconds: number;
  focusSeconds: number;
}

export interface ActivityCategoryItem {
  category: string;
  label: string;
  durationSeconds: number;
}

export interface ActivityUsageSummary {
  fromDate: string;
  toDate: string;
  totalActiveSeconds: number;
  totalFocusSeconds: number;
  totalAppCount: number;
  totalSiteCount: number;
  apps: ActivityAppItem[];
  websites: ActivityWebItem[];
  hourly: ActivityHourlyItem[];
  categories: ActivityCategoryItem[];
}

export interface ActivityTrackerSettings {
  trackingEnabled: boolean;
  idleThresholdSeconds: number;
  trackBrowserUrls: boolean;
}

export interface ActivityTrackerStatus {
  settings: ActivityTrackerSettings;
  isRunning: boolean;
  isIdle: boolean;
  currentApp: string | null;
  currentProcess: string | null;
  currentDomain: string | null;
  currentTitle: string | null;
  sampleIntervalSeconds: number;
}

export interface TaskTag {
  id: string;
  title: string;
  color: TaskTagColor | string;
  position: number;
  createdAt: number;
}

export interface TaskTagInput {
  id?: string | null;
  title: string;
  color?: string | null;
  position?: number;
}

export interface TimeLogInput {
  taskId: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  mode: TimerMode | 'manual';
  dateKey: string;
  note?: string | null;
}

export interface TimeLog {
  id: string;
  taskId: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  mode: TimerMode | 'manual';
  dateKey: string;
  note: string | null;
}

export interface WorklogBucket {
  key: string;
  label: string;
  durationSeconds: number;
  sessionCount: number;
  color: string | null;
}

export interface WorklogDailyBucket {
  dateKey: string;
  durationSeconds: number;
  sessionCount: number;
}

export interface WorklogSummary {
  fromDate: string;
  toDate: string;
  totalSeconds: number;
  totalSessions: number;
  estimatedMinutesTotal: number;
  trackedEstimateSeconds: number;
  daily: WorklogDailyBucket[];
  byPlan: WorklogBucket[];
  byTag: WorklogBucket[];
  logs: TimeLog[];
}

export interface TaskOrderUpdate {
  id: string;
  position: number;
  updateSchedule?: boolean;
  scheduledDate?: string | null;
  scheduledStartMinute?: number | null;
}

export interface TaskResource {
  kind: TaskResourceKind;
  resourceId: string;
  title: string;
  rootPath?: string | null;
  relativePath?: string | null;
  progressKey?: string | null;
  bookId?: string | null;
  href?: string | null;
  startSeconds?: number | null;
  targetUnit?: 'chapters' | 'words' | 'seconds' | null;
  targetValue?: number | null;
  baseline?: number | null;
  manualValue?: number | null;
}

export interface LearningPlan {
  id: string;
  title: string;
  description: string | null;
  originKey: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface LearningTask {
  id: string;
  planId: string | null;
  parentId: string | null;
  title: string;
  note: string | null;
  status: TaskStatus;
  priority: number;
  dueDate: string | null;
  position: number;
  optional: boolean;
  resources: TaskResource[];
  prerequisiteIds: string[];
  tagIds?: string[];
  estimateMinutes?: number | null;
  timeSpentSeconds?: number;
  scheduledDate?: string | null;
  scheduledStartMinute?: number | null;
  isUrgent?: boolean;
  isImportant?: boolean;
  recurrenceRule?: string | null;
  externalRefJson?: string | null;
  originKey: string | null;
  revision: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  archivedAt: number | null;
  sourceKey: string | null;
  sourcePresent: boolean;
}

export interface PlanSource {
  sourceKey: string;
  planId: string;
  sourceKind: string;
  title: string;
  lastSyncedAt: number;
  sortOrder: number;
  taskCount: number;
  removedCount: number;
}

export interface TaskInput {
  id?: string | null;
  planId?: string | null;
  parentId?: string | null;
  title: string;
  note?: string | null;
  status: TaskStatus;
  priority: number;
  dueDate?: string | null;
  position: number;
  optional: boolean;
  resources: TaskResource[];
  prerequisiteIds: string[];
  tagIds?: string[];
  estimateMinutes?: number | null;
  scheduledDate?: string | null;
  scheduledStartMinute?: number | null;
  isUrgent?: boolean;
  isImportant?: boolean;
  recurrenceRule?: string | null;
  externalRefJson?: string | null;
  originKey?: string | null;
  expectedRevision?: number | null;
  completedAt?: number | null;
  archivedAt?: number | null;
}

export interface PlanInput {
  id?: string | null;
  title: string;
  description?: string | null;
  originKey?: string | null;
}

export interface TaskSnapshot {
  plans: LearningPlan[];
  tasks: LearningTask[];
  sources: PlanSource[];
  tags?: TaskTag[];
}

export type HabitOccurrenceStatus = 'done' | 'skipped';

export interface HabitCategory {
  id: string;
  name: string;
  position: number;
  isBuiltin: boolean;
}

export interface HabitInput {
  id?: string | null;
  title: string;
  note?: string | null;
  categoryId?: string | null;
  intervalDays: number;
  startDate: string;
  active?: boolean;
}

export interface Habit {
  id: string;
  title: string;
  note: string | null;
  categoryId: string | null;
  intervalDays: number;
  startDate: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface HabitOccurrenceInput {
  habitId: string;
  dueDate: string;
  status: HabitOccurrenceStatus | null;
}

export interface HabitOccurrence {
  habitId: string;
  dueDate: string;
  status: HabitOccurrenceStatus;
  completedAt: number | null;
  updatedAt: number;
}

export interface HabitSnapshot {
  categories: HabitCategory[];
  habits: Habit[];
  occurrences: HabitOccurrence[];
}

export interface HabitCategoryInput {
  id?: string | null;
  name: string;
}

export interface ImportPlan {
  plan: PlanInput;
  tasks: TaskInput[];
}

export interface ImportResult {
  planId: string;
  added: number;
  alreadyPresent: number;
  updated: number;
  conflicts: number;
  removed: number;
}

export function editTask(task: LearningTask): TaskInput {
  return {
    id: task.id,
    planId: task.planId,
    parentId: task.parentId,
    title: task.title,
    note: task.note,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate,
    position: task.position,
    optional: task.optional,
    resources: task.resources,
    prerequisiteIds: task.prerequisiteIds,
    tagIds: task.tagIds ?? [],
    estimateMinutes: task.estimateMinutes ?? null,
    scheduledDate: task.scheduledDate ?? null,
    scheduledStartMinute: task.scheduledStartMinute ?? null,
    isUrgent: Boolean(task.isUrgent),
    isImportant: Boolean(task.isImportant),
    recurrenceRule: task.recurrenceRule ?? null,
    externalRefJson: task.externalRefJson ?? null,
    originKey: task.originKey,
    expectedRevision: task.revision,
    completedAt: task.completedAt,
    archivedAt: task.archivedAt,
  };
}
