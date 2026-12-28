import { useAgentPage } from '../agent/active-page';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FormEvent } from 'react';
import type { LibrarySnapshot } from '../library/library';
import {
  epubBookIdentity,
  epubProgressKey,
  findLibraryEpubForTask,
  loadEpubBookMetadata,
  sameEpubProgressFile,
} from '../ebook/ebook-storage';
import { playerApi } from '../player/player-api';
import type { WatchState } from '../player/types';
import { parseYouTubeTarget } from '../player/video-links';
import { dateStamp, downloadTextFile } from '../player/download';
import {
  computeSessionElapsedSeconds,
  useTaskTimerStore,
} from '../stores/use-task-timer-store';
import { useSidebarCollapseShortcut } from '../components/WorkspaceSidebarRail';
import { formatCalendarDay, localToday, parseDateKey } from './calendar-model';
import { useConfirmDialog } from './ConfirmDialog';
import { TASK_TIMER_ACTION_EVENT } from './GlobalTimerBar';
import type { TaskTimerActionDetail } from './GlobalTimerBar';
import HabitWorkspace from './HabitWorkspace';
import { ebookImportCandidates, videoImportCandidate } from './legacy-import';
import type { ImportCandidate } from './legacy-import';
import {
  RESOURCE_PROGRESS_EVENT,
  TASKS_CHANGED_EVENT,
  taskApi,
} from './task-api';
import TaskArchiveView from './TaskArchiveView';
import TaskCalendar from './TaskCalendar';
import TaskFocusOverlay from './TaskFocusOverlay';
import TaskMatrixView from './TaskMatrixView';
import TaskPlannerView from './TaskPlannerView';
import {
  blankTask,
  buildTaskTreeEntries,
  compareTasksBy,
  errorText,
  extractSortedVideoIds,
  generateMindmapMarkdown,
  groupArchivedTasks,
  readCollapsedTaskState,
  readTaskSidebarCollapsed,
  readTaskView,
  readWorkspaceMode,
  resourceDraft,
  resourceProgress,
  todayTaskGroup,
  writeCollapsedTaskState,
  writeTaskSidebarCollapsed,
  writeTaskView,
  writeWorkspaceMode,
} from './task-list-model';
import type {
  StatusUndo,
  TaskQuickFilter,
  TaskResourceDraft,
  TaskSortBy,
  TaskSourceGroup,
  TaskTreeEntry,
  TaskViewMode,
} from './task-list-model';
import type { ParsedShortSyntax } from './task-short-syntax';
import { editTask, TASK_RESOURCE_LABELS } from './types';
import type {
  LearningPlan,
  LearningTask,
  TaskInput,
  TaskResource,
  TaskSnapshot,
  TaskStatus,
  TaskTag,
} from './types';
import { useTaskShortcuts } from './useTaskShortcuts';
import {
  useCompactTaskWorkspace,
  useTaskSidebarLayout,
} from './useTaskSidebarLayout';
import {
  TASK_STATUS_NAMES as statusName,
  WorkspaceMenu,
} from './WorkspaceControls';
import TaskCard from './components/TaskCard';
import { IconMore, IconPlus, IconSubtask } from './components/TaskIcons';
import TaskDetailDrawer from './components/TaskDetailDrawer';
import TaskEditorModal from './components/TaskEditorModal';
import TaskHeader from './components/TaskHeader';
import TaskImportModal from './components/TaskImportModal';
import TaskInlineQuickAdd from './components/TaskInlineQuickAdd';
import type { QuickAddContext } from './components/TaskInlineQuickAdd';
import TaskShortcutsModal from './components/TaskShortcutsModal';
import TaskSidebar from './components/TaskSidebar';
import TaskBoardView from './views/TaskBoardView';
import type { BoardDragHandlers, TaskBoardColumn } from './views/TaskBoardView';
import TaskListView from './views/TaskListView';
import TaskTimelineView from './views/TaskTimelineView';
import type { TimelineScheduleCommit } from './views/TaskTimelineView';
import {
  computeParentExpansionPatch,
  computeSyncedSubtaskDates,
  formatIntradayRange,
  resolveTimelineSlot,
  wouldCreateDependencyCycle,
} from './timeline-sync';

import './task-workspace.css';
import './styles/task-base.css';
import './styles/task-card.css';
import './styles/task-views.css';
import './styles/task-calendar.css';
import './styles/task-timeline.css';
import './styles/task-overlays.css';

export interface TaskCreateRequest {
  id: number;
  resource: TaskResource;
  title?: string;
}

interface Props {
  library: LibrarySnapshot | null;
  active?: boolean;
  pendingHabitCount?: number;
  createRequest: TaskCreateRequest | null;
  openTaskId: string | null;
  onOpenTaskHandled(): void;
  onCreateRequestHandled(id: number): void;
  onOpenResource(resource: TaskResource): Promise<boolean>;
}

const EMPTY_SNAPSHOT: TaskSnapshot = {
  plans: [],
  tasks: [],
  sources: [],
  tags: [],
};

