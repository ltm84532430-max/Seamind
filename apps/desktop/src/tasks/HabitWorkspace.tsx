import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { habitApi, TASKS_CHANGED_EVENT } from './task-api';
import HabitStatistics from './HabitStatistics';
import {
  compareHabitsByCategory,
  countPendingDueHabits,
  habitCategoryColor,
  isHabitDueOn,
  nextCheckStatus,
  nextHabitDueOnOrAfter,
  normalizeHabitScope,
} from './habit-list-model';
import { useConfirmDialog } from './ConfirmDialog';
import {
  RailClockIcon,
  RailFolderIcon,
  RailListIcon,
  RailPlusIcon,
  RailSunIcon,
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import type {
  Habit,
  HabitCategory,
  HabitOccurrence,
  HabitOccurrenceStatus,
  HabitSnapshot,
} from './types';
import {
  computeCalendarCellVisibleCount,
  localToday,
  CALENDAR_WEEKDAYS,
  formatAgendaDay,
  monthGrid,
  parseDateKey,
  shiftedDateByDays,
  weekGrid,
} from './calendar-model';
import WorkspaceCalendarNav from './WorkspaceCalendarNav';
import WorkspaceDatePicker from './WorkspaceDatePicker';
import {
  WorkspaceMenu,
  WorkspaceNotice,
  WorkspaceToolbar,
} from './WorkspaceControls';
import { useTaskSidebarLayout } from './useTaskSidebarLayout';
import { useCalendarRowHeight } from './useCalendarRowHeight';
import './habit-workspace.css';

type HabitView = 'today' | 'calendar' | 'stats' | 'library';
type HabitUiState = {
  category: string;
  view: HabitView;
  query: string;
  calendarMode: 'month' | 'week';
};
type HabitDraft = {
  id: string | null;
  title: string;
  note: string;
  categoryId: string;
  repeatMode: 'daily' | 'interval';
  intervalDays: number;
  startDate: string;
  active: boolean;
};

const EMPTY_SNAPSHOT: HabitSnapshot = {
  categories: [],
  habits: [],
  occurrences: [],
};
const HABIT_UI_KEY = 'seamind:habit-ui:v1';
const HABIT_SIDEBAR_COLLAPSED_KEY = 'seamind:habit-sidebar-collapsed:v1';
type HabitCalendarMode = 'month' | 'week';

function readHabitSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(HABIT_SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHabitSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(HABIT_SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage may be unavailable.
  }
}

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
      calendarMode:
        saved.calendarMode === 'week' ? ('week' as const) : ('month' as const),
    };
  } catch {
    return fallback;
  }
}

function occurrenceKey(habitId: string, date: string) {
  return `${habitId}:${date}`;
}

function repeatLabel(intervalDays: number) {
  return intervalDays === 1 ? '每天' : `每 ${intervalDays} 天`;
}

function formatDate(value: string) {
  const parsed = parseDateKey(value);
  return parsed ? `${parsed.month}月${parsed.day}日` : value;
}

