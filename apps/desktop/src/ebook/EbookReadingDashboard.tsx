import { useMemo, useState } from 'react';
import type { EpubBookDocument } from '../library/library';
import EbookLearningPaths from './EbookLearningPaths';
import type {
  EpubBookMetadata,
  EpubReadingActivity,
  EpubReadingPlan,
} from './ebook-storage';
import { getEpubReadingPlanCompleted } from './ebook-storage';

export interface EbookDashboardBook {
  progressKey: string;
  title: string;
  metadata: EpubBookMetadata | null;
  activity: EpubReadingActivity | null;
  plan: EpubReadingPlan | null;
}

function ChevronIcon({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {direction === 'left' ? (
        <path d="M10 3.5L5.5 8L10 12.5" />
      ) : (
        <path d="M6 3.5L10.5 8L6 12.5" />
      )}
    </svg>
  );
}

function BookPlanIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 3.25h10a1 1 0 0 1 1 1v10.5l-6-3-6 3V4.25a1 1 0 0 1 1-1Z" />
      <path d="M7 7h4" />
    </svg>
  );
}

function SkillPathIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="5" cy="4.5" r="2" />
      <circle cx="13" cy="9" r="2" />
      <circle cx="5" cy="13.5" r="2" />
      <path d="M6.8 5.4l4.4 2.7M11.2 9.9l-4.4 2.7" />
    </svg>
  );
}

