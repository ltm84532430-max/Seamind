import { useEffect, useRef, useState } from 'react';
import type { HabitView } from './HabitSidebar';
import {
  IconKeyboard,
  IconMore,
  IconPlus,
  IconRefresh,
  IconSearch,
} from './TaskIcons';

interface Props {
  view: HabitView;
  query: string;
  todayDone: number;
  todayTotal: number;
  onChangeView(view: HabitView): void;
  onQueryChange(q: string): void;
  onToggleQuickAdd(): void;
  onOpenFullModal(): void;
  onOpenShortcuts(): void;
  onRefresh(): void;
}

const HABIT_VIEWS: ReadonlyArray<[HabitView, string]> = [
  ['today', '今日打卡'],
  ['calendar', '打卡日历'],
  ['stats', '习惯统计'],
  ['library', '管理习惯'],
];

/**
 * 1:1 Mirror of TaskHeader (52px calm single header):
 * - Left: Segmented view switcher aligned to identical X coordinate.
 * - Center: Circular '+' quick-add FAB + interactive today progress pill.
 * - Right: Compact icon buttons (Search popover / Refresh / More popover).
 */
export default function HabitHeader({
  view,
  query,
  todayDone,
  todayTotal,
  onChangeView,
  onQueryChange,
  onToggleQuickAdd,
  onOpenFullModal,
  onOpenShortcuts,
  onRefresh,
}: Props) {
  const [openMenu, setOpenMenu] = useState<'search' | 'more' | null>(null);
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

  const pct = todayTotal > 0 ? Math.round((todayDone / todayTotal) * 100) : 0;
  const allDone = todayTotal > 0 && todayDone >= todayTotal;

  return (
    <header className="t-header">
      <div className="t-header-left">
        <nav className="t-header-view-switcher" aria-label="习惯视图切换">
          {HABIT_VIEWS.map(([key, label]) => (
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
      </div>

      <div className="t-header-center">
        <button
          type="button"
          className="t-header-timer-fab"
          title="快速添加习惯 (Shift+A)"
          aria-label="快速添加习惯"
          onClick={onToggleQuickAdd}
        >
          <IconPlus size={16} />
        </button>
        {todayTotal > 0 && (
          <button
            type="button"
            className={`h-progress-pill${allDone ? ' is-complete' : ''}`}
            aria-live="polite"
            title={
              view === 'today'
                ? `今日打卡进度 ${pct}%`
                : `今日已完成 ${todayDone}/${todayTotal}，点击切换到今日打卡`
            }
            onClick={() => onChangeView('today')}
          >
            <span>
              {allDone
                ? '今日已全部打卡'
                : `已打卡 ${todayDone} / ${todayTotal}`}
            </span>
            <span className="h-progress-track" aria-hidden="true">
              <span className="h-progress-fill" style={{ width: `${pct}%` }} />
            </span>
          </button>
        )}
      </div>

      <div className="t-header-right" ref={rightRef}>
        <div className="t-header-popover-anchor">
          <button
            type="button"
            className={`t-icon-btn${query ? ' is-active' : ''}`}
            title="搜索习惯"
            aria-label="搜索习惯"
            aria-expanded={openMenu === 'search'}
            onClick={() =>
              setOpenMenu((cur) => (cur === 'search' ? null : 'search'))
            }
          >
            <IconSearch size={15} />
          </button>
          {openMenu === 'search' && (
            <div
              className="t-header-popover"
              role="dialog"
              aria-label="搜索习惯"
            >
              <label className="t-popover-field">
                <span>搜索习惯标题或备注</span>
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

        <button
          type="button"
          className="t-icon-btn"
          title="刷新习惯数据"
          aria-label="刷新习惯数据"
          onClick={onRefresh}
        >
          <IconRefresh size={15} />
        </button>

        <div className="t-header-divider" aria-hidden="true" />

        <div className="t-header-popover-anchor">
          <button
            type="button"
            className="t-icon-btn"
            title="更多操作"
            aria-label="更多操作"
            aria-expanded={openMenu === 'more'}
            onClick={() =>
              setOpenMenu((cur) => (cur === 'more' ? null : 'more'))
            }
          >
            <IconMore size={16} />
          </button>
          {openMenu === 'more' && (
            <div className="t-header-popover" role="menu" aria-label="习惯操作">
              <button
                type="button"
                className="t-popover-action"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenFullModal();
                }}
              >
                <IconPlus size={14} />
                <span>完整表单新建习惯</span>
              </button>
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
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
