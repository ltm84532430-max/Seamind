import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { useSidebarCollapseShortcut } from '../components/WorkspaceSidebarRail';
import {
  CALENDAR_WEEKDAYS,
  computeCalendarCellVisibleCount,
  formatAgendaDay,
  localToday,
  monthGrid,
  parseDateKey,
  shiftedDateByDays,
  weekGrid,
} from './calendar-model';
import { useConfirmDialog } from './ConfirmDialog';
import {
  compareHabitsByCategory,
  countPendingDueHabits,
  habitCategoryColor,
  isHabitDueOn,
  nextCheckStatus,
  nextHabitDueOnOrAfter,
  normalizeHabitScope,
} from './habit-list-model';
import HabitStatistics from './HabitStatistics';
import { habitApi, TASKS_CHANGED_EVENT } from './task-api';
import {
  readTaskSidebarCollapsed,
  writeTaskSidebarCollapsed,
} from './task-list-model';
import type {
  Habit,
  HabitCategory,
  HabitOccurrenceStatus,
  HabitSnapshot,
} from './types';
import { useCalendarRowHeight } from './useCalendarRowHeight';
import { useHabitShortcuts } from './useHabitShortcuts';
import { useTaskSidebarLayout } from './useTaskSidebarLayout';
import WorkspaceCalendarNav from './WorkspaceCalendarNav';
import HabitCard from './components/HabitCard';
import HabitEditorModal from './components/HabitEditorModal';
import type { HabitDraft } from './components/HabitEditorModal';
import HabitHeader from './components/HabitHeader';
import HabitInlineQuickAdd from './components/HabitInlineQuickAdd';
import type { HabitQuickAddContext } from './components/HabitInlineQuickAdd';
import HabitShortcutsModal from './components/HabitShortcutsModal';
import HabitSidebar from './components/HabitSidebar';
import type { HabitView } from './components/HabitSidebar';
import TaskSectionHeader from './components/TaskSectionHeader';
import './styles/habit-views.css';

type HabitCalendarMode = 'month' | 'week';
type HabitUiState = {
  category: string;
  view: HabitView;
  query: string;
  calendarMode: HabitCalendarMode;
};
type MarkUndoState = {
  habitId: string;
  date: string;
  previousStatus: HabitOccurrenceStatus | null;
};

const EMPTY_SNAPSHOT: HabitSnapshot = {
  categories: [],
  habits: [],
  occurrences: [],
};
const HABIT_UI_KEY = 'seamind:habit-ui:v1';

function readHabitUiState(): HabitUiState {
  const fallback: HabitUiState = {
    category: 'all',
    view: 'today',
    query: '',
    calendarMode: 'month',
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem(HABIT_UI_KEY) ?? '{}');
    return {
      category:
        typeof saved.category === 'string' ? saved.category : fallback.category,
      view: ['today', 'calendar', 'stats', 'library'].includes(saved.view)
        ? (saved.view as HabitView)
        : saved.view === 'list'
          ? normalizeHabitScope(saved.scope)
          : fallback.view,
      query: typeof saved.query === 'string' ? saved.query : fallback.query,
      calendarMode: saved.calendarMode === 'week' ? 'week' : 'month',
    };
  } catch {
    return fallback;
  }
}

