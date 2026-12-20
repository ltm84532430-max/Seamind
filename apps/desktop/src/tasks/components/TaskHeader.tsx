import { useEffect, useRef, useState } from 'react';
import type {
  TaskQuickFilter,
  TaskSortBy,
  TaskViewMode,
} from '../task-list-model';
import { formatElapsedClock } from '../task-short-syntax';
import type { ActiveTaskTimer } from '../../stores/use-task-timer-store';
import {
  IconClock,
  IconFilter,
  IconFocus,
  IconKeyboard,
  IconMore,
  IconPause,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
} from './TaskIcons';

interface Props {
  title: string;
  isArchived: boolean;
  view: TaskViewMode;
  query: string;
  quickFilter: TaskQuickFilter;
  sortBy: TaskSortBy;
  cancelledCount: number;
  activeTimer: ActiveTaskTimer | null;
  focusLockActive?: boolean;
  liveClockSec: number;
  databaseConnected: boolean | null;
  connectionSummary: string;
  onChangeView(view: TaskViewMode): void;
  onToggleQuickAdd(): void;
  onToggleTimer(): void;
  onOpenFocus(): void;
  onQueryChange(q: string): void;
  onQuickFilterChange(f: TaskQuickFilter): void;
  onSortChange(s: TaskSortBy): void;
  onOpenFullModal(): void;
  onOpenWorklog(): void;
  onRefreshConnections(): void;
  onOpenShortcuts(): void;
  onOpenImport(): void;
  onArchiveDone?(): void;
}

const VIEW_ITEMS: ReadonlyArray<[TaskViewMode, string]> = [
  ['list', '列表'],
  ['board', '看板'],
  ['matrix', '四象限'],
  ['planner', '规划'],
  ['calendar', '日历'],
];

/**
 * Single Calm 52px Top Header (1:1 inspired by Super Productivity reference):
 * - Left: View icon + Title + clean segmented view switcher.
 * - Center: Prominent circular Play/Pause focal button (tinted when running).
 * - Right: Minimal icon actions (Add / Focus / Worklog / Search+Filter / More).
 */