export default function TaskWorkspace({
  library,
  active = true,
  pendingHabitCount = 0,
  createRequest,
  openTaskId,
  onOpenTaskHandled,
  onCreateRequestHandled,
  onOpenResource,
}: Props) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const quickAddInputRef = useRef<HTMLInputElement>(null);
  const snapshotRequest = useRef(0);
  const busyTaskIdsRef = useRef(new Set<string>());
  const previousActiveStatusRef = useRef(new Map<string, TaskStatus>());

  const compactSidebar = useCompactTaskWorkspace(workspaceRef);
  const { askConfirm, confirmDialog } = useConfirmDialog();

  const [snapshot, setSnapshot] = useState<TaskSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [databaseConnected, setDatabaseConnected] = useState<boolean | null>(
    null,
  );
  const [playerConnected, setPlayerConnected] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [statusUndo, setStatusUndo] = useState<StatusUndo | null>(null);
  const [busyTaskIds, setBusyTaskIds] = useState<Set<string>>(() => new Set());

  const [planFilter, setPlanFilter] = useState('today');
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [archiveDate, setArchiveDate] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [planView, setPlanView] = useState<TaskViewMode>(readTaskView);
  const [workspaceMode, setWorkspaceMode] = useState<'tasks' | 'habits'>(
    readWorkspaceMode,
  );
  const [habitsMounted, setHabitsMounted] = useState(
    () => readWorkspaceMode() === 'habits',
  );
  const [sortBy, setSortBy] = useState<TaskSortBy>('position');
  const [quickFilter, setQuickFilter] = useState<TaskQuickFilter>('all');
  const [todayKey, setTodayKey] = useState(localToday);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    readTaskSidebarCollapsed,
  );
  const [collapsedSourceGroups, setCollapsedSourceGroups] = useState(
    () => readCollapsedTaskState().sources,
  );
  const [collapsedTasks, setCollapsedTasks] = useState(
    () => readCollapsedTaskState().tasks,
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [kbdSelectedId, setKbdSelectedId] = useState<string | null>(null);
  const [editingEstimateId, setEditingEstimateId] = useState<string | null>(
    null,
  );
  const [inlineSubtaskParentId, setInlineSubtaskParentId] = useState<
    string | null
  >(null);
  const [inlineSubtaskTitle, setInlineSubtaskTitle] = useState('');
  const subtaskDrafts = useRef(new Map<string, string>());
  const subtaskInput = useRef<HTMLInputElement>(null);
  const savingSubtask = useRef(false);
  const composingSubtask = useRef(false);
  const [subtaskPending, setSubtaskPending] = useState(false);
  const [subtaskError, setSubtaskError] = useState('');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddContext, setQuickAddContext] =
    useState<QuickAddContext | null>(null);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [savingTag, setSavingTag] = useState(false);

  const [draft, setDraft] = useState<TaskInput | null>(null);
  const [resourceDrafts, setResourceDrafts] = useState<TaskResourceDraft[]>([]);
  const [draftError, setDraftError] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);

  const [candidates, setCandidates] = useState<ImportCandidate[] | null>(null);
  const [selectedCandidateKeys, setSelectedCandidateKeys] = useState<string[]>(
    [],
  );
  const [mergeTargetPlanId, setMergeTargetPlanId] = useState('new');
  const [newPlanTitle, setNewPlanTitle] = useState('');
  const [importBusy, setImportBusy] = useState('');

  const [watch, setWatch] = useState<
    Record<string, WatchState | null | 'error'>
  >({});
  const [progressRevision, setProgressRevision] = useState(0);
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());

  const activeTimer = useTaskTimerStore((s) => s.active);
  const focusOverlayOpen = useTaskTimerStore((s) => s.focusOverlayOpen);
  const focusLockActive = useTaskTimerStore((s) => s.lockActive);
  const setFocusOverlayOpen = useTaskTimerStore((s) => s.setFocusOverlayOpen);
  const toggleTimerTask = useTaskTimerStore((s) => s.toggleTask);
  const startTimerTask = useTaskTimerStore((s) => s.startTask);
  const pauseTimer = useTaskTimerStore((s) => s.pause);
  const resumeTimer = useTaskTimerStore((s) => s.resume);

  const view: TaskViewMode =
    planFilter === 'today' &&
    planView !== 'timeline' &&
    planView !== 'planner' &&
    planView !== 'matrix' &&
    planView !== 'calendar' &&
    planView !== 'board'
      ? 'list'
      : planView;

  /* --- Data & Lifecycle --- */
  const reload = useCallback(async () => {
    const request = ++snapshotRequest.current;
    try {
      const next = await taskApi.snapshot();
      if (request !== snapshotRequest.current) return;
      setSnapshot(next);
      setDatabaseConnected(true);
      setError('');
    } catch (reason) {
      if (request !== snapshotRequest.current) return;
      setDatabaseConnected(false);
      setError(errorText(reason));
    } finally {
      if (request === snapshotRequest.current) setLoading(false);
    }
  }, []);

  const refreshConnections = useCallback(async () => {
    await reload();
    try {
      await playerApi.overview();
      setPlayerConnected(true);
    } catch {
      setPlayerConnected(false);
    }
  }, [reload]);

  useEffect(() => {
    void refreshConnections();
    const onTasks = () => void reload();
    const onProg = () => setProgressRevision((v) => v + 1);
    window.addEventListener(TASKS_CHANGED_EVENT, onTasks);
    window.addEventListener(RESOURCE_PROGRESS_EVENT, onProg);
    window.addEventListener('focus', onProg);
    return () => {
      window.removeEventListener(TASKS_CHANGED_EVENT, onTasks);
      window.removeEventListener(RESOURCE_PROGRESS_EVENT, onProg);
      window.removeEventListener('focus', onProg);
    };
  }, [refreshConnections, reload]);

  useEffect(() => {
    if (workspaceMode === 'habits') setHabitsMounted(true);
    writeWorkspaceMode(workspaceMode);
  }, [workspaceMode]);

  useEffect(() => {
    writeCollapsedTaskState(collapsedSourceGroups, collapsedTasks);
  }, [collapsedSourceGroups, collapsedTasks]);

  useEffect(() => {
    if (!statusUndo) return;
    const t = window.setTimeout(() => setStatusUndo(null), 8000);
    return () => window.clearTimeout(t);
  }, [statusUndo]);

  useEffect(() => {
    if (!activeTimer?.running) return;
    const id = window.setInterval(() => setTimerNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTimer?.running]);

  useEffect(() => {
    const syncDate = () => setTodayKey(localToday());
    const id = window.setInterval(syncDate, 30_000);
    window.addEventListener('focus', syncDate);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', syncDate);
    };
  }, []);

  useEffect(() => {
    const onTimerAction = (event: Event) => {
      const detail = (event as CustomEvent<TaskTimerActionDetail>).detail;
      if (!detail) return;
      setWorkspaceMode('tasks');
      if (detail.action === 'open-focus') setFocusOverlayOpen(true);
      else if (detail.action === 'open-task') {
        setPlanFilter('all');
        setSelectedTagId(null);
        setSelectedId(detail.taskId);
      }
    };
    window.addEventListener(TASK_TIMER_ACTION_EVENT, onTimerAction);
    return () =>
      window.removeEventListener(TASK_TIMER_ACTION_EVENT, onTimerAction);
  }, [setFocusOverlayOpen]);

  const videoIdsKey = useMemo(
    () => extractSortedVideoIds(snapshot.tasks),
    [snapshot.tasks],
  );
  useEffect(() => {
    let alive = true;
    const ids = videoIdsKey ? videoIdsKey.split(',') : [];
    if (!ids.length) {
      setWatch({});
      return;
    }
    void (async () => {
      const next: Record<string, WatchState | null | 'error'> = {};
      for (let i = 0; i < ids.length; i += 20) {
        const batch = ids.slice(i, i + 20);
        const res = await Promise.all(
          batch.map((id) =>
            playerApi.watchState(id).catch(() => 'error' as const),
          ),
        );
        batch.forEach((id, idx) => {
          next[id] = res[idx];
        });
      }
      if (alive) setWatch(next);
    })();
    return () => {
      alive = false;
    };
  }, [videoIdsKey, progressRevision]);

  const openDraft = useCallback((input: TaskInput) => {
    setDraft(input);
    setResourceDrafts(input.resources.map((r) => resourceDraft(r)));
    setDraftError('');
  }, []);

  useEffect(() => {
    if (!createRequest) return;
    setWorkspaceMode('tasks');
    const input = blankTask(null, createRequest.resource);
    if (createRequest.title) input.title = createRequest.title;
    openDraft(input);
    onCreateRequestHandled(createRequest.id);
  }, [createRequest, onCreateRequestHandled, openDraft]);

  useEffect(() => {
    if (!openTaskId) return;
    setWorkspaceMode('tasks');
    setQuickFilter('all');
    setPlanFilter('all');
    setSelectedTagId(null);
    setQuery('');
    setSelectedId(openTaskId);
    onOpenTaskHandled();
  }, [openTaskId, onOpenTaskHandled]);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((cur) => {
      const next = !cur;
      writeTaskSidebarCollapsed(next);
      return next;
    });
  }, []);
  const sidebar = useTaskSidebarLayout(
    compactSidebar,
    sidebarCollapsed,
    toggleSidebarCollapsed,
  );
  useSidebarCollapseShortcut(
    sidebar.toggle,
    active && workspaceMode === 'tasks',
    'tasks',
  );

  useLayoutEffect(() => {
    if (selectedId && active && workspaceMode === 'tasks') {
      detailHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [selectedId, active, workspaceMode]);

  /* --- Derived Lists & Indexes --- */
  const byId = useMemo(
    () => new Map(snapshot.tasks.map((t) => [t.id, t])),
    [snapshot.tasks],
  );
  const plansById = useMemo(
    () => new Map(snapshot.plans.map((p) => [p.id, p])),
    [snapshot.plans],
  );
  const tagsList = useMemo<TaskTag[]>(
    () => snapshot.tags ?? [],
    [snapshot.tags],
  );
  const tagsById = useMemo(
    () => new Map(tagsList.map((t) => [t.id, t])),
    [tagsList],
  );

  const isBlocked = useCallback(
    (entry: LearningTask) =>
      entry.prerequisiteIds.some((id) => byId.get(id)?.status !== 'done'),
    [byId],
  );

  const term = query.trim().toLocaleLowerCase();
  const baseFiltered = useMemo(
    () =>
      snapshot.tasks.filter((entry) => {
        if (planFilter === 'archived') return Boolean(entry.archivedAt);
        if (entry.archivedAt) return false;
        if (selectedTagId && !(entry.tagIds ?? []).includes(selectedTagId)) {
          return false;
        }
        return (
          planFilter === 'all' ||
          (planFilter === 'today'
            ? view === 'matrix' ||
              view === 'planner' ||
              view === 'calendar' ||
              view === 'timeline'
              ? true
              : todayTaskGroup(entry, todayKey) != null
            : planFilter === 'unplanned'
              ? !entry.planId
              : entry.planId === planFilter)
        );
      }),
    [planFilter, selectedTagId, snapshot.tasks, todayKey, view],
  );

  const matchingTasks = useMemo(() => {
    if (!term) return baseFiltered;
    return baseFiltered.filter((entry) => {
      const plan = entry.planId ? plansById.get(entry.planId) : undefined;
      return [
        entry.title,
        entry.note,
        plan?.title,
        ...entry.resources.map((r) => r.title),
      ].some((v) => v?.toLocaleLowerCase().includes(term));
    });
  }, [baseFiltered, plansById, term]);

  const cancelledCount = useMemo(
    () => matchingTasks.filter((t) => t.status === 'cancelled').length,
    [matchingTasks],
  );

  const quickMatchingTasks = useMemo(() => {
    if (planFilter === 'archived' || quickFilter === 'all')
      return matchingTasks;
    if (quickFilter === 'high')
      return matchingTasks.filter((t) => t.priority >= 2);
    if (quickFilter === 'unblocked') {
      return matchingTasks.filter(
        (t) => t.status !== 'done' && t.status !== 'cancelled' && !isBlocked(t),
      );
    }
    return matchingTasks.filter((t) => t.status === 'cancelled');
  }, [isBlocked, matchingTasks, planFilter, quickFilter]);

  const filteringTree = Boolean(
    term || (planFilter !== 'archived' && quickFilter !== 'all'),
  );

  const childrenByTaskId = useMemo(() => {
    const map = new Map<string, LearningTask[]>();
    for (const entry of snapshot.tasks) {
      if (entry.archivedAt != null || !entry.parentId) continue;
      if (byId.get(entry.parentId)?.planId !== entry.planId) continue;
      const list = map.get(entry.parentId) ?? [];
      list.push(entry);
      map.set(entry.parentId, list);
    }
    return map;
  }, [byId, snapshot.tasks]);

  const taskGroups = useMemo(() => {
    const groups = new Map<string, TaskSourceGroup>();
    for (const entry of quickMatchingTasks) {
      const key = JSON.stringify([entry.planId, entry.sourceKey]);
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          collapseKey: entry.sourceKey
            ? `source:${entry.sourceKey}`
            : `manual:${entry.planId ?? 'unplanned'}`,
          planId: entry.planId,
          planTitle: entry.planId
            ? (plansById.get(entry.planId)?.title ?? '未知计划')
            : '收集箱',
          sourceKey: entry.sourceKey,
          sourceTitle: entry.sourceKey
            ? (snapshot.sources.find((s) => s.sourceKey === entry.sourceKey)
                ?.title ?? '来源任务')
            : '手动任务',
          sourceKind: null,
          tasks: [],
          entries: [],
        };
        groups.set(key, group);
      }
      group.tasks.push(entry);
    }
    const list = Array.from(groups.values());
    for (const g of list) {
      g.entries = buildTaskTreeEntries(
        g.tasks,
        filteringTree ? new Set() : collapsedTasks,
        new Set(),
        sortBy,
      );
    }
    return list;
  }, [
    collapsedTasks,
    filteringTree,
    plansById,
    quickMatchingTasks,
    snapshot.sources,
    sortBy,
  ]);

  const archiveGroups = useMemo(
    () =>
      planFilter === 'archived' ? groupArchivedTasks(quickMatchingTasks) : [],
    [planFilter, quickMatchingTasks],
  );
  const visibleArchiveGroups = archiveDate
    ? archiveGroups.filter((g) => g.dateKey === archiveDate)
    : archiveGroups;

  const todaySections = useMemo(
    () =>
      planFilter === 'today' && view === 'list'
        ? (
            [
              ['overdue', '逾期'],
              ['due', '今天到期'],
              ['completed', '今日完成'],
            ] as const
          ).map(([key, label]) => {
            const order =
              key === 'overdue' && sortBy === 'position' ? 'dueDate' : sortBy;
            const tasks = quickMatchingTasks
              .filter((t) => todayTaskGroup(t, todayKey) === key)
              .sort((l, r) => compareTasksBy(l, r, order));
            // Undated children supply context without changing dates, counters or estimates.
            const nested = [...tasks];
            const contextIds = new Set<string>();
            if (!filteringTree && !selectedTagId) {
              for (const parent of nested) {
                for (const child of childrenByTaskId.get(parent.id) ?? []) {
                  if (
                    child.dueDate ||
                    child.scheduledDate ||
                    child.status === 'done' ||
                    child.status === 'cancelled' ||
                    contextIds.has(child.id)
                  )
                    continue;
                  contextIds.add(child.id);
                  nested.push(child);
                }
              }
            }
            const entries = buildTaskTreeEntries(
              nested,
              filteringTree ? new Set() : collapsedTasks,
              contextIds,
              order,
            );
            return { key, label, tasks, entries };
          })
        : [],
    [
      planFilter,
      quickMatchingTasks,
      sortBy,
      todayKey,
      view,
      filteringTree,
      selectedTagId,
      childrenByTaskId,
      collapsedTasks,
    ],
  );

  const visibleTaskIds = useMemo(() => {
    if (view !== 'list') return quickMatchingTasks.map((t) => t.id);
    if (planFilter === 'today')
      return todaySections.flatMap((s) => s.entries.map((e) => e.task.id));
    return taskGroups.flatMap((g) =>
      filteringTree || !collapsedSourceGroups.has(g.collapseKey)
        ? g.entries.map((e) => e.task.id)
        : [],
    );
  }, [
    view,
    planFilter,
    quickMatchingTasks,
    todaySections,
    taskGroups,
    filteringTree,
    collapsedSourceGroups,
  ]);

  /* --- Mutations --- */
  const updateSavedTask = (saved: LearningTask) => {
    setSnapshot((cur) => ({
      ...cur,
      tasks: cur.tasks.some((t) => t.id === saved.id)
        ? cur.tasks.map((t) =>
            t.id === saved.id && t.revision <= saved.revision ? saved : t,
          )
        : [...cur.tasks, saved],
    }));
  };

  const lockTask = (id: string) => {
    if (busyTaskIdsRef.current.has(id)) return false;
    busyTaskIdsRef.current.add(id);
    setBusyTaskIds(new Set(busyTaskIdsRef.current));
    return true;
  };
  const unlockTask = (id: string) => {
    busyTaskIdsRef.current.delete(id);
    setBusyTaskIds(new Set(busyTaskIdsRef.current));
  };

  const changeStatus = async (
    entry: LearningTask,
    status: TaskStatus,
    undo?: StatusUndo,
  ) => {
    const cur = byId.get(entry.id) ?? entry;
    if (cur.status === status || !lockTask(entry.id)) return;
    setError('');
    setStatusUndo(null);
    const prevStatus = cur.status;
    if (status === 'done')
      previousActiveStatusRef.current.set(entry.id, prevStatus);
    else previousActiveStatusRef.current.delete(entry.id);
    try {
      const saved = await taskApi.saveTask({
        ...editTask(cur),
        status,
        completedAt:
          status === 'done' ? (undo?.previousCompletedAt ?? null) : null,
      });
      updateSavedTask(saved);
      if (!undo) {
        setStatusUndo({
          taskId: cur.id,
          previousStatus: prevStatus,
          previousCompletedAt: cur.completedAt,
          nextStatus: status,
          title: cur.title,
        });
      }
      setNotice(
        status === 'done'
          ? `已完成「${cur.title}」`
          : `已更新「${cur.title}」为${statusName[status]}`,
      );
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const toggleCompletion = (entry: LearningTask) => {
    const cur = byId.get(entry.id) ?? entry;
    if (cur.status === 'done') {
      void changeStatus(
        cur,
        previousActiveStatusRef.current.get(cur.id) ?? 'todo',
      );
    } else {
      void changeStatus(cur, cur.status === 'cancelled' ? 'todo' : 'done');
    }
  };

  const moveDate = async (entry: LearningTask, date: string | null) => {
    const cur = byId.get(entry.id) ?? entry;
    if (date != null && !parseDateKey(date)) return;
    if (!lockTask(entry.id)) return;
    try {
      const saved = await taskApi.saveTask({
        ...editTask(cur),
        dueDate: date,
        scheduledDate: date ?? cur.scheduledDate ?? null,
      });
      updateSavedTask(saved);
      setNotice(
        date ? `日期已更新为 ${formatCalendarDay(date, true)}` : '已清除日期',
      );
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const scheduleTimebox = async (
    entry: LearningTask,
    scheduledDate: string | null,
    scheduledStartMinute: number | null = null,
    estimateMinutes?: number | null,
    clearDueDate = false,
  ) => {
    const cur = byId.get(entry.id) ?? entry;
    if (!lockTask(entry.id)) return;
    try {
      const saved = await taskApi.saveTask({
        ...editTask(cur),
        scheduledDate,
        scheduledStartMinute,
        dueDate: clearDueDate ? null : cur.dueDate,
        estimateMinutes:
          estimateMinutes !== undefined
            ? estimateMinutes
            : (cur.estimateMinutes ?? null),
      });
      updateSavedTask(saved);
      setNotice(
        scheduledDate
          ? `已排期至 ${scheduledDate === todayKey ? '今天' : formatCalendarDay(scheduledDate, false)}`
          : '已移回未排期',
      );
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const patchTask = async (entry: LearningTask, patch: Partial<TaskInput>) => {
    const cur = byId.get(entry.id) ?? entry;
    if (!lockTask(entry.id)) return;
    try {
      const saved = await taskApi.saveTask({ ...editTask(cur), ...patch });
      updateSavedTask(saved);
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const completeAndArchiveTask = async (entry: LearningTask) => {
    const cur = byId.get(entry.id) ?? entry;
    if (!lockTask(entry.id)) return;
    try {
      if (cur.status !== 'done') {
        await taskApi.saveTask({ ...editTask(cur), status: 'done' });
      }
      await taskApi.archiveTask(cur.id);
      await reload();
      setNotice(`已完成并归档「${cur.title}」`);
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const restoreArchivedTask = async (entry: LearningTask) => {
    const cur = byId.get(entry.id) ?? entry;
    if (!lockTask(entry.id)) return;
    try {
      await taskApi.unarchiveTask(cur.id);
      await reload();
      setNotice(`已恢复「${cur.title}」到时间线`);
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const updateTaskSchedule = async (
    entry: LearningTask,
    commit: TimelineScheduleCommit,
  ) => {
    const cur = byId.get(entry.id) ?? entry;
    if (!lockTask(entry.id)) return;
    try {
      const saved = await taskApi.saveTask({
        ...editTask(cur),
        scheduledDate: commit.scheduledDate,
        dueDate: commit.dueDate,
        scheduledStartMinute: commit.scheduledStartMinute,
        estimateMinutes: commit.estimateMinutes,
      });
      updateSavedTask(saved);

      let syncNote = '';
      // 1) Walk up ancestor chain: expand any ancestor whose date range doesn't enclose this task
      let ancestorId = cur.parentId;
      let expandedCount = 0;
      const seenAncestors = new Set<string>([cur.id]);
      while (ancestorId && !seenAncestors.has(ancestorId)) {
        seenAncestors.add(ancestorId);
        const parent = byId.get(ancestorId);
        if (!parent || parent.archivedAt) break;
        const expand = computeParentExpansionPatch(
          parent,
          commit.scheduledDate,
          commit.dueDate,
        );
        if (expand) {
          const savedParent = await taskApi.saveTask({
            ...editTask(parent),
            scheduledDate: expand.scheduledDate,
            dueDate: expand.dueDate,
          });
          updateSavedTask(savedParent);
          expandedCount += 1;
        }
        ancestorId = parent.parentId;
      }
      if (expandedCount > 0) {
        syncNote = ` · 已同步扩展上级跨度`;
      }

      // 2) Walk down all descendants: shift/clamp nested subtasks so the whole subtree stays synced
      const allDescendants: LearningTask[] = [];
      const queue =
        commit.mode === 'move' && commit.deltaDays === 0
          ? []
          : [...(childrenByTaskId.get(cur.id) ?? [])];
      const seenDesc = new Set<string>([cur.id]);
      while (queue.length > 0) {
        const nextChild = queue.shift()!;
        if (seenDesc.has(nextChild.id)) continue;
        seenDesc.add(nextChild.id);
        allDescendants.push(nextChild);
        const nested = childrenByTaskId.get(nextChild.id);
        if (nested?.length) queue.push(...nested);
      }
      if (allDescendants.length > 0) {
        const subPatches = computeSyncedSubtaskDates(
          allDescendants,
          commit.scheduledDate,
          commit.dueDate,
          commit.deltaDays,
          commit.mode,
        );
        for (const patch of subPatches) {
          const child = byId.get(patch.id);
          if (!child) continue;
          const savedChild = await taskApi.saveTask({
            ...editTask(child),
            scheduledDate: patch.scheduledDate,
            dueDate: patch.dueDate,
          });
          updateSavedTask(savedChild);
        }
        if (subPatches.length > 0) {
          syncNote += ` · 已同步 ${subPatches.length} 个下级子任务`;
        }
      }

      const timeStr = formatIntradayRange(
        commit.scheduledStartMinute,
        commit.estimateMinutes,
      );
      setNotice(
        `已同步：${formatCalendarDay(commit.scheduledDate, false)}→${formatCalendarDay(commit.dueDate, false)}${timeStr ? ` ${timeStr}` : ''}${syncNote}`,
      );
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(entry.id);
    }
  };

  const linkTasks = async (fromTaskId: string, toTaskId: string) => {
    const source = byId.get(fromTaskId);
    const target = byId.get(toTaskId);
    if (!source || !target) return;
    if (fromTaskId === toTaskId) return;
    if (target.prerequisiteIds.includes(fromTaskId)) {
      setNotice(`「${source.title}」已连接到「${target.title}」`);
      return;
    }
    if (wouldCreateDependencyCycle(fromTaskId, toTaskId, byId)) {
      setError('无法建立循环连线：这两个任务之间已存在反向依赖。');
      return;
    }
    if (!lockTask(target.id)) return;
    try {
      const saved = await taskApi.saveTask({
        ...editTask(target),
        prerequisiteIds: [...target.prerequisiteIds, fromTaskId],
      });
      updateSavedTask(saved);
      setNotice(`已连线：${source.title} → ${target.title}`);
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(target.id);
    }
  };

  const unlinkTasks = async (fromTaskId: string, toTaskId: string) => {
    const target = byId.get(toTaskId);
    if (!target || !target.prerequisiteIds.includes(fromTaskId)) return;
    if (!lockTask(target.id)) return;
    try {
      const saved = await taskApi.saveTask({
        ...editTask(target),
        prerequisiteIds: target.prerequisiteIds.filter(
          (id) => id !== fromTaskId,
        ),
      });
      updateSavedTask(saved);
      setNotice('已断开任务连线');
    } catch (reason) {
      await reload();
      setError(errorText(reason));
    } finally {
      unlockTask(target.id);
    }
  };

  const createInlineSubtask = async (parent: LearningTask, title: string) => {
    try {
      const existingSubs = (childrenByTaskId.get(parent.id) ?? []).filter(
        (s) => !s.archivedAt,
      );
      const parentSlot = resolveTimelineSlot(parent);
      const subStartMinute = parentSlot
        ? Math.min(
            1380,
            parentSlot.startMinute +
              Math.max(60, parentSlot.durationMinutes) +
              30 +
              existingSubs.length * 60,
          )
        : null;
      await taskApi.saveTask({
        ...blankTask(parent.planId),
        parentId: parent.id,
        title,
        scheduledDate: parentSlot?.startDate ?? null,
        dueDate: parentSlot?.startDate ?? null,
        scheduledStartMinute: subStartMinute,
        estimateMinutes: 45,
      });
      await reload();
      setNotice(`已添加并连线子任务「${title}」`);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const openQuickAdd = (context: QuickAddContext | null = null) => {
    setQuickAddContext(context);
    setQuickAddOpen(true);
    requestAnimationFrame(() => quickAddInputRef.current?.focus());
  };

  const handleQuickAddSubmit = async (
    parsed: ParsedShortSyntax,
    opts: { startNow: boolean; context: QuickAddContext | null },
  ): Promise<boolean> => {
    if (!parsed.title.trim()) return false;
    setError('');
    try {
      const resolvedTagIds = [...parsed.matchedTagIds];
      const byLower = new Map(tagsList.map((t) => [t.title.toLowerCase(), t]));
      for (const name of parsed.tagNames) {
        if (!byLower.has(name.toLowerCase())) {
          const created = await taskApi.saveTag({
            title: name,
            color: 'accent',
          });
          resolvedTagIds.push(created.id);
          byLower.set(name.toLowerCase(), created);
        }
      }
      if (selectedTagId && !resolvedTagIds.includes(selectedTagId)) {
        resolvedTagIds.push(selectedTagId);
      }
      const ctx = opts.context;
      const planId =
        parsed.matchedPlanId ??
        ctx?.planId ??
        (snapshot.plans.some((p) => p.id === planFilter) ? planFilter : null);
      const saved = await taskApi.saveTask({
        ...blankTask(planId),
        status: ctx?.status ?? 'todo',
        title: parsed.title,
        dueDate:
          parsed.dueDate ??
          ctx?.dueDate ??
          (planFilter === 'today' || opts.startNow ? todayKey : null),
        scheduledDate:
          parsed.scheduledDate ??
          ctx?.scheduledDate ??
          (opts.startNow ? todayKey : null),
        scheduledStartMinute:
          parsed.scheduledStartMinute ?? ctx?.scheduledStartMinute ?? null,
        estimateMinutes: parsed.estimateMinutes,
        priority: parsed.priority ?? 0,
        isUrgent: Boolean(ctx?.isUrgent),
        isImportant: Boolean(ctx?.isImportant),
        tagIds: Array.from(new Set(resolvedTagIds)),
      });
      await reload();
      setKbdSelectedId(saved.id);
      if (opts.startNow) {
        await startTimerTask({
          taskId: saved.id,
          taskTitle: saved.title,
          planTitle: saved.planId
            ? (plansById.get(saved.planId)?.title ?? null)
            : null,
          estimateMinutes: saved.estimateMinutes ?? null,
          baseSpentSeconds: saved.timeSpentSeconds ?? 0,
        });
      }
      setNotice(`已创建「${saved.title}」`);
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    }
  };

  const startSubtask = (parent: LearningTask) => {
    if (
      savingSubtask.current ||
      busyTaskIdsRef.current.has(parent.id) ||
      parent.archivedAt
    )
      return;
    if (inlineSubtaskParentId === parent.id) {
      subtaskInput.current?.focus();
      return;
    }
    if (inlineSubtaskParentId && inlineSubtaskTitle.trim()) {
      subtaskDrafts.current.set(inlineSubtaskParentId, inlineSubtaskTitle);
    }
    composingSubtask.current = false;
    setKbdSelectedId(parent.id);
    setSubtaskError('');
    setInlineSubtaskTitle(subtaskDrafts.current.get(parent.id) ?? '');
    subtaskDrafts.current.delete(parent.id);
    setInlineSubtaskParentId(parent.id);
  };

  const closeSubtask = (id: string) => {
    const restoreFocus =
      document.activeElement === document.body ||
      !!subtaskInput.current?.form?.contains(document.activeElement);
    composingSubtask.current = false;
    setInlineSubtaskParentId(null);
    setInlineSubtaskTitle('');
    setSubtaskError('');
    subtaskDrafts.current.delete(id);
    if (!restoreFocus) return;
    requestAnimationFrame(() => {
      const root = workspaceRef.current;
      if (!root || document.activeElement !== document.body) return;
      root
        .querySelector<HTMLButtonElement>(
          '[data-add-subtask="' + CSS.escape(id) + '"]',
        )
        ?.focus({ preventScroll: true });
    });
  };

  const handleInlineSubtaskSubmit = async (parent: LearningTask) => {
    const title = inlineSubtaskTitle.trim();
    if (
      !title ||
      composingSubtask.current ||
      savingSubtask.current ||
      !lockTask(parent.id)
    )
      return;
    savingSubtask.current = true;
    setSubtaskPending(true);
    setSubtaskError('');
    try {
      const saved = await taskApi.saveTask({
        ...blankTask(parent.planId),
        parentId: parent.id,
        title,
      });
      updateSavedTask(saved);
      setCollapsedTasks((cur) => {
        if (!cur.has(parent.id)) return cur;
        const next = new Set(cur);
        next.delete(parent.id);
        return next;
      });
      if (filteringTree || selectedTagId || parent.sourceKey) {
        setNotice(
          '已为「' + parent.title + '」添加子任务「' + saved.title + '」',
        );
      }
      closeSubtask(parent.id);
    } catch (reason) {
      setSubtaskError(errorText(reason));
      requestAnimationFrame(() => subtaskInput.current?.focus());
    } finally {
      savingSubtask.current = false;
      setSubtaskPending(false);
      unlockTask(parent.id);
    }
  };

  const saveDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || savingDraft) return;
    setDraftError('');
    const resources: TaskResource[] = [];
    for (const item of resourceDrafts) {
      if (item.kind === 'ebook') {
        const book = library?.books.find(
          (b) => b.relativePath === item.bookPath,
        );
        if (book && library?.rootPath) {
          const bookId = epubBookIdentity(book.relativePath);
          const progressKey = epubProgressKey(book);
          const metadata = loadEpubBookMetadata(progressKey);
          resources.push({
            kind: 'ebook',
            resourceId: item.original?.resourceId || `ebook:${bookId}`,
            title: book.title,
            rootPath: library.rootPath,
            relativePath: book.relativePath,
            progressKey,
            bookId,
            href: item.chapterHref.trim() || null,
            targetUnit:
              item.targetUnit === 'chapters' || item.targetUnit === 'words'
                ? item.targetUnit
                : null,
            targetValue: item.targetValue.trim()
              ? Number(item.targetValue)
              : null,
            baseline:
              item.targetUnit === 'chapters'
                ? (metadata?.currentChapterIndex ?? 0)
                : (metadata?.progress ?? 0),
          });
        } else {
          setDraftError('请选择当前书库中的书籍，或移除无效关联。');
          return;
        }
      } else if (item.kind === 'youtube') {
        const parsed = parseYouTubeTarget(item.videoInput);
        if (!parsed || parsed.kind !== 'video') {
          setDraftError('请输入有效的 YouTube 视频链接或 ID。');
          return;
        }
        resources.push({
          kind: 'youtube',
          resourceId: parsed.videoId,
          title: item.original?.title || draft.title.trim(),
          startSeconds: Math.max(0, Math.floor(Number(item.startSeconds) || 0)),
          targetUnit: item.targetUnit === 'seconds' ? 'seconds' : null,
          targetValue: item.targetValue.trim()
            ? Number(item.targetValue)
            : null,
        });
      } else {
        const refPath = item.refPath.trim();
        if (!refPath) {
          setDraftError(
            `请填写${TASK_RESOURCE_LABELS[item.kind]}的路径或 ID。`,
          );
          return;
        }
        resources.push({
          kind: item.kind,
          resourceId: `${item.kind}:${refPath}`,
          title: item.refTitle.trim() || refPath,
          relativePath: refPath,
        });
      }
    }
    setSavingDraft(true);
    try {
      const saved = await taskApi.saveTask({
        ...draft,
        title: draft.title.trim(),
        resources,
      });
      updateSavedTask(saved);
      setDraft(null);
      setResourceDrafts([]);
      setNotice('任务已保存');
    } catch (reason) {
      setDraftError(errorText(reason));
    } finally {
      setSavingDraft(false);
    }
  };

  const openResource = async (entry: LearningTask, resource: TaskResource) => {
    try {
      let target = resource;
      if (resource.kind === 'ebook') {
        if (!library?.rootPath) throw new Error('先打开电子书库再打开此书籍。');
        const book = findLibraryEpubForTask(library.books, resource);
        if (!book) throw new Error('未找到该书籍，请编辑重新关联。');
        const nextKey = epubProgressKey(book);
        if (
          resource.rootPath !== library.rootPath ||
          (resource.progressKey &&
            !sameEpubProgressFile(resource.progressKey, nextKey))
        ) {
          const ok = await askConfirm({
            title: '重新关联书籍',
            message: '书籍位置或版本已更新，继续打开并绑定到当前书库？',
            confirmLabel: '继续打开',
          });
          if (!ok) return;
          target = {
            ...resource,
            rootPath: library.rootPath,
            relativePath: book.relativePath,
            progressKey: nextKey,
            bookId: epubBookIdentity(book.relativePath),
          };
          await taskApi.saveTask({
            ...editTask(entry),
            resources: entry.resources.map((r) =>
              r === resource ? target : r,
            ),
          });
          await reload();
        }
      }
      await onOpenResource(target);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const ebookLinkNeedsRepair = (resource: TaskResource) => {
    if (resource.kind !== 'ebook') return false;
    const book = library
      ? findLibraryEpubForTask(library.books, resource)
      : undefined;
    return Boolean(
      !book ||
      resource.rootPath !== library?.rootPath ||
      (resource.progressKey &&
        !sameEpubProgressFile(epubProgressKey(book), resource.progressKey)),
    );
  };

  const reviewExistingPlans = async () => {
    setImportBusy('loading');
    const items = ebookImportCandidates(
      library?.rootPath ?? '',
      library?.books ?? [],
    );
    try {
      const overview = await playerApi.overview();
      const details = await Promise.all(
        overview.learningPaths.map((s) =>
          playerApi.learningPathGet(s.pathId).catch(() => null),
        ),
      );
      details.forEach((d) => {
        if (d) items.push(videoImportCandidate(d));
      });
      setPlayerConnected(true);
    } catch {
      setPlayerConnected(false);
    }
    setCandidates(items);
    setSelectedCandidateKeys(items.map((c) => c.key));
    setMergeTargetPlanId('new');
    setNewPlanTitle(
      items.length > 1 ? '综合学习计划' : (items[0]?.label ?? '综合学习计划'),
    );
    setImportBusy('');
  };

  const syncSelectedCandidates = async () => {
    if (!candidates || importBusy) return;
    const picked = candidates.filter((c) =>
      selectedCandidateKeys.includes(c.key),
    );
    if (!picked.length) return;
    setImportBusy('sync');
    let targetPlanId = mergeTargetPlanId === 'new' ? null : mergeTargetPlanId;
    const createNew = mergeTargetPlanId === 'new';
    try {
      for (const c of picked) {
        const res = await taskApi.syncPlan(
          c.draft,
          targetPlanId,
          createNew && !targetPlanId ? newPlanTitle.trim() || c.label : null,
          createNew && !targetPlanId,
          candidates.findIndex((i) => i.key === c.key),
        );
        targetPlanId = res.planId;
      }
      await reload();
      setCandidates(null);
      setNotice(`已同步 ${picked.length} 个来源`);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setImportBusy('');
    }
  };

  const deleteTask = async (entry: LearningTask) => {
    const ok = await askConfirm({
      title: '删除任务',
      message: `删除任务「${entry.title}」？关联的书籍与视频将保留。`,
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await taskApi.deleteTask(entry.id);
      if (selectedId === entry.id) setSelectedId(null);
      setNotice('任务已删除');
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const createPlan = async (title: string) => {
    setSavingPlan(true);
    try {
      setSnapshot(await taskApi.savePlan({ title }));
      setNotice(`已创建计划「${title}」`);
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setSavingPlan(false);
    }
  };

  const renamePlan = async (plan: LearningPlan, title: string) => {
    setSavingPlan(true);
    try {
      setSnapshot(
        await taskApi.savePlan({
          id: plan.id,
          title,
          description: plan.description,
          originKey: plan.originKey,
        }),
      );
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setSavingPlan(false);
    }
  };

  const deletePlan = async (plan: LearningPlan) => {
    const ok = await askConfirm({
      title: '删除计划',
      message: `删除计划「${plan.title}」？其中任务将移至收集箱。`,
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      setSnapshot(await taskApi.deletePlan(plan.id));
      if (planFilter === plan.id) setPlanFilter('all');
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const createTag = async (title: string, color: string) => {
    setSavingTag(true);
    try {
      await taskApi.saveTag({ title, color });
      await reload();
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setSavingTag(false);
    }
  };

  const deleteTag = async (tag: TaskTag) => {
    const ok = await askConfirm({
      title: '删除标签',
      message: `删除标签「#${tag.title}」？关联任务不会删除。`,
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await taskApi.deleteTag(tag.id);
      if (selectedTagId === tag.id) setSelectedTagId(null);
      await reload();
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const toggleTimerForTask = (task: LearningTask) => {
    void toggleTimerTask({
      taskId: task.id,
      taskTitle: task.title,
      planTitle: task.planId
        ? (plansById.get(task.planId)?.title ?? null)
        : null,
      estimateMinutes: task.estimateMinutes ?? null,
      baseSpentSeconds: task.timeSpentSeconds ?? 0,
    });
  };

  const enterFocusForTask = (task: LearningTask) => {
    void startTimerTask({
      taskId: task.id,
      taskTitle: task.title,
      planTitle: task.planId
        ? (plansById.get(task.planId)?.title ?? null)
        : null,
      estimateMinutes: task.estimateMinutes ?? null,
      baseSpentSeconds: task.timeSpentSeconds ?? 0,
      openFocus: true,
    });
  };

  const liveSecondsByTask = (taskId: string) =>
    activeTimer?.taskId === taskId
      ? (activeTimer.baseSpentSeconds ?? 0) +
        computeSessionElapsedSeconds(activeTimer, timerNowMs)
      : (byId.get(taskId)?.timeSpentSeconds ?? 0);

  const selected = selectedId ? (byId.get(selectedId) ?? null) : null;
  useAgentPage(
    'tasks',
    workspaceMode === 'habits'
      ? { label: '习惯' }
      : {
          label:
            '任务 · ' +
            {
              list: '列表',
              timeline: '时间线',
              board: '看板',
              planner: '规划',
              calendar: '日历',
              matrix: '四象限',
            }[view],
          title: selected?.title,
          id: selected?.id,
        },
  );

  useTaskShortcuts({
    enabled:
      active &&
      workspaceMode === 'tasks' &&
      !draft &&
      !candidates &&
      !focusOverlayOpen &&
      !shortcutsHelpOpen,
    onFocusQuickAdd: () => openQuickAdd(null),
    onMoveSelection: (delta) => {
      const ids = visibleTaskIds;
      if (!ids.length) return;
      const idx = kbdSelectedId ? ids.indexOf(kbdSelectedId) : -1;
      const next =
        idx < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, idx + delta));
      setKbdSelectedId(ids[next]);
      workspaceRef.current
        ?.querySelector('[data-task-open="' + CSS.escape(ids[next]) + '"]')
        ?.scrollIntoView({ block: 'nearest' });
    },
    onOpenSelected: () => {
      if (kbdSelectedId && byId.has(kbdSelectedId))
        setSelectedId(kbdSelectedId);
    },
    onToggleDone: () => {
      const target = (kbdSelectedId && byId.get(kbdSelectedId)) || selected;
      if (target) toggleCompletion(target);
    },
    onToggleTimer: () => {
      const target = (kbdSelectedId && byId.get(kbdSelectedId)) || selected;
      if (target && !target.archivedAt) toggleTimerForTask(target);
    },
    onQuickAddSubtask: () => {
      const target = (kbdSelectedId && byId.get(kbdSelectedId)) || selected;
      if (
        target &&
        view === 'list' &&
        planFilter !== 'archived' &&
        !selectedId &&
        visibleTaskIds.includes(target.id)
      )
        startSubtask(target);
    },
    onEditEstimate: () => {
      const target = (kbdSelectedId && byId.get(kbdSelectedId)) || selected;
      if (target && !target.archivedAt) setEditingEstimateId(target.id);
    },
    onEnterFocus: () => {
      const target = (kbdSelectedId && byId.get(kbdSelectedId)) || selected;
      if (target && !target.archivedAt) enterFocusForTask(target);
      else setFocusOverlayOpen(true);
    },
    onGoToday: () => {
      setPlanFilter('today');
      setSelectedTagId(null);
    },
    onGoPlanner: () => {
      setPlanView('planner');
      writeTaskView('planner');
    },
    onGoCalendar: () => {
      setPlanView('calendar');
      writeTaskView('calendar');
    },
    onToggleHelp: () => setShortcutsHelpOpen((o) => !o),
  });

  const renderCard = (
    { task, depth, hasChildren }: TaskTreeEntry,
    drag?: BoardDragHandlers,
  ) => {
    const children = (childrenByTaskId.get(task.id) ?? []).filter(
      (c) => c.status !== 'cancelled',
    );
    const firstRes = task.resources[0];
    const resSummary =
      task.resources.length > 1
        ? `${task.resources.length} 个资源`
        : firstRes
          ? resourceProgress(firstRes, library, watch, true)
          : undefined;
    const taskTags = (task.tagIds ?? [])
      .map((id) => tagsById.get(id))
      .filter((t): t is TaskTag => Boolean(t));
    const timerActive = activeTimer?.taskId === task.id;
    return (
      <div key={task.id}>
        <TaskCard
          task={task}
          today={todayKey}
          planName={task.planId ? plansById.get(task.planId)?.title : null}
          tags={taskTags}
          depth={depth}
          selected={selectedId === task.id}
          kbdSelected={kbdSelectedId === task.id}
          busy={busyTaskIds.has(task.id)}
          blocked={
            task.status !== 'done' &&
            task.status !== 'cancelled' &&
            isBlocked(task)
          }
          hasChildren={hasChildren}
          expanded={filteringTree || !collapsedTasks.has(task.id)}
          childrenTotal={children.length}
          childrenDone={children.filter((c) => c.status === 'done').length}
          resourceSummary={resSummary}
          timerActive={timerActive}
          timerRunning={Boolean(timerActive && activeTimer?.running)}
          liveSeconds={liveSecondsByTask(task.id)}
          editingEstimate={editingEstimateId === task.id}
          isDragging={drag?.isDragging}
          onPointerDown={drag?.onPointerDown}
          onExpand={() =>
            setCollapsedTasks((cur) => {
              const next = new Set(cur);
              if (next.has(task.id)) next.delete(task.id);
              else next.add(task.id);
              return next;
            })
          }
          onOpen={() => setSelectedId(task.id)}
          onShowPrerequisites={() => setSelectedId(task.id)}
          onToggleCompletion={() => toggleCompletion(task)}
          onToggleTimer={() => toggleTimerForTask(task)}
          onEnterFocus={() => enterFocusForTask(task)}
          onMoveToday={() => void moveDate(task, todayKey)}
          addingSubtask={inlineSubtaskParentId === task.id}
          onQuickAddSubtask={() => startSubtask(task)}
          onOpenFirstResource={
            firstRes ? () => void openResource(task, firstRes) : undefined
          }
          onRenameTitle={(nextTitle) =>
            void patchTask(task, { title: nextTitle })
          }
          onUpdateEstimate={(mins) =>
            void patchTask(task, { estimateMinutes: mins })
          }
          onCancelEstimateEdit={() => setEditingEstimateId(null)}
          onDateChange={(date) => void moveDate(task, date)}
          moreMenu={
            <WorkspaceMenu
              trigger={<IconMore size={16} />}
              triggerClassName="is-icon"
              label={`${task.title}的更多操作`}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => openDraft(editTask(task))}
              >
                完整编辑
              </button>
              {task.status === 'done' && !task.archivedAt && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    void taskApi.archiveTask(task.id).then(() => reload())
                  }
                >
                  归档任务
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="workspace-menu-danger"
                onClick={() => void deleteTask(task)}
              >
                删除任务
              </button>
            </WorkspaceMenu>
          }
        />
        {inlineSubtaskParentId === task.id && (
          <form
            className="t-inline-subtask"
            style={
              {
                '--subtask-indent': 22 + Math.min(depth, 4) * 18 + 'px',
              } as React.CSSProperties
            }
            aria-label={'为「' + task.title + '」添加子任务'}
            aria-busy={subtaskPending}
            onSubmit={(event) => {
              event.preventDefault();
              void handleInlineSubtaskSubmit(task);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (
                composingSubtask.current ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                return;
              if (event.key === 'Escape' && !savingSubtask.current) {
                event.preventDefault();
                closeSubtask(task.id);
              }
            }}
          >
            <div className="t-subtask-editor">
              <IconSubtask size={15} />
              <input
                ref={subtaskInput}
                type="text"
                autoFocus
                autoComplete="off"
                readOnly={subtaskPending}
                value={inlineSubtaskTitle}
                maxLength={240}
                aria-label="子任务名称"
                aria-invalid={!!subtaskError}
                onCompositionStart={() => {
                  composingSubtask.current = true;
                }}
                onCompositionEnd={() => {
                  composingSubtask.current = false;
                }}
                onBlur={() => {
                  composingSubtask.current = false;
                }}
                placeholder="输入子任务名称"
                onChange={(event) => {
                  setInlineSubtaskTitle(event.target.value);
                  setSubtaskError('');
                }}
                onKeyDown={(event) => {
                  if (
                    event.key !== 'Enter' ||
                    composingSubtask.current ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229
                  )
                    return;
                  event.preventDefault();
                  void handleInlineSubtaskSubmit(task);
                }}
              />
              <div className="t-subtask-controls">
                <button
                  type="submit"
                  className="t-btn-primary"
                  title="添加子任务 (Enter)"
                  disabled={
                    !inlineSubtaskTitle.trim() ||
                    subtaskPending ||
                    busyTaskIds.has(task.id)
                  }
                >
                  {subtaskPending ? '添加中…' : '添加'}
                </button>
                <button
                  type="button"
                  className="t-btn-ghost"
                  title="取消 (Esc)"
                  disabled={subtaskPending}
                  onClick={() => closeSubtask(task.id)}
                >
                  取消
                </button>
              </div>
            </div>
            {subtaskError && (
              <div className="t-subtask-error" role="alert">
                {subtaskError}
              </div>
            )}
          </form>
        )}
      </div>
    );
  };

  const boardColumns = useMemo<TaskBoardColumn[]>(() => {
    const showCancelled = quickFilter === 'cancelled' || cancelledCount > 0;
    const statuses: TaskStatus[] = showCancelled
      ? ['todo', 'doing', 'done', 'cancelled']
      : ['todo', 'doing', 'done'];
    return statuses.map((status) => {
      const colTasks = quickMatchingTasks.filter((t) => t.status === status);
      const entries = buildTaskTreeEntries(
        colTasks,
        filteringTree ? new Set() : collapsedTasks,
        new Set(),
        sortBy,
      );
      const totalMinutes = colTasks.reduce(
        (acc, t) => acc + (t.estimateMinutes ?? 0),
        0,
      );
      return { status, entries, count: colTasks.length, totalMinutes };
    });
  }, [
    cancelledCount,
    collapsedTasks,
    filteringTree,
    quickFilter,
    quickMatchingTasks,
    sortBy,
  ]);

  const selectedTag = selectedTagId ? tagsById.get(selectedTagId) : null;
  const scopeTitle = selectedTag
    ? `#${selectedTag.title}`
    : planFilter === 'today'
      ? view === 'matrix'
        ? '四象限矩阵'
        : view === 'planner'
          ? '多日规划'
          : view === 'calendar'
            ? '日程时间轴'
            : view === 'board'
              ? '看板'
              : '今日'
      : planFilter === 'unplanned'
        ? '收集箱'
        : planFilter === 'archived'
          ? '专注统计 & 归档'
          : (plansById.get(planFilter)?.title ?? '全部任务');

  const todayDueCount = snapshot.tasks.filter((t) => {
    const g = todayTaskGroup(t, todayKey);
    return g === 'due' || g === 'overdue';
  }).length;
  const allCount = snapshot.tasks.filter((t) => !t.archivedAt).length;
  const inboxCount = snapshot.tasks.filter(
    (t) => !t.archivedAt && !t.planId,
  ).length;
  const archivedCount = snapshot.tasks.filter((t) =>
    Boolean(t.archivedAt),
  ).length;
  const connectionSummary = `任务库${databaseConnected === false ? '异常' : '正常'} · 书库${library?.books.length ?? 0}本 · 播放器${playerConnected ? '已连' : '离线'}`;

  return (
    <div className="task-workspace-root" ref={workspaceRef}>
      <div
        className="task-workspace task-app"
        hidden={workspaceMode === 'habits'}
      >
        <TaskSidebar
          showRail={sidebar.showRail}
          showSidebar={sidebar.showSidebar}
          overlay={sidebar.overlay}
          planFilter={planFilter}
          selectedTagId={selectedTagId}
          pendingHabitCount={pendingHabitCount}
          plans={snapshot.plans}
          tags={tagsList}
          tasks={snapshot.tasks}
          todayDueCount={todayDueCount}
          allCount={allCount}
          inboxCount={inboxCount}
          archivedCount={archivedCount}
          savingPlan={savingPlan}
          savingTag={savingTag}
          importBusy={Boolean(importBusy)}
          onExpand={sidebar.expand}
          onToggle={sidebar.toggle}
          onCloseOverlay={sidebar.closeOverlay}
          onSwitchToHabits={() => setWorkspaceMode('habits')}
          onSelectScope={(scope) => {
            setPlanFilter(scope);
            setSelectedTagId(null);
            setSelectedId(null);
            sidebar.closeOverlay();
          }}
          onSelectTag={(tagId) => {
            setPlanFilter('all');
            setSelectedTagId(tagId);
            setSelectedId(null);
            sidebar.closeOverlay();
          }}
          onCreatePlan={createPlan}
          onRenamePlan={renamePlan}
          onDeletePlan={(p) => void deletePlan(p)}
          onCreateTag={createTag}
          onDeleteTag={(t) => void deleteTag(t)}
          onOpenQuickAdd={() => openQuickAdd(null)}
          onOpenFocus={() => {
            sidebar.closeOverlay();
            setFocusOverlayOpen(true);
          }}
          onOpenImport={() => void reviewExistingPlans()}
        />

        <main className="task-app-main">
          <TaskHeader
            title={scopeTitle}
            isArchived={planFilter === 'archived'}
            view={view}
            query={query}
            quickFilter={quickFilter}
            sortBy={sortBy}
            cancelledCount={cancelledCount}
            activeTimer={activeTimer}
            focusLockActive={focusLockActive}
            liveClockSec={
              activeTimer
                ? computeSessionElapsedSeconds(activeTimer, timerNowMs)
                : 0
            }
            databaseConnected={databaseConnected}
            connectionSummary={connectionSummary}
            onChangeView={(next) => {
              setPlanView(next);
              writeTaskView(next);
            }}
            onToggleTimer={() =>
              activeTimer?.running ? void pauseTimer() : resumeTimer()
            }
            onOpenFocus={() => setFocusOverlayOpen(true)}
            onQueryChange={setQuery}
            onQuickFilterChange={setQuickFilter}
            onSortChange={setSortBy}
            onOpenFullModal={() =>
              openDraft({
                ...blankTask(
                  snapshot.plans.some((p) => p.id === planFilter)
                    ? planFilter
                    : null,
                ),
                dueDate: planFilter === 'today' ? todayKey : null,
              })
            }
            onOpenWorklog={() => {
              setPlanFilter('archived');
              setSelectedTagId(null);
            }}
            onRefreshConnections={() => void refreshConnections()}
            onOpenShortcuts={() => setShortcutsHelpOpen(true)}
            onOpenImport={() => void reviewExistingPlans()}
            onArchiveDone={
              planFilter !== 'archived'
                ? () =>
                    void taskApi
                      .archiveDone(
                        snapshot.plans.some((p) => p.id === planFilter)
                          ? planFilter
                          : null,
                      )
                      .then((c) => {
                        setNotice(
                          c > 0 ? `已归档 ${c} 项已完成任务` : '无可归档任务',
                        );
                        void reload();
                      })
                : undefined
            }
          />

          {error && (
            <div className="t-notice is-error" role="alert">
              <span>{error}</span>
              <div className="t-notice-actions">
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => void reload()}
                >
                  重试
                </button>
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => setError('')}
                >
                  关闭
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className="t-notice" role="status">
              <span>{notice}</span>
              <div className="t-notice-actions">
                {statusUndo && (
                  <button
                    type="button"
                    className="t-btn-ghost"
                    onClick={() => {
                      const undo = statusUndo;
                      const task = byId.get(undo.taskId);
                      setStatusUndo(null);
                      if (task)
                        void changeStatus(task, undo.previousStatus, undo);
                    }}
                  >
                    撤销
                  </button>
                )}
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => setNotice('')}
                >
                  关闭
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="t-empty-state" role="status">
              正在加载任务…
            </div>
          ) : planFilter === 'archived' ? (
            <TaskArchiveView
              tasks={quickMatchingTasks}
              plans={snapshot.plans}
              groups={archiveGroups}
              visibleGroups={visibleArchiveGroups}
              archiveDate={archiveDate}
              today={todayKey}
              searching={Boolean(term)}
              selectedId={selectedId}
              onArchiveDate={setArchiveDate}
              onExport={() => {
                const entries = archiveDate
                  ? visibleArchiveGroups.flatMap((g) => g.tasks)
                  : quickMatchingTasks;
                if (!entries.length) return;
                downloadTextFile(
                  `复盘归档_${dateStamp()}.md`,
                  generateMindmapMarkdown(entries, snapshot.plans),
                  'text/markdown;charset=utf-8',
                );
                setNotice('已导出复盘导图');
              }}
              onOpenTask={(id) => setSelectedId(id)}
              onRestore={(t) =>
                void taskApi.unarchiveTask(t.id).then(() => {
                  setNotice(`已恢复「${t.title}」`);
                  void reload();
                })
              }
              onOpenResource={(t, r) => void openResource(t, r)}
              onOpenFocus={() => setFocusOverlayOpen(true)}
            />
          ) : view === 'timeline' ? (
            <TaskTimelineView
              tasks={quickMatchingTasks}
              archivedTasks={snapshot.tasks
                .filter((t) => Boolean(t.archivedAt) && !t.parentId)
                .sort(
                  (a, b) =>
                    (b.archivedAt ?? b.updatedAt) -
                    (a.archivedAt ?? a.updatedAt),
                )}
              plans={snapshot.plans}
              childrenByTaskId={childrenByTaskId}
              library={library}
              watch={watch}
              today={todayKey}
              selectedId={selectedId}
              busyTaskIds={busyTaskIds}
              onSelectTask={(id) => setSelectedId(id)}
              onToggleCompletion={toggleCompletion}
              onCompleteAndArchive={completeAndArchiveTask}
              onRestoreTask={restoreArchivedTask}
              onUpdateSchedule={updateTaskSchedule}
              onLinkTasks={linkTasks}
              onUnlinkTasks={unlinkTasks}
              onCreateSubtask={createInlineSubtask}
              onQuickAdd={(ctx) => openQuickAdd(ctx)}
            />
          ) : view === 'matrix' ? (
            <TaskMatrixView
              tasks={quickMatchingTasks}
              plans={snapshot.plans}
              tags={tagsList}
              today={todayKey}
              busyTaskIds={busyTaskIds}
              selectedId={selectedId}
              kbdSelectedId={kbdSelectedId}
              activeTimerTaskId={activeTimer?.taskId ?? null}
              activeTimerRunning={Boolean(activeTimer?.running)}
              liveSecondsByTask={liveSecondsByTask}
              onOpenTask={(id) => setSelectedId(id)}
              onToggleCompletion={toggleCompletion}
              onToggleTimer={toggleTimerForTask}
              onEnterFocus={enterFocusForTask}
              onMoveDate={(t, d) => void moveDate(t, d)}
              onUpdateEstimate={(t, m) =>
                void patchTask(t, { estimateMinutes: m })
              }
              onRenameTitle={(t, title) => void patchTask(t, { title })}
              onUpdateQuadrant={(t, isUrgent, isImportant) =>
                patchTask(t, { isUrgent, isImportant })
              }
              onQuickAdd={(ctx) => openQuickAdd(ctx)}
            />
          ) : view === 'planner' ? (
            <TaskPlannerView
              tasks={quickMatchingTasks}
              plans={snapshot.plans}
              tags={tagsList}
              today={todayKey}
              busyTaskIds={busyTaskIds}
              selectedId={selectedId}
              activeTimerTaskId={activeTimer?.taskId ?? null}
              activeTimerRunning={Boolean(activeTimer?.running)}
              liveSecondsByTask={liveSecondsByTask}
              onOpenTask={(id) => setSelectedId(id)}
              onToggleCompletion={toggleCompletion}
              onMoveDate={(t, d) => void moveDate(t, d)}
              onScheduleTask={(t, d, m, clearDue) =>
                scheduleTimebox(t, d, m, undefined, clearDue)
              }
              onToggleTimer={toggleTimerForTask}
              onEnterFocus={enterFocusForTask}
              onUpdateEstimate={(t, m) =>
                void patchTask(t, { estimateMinutes: m })
              }
              onQuickAdd={(ctx) => openQuickAdd(ctx)}
            />
          ) : view === 'board' ? (
            <TaskBoardView
              columns={boardColumns}
              renderCard={renderCard}
              onChangeStatus={(t, st) => void changeStatus(t, st)}
              onArchiveDone={() =>
                void taskApi.archiveDone(null).then(() => void reload())
              }
              onQuickAdd={(ctx) => openQuickAdd(ctx)}
            />
          ) : view === 'calendar' ? (
            <TaskCalendar
              tasks={quickMatchingTasks}
              onOpenTask={(id) => setSelectedId(id)}
              onCloseTask={() => setSelectedId(null)}
              onCreateTask={(date) =>
                openQuickAdd({
                  label: date.slice(5),
                  dueDate: date,
                  scheduledDate: date,
                })
              }
              onMoveTask={(t, d) => void moveDate(t, d)}
              onScheduleTimebox={(t, d, s, e) =>
                void scheduleTimebox(t, d, s, e)
              }
              onToggleTaskCompletion={toggleCompletion}
              busyTaskIds={busyTaskIds}
              today={todayKey}
              detailOpen={Boolean(selected)}
              sortBy={sortBy}
              onResetFilters={
                filteringTree
                  ? () => {
                      setQuery('');
                      setQuickFilter('all');
                    }
                  : undefined
              }
            />
          ) : (
            <TaskListView
              isToday={planFilter === 'today'}
              todaySections={todaySections}
              taskGroups={taskGroups}
              collapsedSourceGroups={collapsedSourceGroups}
              filteringTree={filteringTree}
              renderCard={renderCard}
              onToggleSourceGroup={(k) =>
                setCollapsedSourceGroups((cur) => {
                  const next = new Set(cur);
                  if (next.has(k)) next.delete(k);
                  else next.add(k);
                  return next;
                })
              }
              onQuickAdd={(ctx) => openQuickAdd(ctx)}
              onResetFilters={
                filteringTree
                  ? () => {
                      setQuery('');
                      setQuickFilter('all');
                    }
                  : undefined
              }
            />
          )}

          {planFilter !== 'archived' && (
            <div className="t-quick-add-dock">
              {quickAddOpen && (
                <TaskInlineQuickAdd
                  inputRef={quickAddInputRef}
                  plans={snapshot.plans}
                  tags={tagsList}
                  today={todayKey}
                  context={quickAddContext}
                  disabled={databaseConnected === false}
                  onSubmit={handleQuickAddSubmit}
                  onOpenFullModal={(prefillTitle) =>
                    openDraft({
                      ...blankTask(
                        snapshot.plans.some((p) => p.id === planFilter)
                          ? planFilter
                          : null,
                      ),
                      title: prefillTitle,
                      dueDate: planFilter === 'today' ? todayKey : null,
                    })
                  }
                  onClose={() => {
                    setQuickAddOpen(false);
                    setQuickAddContext(null);
                  }}
                />
              )}
              <button
                type="button"
                className={`t-fab-add${quickAddOpen ? ' is-open' : ''}`}
                title="新建任务 (Shift+A)"
                aria-label={quickAddOpen ? '关闭新建任务窗口' : '新建任务'}
                aria-expanded={quickAddOpen}
                onClick={() =>
                  quickAddOpen
                    ? (setQuickAddOpen(false), setQuickAddContext(null))
                    : openQuickAdd(null)
                }
              >
                <span className="t-fab-add-icon" aria-hidden="true">
                  <IconPlus size={16} />
                </span>
                <span>{quickAddOpen ? '收起' : '新建任务'}</span>
              </button>
            </div>
          )}
        </main>

        {selected && (
          <TaskDetailDrawer
            task={selected}
            headingRef={detailHeadingRef}
            today={todayKey}
            plans={snapshot.plans}
            byId={byId}
            subtasks={childrenByTaskId.get(selected.id) ?? []}
            library={library}
            watch={watch}
            busy={busyTaskIds.has(selected.id)}
            onClose={() => setSelectedId(null)}
            onSelectTask={(id) => setSelectedId(id)}
            onToggleCompletion={toggleCompletion}
            onCompleteAndArchive={completeAndArchiveTask}
            onRestoreTask={restoreArchivedTask}
            onChangeStatus={(t, st) => void changeStatus(t, st)}
            onMoveStartDate={(t, d) => {
              const nextEnd =
                d && t.dueDate && d > t.dueDate ? d : (t.dueDate ?? d);
              if (d && nextEnd) {
                void updateTaskSchedule(t, {
                  scheduledDate: d,
                  dueDate: nextEnd,
                  scheduledStartMinute: t.scheduledStartMinute ?? 540,
                  estimateMinutes: t.estimateMinutes ?? (t.parentId ? 45 : 60),
                  deltaDays: 0,
                  mode: 'resize',
                });
              } else {
                void patchTask(t, { scheduledDate: d });
              }
            }}
            onMoveDate={(t, d) => {
              const nextStart =
                d && t.scheduledDate && t.scheduledDate > d
                  ? d
                  : (t.scheduledDate ?? d);
              if (d && nextStart) {
                void updateTaskSchedule(t, {
                  scheduledDate: nextStart,
                  dueDate: d,
                  scheduledStartMinute: t.scheduledStartMinute ?? 540,
                  estimateMinutes: t.estimateMinutes ?? (t.parentId ? 45 : 60),
                  deltaDays: 0,
                  mode: 'resize',
                });
              } else {
                void moveDate(t, d);
              }
            }}
            onUpdateIntradayTime={(t, startMinute, estimateMinutes) =>
              void patchTask(t, {
                scheduledStartMinute: startMinute,
                estimateMinutes,
              })
            }
            onLinkTasks={linkTasks}
            onUnlinkTasks={unlinkTasks}
            onUpdateResources={(t, resources) => patchTask(t, { resources })}
            onCreateSubtask={createInlineSubtask}
            onToggleTimer={toggleTimerForTask}
            onEnterFocus={enterFocusForTask}
            onEdit={(t) => openDraft(editTask(t))}
            onDelete={(t) => void deleteTask(t)}
            onOpenResource={(t, r) => void openResource(t, r)}
            onRetryVideoProgress={(id) =>
              void playerApi
                .watchState(id)
                .then((state) => setWatch((cur) => ({ ...cur, [id]: state })))
            }
            ebookLinkNeedsRepair={ebookLinkNeedsRepair}
          />
        )}

        {draft && (
          <TaskEditorModal
            draft={draft}
            resourceDrafts={resourceDrafts}
            draftError={draftError}
            saving={savingDraft}
            today={todayKey}
            plans={snapshot.plans}
            tasks={snapshot.tasks}
            library={library}
            onChangeDraft={setDraft}
            onAddResource={(kind) =>
              setResourceDrafts((cur) => [
                ...cur,
                resourceDraft(undefined, kind),
              ])
            }
            onUpdateResource={(key, patch) =>
              setResourceDrafts((cur) =>
                cur.map((r) => (r.key === key ? { ...r, ...patch } : r)),
              )
            }
            onRemoveResource={(key) =>
              setResourceDrafts((cur) => cur.filter((r) => r.key !== key))
            }
            onSubmit={(event) => void saveDraft(event)}
            onClose={() => setDraft(null)}
          />
        )}

        {candidates && (
          <TaskImportModal
            candidates={candidates}
            selectedKeys={selectedCandidateKeys}
            mergeTargetPlanId={mergeTargetPlanId}
            newPlanTitle={newPlanTitle}
            plans={snapshot.plans}
            busy={importBusy}
            error={error}
            onChangeSelected={setSelectedCandidateKeys}
            onChangeTargetPlan={setMergeTargetPlanId}
            onChangeNewPlanTitle={setNewPlanTitle}
            onSync={() => void syncSelectedCandidates()}
            onClose={() => setCandidates(null)}
          />
        )}

        {focusOverlayOpen && (
          <TaskFocusOverlay
            task={
              activeTimer && !activeTimer.isFreeFocus
                ? (byId.get(activeTimer.taskId) ?? null)
                : null
            }
            tasks={snapshot.tasks}
            plans={snapshot.plans}
            subtasks={
              activeTimer && !activeTimer.isFreeFocus
                ? (childrenByTaskId.get(activeTimer.taskId) ?? [])
                : []
            }
            planTitle={activeTimer?.planTitle ?? null}
            today={todayKey}
            onClose={() => setFocusOverlayOpen(false)}
            onToggleSubtask={toggleCompletion}
            onCompleteTask={(t) => void changeStatus(t, 'done')}
            onSaveNote={(t, note) =>
              void patchTask(t, { note: note.trim() ? note : null })
            }
            onOpenResource={(t, r) => void openResource(t, r)}
          />
        )}

        {shortcutsHelpOpen && (
          <TaskShortcutsModal onClose={() => setShortcutsHelpOpen(false)} />
        )}

        {confirmDialog}
      </div>

      {habitsMounted && (
        <div
          className="task-workspace-host"
          hidden={workspaceMode !== 'habits'}
        >
          <HabitWorkspace
            active={active && workspaceMode === 'habits'}
            compactSidebar={compactSidebar}
            onShowTasks={() => setWorkspaceMode('tasks')}
          />
        </div>
      )}
    </div>
  );
}
