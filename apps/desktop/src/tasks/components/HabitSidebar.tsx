import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  RailClockIcon,
  RailFolderIcon,
  RailListIcon,
  RailPlusIcon,
  RailSunIcon,
  SidebarCollapseButton,
  WorkspaceSidebarRail,
} from '../../components/WorkspaceSidebarRail';
import { habitCategoryColor, isHabitDueOn } from '../habit-list-model';
import type { Habit, HabitCategory } from '../types';
import {
  IconCalendar,
  IconCheckCircle,
  IconClock,
  IconMatrix,
  IconPlus,
} from './TaskIcons';

export type HabitView = 'today' | 'calendar' | 'stats' | 'library';

interface Props {
  showRail: boolean;
  showSidebar: boolean;
  overlay: boolean;
  view: HabitView;
  categoryFilter: string;
  today: string;
  term: string;
  todayDueCount: number;
  todayPendingCount: number;
  totalHabitCount: number;
  categories: readonly HabitCategory[];
  habits: readonly Habit[];
  savingCategory: boolean;
  onExpand(): void;
  onToggle(): void;
  onCloseOverlay(): void;
  onShowTasks(): void;
  onSelectView(view: HabitView): void;
  onSelectCategory(id: string): void;
  onCreateCategory(name: string): Promise<boolean>;
  onRenameCategory(category: HabitCategory, name: string): Promise<boolean>;
  onDeleteCategory(category: HabitCategory): void;
  onNewHabit(): void;
}

/**
 * 1:1 Mirror of TaskSidebar:
 * - Same 218px .t-sidebar shell, header title, and [任务 | 习惯] segmented switch at identical coordinates.
 * - View badges & category counts stay consistent with the active scope without collapsing on category filter.
 */