export default function TaskHeader({
  title,
  isArchived,
  view,
  query,
  quickFilter,
  sortBy,
  cancelledCount,
  activeTimer,
  focusLockActive = false,
  liveClockSec,
  databaseConnected,
  connectionSummary,
  onChangeView,
  onToggleQuickAdd,
  onToggleTimer,
  onOpenFocus,
  onQueryChange,
  onQuickFilterChange,
  onSortChange,
  onOpenFullModal,
  onOpenWorklog,
  onRefreshConnections,
  onOpenShortcuts,
  onOpenImport,
  onArchiveDone,
}: Props) {
  const [openMenu, setOpenMenu] = useState<'search' | 'filter' | 'more' | null>(
    null,
  );
  const rightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (event: MouseEvent) => {
      if (
        rightRef.current &&
        event.target instanceof Node &&
        !rightRef.current.contains(event.target)
      ) {
        setOpenMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const timerRunning = Boolean(activeTimer?.running);
  const hasActiveFilter = quickFilter !== 'all' || sortBy !== 'position';

  return (
    <header className="t-header">
      {/* Left: Clean Segmented View Switcher (or plain title in Archive/Worklog) */}
      <div className="t-header-left">
        {isArchived ? (
          <h1 className="t-header-title" title={title}>
            {title}
          </h1>
        ) : (
          <nav className="t-header-view-switcher" aria-label="视图切换">
            {VIEW_ITEMS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`t-header-view-btn${view === key ? ' is-active' : ''}`}
                aria-pressed={view === key}
                onClick={() => onChangeView(key)}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
      </div>

      {/* Center: Prominent Circular Timer Control */}
      <div className="t-header-center">
        {activeTimer ? (
          <>
            <button
              type="button"
              className={`t-header-timer-fab${timerRunning ? ' is-running' : ''}`}
              title={
                timerRunning
                  ? `暂停「${activeTimer.taskTitle}」(s)`
                  : `继续「${activeTimer.taskTitle}」(s)`
              }
              aria-label={timerRunning ? '暂停当前计时' : '继续当前计时'}
              onClick={onToggleTimer}
            >
              {timerRunning ? <IconPause size={15} /> : <IconPlay size={15} />}
            </button>
            <button
              type="button"
              className="t-header-timer-chip"
              title={`进入专注模式：${activeTimer.taskTitle}`}
              onClick={onOpenFocus}
            >
              <span>{formatElapsedClock(liveClockSec)}</span>
              <span className="t-header-timer-chip-title">
                {activeTimer.taskTitle}
              </span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className="t-header-timer-fab"
            title="快速添加任务 (Shift+A)"
            aria-label="快速添加任务"
            onClick={onToggleQuickAdd}
          >
            <IconPlus size={16} />
          </button>
        )}
      </div>

      {/* Right: Calm Icon Controls */}
      <div className="t-header-right" ref={rightRef}>
        <button
          type="button"
          className={`t-header-focus-btn${activeTimer || focusLockActive ? ' is-active' : ''}`}
          title="打开专注模式（支持方案B 强锁定并自动记入专注热力图，快捷键 f）"
          aria-label="打开专注模式"
          onClick={onOpenFocus}
        >
          <IconFocus size={14} />
          <span>{focusLockActive ? '锁定专注中' : '专注模式'}</span>
        </button>

        <button
          type="button"
          className="t-icon-btn"
          title="快速添加 (Shift+A)"
          aria-label="快速添加任务"
          onClick={onToggleQuickAdd}
        >
          <IconPlus size={16} />
        </button>

        <button
          type="button"
          className="t-icon-btn"
          title="专注热力图、电脑使用时长与归档"
          aria-label="查看专注热力图与使用时长"
          onClick={onOpenWorklog}
        >
          <IconClock size={15} />
        </button>

        <div className="t-header-popover-anchor">
          <button
            type="button"
            className={`t-icon-btn${query ? ' is-active' : ''}`}
            title="搜索任务"
            aria-label="搜索任务"
            aria-expanded={openMenu === 'search'}
            onClick={() =>
              setOpenMenu((cur) => (cur === 'search' ? null : 'search'))
            }
          >
            <IconSearch size={15} />
          </button>
          {openMenu === 'search' && (
            <div className="t-header-popover" role="dialog" aria-label="搜索">
              <label className="t-popover-field">
                <span>搜索标题、备注、计划或资源</span>
                <input
                  type="search"
                  className="t-field"
                  autoFocus
                  value={query}
                  placeholder="输入关键词…"
                  onChange={(event) => onQueryChange(event.target.value)}
                />
              </label>
              {query && (
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => onQueryChange('')}
                >
                  清除搜索
                </button>
              )}
            </div>
          )}
        </div>

        <div className="t-header-popover-anchor">
          <button
            type="button"
            className={`t-icon-btn${hasActiveFilter ? ' is-active' : ''}`}
            title="筛选与排序"
            aria-label="筛选与排序"
            aria-expanded={openMenu === 'filter'}
            onClick={() =>
              setOpenMenu((cur) => (cur === 'filter' ? null : 'filter'))
            }
          >
            <IconFilter size={15} />
          </button>
          {openMenu === 'filter' && (
            <div
              className="t-header-popover"
              role="dialog"
              aria-label="筛选与排序"
            >
              <label className="t-popover-field">
                <span>筛选条件</span>
                <select
                  className="t-field"
                  value={quickFilter}
                  onChange={(event) =>
                    onQuickFilterChange(event.target.value as TaskQuickFilter)
                  }
                >
                  <option value="all">全部</option>
                  <option value="high">中高优先级</option>
                  <option value="unblocked">当前可执行</option>
                  <option value="cancelled">已取消 ({cancelledCount})</option>
                </select>
              </label>
              <label className="t-popover-field">
                <span>排序方式</span>
                <select
                  className="t-field"
                  value={sortBy}
                  onChange={(event) =>
                    onSortChange(event.target.value as TaskSortBy)
                  }
                >
                  <option value="position">默认顺序</option>
                  <option value="priority">优先级</option>
                  <option value="dueDate">截止日期</option>
                  <option value="updatedAt">最近更新</option>
                </select>
              </label>
            </div>
          )}
        </div>

        <div className="t-header-divider" aria-hidden="true" />

        <div className="t-header-popover-anchor">
          <button
            type="button"
            className={`t-icon-btn${databaseConnected === false ? ' is-active' : ''}`}
            title="更多操作与数据状态"
            aria-label="更多操作"
            aria-expanded={openMenu === 'more'}
            onClick={() =>
              setOpenMenu((cur) => (cur === 'more' ? null : 'more'))
            }
          >
            <IconMore size={16} />
          </button>
          {openMenu === 'more' && (
            <div
              className="t-header-popover"
              role="menu"
              aria-label="工作台操作"
            >
              <button
                type="button"
                className="t-popover-action"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenFullModal();
                }}
              >
                <IconPlus size={14} />
                <span>完整表单新建任务</span>
              </button>
              <button
                type="button"
                className="t-popover-action"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenImport();
                }}
              >
                <IconRefresh size={14} />
                <span>导入 / 同步外部计划</span>
              </button>
              {onArchiveDone && (
                <button
                  type="button"
                  className="t-popover-action"
                  onClick={() => {
                    setOpenMenu(null);
                    onArchiveDone();
                  }}
                >
                  <IconClock size={14} />
                  <span>归档已完成任务</span>
                </button>
              )}
              <button
                type="button"
                className="t-popover-action"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenShortcuts();
                }}
              >
                <IconKeyboard size={14} />
                <span>键盘快捷键速查 (?)</span>
              </button>
              <div className="t-popover-row">
                <span style={{ fontSize: 11, opacity: 0.72 }}>
                  {connectionSummary}
                </span>
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => onRefreshConnections()}
                >
                  重检
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