function formatCompletionTime(timestamp: number) {
  return new Date(timestamp * 1000).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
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

function HabitCheckRow({
  habit,
  categoryName,
  categoryColor,
  occurrence,
  canMark,
  busy,
  targeted,
  onMark,
}: {
  habit: Habit;
  categoryName: string;
  categoryColor: string | null;
  occurrence?: HabitOccurrence;
  canMark: boolean;
  busy: boolean;
  targeted: boolean;
  onMark(status: HabitOccurrenceStatus | null): void;
}) {
  const status = occurrence?.status;
  const checkLabel =
    status === 'done' ? '撤销打卡 ' + habit.title : '打卡 ' + habit.title;
  const statusText =
    status === 'done'
      ? '已完成'
      : status === 'skipped'
        ? '已跳过'
        : canMark
          ? '待打卡'
          : habit.active
            ? '待到日期'
            : '已暂停';

  return (
    <article
      className={`habit-check-row${status === 'done' ? ' is-done' : ''}${status === 'skipped' ? ' is-skipped' : ''}${targeted ? ' is-targeted' : ''}${canMark ? '' : ' is-readonly'}`}
      data-habit-agenda={habit.id}
    >
      <div className="habit-row-main">
        <div className="habit-row-title-line">
          <strong>{habit.title}</strong>
          <span
            className="habit-category-badge"
            style={
              categoryColor
                ? { borderColor: categoryColor, color: categoryColor }
                : undefined
            }
          >
            {categoryName}
          </span>
        </div>
        {habit.note && (
          <p className="habit-row-note" title={habit.note}>
            {habit.note}
          </p>
        )}
        <div className="habit-row-meta">
          <span
            className={
              'task-state-chip' + (status === 'done' ? ' is-done' : '')
            }
          >
            {statusText}
          </span>
          <span>{repeatLabel(habit.intervalDays)}</span>
          {status === 'done' && occurrence?.completedAt != null && (
            <span>记录于 {formatCompletionTime(occurrence.completedAt)}</span>
          )}
        </div>
      </div>
      {canMark && (
        <div className="habit-check-actions">
          <button
            type="button"
            className={
              'habit-record-action' + (status === 'done' ? ' is-done' : '')
            }
            aria-pressed={status === 'done'}
            aria-label={checkLabel}
            disabled={busy}
            onClick={() => onMark(nextCheckStatus(status))}
          >
            {busy ? '保存中…' : status === 'done' ? '撤销打卡' : '打卡'}
          </button>
          <WorkspaceMenu label={`${habit.title}的更多操作`}>
            {status !== 'skipped' && (
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => onMark('skipped')}
              >
                跳过
              </button>
            )}
            {status != null && (
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => onMark(null)}
              >
                撤销
              </button>
            )}
          </WorkspaceMenu>
        </div>
      )}
    </article>
  );
}