export default function HabitSidebar({
  showRail,
  showSidebar,
  overlay,
  view,
  categoryFilter,
  today,
  term,
  todayDueCount,
  todayPendingCount,
  totalHabitCount,
  categories,
  habits,
  savingCategory,
  onExpand,
  onToggle,
  onCloseOverlay,
  onShowTasks,
  onSelectView,
  onSelectCategory,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onNewHabit,
}: Props) {
  const [catOpen, setCatOpen] = useState(false);
  const [newCat, setNewCat] = useState('');
  const [renamingCatId, setRenamingCatId] = useState<string | null>(null);
  const [renameCatName, setRenameCatName] = useState('');

  const submitCategory = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = newCat.trim();
    if (!trimmed || savingCategory) return;
    if (await onCreateCategory(trimmed)) {
      setNewCat('');
      setCatOpen(false);
    }
  };

  const submitRenameCategory = async (
    event: FormEvent,
    category: HabitCategory,
  ) => {
    event.preventDefault();
    const trimmed = renameCatName.trim();
    if (!trimmed || savingCategory) return;
    if (trimmed === category.name) {
      setRenamingCatId(null);
      setRenameCatName('');
      return;
    }
    if (await onRenameCategory(category, trimmed)) {
      setRenamingCatId(null);
      setRenameCatName('');
    }
  };

  const matchesScope = (habit: Habit) =>
    (view === 'today' ? habit.active && isHabitDueOn(habit, today) : true) &&
    (!term ||
      `${habit.title} ${habit.note ?? ''}`.toLocaleLowerCase().includes(term));

  const countInCategory = (categoryId: string) =>
    habits.filter(
      (habit) => habit.categoryId === categoryId && matchesScope(habit),
    ).length;

  const allCategoriesCount = view === 'today' ? todayDueCount : totalHabitCount;

  return (
    <>
      {showRail && (
        <aside
          className="task-sidebar is-collapsed"
          id="habit-sidebar-rail"
          aria-label="习惯导航"
        >
          <WorkspaceSidebarRail
            ariaLabel="已收起的习惯导航"
            expandTitle="展开侧栏 (Ctrl+B)"
            expandAriaLabel="展开侧栏"
            ariaControls="habit-sidebar"
            headerHeight={52}
            onExpand={onExpand}
            sections={[
              {
                key: 'views',
                items: [
                  {
                    key: 'today',
                    label: `今日打卡 (${todayDueCount})`,
                    active: view === 'today',
                    icon: <RailSunIcon />,
                    dot: todayPendingCount > 0,
                    onClick: () => onSelectView('today'),
                  },
                  {
                    key: 'calendar',
                    label: '打卡日历',
                    active: view === 'calendar',
                    icon: <RailClockIcon />,
                    onClick: () => onSelectView('calendar'),
                  },
                  {
                    key: 'stats',
                    label: '习惯统计',
                    active: view === 'stats',
                    icon: <RailListIcon />,
                    onClick: () => onSelectView('stats'),
                  },
                  {
                    key: 'library',
                    label: `管理习惯 (${totalHabitCount})`,
                    active: view === 'library',
                    icon: <RailFolderIcon />,
                    onClick: () => onSelectView('library'),
                  },
                ],
              },
              {
                key: 'categories',
                items: categories.map((category) => ({
                  key: `cat:${category.id}`,
                  label: `${category.name} (${countInCategory(category.id)})`,
                  active: categoryFilter === category.id,
                  thumb: {
                    name: category.name,
                    shape: 'square' as const,
                    tone: 'index' as const,
                  },
                  onClick: () =>
                    onSelectCategory(
                      categoryFilter === category.id ? 'all' : category.id,
                    ),
                })),
              },
            ]}
            footerItems={[
              {
                key: 'new-habit',
                label: '快速添加习惯',
                icon: <RailPlusIcon />,
                onClick: onNewHabit,
              },
            ]}
          />
        </aside>
      )}

      {overlay && (
        <button
          type="button"
          tabIndex={-1}
          className="task-sidebar-scrim"
          aria-label="关闭习惯导航"
          onClick={onCloseOverlay}
        />
      )}

      {showSidebar && (
        <aside
          className={`t-sidebar${overlay ? ' is-overlay' : ''}`}
          id="habit-sidebar"
          aria-label="习惯导航"
        >
          <div className="t-sidebar-head">
            <span className="t-sidebar-brand">任务与计划</span>
            <SidebarCollapseButton
              collapsed={false}
              title="收起侧栏 (Ctrl+B)"
              ariaLabel="收起侧栏"
              ariaControls="habit-sidebar"
              className="t-icon-btn"
              onClick={onToggle}
            />
          </div>

          <div
            className="t-sidebar-mode-seg"
            role="tablist"
            aria-label="工作模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={onShowTasks}
            >
              任务
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="is-active"
            >
              习惯{todayPendingCount > 0 ? ` (${todayPendingCount})` : ''}
            </button>
          </div>

          <button
            type="button"
            className={`t-nav-item${view === 'today' ? ' is-active' : ''}`}
            onClick={() => onSelectView('today')}
          >
            <span className="t-nav-item-label">
              <IconCheckCircle size={14} />
              <span>今日打卡</span>
            </span>
            <span className="t-nav-item-count">{todayDueCount}</span>
          </button>

          <button
            type="button"
            className={`t-nav-item${view === 'calendar' ? ' is-active' : ''}`}
            onClick={() => onSelectView('calendar')}
          >
            <span className="t-nav-item-label">
              <IconCalendar size={14} />
              <span>打卡日历</span>
            </span>
          </button>

          <button
            type="button"
            className={`t-nav-item${view === 'stats' ? ' is-active' : ''}`}
            onClick={() => onSelectView('stats')}
          >
            <span className="t-nav-item-label">
              <IconClock size={14} />
              <span>习惯统计</span>
            </span>
          </button>

          <button
            type="button"
            className={`t-nav-item${view === 'library' ? ' is-active' : ''}`}
            onClick={() => onSelectView('library')}
          >
            <span className="t-nav-item-label">
              <IconMatrix size={14} />
              <span>管理习惯</span>
            </span>
            <span className="t-nav-item-count">{totalHabitCount}</span>
          </button>

          <div className="t-nav-section-head">
            <span className="t-nav-section-label">分类</span>
            <button
              type="button"
              className="t-section-add"
              aria-label="新建分类"
              title="新建分类"
              onClick={() => setCatOpen((v) => !v)}
            >
              <IconPlus size={13} />
            </button>
          </div>

          {catOpen && (
            <form
              className="t-sidebar-inline-form"
              onSubmit={(event) => void submitCategory(event)}
            >
              <div className="t-sidebar-inline-row">
                <input
                  className="t-field"
                  style={{ height: 28, flex: 1 }}
                  autoFocus
                  maxLength={32}
                  value={newCat}
                  placeholder="新分类名称"
                  onChange={(event) => setNewCat(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setCatOpen(false);
                  }}
                />
                <button
                  type="submit"
                  className="t-btn"
                  style={{ height: 28, padding: '0 8px' }}
                  disabled={savingCategory || !newCat.trim()}
                >
                  加
                </button>
              </div>
            </form>
          )}

          <button
            type="button"
            className={`t-nav-item${categoryFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => onSelectCategory('all')}
          >
            <span className="t-nav-item-label">
              <i className="t-tag-dot is-slate" aria-hidden="true" />
              <span>全部分类</span>
            </span>
            <span className="t-nav-item-count">{allCategoriesCount}</span>
          </button>

          {categories.map((category) => {
            const color = habitCategoryColor(category.id, categories);
            const active = categoryFilter === category.id;
            if (renamingCatId === category.id) {
              return (
                <form
                  key={category.id}
                  className="t-sidebar-inline-form"
                  onSubmit={(event) =>
                    void submitRenameCategory(event, category)
                  }
                >
                  <div className="t-sidebar-inline-row">
                    <input
                      className="t-field"
                      style={{ height: 28, flex: 1 }}
                      autoFocus
                      maxLength={32}
                      value={renameCatName}
                      onChange={(event) => setRenameCatName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setRenamingCatId(null);
                          setRenameCatName('');
                        }
                      }}
                    />
                    <button
                      type="submit"
                      className="t-btn-primary"
                      style={{ height: 28, padding: '0 8px' }}
                      disabled={savingCategory || !renameCatName.trim()}
                    >
                      存
                    </button>
                  </div>
                </form>
              );
            }
            return (
              <div key={category.id} className="t-nav-row">
                <button
                  type="button"
                  className={`t-nav-item${active ? ' is-active' : ''}`}
                  onClick={() => onSelectCategory(active ? 'all' : category.id)}
                >
                  <span className="t-nav-item-label">
                    <i
                      className="t-tag-dot"
                      style={color ? { backgroundColor: color } : undefined}
                      aria-hidden="true"
                    />
                    <span>{category.name}</span>
                  </span>
                  <span className="t-nav-item-count">
                    {countInCategory(category.id)}
                  </span>
                </button>
                {!category.isBuiltin && (
                  <div className="t-nav-row-actions">
                    <button
                      type="button"
                      className="t-card-op-btn"
                      title={`重命名分类 ${category.name}`}
                      onClick={() => {
                        setRenamingCatId(category.id);
                        setRenameCatName(category.name);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="t-card-op-btn"
                      title={`删除分类 ${category.name}`}
                      onClick={() => onDeleteCategory(category)}
                    >
                      ×
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          <div className="t-sidebar-footer">
            <button type="button" className="t-nav-item" onClick={onNewHabit}>
              <span className="t-nav-item-label">
                <IconPlus size={14} />
                <span>快速添加习惯</span>
              </span>
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