export default function EbookReadingDashboard({
  books,
  open,
  collapsed,
  onClose,
  onToggleCollapsed,
  onExpand,
  onCancelPlan,
  rootPath,
  libraryBooks,
  onOpenBook,
}: {
  books: EbookDashboardBook[];
  open: boolean;
  collapsed: boolean;
  onClose: () => void;
  onToggleCollapsed: () => void;
  onExpand: () => void;
  onCancelPlan: (progressKey: string) => void;
  rootPath: string;
  libraryBooks: EpubBookDocument[];
  onOpenBook: (book: EpubBookDocument) => void;
}) {
  const [page, setPage] = useState<'books' | 'paths'>(() => {
    try {
      return sessionStorage.getItem('seamind:reading-dashboard-page:v1') ===
        'paths'
        ? 'paths'
        : 'books';
    } catch {
      return 'books';
    }
  });
  const selectPage = (next: 'books' | 'paths') => {
    setPage(next);
    try {
      sessionStorage.setItem('seamind:reading-dashboard-page:v1', next);
    } catch {
      // Switching pages still works when session storage is unavailable.
    }
  };
  const activePage = rootPath ? page : 'books';
  const todayKey = localDateKey(new Date());
  const plans = useMemo(
    () =>
      books
        .filter((book) => book.plan)
        .map((book) => ({ ...book, plan: book.plan! }))
        .sort((a, b) => a.plan.dueDate.localeCompare(b.plan.dueDate)),
    [books],
  );

  const openRailPage = (next: 'books' | 'paths') => {
    if (next === 'paths' && !rootPath) return;
    selectPage(next);
    onExpand();
  };

  return (
    <>
      {open && (
        <button
          className="ebook-dashboard-backdrop"
          aria-label="关闭阅读看板"
          onClick={onClose}
        />
      )}
      <aside
        className={`ebook-reading-dashboard${open ? ' is-open' : ''}${collapsed ? ' is-collapsed' : ''}`}
        aria-label="阅读规划侧栏"
      >
        {collapsed ? (
          <div className="ebook-dashboard-rail" aria-label="阅读规划快捷栏">
            <button
              type="button"
              className="ebook-dashboard-collapse is-rail-toggle"
              onClick={onToggleCollapsed}
              aria-label="展开阅读规划栏"
              aria-expanded={false}
              data-tooltip="展开侧栏"
              title="展开阅读规划栏"
            >
              <ChevronIcon direction="right" />
            </button>
            <span className="ebook-dashboard-rail-divider" aria-hidden="true" />
            <button
              type="button"
              className={`ebook-dashboard-rail-btn${activePage === 'books' ? ' is-active' : ''}`}
              aria-label="展开单书计划"
              data-tooltip={
                plans.length ? `单书计划 (${plans.length})` : '单书计划'
              }
              title="单书计划"
              onClick={() => openRailPage('books')}
            >
              <BookPlanIcon />
              {plans.length > 0 && (
                <span className="ebook-dashboard-rail-badge" aria-hidden="true">
                  {plans.length > 9 ? '9+' : plans.length}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`ebook-dashboard-rail-btn${activePage === 'paths' ? ' is-active' : ''}`}
              aria-label="展开技能路径"
              data-tooltip="技能路径"
              title="技能路径"
              disabled={!rootPath}
              onClick={() => openRailPage('paths')}
            >
              <SkillPathIcon />
            </button>
          </div>
        ) : (
          <>
            <header className="ebook-dashboard-topbar">
              <div
                className="ebook-dashboard-tabs"
                role="tablist"
                aria-label="阅读规划子页面"
                onKeyDown={(event) => {
                  if (
                    !rootPath ||
                    (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
                  )
                    return;
                  event.preventDefault();
                  const next = activePage === 'books' ? 'paths' : 'books';
                  selectPage(next);
                  document
                    .getElementById(`ebook-dashboard-${next}-tab`)
                    ?.focus();
                }}
              >
                <button
                  id="ebook-dashboard-books-tab"
                  type="button"
                  role="tab"
                  aria-controls="ebook-dashboard-books-page"
                  aria-selected={activePage === 'books'}
                  className={`ebook-dashboard-tab${activePage === 'books' ? ' is-active' : ''}`}
                  onClick={() => selectPage('books')}
                >
                  <BookPlanIcon />
                  <span>单书计划</span>
                  {plans.length > 0 && (
                    <em className="ebook-dashboard-tab-count">
                      {plans.length}
                    </em>
                  )}
                </button>
                <button
                  id="ebook-dashboard-paths-tab"
                  type="button"
                  role="tab"
                  aria-controls="ebook-dashboard-paths-page"
                  aria-selected={activePage === 'paths'}
                  className={`ebook-dashboard-tab${activePage === 'paths' ? ' is-active' : ''}`}
                  onClick={() => selectPage('paths')}
                  disabled={!rootPath}
                >
                  <SkillPathIcon />
                  <span>技能路径</span>
                </button>
              </div>
              <div className="ebook-dashboard-topbar-actions">
                <button
                  type="button"
                  className="ebook-dashboard-close"
                  onClick={onClose}
                  aria-label="关闭阅读看板"
                >
                  ×
                </button>
                <button
                  type="button"
                  className="ebook-dashboard-collapse"
                  onClick={onToggleCollapsed}
                  aria-label="收起阅读规划栏"
                  aria-expanded={true}
                  title="收起为图标竖栏"
                >
                  <ChevronIcon direction="left" />
                </button>
              </div>
            </header>

            <div className="ebook-dashboard-scroll">
              <section
                className="ebook-dashboard-plans"
                id="ebook-dashboard-books-page"
                role="tabpanel"
                aria-labelledby="ebook-dashboard-books-tab"
                hidden={activePage !== 'books'}
              >
                <div className="ebook-dashboard-section-heading">
                  <div>
                    <h3 id="ebook-plans-title">我的计划</h3>
                    <p>
                      {plans.length
                        ? `${plans.length} 本书`
                        : '从书籍卡片菜单添加计划'}
                    </p>
                  </div>
                </div>
                {plans.length ? (
                  <div className="ebook-dashboard-plan-list">
                    {plans.map(({ progressKey, title, metadata, plan }) => {
                      const completed = getEpubReadingPlanCompleted(plan);
                      const ratio = Math.min(
                        1,
                        completed / plan.targetChapters,
                      );
                      const status =
                        completed >= plan.targetChapters
                          ? '已完成'
                          : plan.dueDate < todayKey
                            ? '已逾期'
                            : '进行中';
                      return (
                        <article
                          className="ebook-dashboard-plan"
                          key={progressKey}
                        >
                          <div className="ebook-dashboard-plan-cover">
                            {metadata?.coverDataUrl ? (
                              <img
                                src={metadata.coverDataUrl}
                                alt={`${title}封面`}
                              />
                            ) : (
                              <div
                                className="ebook-dashboard-plan-cover-fallback"
                                aria-label={`${title}封面尚未提取`}
                              >
                                <span>S</span>
                                <strong>{title}</strong>
                              </div>
                            )}
                          </div>
                          <div className="ebook-dashboard-plan-content">
                            <div className="ebook-dashboard-plan-topline">
                              <strong title={title}>{title}</strong>
                              <span
                                className={`ebook-dashboard-plan-status ${status === '已完成' ? 'is-complete' : status === '已逾期' ? 'is-overdue' : ''}`}
                              >
                                {status}
                              </span>
                            </div>
                            <p>
                              {completed} / {plan.targetChapters} 章
                              {plan.startPending
                                ? ' · 打开时校准起点'
                                : plan.startChapterLabel
                                  ? ` · 从「${plan.startChapterLabel}」起`
                                  : ''}
                            </p>
                            <div
                              className="ebook-dashboard-plan-progress"
                              role="progressbar"
                              aria-valuemin={0}
                              aria-valuemax={plan.targetChapters}
                              aria-valuenow={completed}
                              aria-label={`${title}阅读计划进度`}
                            >
                              <i
                                style={{ width: `${Math.round(ratio * 100)}%` }}
                              />
                            </div>
                            <div className="ebook-dashboard-plan-footer">
                              <span>截止 {formatDate(plan.dueDate)}</span>
                              <button
                                type="button"
                                onClick={() => onCancelPlan(progressKey)}
                              >
                                取消计划
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="ebook-dashboard-empty">
                    <span aria-hidden="true">＋</span>
                    <p>还没有阅读计划</p>
                  </div>
                )}
              </section>
              {rootPath && (
                <div
                  id="ebook-dashboard-paths-page"
                  className="ebook-dashboard-path-page"
                  role="tabpanel"
                  aria-labelledby="ebook-dashboard-paths-tab"
                  hidden={activePage !== 'paths'}
                >
                  <EbookLearningPaths
                    rootPath={rootPath}
                    books={libraryBooks}
                    onOpenBook={onOpenBook}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </aside>
    </>
  );
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-');
  return `${year}.${month}.${day}`;
}