function HabitDefinitionRow({
  habit,
  categoryName,
  categoryColor,
  nextDue,
  busy,
  onEdit,
  onSetActive,
  onDelete,
}: {
  habit: Habit;
  categoryName: string;
  categoryColor: string | null;
  nextDue: string;
  busy: boolean;
  onEdit(): void;
  onSetActive(active: boolean): void;
  onDelete(): void;
}) {
  return (
    <article
      className={`habit-definition-row${!habit.active ? ' is-paused' : ''}`}
    >
      <button type="button" className="habit-definition-open" onClick={onEdit}>
        <span className="habit-row-title-line">
          <strong>{habit.title}</strong>
          <span
            className="habit-category-badge"
            style={
              categoryColor
                ? { borderColor: categoryColor, color: categoryColor }
                : undefined
            }
          >
            {categoryName}
          </span>
        </span>
        {habit.note && (
          <span className="habit-row-note" title={habit.note}>
            {habit.note}
          </span>
        )}
        <span className="habit-row-meta">
          <span>{repeatLabel(habit.intervalDays)}</span>
          <span>下次 {formatDate(nextDue)}</span>
        </span>
      </button>
      <WorkspaceMenu label={habit.title + '的更多操作'}>
        <button type="button" role="menuitem" disabled={busy} onClick={onEdit}>
          编辑习惯
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={busy}
          onClick={() => onSetActive(!habit.active)}
        >
          {habit.active ? '暂停' : '启用'}
        </button>
        <button
          type="button"
          role="menuitem"
          className="workspace-menu-danger"
          disabled={busy}
          onClick={onDelete}
        >
          删除习惯
        </button>
      </WorkspaceMenu>
    </article>
  );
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
  const [draft, setDraft] = useState<HabitDraft | null>(null);
  const [draftError, setDraftError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingKeysRef = useRef(new Set<string>());
  const [savingKeys, setSavingKeys] = useState<Set<string>>(() => new Set());
  const [newCategory, setNewCategory] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    readHabitSidebarCollapsed,
  );
  const { askConfirm, confirmDialog } = useConfirmDialog();
  const openDraftModal = useCallback((nextDraft: HabitDraft) => {
    setDraftError('');
    setDraft(nextDraft);
  }, []);
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((current) => {
      const next = !current;
      writeHabitSidebarCollapsed(next);
      return next;
    });
  }, []);

  const sidebar = useTaskSidebarLayout(
    compactSidebar,
    sidebarCollapsed,
    toggleSidebarCollapsed,
  );
  useSidebarCollapseShortcut(sidebar.toggle, active);
  const selectView = (next: HabitView) => {
    setView(next);
    sidebar.closeOverlay();
  };
  const selectCategory = (id: string) => {
    setCategoryFilter(id);
    sidebar.closeOverlay();
  };
  const clearFilters = () => {
    setQuery('');
    setCategoryFilter('all');
  };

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
      // 禁用存储时仍保留当前工作台状态。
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
    let clockCheckTimer = 0;
    let resumeRefreshTimer = 0;

    const syncLocalDate = () => {
      const currentDate = localToday();
      const previousDate = todayRef.current;
      if (currentDate === previousDate) return false;

      // 到期状态由本地日期计算；跨日只刷新快照，保留每一天独立的打卡历史。
      todayRef.current = currentDate;
      setToday(currentDate);
      setSelectedDate((selected) =>
        selected === previousDate ? currentDate : selected,
      );
      return true;
    };

    const scheduleMidnightCheck = () => {
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
      );
      midnightTimer = window.setTimeout(
        () => {
          syncLocalDate();
          scheduleMidnightCheck();
        },
        Math.max(1_000, nextMidnight.getTime() - now.getTime() + 50),
      );
    };

    const refreshOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (syncLocalDate()) return;
      window.clearTimeout(resumeRefreshTimer);
      resumeRefreshTimer = window.setTimeout(() => {
        void reloadRef.current?.();
      }, 150);
    };

    // 午夜定时器处理正常跨日；焦点/可见性事件处理休眠恢复，轮询兜底系统时钟调整。
    scheduleMidnightCheck();
    clockCheckTimer = window.setInterval(syncLocalDate, 30_000);
    window.addEventListener('focus', refreshOnReturn);
    window.addEventListener('pageshow', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);

    return () => {
      window.clearTimeout(midnightTimer);
      window.clearInterval(clockCheckTimer);
      window.clearTimeout(resumeRefreshTimer);
      window.removeEventListener('focus', refreshOnReturn);
      window.removeEventListener('pageshow', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, []);

  const categoriesById = useMemo(
    () =>
      new Map(snapshot.categories.map((category) => [category.id, category])),
    [snapshot.categories],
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
  const activeHabits = useMemo(
    () =>
      snapshot.habits.filter(
        (habit) =>
          habit.active &&
          (categoryFilter === 'all' || habit.categoryId === categoryFilter),
      ),
    [categoryFilter, snapshot.habits],
  );
  const term = query.trim().toLocaleLowerCase();
  const searchedHabits = snapshot.habits.filter(
    (habit) =>
      (categoryFilter === 'all' || habit.categoryId === categoryFilter) &&
      (!term ||
        `${habit.title} ${habit.note ?? ''}`
          .toLocaleLowerCase()
          .includes(term)),
  );
  const searchedActiveHabits = activeHabits.filter(
    (habit) =>
      !term ||
      `${habit.title} ${habit.note ?? ''}`.toLocaleLowerCase().includes(term),
  );
  const todayDue = searchedActiveHabits.filter((habit) =>
    isHabitDueOn(habit, today),
  );
  const todayDone = todayDue.filter(
    (habit) =>
      occurrencesByKey.get(occurrenceKey(habit.id, today))?.status === 'done',
  ).length;
  const todayPendingCount = useMemo(
    () => countPendingDueHabits(snapshot, today),
    [snapshot, today],
  );
  const sortHabits = useCallback(
    (habits: Habit[]) =>
      [...habits].sort((left, right) =>
        compareHabitsByCategory(snapshot.categories, left, right),
      ),
    [snapshot.categories],
  );
  const todayHabits = sortHabits(todayDue);
  const libraryActive = sortHabits(
    searchedHabits.filter((habit) => habit.active),
  );
  const libraryPaused = sortHabits(
    searchedHabits.filter((habit) => !habit.active),
  );
  const calendarHabits = searchedHabits;
  const hasHabitEntryOn = useCallback(
    (habit: Habit, date: string) =>
      (habit.active && isHabitDueOn(habit, date)) ||
      occurrencesByKey.has(occurrenceKey(habit.id, date)),
    [occurrencesByKey],
  );
  const statisticsHabitIds = searchedHabits.map((habit) => habit.id);
  const selectedDateHabits = sortHabits(
    calendarHabits.filter((habit) => hasHabitEntryOn(habit, selectedDate)),
  );
  const todayPending = todayHabits.filter(
    (habit) => !occurrencesByKey.has(occurrenceKey(habit.id, today)),
  );
  const todayRecorded = todayHabits.filter((habit) =>
    occurrencesByKey.has(occurrenceKey(habit.id, today)),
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
        '[data-habit-agenda="' + CSS.escape(agendaFocusId) + '"]',
      )
      ?.scrollIntoView({ block: 'nearest' });
  }, [agendaFocusId, selectedDate, view, calendarPanelOpen]);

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
      setNotice(draft.id ? '习惯已更新。' : '习惯已创建。');
    } catch (reason) {
      setDraftError(errorText(reason));
    } finally {
      setSaving(false);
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
      setDraft((current) => (current?.id === habit.id ? null : current));
      setNotice(`已删除习惯「${habit.title}」。`);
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
    savingKeysRef.current.add(key);
    setSavingKeys(new Set(savingKeysRef.current));
    setError('');
    try {
      await habitApi.setOccurrence({ habitId: habit.id, dueDate, status });
      await reloadRef.current?.();
      setNotice(
        status === 'done'
          ? '已打卡「' + habit.title + '」'
          : status === 'skipped'
            ? '已跳过「' + habit.title + '」'
            : '已撤销「' + habit.title + '」的记录',
      );
    } catch (reason) {
      setError(errorText(reason));
      setMarkRetry({ habitId: habit.id, date: dueDate, status });
    } finally {
      savingKeysRef.current.delete(key);
      setSavingKeys(new Set(savingKeysRef.current));
    }
  };

  const setHabitActive = async (habit: Habit, active: boolean) => {
    try {
      await habitApi.setActive(habit.id, active);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const createCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newCategory.trim() || savingCategory) return;
    setSavingCategory(true);
    try {
      const category = await habitApi.saveCategory({ name: newCategory });
      setNewCategory('');
      setCategoryFilter(category.id);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSavingCategory(false);
    }
  };

  const deleteCategory = async (category: HabitCategory) => {
    if (category.isBuiltin) return;
    const confirmed = await askConfirm({
      title: '删除分类',
      message: `删除“${category.name}”分类？原有习惯会保留在未分类中。`,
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

  const renderCheckRow = (habit: Habit, date: string) => {
    const key = occurrenceKey(habit.id, date);
    return (
      <HabitCheckRow
        key={key}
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
        onMark={(status) => void markOccurrence(habit, date, status)}
      />
    );
  };

  const renderDefinitionRow = (habit: Habit) => (
    <HabitDefinitionRow
      key={habit.id}
      habit={habit}
      categoryName={categoryNameOf(habit)}
      categoryColor={habitCategoryColor(habit.categoryId, snapshot.categories)}
      nextDue={nextHabitDueOnOrAfter(habit, today)}
      busy={saving}
      onEdit={() => openDraftModal(habitDraft(habit))}
      onSetActive={(active) => void setHabitActive(habit, active)}
      onDelete={() => void deleteHabit(habit)}
    />
  );

  const newHabit = () => {
    const initial = habitDraft(
      undefined,
      view === 'calendar' && selectedDate >= today ? selectedDate : today,
    );
    openDraftModal({
      ...initial,
      categoryId: categoryFilter === 'all' ? '' : categoryFilter,
    });
  };
  const navigationItems = [
    {
      key: 'today',
      label: '今日打卡',
      count: todayDue.length,
      icon: <RailSunIcon />,
    },
    { key: 'calendar', label: '打卡日历', icon: <RailClockIcon /> },
    { key: 'stats', label: '习惯统计', icon: <RailListIcon /> },
    {
      key: 'library',
      label: '管理习惯',
      count: searchedHabits.length,
      icon: <RailFolderIcon />,
    },
  ] as const;
  const categoryTitle =
    categoryFilter === 'all'
      ? '全部分类'
      : (categoriesById.get(categoryFilter)?.name ?? '所选分类');

  return (
    <div
      className="task-workspace habit-workspace"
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
      {sidebar.showRail && (
        <aside
          className="task-sidebar habit-sidebar is-collapsed"
          id="habit-sidebar-rail"
          aria-label="习惯导航"
        >
          <WorkspaceSidebarRail
            ariaLabel="已收起的习惯导航"
            expandTitle="展开习惯侧栏 (快捷键 Ctrl+B)"
            expandAriaLabel="展开习惯侧栏"
            ariaControls="habit-sidebar"
            headerHeight={48}
            onExpand={sidebar.expand}
            sections={[
              {
                key: 'views',
                items: navigationItems.map((item) => ({
                  ...item,
                  active: view === item.key,
                  dot: item.key === 'today' && todayPendingCount > 0,
                  onClick: () => selectView(item.key),
                })),
              },
              {
                key: 'categories',
                items: [
                  {
                    key: 'cat-all',
                    label: '全部分类',
                    active: categoryFilter === 'all',
                    icon: <RailFolderIcon />,
                    onClick: () => selectCategory('all'),
                  },
                  ...snapshot.categories.map((category) => {
                    const count = snapshot.habits.filter(
                      (habit) =>
                        habit.categoryId === category.id &&
                        (view === 'today'
                          ? habit.active && isHabitDueOn(habit, today)
                          : true) &&
                        (!term ||
                          `${habit.title} ${habit.note ?? ''}`
                            .toLocaleLowerCase()
                            .includes(term)),
                    ).length;
                    return {
                      key: `cat:${category.id}`,
                      label: `${category.name} (${count})`,
                      active: categoryFilter === category.id,
                      thumb: {
                        name: category.name,
                        shape: 'square' as const,
                        tone: 'index' as const,
                      },
                      onClick: () => selectCategory(category.id),
                    };
                  }),
                ],
              },
            ]}
            footerItems={[
              {
                key: 'new-habit',
                label: '新建习惯',
                icon: <RailPlusIcon />,
                onClick: newHabit,
              },
            ]}
          />
        </aside>
      )}
      {sidebar.overlay && (
        <button
          type="button"
          className="task-sidebar-scrim"
          tabIndex={-1}
          aria-label="关闭习惯导航"
          onClick={sidebar.closeOverlay}
        />
      )}
      {sidebar.showSidebar && (
        <aside
          className={
            'task-sidebar habit-sidebar' +
            (sidebar.overlay ? ' is-overlay' : '')
          }
          id="habit-sidebar"
          aria-label="习惯导航"
        >
          <header className="task-sidebar-heading">
            <div className="task-sidebar-title">习惯</div>
            <SidebarCollapseButton
              collapsed={false}
              title="收起习惯侧栏 (快捷键 Ctrl+B)"
              ariaLabel="收起习惯侧栏"
              ariaControls="habit-sidebar"
              className="task-sidebar-toggle"
              onClick={sidebar.toggle}
            />
          </header>
          {navigationItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={
                'task-filter' + (view === item.key ? ' is-active' : '')
              }
              aria-pressed={view === item.key}
              onClick={() => selectView(item.key)}
            >
              <span>{item.label}</span>
              {'count' in item && <span>{item.count}</span>}
            </button>
          ))}
          <div className="habit-category-heading">
            <span className="task-section-label">分类</span>
            <button
              type="button"
              className="habit-category-reset"
              disabled={categoryFilter === 'all'}
              onClick={() => selectCategory('all')}
            >
              全部分类
            </button>
          </div>
          <div className="task-plan-list habit-category-list">
            {snapshot.categories.map((category) => {
              const categoryColor = habitCategoryColor(
                category.id,
                snapshot.categories,
              );
              const count = snapshot.habits.filter(
                (habit) =>
                  habit.categoryId === category.id &&
                  (view === 'today'
                    ? habit.active && isHabitDueOn(habit, today)
                    : true) &&
                  (!term ||
                    `${habit.title} ${habit.note ?? ''}`
                      .toLocaleLowerCase()
                      .includes(term)),
              ).length;
              return (
                <div className="habit-category-row" key={category.id}>
                  <button
                    type="button"
                    className={`task-filter${categoryFilter === category.id ? ' is-active' : ''}`}
                    aria-pressed={categoryFilter === category.id}
                    onClick={() => selectCategory(category.id)}
                  >
                    <span className="habit-category-name">
                      <span
                        className="habit-category-mark"
                        style={
                          categoryColor
                            ? { backgroundColor: categoryColor }
                            : undefined
                        }
                      />
                      {category.name}
                    </span>
                    <span>{count}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </aside>
      )}

      <main className="task-main habit-main">
        <WorkspaceToolbar
          mode="habits"
          pendingHabits={todayPendingCount}
          onSwitch={onShowTasks}
          query={query}
          onQueryChange={setQuery}
          onCreate={newHabit}
        />
        <div className="task-scope-bar habit-scope-bar">
          <div className="task-scope-heading">
            <h1>{navigationItems.find((item) => item.key === view)?.label}</h1>
            <span>
              {view === 'today'
                ? [
                    formatAgendaDay(today),
                    categoryFilter !== 'all' ? categoryTitle : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : categoryTitle}
            </span>
          </div>
          {view === 'today' && (
            <div className="habit-today-progress">
              <span aria-live="polite">
                已打卡 {todayDone} / {todayDue.length}
              </span>
              {todayDue.length > 0 && (
                <progress
                  aria-label="今日习惯打卡进度"
                  value={todayDone}
                  max={todayDue.length}
                />
              )}
            </div>
          )}
        </div>

        <WorkspaceNotice
          error
          message={error}
          onDismiss={() => setError('')}
          action={
            markRetry && hasLoadedDate(markRetry.date) ? (
              <button
                type="button"
                onClick={() => {
                  const habit = snapshot.habits.find(
                    (item) => item.id === markRetry.habitId,
                  );
                  if (habit)
                    void markOccurrence(
                      habit,
                      markRetry.date,
                      markRetry.status,
                    );
                }}
              >
                重试
              </button>
            ) : (
              <button type="button" onClick={() => void reload()}>
                重试读取
              </button>
            )
          }
        />
        <WorkspaceNotice message={notice} onDismiss={() => setNotice('')} />

        {loading ? (
          <div className="task-empty" role="status">
            正在加载习惯…
          </div>
        ) : !loadedSnapshot ? (
          <div className="task-empty">
            习惯数据暂未读取。{' '}
            <button type="button" onClick={() => void reload()}>
              重试
            </button>
          </div>
        ) : view === 'stats' ? (
          <HabitStatistics
            today={today}
            categoryFilter={categoryFilter}
            habitIds={statisticsHabitIds}
            onSelectDate={(date) => {
              showAgenda(date);
              setView('calendar');
            }}
          />
        ) : view === 'calendar' ? (
          <section
            className={
              'task-calendar habit-calendar' +
              (calendarMode === 'week' ? ' is-week' : '')
            }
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
                  {calendarPanelOpen ? '收起当天打卡' : '查看当天打卡'}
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
                      calendarHabits.filter((habit) =>
                        hasHabitEntryOn(habit, cell.date),
                      ),
                    );
                    const visibleLimit = computeCalendarCellVisibleCount(
                      calendarMode,
                      calendarRowHeight,
                      entries.length,
                    );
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
                          <button
                            type="button"
                            className="task-calendar-day-number"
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
                            const markerTitle = `${habit.title} · ${status === 'done' ? '已完成' : status === 'skipped' ? '已跳过' : habit.active ? (cell.date > today ? '待到日期' : '待打卡') : '已暂停'}`;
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
                                title={markerTitle}
                              >
                                <button
                                  type="button"
                                  className="habit-calendar-marker-open"
                                  onClick={() =>
                                    showAgenda(cell.date, habit.id)
                                  }
                                >
                                  {status && (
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
                              title="展开查看这一天"
                              onClick={(event) => {
                                event.stopPropagation();
                                showAgenda(cell.date);
                              }}
                            >
                              另有 {entries.length - visibleLimit} 项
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
                  className="task-calendar-agenda habit-agenda"
                  aria-label="当天打卡"
                >
                  <div className="task-calendar-agenda-head">
                    <strong>{formatAgendaDay(selectedDate)}</strong>
                    <button
                      type="button"
                      className="task-panel-close"
                      aria-label="关闭当天打卡"
                      onClick={() => setCalendarPanelOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="task-calendar-agenda-list">
                    {selectedDate > today && (
                      <p className="task-muted">
                        可以查看计划，到了当天即可打卡。
                      </p>
                    )}
                    {!hasLoadedDate(selectedDate) ? (
                      <p className="task-muted" role="status">
                        {error ? '当天打卡读取失败。' : '正在读取当天打卡…'}
                      </p>
                    ) : selectedDateHabits.length ? (
                      selectedDateHabits.map((habit) =>
                        renderCheckRow(habit, selectedDate),
                      )
                    ) : (
                      <p className="task-muted">这一天没有计划打卡的习惯。</p>
                    )}
                  </div>
                </aside>
              )}
            </div>
          </section>
        ) : (
          <section className="habit-list-view">
            {view === 'library' && (
              <details className="habit-category-admin">
                <summary>管理分类</summary>
                <div className="habit-category-admin-body">
                  {snapshot.categories.map((category) => (
                    <div className="habit-category-admin-row" key={category.id}>
                      <span>{category.name}</span>
                      {!category.isBuiltin && (
                        <button
                          type="button"
                          onClick={() => void deleteCategory(category)}
                        >
                          删除
                        </button>
                      )}
                    </div>
                  ))}
                  <form
                    className="habit-category-admin-create"
                    onSubmit={createCategory}
                  >
                    <input
                      aria-label="新分类名称"
                      maxLength={32}
                      placeholder="新分类名称"
                      value={newCategory}
                      onChange={(event) => setNewCategory(event.target.value)}
                    />
                    <button
                      type="submit"
                      disabled={savingCategory || !newCategory.trim()}
                    >
                      添加
                    </button>
                  </form>
                </div>
              </details>
            )}
            <div className="habit-list">
              {view === 'today' ? (
                !hasLoadedDate(today) ? (
                  <div className="task-empty" role="status">
                    {error ? '今日打卡读取失败。' : '正在读取今日打卡…'}
                  </div>
                ) : todayHabits.length ? (
                  <>
                    {todayPending.length > 0 && (
                      <details className="habit-check-group" open>
                        <summary>
                          待打卡 <span>{todayPending.length}</span>
                        </summary>
                        {todayPending.map((habit) =>
                          renderCheckRow(habit, today),
                        )}
                      </details>
                    )}
                    {todayRecorded.length > 0 && (
                      <details className="habit-check-group" open>
                        <summary>
                          已记录 <span>{todayRecorded.length}</span>
                        </summary>
                        {todayRecorded.map((habit) =>
                          renderCheckRow(habit, today),
                        )}
                      </details>
                    )}
                  </>
                ) : (
                  <div className="task-empty">
                    {query || categoryFilter !== 'all'
                      ? '当前搜索或分类下没有今日习惯。'
                      : '今天没有计划打卡的习惯。'}
                    <button
                      type="button"
                      onClick={
                        query || categoryFilter !== 'all'
                          ? clearFilters
                          : newHabit
                      }
                    >
                      {query || categoryFilter !== 'all'
                        ? '清除筛选'
                        : '+ 新建习惯'}
                    </button>
                  </div>
                )
              ) : libraryActive.length || libraryPaused.length ? (
                <>
                  {libraryActive.map((habit) => renderDefinitionRow(habit))}
                  {libraryPaused.length > 0 && (
                    <div className="habit-library-paused">
                      <header>
                        <strong>已暂停</strong>
                        <span>{libraryPaused.length}</span>
                      </header>
                      {libraryPaused.map((habit) => renderDefinitionRow(habit))}
                    </div>
                  )}
                </>
              ) : (
                <div className="task-empty">
                  当前范围内没有习惯。
                  {(query || categoryFilter !== 'all') && (
                    <button type="button" onClick={clearFilters}>
                      清除筛选
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {draft && (
        <div
          className="task-modal-backdrop habit-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) setDraft(null);
          }}
        >
          <form
            className="task-modal habit-modal"
            onSubmit={(event) => void saveDraft(event)}
            role="dialog"
            aria-modal="true"
            aria-label={draft.id ? '编辑习惯' : '新建习惯'}
          >
            <header>
              <strong>{draft.id ? '编辑习惯' : '新建习惯'}</strong>
              <button
                type="button"
                disabled={saving}
                onClick={() => setDraft(null)}
              >
                关闭
              </button>
            </header>
            <div className="task-modal-body">
              <label>
                名称
                <input
                  autoFocus
                  required
                  maxLength={120}
                  value={draft.title}
                  onChange={(event) =>
                    setDraft({ ...draft, title: event.target.value })
                  }
                />
              </label>
              <div className="task-form-row">
                <label>
                  分类
                  <select
                    value={draft.categoryId}
                    onChange={(event) =>
                      setDraft({ ...draft, categoryId: event.target.value })
                    }
                  >
                    <option value="">未分类</option>
                    {snapshot.categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="task-date-form-field">
                  <span>开始日期</span>
                  <WorkspaceDatePicker
                    label="开始日期"
                    value={draft.startDate}
                    today={today}
                    onChange={(date) => {
                      if (date)
                        setDraft(
                          (current) =>
                            current && { ...current, startDate: date },
                        );
                    }}
                  />
                </div>
              </div>
              <div className="task-form-row habit-repeat-row">
                <label>
                  重复周期
                  <select
                    value={draft.repeatMode}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        repeatMode: event.target
                          .value as HabitDraft['repeatMode'],
                      })
                    }
                  >
                    <option value="daily">每天</option>
                    <option value="interval">每隔几天</option>
                  </select>
                </label>
                {draft.repeatMode === 'interval' && (
                  <label>
                    间隔天数
                    <input
                      type="number"
                      min="2"
                      max="365"
                      required
                      value={draft.intervalDays}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          intervalDays: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                )}
              </div>
              <label className="habit-draft-active">
                <input
                  type="checkbox"
                  checked={draft.active}
                  onChange={(event) =>
                    setDraft({ ...draft, active: event.target.checked })
                  }
                />
                启用
              </label>
              <label>
                备注
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={draft.note}
                  onChange={(event) =>
                    setDraft({ ...draft, note: event.target.value })
                  }
                />
              </label>
              {draftError && (
                <div className="task-error" role="alert">
                  {draftError}
                </div>
              )}
            </div>
            <footer>
              {draft.id && (
                <button
                  type="button"
                  className="task-danger habit-modal-delete"
                  disabled={saving}
                  onClick={() =>
                    void deleteHabit({
                      id: draft.id!,
                      title: draft.title.trim() || '未命名习惯',
                    })
                  }
                >
                  删除习惯
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => setDraft(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="task-primary"
                disabled={saving || !draft.title.trim() || !draft.startDate}
              >
                {saving ? '保存中…' : '保存习惯'}
              </button>
            </footer>
          </form>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