function occurrenceKey(habitId: string, date: string) {
  return `${habitId}:${date}`;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function habitDraft(habit?: Habit, defaultStartDate?: string): HabitDraft {
  return {
    id: habit?.id ?? null,
    title: habit?.title ?? '',
    note: habit?.note ?? '',
    categoryId: habit?.categoryId ?? '',
    repeatMode: habit && habit.intervalDays > 1 ? 'interval' : 'daily',
    intervalDays: habit?.intervalDays ?? 3,
    startDate: habit?.startDate ?? defaultStartDate ?? localToday(),
    active: habit?.active ?? true,
  };
}

export default function HabitWorkspace({
  onShowTasks,
  active = true,
  compactSidebar = false,
}: {
  onShowTasks(): void;
  active?: boolean;
  compactSidebar?: boolean;
}) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const quickAddInputRef = useRef<HTMLInputElement>(null);
  const [savedUi] = useState(readHabitUiState);
  const [today, setToday] = useState(() => localToday());
  const todayRef = useRef(today);
  const reloadRef = useRef<(() => Promise<void>) | null>(null);
  const snapshotRequestRef = useRef(0);

  const [selectedDate, setSelectedDate] = useState(today);
  const [categoryFilter, setCategoryFilter] = useState(savedUi.category);
  const [view, setView] = useState<HabitView>(savedUi.view);
  const [query, setQuery] = useState(savedUi.query);
  const [calendarMode, setCalendarMode] = useState<HabitCalendarMode>(
    savedUi.calendarMode,
  );
  const [calendarPanelOpen, setCalendarPanelOpen] = useState(false);
  const [agendaFocusId, setAgendaFocusId] = useState<string | null>(null);
  const [kbdSelectedId, setKbdSelectedId] = useState<string | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set(),
  );

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddContext, setQuickAddContext] =
    useState<HabitQuickAddContext | null>(null);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);

  const [loadedSnapshot, setLoadedSnapshot] = useState<{
    data: HabitSnapshot;
    rangeStart: string;
    rangeEnd: string;
    today: string;
  } | null>(null);
  const snapshot = loadedSnapshot?.data ?? EMPTY_SNAPSHOT;
  const hasLoadedDate = (date: string) =>
    loadedSnapshot != null &&
    (date === loadedSnapshot.today ||
      (date >= loadedSnapshot.rangeStart && date <= loadedSnapshot.rangeEnd));

  const [loading, setLoading] = useState(true);
  const [error, setErrorMessage] = useState('');
  const [markRetry, setMarkRetry] = useState<{
    habitId: string;
    date: string;
    status: HabitOccurrenceStatus | null;
  } | null>(null);
  const setError = useCallback((message: string) => {
    setErrorMessage(message);
    setMarkRetry(null);
  }, []);

  const [notice, setNotice] = useState('');
  const [markUndo, setMarkUndo] = useState<MarkUndoState | null>(null);
  const [draft, setDraft] = useState<HabitDraft | null>(null);
  const [draftError, setDraftError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingKeysRef = useRef(new Set<string>());
  const [savingKeys, setSavingKeys] = useState<Set<string>>(() => new Set());
  const [savingCategory, setSavingCategory] = useState(false);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    readTaskSidebarCollapsed,
  );
  const { askConfirm, confirmDialog } = useConfirmDialog();

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((current) => {
      const next = !current;
      writeTaskSidebarCollapsed(next);
      return next;
    });
  }, []);

  const sidebar = useTaskSidebarLayout(
    compactSidebar,
    sidebarCollapsed,
    toggleSidebarCollapsed,
  );
  useSidebarCollapseShortcut(sidebar.toggle, active, 'tasks');

  const showNotice = useCallback(
    (message: string, undo: MarkUndoState | null = null) => {
      setNotice(message);
      setMarkUndo(undo);
    },
    [],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => {
      setNotice('');
      setMarkUndo(null);
    }, 5_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const openDraftModal = useCallback((nextDraft: HabitDraft) => {
    setDraftError('');
    setDraft(nextDraft);
  }, []);

  const openQuickAdd = useCallback(
    (overrides?: Partial<HabitQuickAddContext>) => {
      const defaultStart =
        overrides?.startDate ??
        (view === 'calendar' && selectedDate >= today ? selectedDate : today);
      setQuickAddContext({
        categoryId:
          overrides?.categoryId ??
          (categoryFilter === 'all' ? '' : categoryFilter),
        startDate: defaultStart,
        label: overrides?.label,
      });
      setQuickAddOpen(true);
      requestAnimationFrame(() => quickAddInputRef.current?.focus());
    },
    [categoryFilter, selectedDate, today, view],
  );

  const toggleSection = useCallback((key: string) => {
    setCollapsedSections((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const { year: calendarYear, month: calendarMonth } =
    parseDateKey(selectedDate)!;
  const agendaRef = useRef<HTMLElement>(null);
  const cells = useMemo(
    () =>
      calendarMode === 'week'
        ? weekGrid(selectedDate)
        : monthGrid(calendarYear, calendarMonth),
    [calendarMode, selectedDate, calendarYear, calendarMonth],
  );
  const calendarGridRef = useRef<HTMLDivElement | null>(null);
  const calendarRowHeight = useCalendarRowHeight(
    calendarGridRef,
    cells.length / 7,
    !loading && view === 'calendar' && calendarMode === 'month',
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(
        HABIT_UI_KEY,
        JSON.stringify({
          category: categoryFilter,
          view,
          query,
          calendarMode,
        }),
      );
    } catch {
      // ignore storage errors
    }
  }, [categoryFilter, view, query, calendarMode]);

  const validCells = cells.filter((cell) => parseDateKey(cell.date));
  const rangeStart = validCells[0]?.date ?? today;
  const rangeEnd = validCells.at(-1)?.date ?? today;

  const reload = useCallback(async () => {
    const requestId = ++snapshotRequestRef.current;
    try {
      const todayInRange = today >= rangeStart && today <= rangeEnd;
      const [calendarSnapshot, todaySnapshot] = await Promise.all([
        habitApi.snapshot(rangeStart, rangeEnd),
        todayInRange ? Promise.resolve(null) : habitApi.snapshot(today, today),
      ]);
      if (requestId === snapshotRequestRef.current) {
        setLoadedSnapshot({
          rangeStart,
          rangeEnd,
          today,
          data: todaySnapshot
            ? {
                ...calendarSnapshot,
                occurrences: [
                  ...calendarSnapshot.occurrences,
                  ...todaySnapshot.occurrences,
                ],
              }
            : calendarSnapshot,
        });
        setError('');
      }
    } catch (reason) {
      if (requestId === snapshotRequestRef.current) setError(errorText(reason));
    } finally {
      if (requestId === snapshotRequestRef.current) setLoading(false);
    }
  }, [rangeEnd, rangeStart, today, setError]);

  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  useEffect(() => {
    void reload();
    window.addEventListener(TASKS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(TASKS_CHANGED_EVENT, reload);
  }, [reload]);

  useEffect(() => {
    let midnightTimer = 0;
    const syncLocalDate = () => {
      const currentDate = localToday();
      const previousDate = todayRef.current;
      if (currentDate === previousDate) return false;
      todayRef.current = currentDate;
      setToday(currentDate);
      setSelectedDate((sel) => (sel === previousDate ? currentDate : sel));
      return true;
    };
    const scheduleMidnight = () => {
      const now = new Date();
      const next = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
      );
      midnightTimer = window.setTimeout(
        () => {
          syncLocalDate();
          scheduleMidnight();
        },
        Math.max(1_000, next.getTime() - now.getTime() + 50),
      );
    };
    scheduleMidnight();
    const clockCheck = window.setInterval(syncLocalDate, 30_000);
    window.addEventListener('focus', syncLocalDate);
    return () => {
      window.clearTimeout(midnightTimer);
      window.clearInterval(clockCheck);
      window.removeEventListener('focus', syncLocalDate);
    };
  }, []);

  const categoriesById = useMemo(
    () => new Map(snapshot.categories.map((c) => [c.id, c])),
    [snapshot.categories],
  );
  const habitsById = useMemo(
    () => new Map(snapshot.habits.map((h) => [h.id, h])),
    [snapshot.habits],
  );
  const occurrencesByKey = useMemo(
    () =>
      new Map(
        snapshot.occurrences.map((item) => [
          occurrenceKey(item.habitId, item.dueDate),
          item,
        ]),
      ),
    [snapshot.occurrences],
  );

  const term = query.trim().toLocaleLowerCase();

  // Search-only matched list (independent of categoryFilter) so sidebar badges stay consistent
  const termMatchedHabits = useMemo(
    () =>
      snapshot.habits.filter(
        (habit) =>
          !term ||
          `${habit.title} ${habit.note ?? ''}`
            .toLocaleLowerCase()
            .includes(term),
      ),
    [snapshot.habits, term],
  );

  const allTodayDueCount = useMemo(
    () =>
      termMatchedHabits.filter((h) => h.active && isHabitDueOn(h, today))
        .length,
    [termMatchedHabits, today],
  );

  const searchedHabits = useMemo(
    () =>
      termMatchedHabits.filter(
        (habit) =>
          categoryFilter === 'all' || habit.categoryId === categoryFilter,
      ),
    [categoryFilter, termMatchedHabits],
  );

  const sortHabits = useCallback(
    (habits: Habit[]) =>
      [...habits].sort((l, r) =>
        compareHabitsByCategory(snapshot.categories, l, r),
      ),
    [snapshot.categories],
  );

  const todayHabits = useMemo(
    () =>
      sortHabits(
        searchedHabits.filter((h) => h.active && isHabitDueOn(h, today)),
      ),
    [searchedHabits, sortHabits, today],
  );
  const todayDone = todayHabits.filter(
    (h) => occurrencesByKey.get(occurrenceKey(h.id, today))?.status === 'done',
  ).length;
  const todayPendingCount = useMemo(
    () => countPendingDueHabits(snapshot, today),
    [snapshot, today],
  );
  const todayPending = useMemo(
    () =>
      todayHabits.filter(
        (h) => !occurrencesByKey.has(occurrenceKey(h.id, today)),
      ),
    [todayHabits, occurrencesByKey, today],
  );
  const todayRecorded = useMemo(
    () =>
      todayHabits.filter((h) =>
        occurrencesByKey.has(occurrenceKey(h.id, today)),
      ),
    [todayHabits, occurrencesByKey, today],
  );
  const libraryActive = useMemo(
    () => sortHabits(searchedHabits.filter((h) => h.active)),
    [searchedHabits, sortHabits],
  );
  const libraryPaused = useMemo(
    () => sortHabits(searchedHabits.filter((h) => !h.active)),
    [searchedHabits, sortHabits],
  );

  const visibleListHabitIds = useMemo(() => {
    if (view === 'today') {
      return [
        ...(collapsedSections.has('today-pending')
          ? []
          : todayPending.map((h) => h.id)),
        ...(collapsedSections.has('today-recorded')
          ? []
          : todayRecorded.map((h) => h.id)),
      ];
    }
    if (view === 'library') {
      return [
        ...(collapsedSections.has('library-active')
          ? []
          : libraryActive.map((h) => h.id)),
        ...(collapsedSections.has('library-paused')
          ? []
          : libraryPaused.map((h) => h.id)),
      ];
    }
    return [];
  }, [
    view,
    collapsedSections,
    todayPending,
    todayRecorded,
    libraryActive,
    libraryPaused,
  ]);

  const hasHabitEntryOn = useCallback(
    (habit: Habit, date: string) =>
      (habit.active && isHabitDueOn(habit, date)) ||
      occurrencesByKey.has(occurrenceKey(habit.id, date)),
    [occurrencesByKey],
  );
  const selectedDateHabits = useMemo(
    () =>
      sortHabits(
        searchedHabits.filter((h) => hasHabitEntryOn(h, selectedDate)),
      ),
    [searchedHabits, sortHabits, hasHabitEntryOn, selectedDate],
  );
  const selectedDateDoneCount = useMemo(
    () =>
      selectedDateHabits.filter(
        (h) =>
          occurrencesByKey.get(occurrenceKey(h.id, selectedDate))?.status ===
          'done',
      ).length,
    [selectedDateHabits, occurrencesByKey, selectedDate],
  );

  const showAgenda = (date: string, habitId: string | null = null) => {
    if (!parseDateKey(date)) return;
    setSelectedDate(date);
    setAgendaFocusId(habitId);
    setCalendarPanelOpen(true);
  };

  useEffect(() => {
    if (!agendaFocusId || view !== 'calendar' || !calendarPanelOpen) return;
    agendaRef.current
      ?.querySelector<HTMLElement>(
        `[data-habit-agenda="${CSS.escape(agendaFocusId)}"]`,
      )
      ?.scrollIntoView({ block: 'nearest' });
  }, [agendaFocusId, selectedDate, view, calendarPanelOpen]);

  const handleQuickAddSubmit = async (input: {
    title: string;
    categoryId: string;
    intervalDays: number;
    startDate: string;
  }): Promise<boolean> => {
    setError('');
    try {
      await habitApi.save({
        id: null,
        title: input.title,
        note: null,
        categoryId: input.categoryId || null,
        intervalDays: input.intervalDays,
        startDate: input.startDate,
        active: true,
      });
      showNotice(`已创建习惯「${input.title}」`);
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    }
  };

  const saveDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setDraftError('');
    try {
      await habitApi.save({
        id: draft.id,
        title: draft.title,
        note: draft.note || null,
        categoryId: draft.categoryId || null,
        intervalDays: draft.repeatMode === 'daily' ? 1 : draft.intervalDays,
        startDate: draft.startDate,
        active: draft.active,
      });
      setDraft(null);
      showNotice(draft.id ? '习惯已更新' : '习惯已创建');
    } catch (reason) {
      setDraftError(errorText(reason));
    } finally {
      setSaving(false);
    }
  };

  const renameHabit = async (habit: Habit, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed || trimmed === habit.title) return;
    setError('');
    try {
      await habitApi.save({
        id: habit.id,
        title: trimmed,
        note: habit.note,
        categoryId: habit.categoryId,
        intervalDays: habit.intervalDays,
        startDate: habit.startDate,
        active: habit.active,
      });
      showNotice(`已重命名为「${trimmed}」`);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const deleteHabit = async (habit: { id: string; title: string }) => {
    const confirmed = await askConfirm({
      title: '删除习惯',
      message: `删除习惯「${habit.title}」？该习惯的所有历史打卡记录也将一并移除，且无法恢复。`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await habitApi.delete(habit.id);
      setDraft((cur) => (cur?.id === habit.id ? null : cur));
      if (kbdSelectedId === habit.id) setKbdSelectedId(null);
      showNotice(`已删除习惯「${habit.title}」`);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSaving(false);
    }
  };

  const markOccurrence = async (
    habit: Habit,
    dueDate: string,
    status: HabitOccurrenceStatus | null,
    isUndo = false,
  ) => {
    const key = occurrenceKey(habit.id, dueDate);
    if (
      dueDate > today ||
      !hasLoadedDate(dueDate) ||
      !habit.active ||
      !isHabitDueOn(habit, dueDate) ||
      savingKeysRef.current.has(key)
    )
      return;
    const previousStatus = occurrencesByKey.get(key)?.status ?? null;
    savingKeysRef.current.add(key);
    setSavingKeys(new Set(savingKeysRef.current));
    setError('');
    try {
      await habitApi.setOccurrence({ habitId: habit.id, dueDate, status });
      await reloadRef.current?.();
      showNotice(
        status === 'done'
          ? `已打卡「${habit.title}」`
          : status === 'skipped'
            ? `已跳过「${habit.title}」`
            : `已撤销「${habit.title}」记录`,
        isUndo ? null : { habitId: habit.id, date: dueDate, previousStatus },
      );
    } catch (reason) {
      setError(errorText(reason));
      setMarkRetry({ habitId: habit.id, date: dueDate, status });
    } finally {
      savingKeysRef.current.delete(key);
      setSavingKeys(new Set(savingKeysRef.current));
    }
  };

  const setHabitActive = async (habit: Habit, isActive: boolean) => {
    setError('');
    try {
      await habitApi.setActive(habit.id, isActive);
      showNotice(
        isActive ? `已启用「${habit.title}」` : `已暂停「${habit.title}」`,
      );
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const createCategory = async (name: string): Promise<boolean> => {
    setSavingCategory(true);
    try {
      const category = await habitApi.saveCategory({ name });
      setCategoryFilter(category.id);
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setSavingCategory(false);
    }
  };

  const renameCategory = async (
    category: HabitCategory,
    name: string,
  ): Promise<boolean> => {
    if (category.isBuiltin) return false;
    setSavingCategory(true);
    try {
      await habitApi.saveCategory({ id: category.id, name });
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setSavingCategory(false);
    }
  };

  const deleteCategory = async (category: HabitCategory) => {
    if (category.isBuiltin) return;
    const confirmed = await askConfirm({
      title: '删除分类',
      message: `删除「${category.name}」分类？原有习惯会保留在未分类中。`,
      confirmLabel: '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await habitApi.deleteCategory(category.id);
      if (categoryFilter === category.id) setCategoryFilter('all');
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const categoryNameOf = (habit: Habit) =>
    (habit.categoryId && categoriesById.get(habit.categoryId)?.name) ||
    '未分类';

  const openFullNewHabitModal = (seed?: {
    title?: string;
    categoryId?: string;
    intervalDays?: number;
    startDate?: string;
  }) => {
    const start =
      seed?.startDate ??
      (view === 'calendar' && selectedDate >= today ? selectedDate : today);
    const interval = seed?.intervalDays ?? 1;
    openDraftModal({
      ...habitDraft(undefined, start),
      title: seed?.title ?? '',
      categoryId:
        seed?.categoryId ?? (categoryFilter === 'all' ? '' : categoryFilter),
      repeatMode: interval > 1 ? 'interval' : 'daily',
      intervalDays: interval > 1 ? interval : 3,
    });
  };

  useHabitShortcuts({
    enabled: active && !draft && !shortcutsHelpOpen,
    listNavigationEnabled: view === 'today' || view === 'library',
    onFocusQuickAdd: () => {
      if (quickAddOpen) setQuickAddOpen(false);
      else openQuickAdd();
    },
    onMoveSelection: (delta) => {
      const ids = visibleListHabitIds;
      if (!ids.length) return;
      const idx = kbdSelectedId ? ids.indexOf(kbdSelectedId) : -1;
      const next =
        idx < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, idx + delta));
      const targetId = ids[next];
      setKbdSelectedId(targetId);
      workspaceRef.current
        ?.querySelector(`[data-habit-open="${CSS.escape(targetId)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    },
    onEditSelected: () => {
      const target = kbdSelectedId ? habitsById.get(kbdSelectedId) : null;
      if (target) openDraftModal(habitDraft(target));
    },
    onToggleCheck: () => {
      if (view !== 'today') return;
      const target = kbdSelectedId ? habitsById.get(kbdSelectedId) : null;
      if (!target || !target.active || !isHabitDueOn(target, today)) return;
      const current = occurrencesByKey.get(
        occurrenceKey(target.id, today),
      )?.status;
      void markOccurrence(target, today, nextCheckStatus(current));
    },
    onSkipSelected: () => {
      if (view !== 'today') return;
      const target = kbdSelectedId ? habitsById.get(kbdSelectedId) : null;
      if (!target || !target.active || !isHabitDueOn(target, today)) return;
      void markOccurrence(target, today, 'skipped');
    },
    onToggleActive: () => {
      const target = kbdSelectedId ? habitsById.get(kbdSelectedId) : null;
      if (target) void setHabitActive(target, !target.active);
    },
    onToggleHelp: () => setShortcutsHelpOpen((o) => !o),
  });

  const renderCheckCard = (habit: Habit, date: string) => {
    const key = occurrenceKey(habit.id, date);
    return (
      <HabitCard
        key={key}
        mode="check"
        habit={habit}
        categoryName={categoryNameOf(habit)}
        categoryColor={habitCategoryColor(
          habit.categoryId,
          snapshot.categories,
        )}
        occurrence={occurrencesByKey.get(key)}
        canMark={date <= today && habit.active && isHabitDueOn(habit, date)}
        busy={savingKeys.has(key)}
        targeted={agendaFocusId === habit.id && date === selectedDate}
        kbdSelected={view === 'today' && kbdSelectedId === habit.id}
        onMark={(status) => void markOccurrence(habit, date, status)}
        onEdit={() => openDraftModal(habitDraft(habit))}
        onRenameTitle={(nextTitle) => void renameHabit(habit, nextTitle)}
        onSetActive={(val) => void setHabitActive(habit, val)}
        onDelete={() => void deleteHabit(habit)}
      />
    );
  };

  const renderManageCard = (habit: Habit) => (
    <HabitCard
      key={habit.id}
      mode="manage"
      habit={habit}
      categoryName={categoryNameOf(habit)}
      categoryColor={habitCategoryColor(habit.categoryId, snapshot.categories)}
      today={today}
      nextDue={nextHabitDueOnOrAfter(habit, today)}
      busy={saving}
      kbdSelected={view === 'library' && kbdSelectedId === habit.id}
      onEdit={() => openDraftModal(habitDraft(habit))}
      onRenameTitle={(nextTitle) => void renameHabit(habit, nextTitle)}
      onSetActive={(val) => void setHabitActive(habit, val)}
      onDelete={() => void deleteHabit(habit)}
    />
  );

  return (
    <div
      ref={workspaceRef}
      className="task-workspace task-app habit-workspace"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          sidebar.overlay &&
          !event.defaultPrevented &&
          !event.currentTarget.querySelector(
            ':popover-open, [aria-modal="true"]',
          )
        ) {
          event.stopPropagation();
          sidebar.closeOverlay();
        }
      }}
    >
      <HabitSidebar
        showRail={sidebar.showRail}
        showSidebar={sidebar.showSidebar}
        overlay={sidebar.overlay}
        view={view}
        categoryFilter={categoryFilter}
        today={today}
        term={term}
        todayDueCount={allTodayDueCount}
        todayPendingCount={todayPendingCount}
        totalHabitCount={termMatchedHabits.length}
        categories={snapshot.categories}
        habits={snapshot.habits}
        savingCategory={savingCategory}
        onExpand={sidebar.expand}
        onToggle={sidebar.toggle}
        onCloseOverlay={sidebar.closeOverlay}
        onShowTasks={onShowTasks}
        onSelectView={(next) => {
          setView(next);
          sidebar.closeOverlay();
        }}
        onSelectCategory={(id) => {
          setCategoryFilter(id);
          sidebar.closeOverlay();
        }}
        onCreateCategory={createCategory}
        onRenameCategory={renameCategory}
        onDeleteCategory={(cat) => void deleteCategory(cat)}
        onNewHabit={() => {
          sidebar.closeOverlay();
          openQuickAdd();
        }}
      />

      <main className="task-app-main">
        <HabitHeader
          view={view}
          query={query}
          todayDone={todayDone}
          todayTotal={todayHabits.length}
          onChangeView={setView}
          onQueryChange={setQuery}
          onToggleQuickAdd={() =>
            quickAddOpen ? setQuickAddOpen(false) : openQuickAdd()
          }
          onOpenFullModal={() => openFullNewHabitModal()}
          onOpenShortcuts={() => setShortcutsHelpOpen(true)}
          onRefresh={() => void reload()}
        />

        {quickAddOpen && (
          <HabitInlineQuickAdd
            inputRef={quickAddInputRef}
            categories={snapshot.categories}
            today={today}
            context={
              quickAddContext ?? {
                categoryId: categoryFilter === 'all' ? '' : categoryFilter,
                startDate: today,
              }
            }
            onSubmit={handleQuickAddSubmit}
            onOpenFullModal={(seed) => {
              setQuickAddOpen(false);
              setQuickAddContext(null);
              openFullNewHabitModal(seed);
            }}
            onClose={() => {
              setQuickAddOpen(false);
              setQuickAddContext(null);
            }}
          />
        )}

        {error && (
          <div className="t-notice is-error" role="alert">
            <span>{error}</span>
            <div className="t-notice-actions">
              <button
                type="button"
                className="t-btn-ghost"
                onClick={() => {
                  if (markRetry && hasLoadedDate(markRetry.date)) {
                    const habit = snapshot.habits.find(
                      (h) => h.id === markRetry.habitId,
                    );
                    if (habit) {
                      void markOccurrence(
                        habit,
                        markRetry.date,
                        markRetry.status,
                      );
                      return;
                    }
                  }
                  void reload();
                }}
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
              {markUndo && (
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => {
                    const undo = markUndo;
                    const habit = habitsById.get(undo.habitId);
                    setMarkUndo(null);
                    if (habit) {
                      void markOccurrence(
                        habit,
                        undo.date,
                        undo.previousStatus,
                        true,
                      );
                    }
                  }}
                >
                  撤销
                </button>
              )}
              <button
                type="button"
                className="t-btn-ghost"
                onClick={() => {
                  setNotice('');
                  setMarkUndo(null);
                }}
              >
                关闭
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="t-empty-state" role="status">
            正在加载习惯…
          </div>
        ) : !loadedSnapshot ? (
          <div className="t-empty-state">
            <span>习惯数据暂未读取。</span>
            <button
              type="button"
              className="t-btn"
              onClick={() => void reload()}
            >
              重试
            </button>
          </div>
        ) : view === 'stats' ? (
          <HabitStatistics
            today={today}
            categoryFilter={categoryFilter}
            habitIds={searchedHabits.map((h) => h.id)}
            onSelectDate={(date) => {
              showAgenda(date);
              setView('calendar');
            }}
          />
        ) : view === 'calendar' ? (
          <section
            className={`task-calendar task-planner-calendar habit-calendar${calendarMode === 'week' ? ' is-week' : ''}`}
            aria-label="习惯日历"
          >
            <WorkspaceCalendarNav<HabitCalendarMode>
              date={selectedDate}
              today={today}
              mode={calendarMode}
              modes={['week', 'month']}
              onDateChange={(date) => {
                setSelectedDate(date);
                setAgendaFocusId(null);
              }}
              onJumpDate={showAgenda}
              onModeChange={setCalendarMode}
              actions={
                <button
                  type="button"
                  className="task-calendar-nav-button"
                  aria-expanded={calendarPanelOpen}
                  onClick={() => setCalendarPanelOpen((open) => !open)}
                >
                  {calendarPanelOpen ? '收起当天打卡' : '当天打卡'}
                </button>
              }
            />
            <div className="task-calendar-content">
              <div className="task-calendar-grid-wrap">
                <div className="task-calendar-weekdays" aria-hidden="true">
                  {CALENDAR_WEEKDAYS.map((day) => (
                    <div className="task-calendar-weekday" key={day}>
                      {day}
                    </div>
                  ))}
                </div>
                <div
                  ref={calendarGridRef}
                  className="task-calendar-grid"
                  role="region"
                  aria-label="习惯日历"
                  style={{
                    gridTemplateRows: `repeat(${cells.length / 7}, minmax(76px, 1fr))`,
                  }}
                >
                  {cells.map((cell) => {
                    const entries = sortHabits(
                      searchedHabits.filter((h) =>
                        hasHabitEntryOn(h, cell.date),
                      ),
                    );
                    const doneOnDay = entries.filter(
                      (h) =>
                        occurrencesByKey.get(occurrenceKey(h.id, cell.date))
                          ?.status === 'done',
                    ).length;
                    const rawLimit = computeCalendarCellVisibleCount(
                      calendarMode,
                      calendarRowHeight,
                      entries.length,
                    );
                    // Avoid redundant "+1 项"
                    const visibleLimit =
                      entries.length <= rawLimit + 1
                        ? entries.length
                        : rawLimit;
                    const canAddOnDay =
                      Boolean(parseDateKey(cell.date)) && cell.date >= today;

                    return (
                      <div
                        className={`task-calendar-day${calendarMode === 'month' && !cell.inMonth ? ' is-outside' : ''}${cell.date === today ? ' is-today' : ''}${cell.date === selectedDate ? ' is-selected' : ''}`}
                        role="group"
                        aria-label={`${cell.date}，${entries.length} 项习惯`}
                        key={cell.date}
                        onClick={(event) => {
                          if (
                            event.target instanceof Element &&
                            !event.target.closest('button')
                          )
                            showAgenda(cell.date);
                        }}
                      >
                        <div className="task-calendar-day-head">
                          {cell.date <= today &&
                            entries.length > 0 &&
                            doneOnDay > 0 && (
                              <span
                                className={`habit-calendar-day-ratio${doneOnDay >= entries.length ? ' is-all-done' : ''}`}
                                title={`已完成 ${doneOnDay}/${entries.length}`}
                              >
                                {doneOnDay}/{entries.length}
                              </span>
                            )}
                          <button
                            type="button"
                            className={`task-calendar-day-number${cell.date === today ? ' is-today' : ''}`}
                            onClick={() => showAgenda(cell.date)}
                            aria-label={`选择 ${cell.date}`}
                            aria-pressed={cell.date === selectedDate}
                            aria-current={
                              cell.date === today ? 'date' : undefined
                            }
                            data-habit-date={cell.date}
                            disabled={!parseDateKey(cell.date)}
                            tabIndex={cell.date === selectedDate ? 0 : -1}
                            onKeyDown={(event) => {
                              const offset = {
                                ArrowLeft: -1,
                                ArrowRight: 1,
                                ArrowUp: -7,
                                ArrowDown: 7,
                              }[
                                event.key as
                                  | 'ArrowLeft'
                                  | 'ArrowRight'
                                  | 'ArrowUp'
                                  | 'ArrowDown'
                              ];
                              if (offset == null) return;
                              event.preventDefault();
                              const next = shiftedDateByDays(cell.date, offset);
                              showAgenda(next);
                              requestAnimationFrame(() =>
                                calendarGridRef.current
                                  ?.querySelector<HTMLButtonElement>(
                                    `[data-habit-date="${next}"]`,
                                  )
                                  ?.focus(),
                              );
                            }}
                          >
                            {cell.day}
                          </button>
                          {canAddOnDay && (
                            <button
                              type="button"
                              className="task-calendar-day-add"
                              aria-label={`从 ${cell.date} 起新建习惯`}
                              title={`从 ${cell.date} 起新建习惯`}
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedDate(cell.date);
                                openQuickAdd({ startDate: cell.date });
                              }}
                            >
                              +
                            </button>
                          )}
                        </div>
                        <div className="task-calendar-day-items">
                          {entries.slice(0, visibleLimit).map((habit) => {
                            const key = occurrenceKey(habit.id, cell.date);
                            const occurrence = occurrencesByKey.get(key);
                            const categoryColor = habitCategoryColor(
                              habit.categoryId,
                              snapshot.categories,
                            );
                            const status = occurrence?.status;
                            const canMarkCell =
                              cell.date <= today &&
                              habit.active &&
                              isHabitDueOn(habit, cell.date);
                            return (
                              <div
                                key={habit.id}
                                className={`habit-calendar-marker${status ? ` is-${status}` : ''}${!habit.active ? ' is-paused' : ''}`}
                                style={
                                  !status && categoryColor
                                    ? ({
                                        '--habit-category-color': categoryColor,
                                      } as CSSProperties)
                                    : undefined
                                }
                                title={habit.title}
                              >
                                {canMarkCell && (
                                  <button
                                    type="button"
                                    className="habit-calendar-marker-check"
                                    disabled={savingKeys.has(key)}
                                    aria-pressed={status === 'done'}
                                    aria-label={
                                      status === 'done'
                                        ? `撤销 ${cell.date} ${habit.title}`
                                        : `打卡 ${cell.date} ${habit.title}`
                                    }
                                    title={
                                      status === 'done'
                                        ? '点击撤销打卡'
                                        : '点击快速打卡'
                                    }
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void markOccurrence(
                                        habit,
                                        cell.date,
                                        nextCheckStatus(status),
                                      );
                                    }}
                                  >
                                    {status === 'done'
                                      ? '✓'
                                      : status === 'skipped'
                                        ? '–'
                                        : '○'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={`habit-calendar-marker-open${canMarkCell ? '' : ' is-full'}`}
                                  onClick={() =>
                                    showAgenda(cell.date, habit.id)
                                  }
                                >
                                  {!canMarkCell && status && (
                                    <span aria-hidden="true">
                                      {status === 'done' ? '✓' : '–'}
                                    </span>
                                  )}
                                  <span>{habit.title}</span>
                                </button>
                              </div>
                            );
                          })}
                          {entries.length > visibleLimit && (
                            <button
                              type="button"
                              className="task-calendar-more"
                              onClick={(event) => {
                                event.stopPropagation();
                                showAgenda(cell.date);
                              }}
                            >
                              +{entries.length - visibleLimit} 项
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {calendarPanelOpen && (
                <aside
                  ref={agendaRef}
                  className="task-calendar-agenda"
                  aria-label="当天打卡"
                >
                  <div className="task-calendar-agenda-head">
                    <div>
                      <strong>{formatAgendaDay(selectedDate)}</strong>
                      <small>
                        {selectedDate <= today && selectedDateHabits.length > 0
                          ? `已完成 ${selectedDateDoneCount} / ${selectedDateHabits.length} 项`
                          : `${selectedDateHabits.length} 项习惯`}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="task-panel-close"
                      aria-label="关闭当天打卡"
                      onClick={() => setCalendarPanelOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  {selectedDate >= today && (
                    <div className="task-agenda-actions">
                      <button
                        type="button"
                        onClick={() =>
                          openQuickAdd({ startDate: selectedDate })
                        }
                      >
                        <span aria-hidden="true">+</span>
                        从该日起新建习惯
                      </button>
                    </div>
                  )}
                  <div className="task-calendar-agenda-list">
                    {selectedDate > today && (
                      <p className="t-panel-empty">
                        到达当天即可点击复选框打卡。
                      </p>
                    )}
                    {!hasLoadedDate(selectedDate) ? (
                      <p className="t-panel-empty" role="status">
                        {error ? '读取失败' : '正在读取…'}
                      </p>
                    ) : selectedDateHabits.length ? (
                      selectedDateHabits.map((h) =>
                        renderCheckCard(h, selectedDate),
                      )
                    ) : (
                      <p className="t-panel-empty">
                        这一天没有计划打卡的习惯。
                      </p>
                    )}
                  </div>
                </aside>
              )}
            </div>
          </section>
        ) : view === 'today' ? (
          <div className="t-scroll-surface">
            <div className="t-list-container">
              {!hasLoadedDate(today) ? (
                <div className="t-empty-state" role="status">
                  {error ? '今日打卡读取失败。' : '正在读取今日打卡…'}
                </div>
              ) : todayHabits.length ? (
                <>
                  {todayPending.length > 0 && (
                    <section className="t-panel">
                      <TaskSectionHeader
                        title={`待打卡 · ${formatAgendaDay(today)}`}
                        count={todayPending.length}
                        unit="习惯"
                        collapsible
                        expanded={!collapsedSections.has('today-pending')}
                        onToggle={() => toggleSection('today-pending')}
                        onAdd={() => openQuickAdd({ label: '今日' })}
                        addLabel="快速添加习惯"
                      />
                      {!collapsedSections.has('today-pending') && (
                        <div className="t-panel-list">
                          {todayPending.map((h) => renderCheckCard(h, today))}
                        </div>
                      )}
                    </section>
                  )}
                  {todayRecorded.length > 0 && (
                    <section className="t-panel">
                      <TaskSectionHeader
                        title="已记录"
                        count={todayRecorded.length}
                        unit="习惯"
                        collapsible
                        expanded={!collapsedSections.has('today-recorded')}
                        onToggle={() => toggleSection('today-recorded')}
                        onAdd={
                          todayPending.length === 0
                            ? () => openQuickAdd({ label: '今日' })
                            : undefined
                        }
                        addLabel="快速添加习惯"
                      />
                      {!collapsedSections.has('today-recorded') && (
                        <div className="t-panel-list">
                          {todayRecorded.map((h) => renderCheckCard(h, today))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              ) : (
                <div className="t-empty-state">
                  <span>
                    {query || categoryFilter !== 'all'
                      ? '当前搜索或分类下没有今日习惯。'
                      : '今天没有计划打卡的习惯。'}
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {(query || categoryFilter !== 'all') && (
                      <button
                        type="button"
                        className="t-btn"
                        onClick={() => {
                          setQuery('');
                          setCategoryFilter('all');
                        }}
                      >
                        清除筛选
                      </button>
                    )}
                    <button
                      type="button"
                      className="t-btn-primary"
                      onClick={() => openQuickAdd({ label: '今日' })}
                    >
                      + 新建习惯
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="t-scroll-surface">
            <div className="t-list-container">
              {libraryActive.length || libraryPaused.length ? (
                <>
                  {libraryActive.length > 0 && (
                    <section className="t-panel">
                      <TaskSectionHeader
                        title="启用中的习惯"
                        count={libraryActive.length}
                        unit="习惯"
                        collapsible
                        expanded={!collapsedSections.has('library-active')}
                        onToggle={() => toggleSection('library-active')}
                        onAdd={() => openQuickAdd()}
                        addLabel="快速添加习惯"
                      />
                      {!collapsedSections.has('library-active') && (
                        <div className="t-panel-list">
                          {libraryActive.map(renderManageCard)}
                        </div>
                      )}
                    </section>
                  )}
                  {libraryPaused.length > 0 && (
                    <section className="t-panel">
                      <TaskSectionHeader
                        title="已暂停"
                        count={libraryPaused.length}
                        unit="习惯"
                        collapsible
                        expanded={!collapsedSections.has('library-paused')}
                        onToggle={() => toggleSection('library-paused')}
                      />
                      {!collapsedSections.has('library-paused') && (
                        <div className="t-panel-list">
                          {libraryPaused.map(renderManageCard)}
                        </div>
                      )}
                    </section>
                  )}
                </>
              ) : (
                <div className="t-empty-state">
                  <span>当前范围内没有习惯。</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {(query || categoryFilter !== 'all') && (
                      <button
                        type="button"
                        className="t-btn"
                        onClick={() => {
                          setQuery('');
                          setCategoryFilter('all');
                        }}
                      >
                        清除筛选
                      </button>
                    )}
                    <button
                      type="button"
                      className="t-btn-primary"
                      onClick={() => openQuickAdd()}
                    >
                      + 新建习惯
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {draft && (
        <HabitEditorModal
          draft={draft}
          categories={snapshot.categories}
          today={today}
          saving={saving}
          error={draftError}
          onChange={setDraft}
          onSubmit={(event) => void saveDraft(event)}
          onDelete={() =>
            void deleteHabit({
              id: draft.id!,
              title: draft.title.trim() || '未命名习惯',
            })
          }
          onClose={() => setDraft(null)}
        />
      )}

      {shortcutsHelpOpen && (
        <HabitShortcutsModal onClose={() => setShortcutsHelpOpen(false)} />
      )}

      {confirmDialog}
    </div>
  );
}
