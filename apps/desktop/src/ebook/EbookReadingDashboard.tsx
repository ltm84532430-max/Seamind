import { useMemo, useState } from 'react';
import { WorkspaceMenu } from '../components/WorkspaceMenu';
import type { EpubBookDocument, PdfBookDocument } from '../library/library';
import EbookLearningPaths from './EbookLearningPaths';
import PdfBookCover from './PdfBookCover';
import type {
  EpubBookMetadata,
  EpubReadingActivity,
  EpubReadingPlan,
} from './ebook-storage';
import {
  epubProgressKey,
  getEpubReadingPlanCompleted,
  pdfProgressKey,
} from './ebook-storage';

export interface EbookDashboardBook {
  kind?: 'epub' | 'pdf';
  progressKey: string;
  title: string;
  metadata: EpubBookMetadata | null;
  activity: EpubReadingActivity | null;
  plan: EpubReadingPlan | null;
  pdfBook?: PdfBookDocument;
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
  open = false,
  collapsed = false,
  pageMode = false,
  onClose,
  onToggleCollapsed,
  onExpand,
  onCancelPlan,
  rootPath,
  libraryBooks,
  libraryPdfBooks = [],
  onOpenBook,
  onOpenPdfBook,
  onShowShelf,
}: {
  books: EbookDashboardBook[];
  open?: boolean;
  collapsed?: boolean;
  pageMode?: boolean;
  onClose?: () => void;
  onToggleCollapsed?: () => void;
  onExpand?: () => void;
  onCancelPlan: (progressKey: string) => void;
  rootPath: string;
  libraryBooks: EpubBookDocument[];
  libraryPdfBooks?: PdfBookDocument[];
  onOpenBook: (book: EpubBookDocument) => void;
  onOpenPdfBook?: (book: PdfBookDocument) => void;
  onShowShelf?: () => void;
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
        .flatMap((book) => {
          if (!book.plan) return [];
          const { plan } = book;
          const completed = getEpubReadingPlanCompleted(plan);
          const status =
            completed >= plan.targetChapters
              ? 'complete'
              : plan.dueDate < todayKey
                ? 'overdue'
                : 'active';
          return [{ ...book, plan, completed, status } satisfies BookPlan];
        })
        .sort((a, b) => a.plan.dueDate.localeCompare(b.plan.dueDate)),
    [books, todayKey],
  );
  const availableBooks = useMemo(
    () => new Map(libraryBooks.map((book) => [epubProgressKey(book), book])),
    [libraryBooks],
  );
  const availablePdfBooks = useMemo(
    () => new Map(libraryPdfBooks.map((book) => [pdfProgressKey(book), book])),
    [libraryPdfBooks],
  );
  const openPlannedBook = (progressKey: string) => {
    const epub = availableBooks.get(progressKey);
    if (epub) {
      onOpenBook(epub);
      return;
    }
    const pdf = availablePdfBooks.get(progressKey);
    if (pdf && onOpenPdfBook) {
      onOpenPdfBook(pdf);
    }
  };

  const openRailPage = (next: 'books' | 'paths') => {
    if (next === 'paths' && !rootPath) return;
    selectPage(next);
    onExpand?.();
  };

  const isCollapsed = !pageMode && collapsed;

  return (
    <>
      {!pageMode && open && onClose && (
        <button
          className="ebook-dashboard-backdrop"
          aria-label="关闭阅读看板"
          onClick={onClose}
        />
      )}
      <aside
        className={`ebook-reading-dashboard${pageMode ? ' is-page-mode' : ''}${open ? ' is-open' : ''}${isCollapsed ? ' is-collapsed' : ''}`}
        aria-label={pageMode ? '阅读计划与技能路径' : '阅读规划侧栏'}
      >
        {isCollapsed ? (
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
              <div className="ebook-dashboard-topbar-inner">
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
                    tabIndex={activePage === 'books' ? 0 : -1}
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
                    tabIndex={activePage === 'paths' ? 0 : -1}
                    className={`ebook-dashboard-tab${activePage === 'paths' ? ' is-active' : ''}`}
                    onClick={() => selectPage('paths')}
                    disabled={!rootPath}
                  >
                    <SkillPathIcon />
                    <span>技能路径</span>
                  </button>
                </div>
                {!pageMode && (
                  <div className="ebook-dashboard-topbar-actions">
                    {onClose && (
                      <button
                        type="button"
                        className="ebook-dashboard-close"
                        onClick={onClose}
                        aria-label="关闭阅读看板"
                      >
                        ×
                      </button>
                    )}
                    {onToggleCollapsed && (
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
                    )}
                  </div>
                )}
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
                <EbookBookPlans
                  plans={plans}
                  rootPath={rootPath}
                  onCancelPlan={onCancelPlan}
                  onOpenBook={openPlannedBook}
                  onShowShelf={onShowShelf}
                />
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
                    pdfBooks={libraryPdfBooks}
                    onOpenBook={onOpenBook}
                    onOpenPdfBook={onOpenPdfBook}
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

type BookPlan = EbookDashboardBook & {
  plan: EpubReadingPlan;
  completed: number;
  status: 'active' | 'complete' | 'overdue';
};

const bookPlanStatuses = {
  active: '进行中',
  complete: '已完成',
  overdue: '已逾期',
} satisfies Record<BookPlan['status'], string>;

function EbookBookPlans({
  plans,
  rootPath,
  onCancelPlan,
  onOpenBook,
  onShowShelf,
}: {
  plans: BookPlan[];
  rootPath: string;
  onCancelPlan(progressKey: string): void;
  onOpenBook(progressKey: string): void;
  onShowShelf?: () => void;
}) {
  const totals = { active: 0, complete: 0, overdue: 0 };
  for (const { status } of plans) totals[status] += 1;
  return (
    <>
      <header className="ebook-plan-heading">
        <h2>单书计划</h2>
        {plans.length > 0 && (
          <dl className="ebook-plan-totals" aria-label="计划状态统计">
            {(Object.keys(totals) as Array<BookPlan['status']>).map(
              (status) => (
                <div key={status} data-status={status}>
                  <dt>{bookPlanStatuses[status]}</dt>
                  <dd>{totals[status]}</dd>
                </div>
              ),
            )}
          </dl>
        )}
      </header>
      {plans.length ? (
        <div className="ebook-dashboard-plan-list" aria-label="单书计划列表">
          {plans.map(
            (
              {
                kind,
                progressKey,
                title,
                metadata,
                pdfBook,
                plan,
                completed,
                status,
              },
              index,
            ) => {
              const unitLabel = plan.unit === 'page' ? '页' : '章';
              const percent = Math.min(
                100,
                Math.round((100 * completed) / plan.targetChapters),
              );
              return (
                <article className="ebook-dashboard-plan" key={progressKey}>
                  <div
                    className="ebook-dashboard-plan-cover"
                    aria-hidden="true"
                  >
                    {kind === 'pdf' && rootPath && pdfBook ? (
                      <PdfBookCover
                        rootPath={rootPath}
                        book={pdfBook}
                        colorIndex={index}
                        compact
                      />
                    ) : metadata?.coverDataUrl ? (
                      <img src={metadata.coverDataUrl} alt="" loading="lazy" />
                    ) : (
                      <span className="ebook-dashboard-plan-cover-fallback">
                        {title.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="ebook-dashboard-plan-content">
                    <h3 title={title}>{title}</h3>
                    <p>
                      {plan.startPending
                        ? '打开时校准起点'
                        : plan.startChapterLabel
                          ? `从「${plan.startChapterLabel}」起`
                          : `目标 ${plan.targetChapters} ${unitLabel}`}
                    </p>
                  </div>
                  <div className="ebook-plan-progress-group">
                    <div>
                      <span>
                        {completed} / {plan.targetChapters} {unitLabel}
                      </span>
                      <strong>{percent}%</strong>
                    </div>
                    <div
                      className="ebook-dashboard-plan-progress"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={plan.targetChapters}
                      aria-valuenow={Math.min(completed, plan.targetChapters)}
                      aria-label={`${title}阅读计划进度`}
                    >
                      <i style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                  <div className="ebook-plan-deadline">
                    <span className="ebook-plan-status" data-status={status}>
                      {bookPlanStatuses[status]}
                    </span>
                    <time dateTime={plan.dueDate}>
                      截止 {formatDate(plan.dueDate)}
                    </time>
                  </div>
                  <div className="ebook-plan-row-actions">
                    <button
                      type="button"
                      className="ep-btn-ghost"
                      onClick={() => onOpenBook(progressKey)}
                    >
                      继续阅读
                    </button>
                    <WorkspaceMenu
                      label={`管理计划 ${title}`}
                      panelClassName="ebook-plan-more-menu"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => onCancelPlan(progressKey)}
                      >
                        取消计划
                      </button>
                    </WorkspaceMenu>
                  </div>
                </article>
              );
            },
          )}
        </div>
      ) : (
        <div className="ebook-plan-empty">
          <strong>还没有单书计划</strong>
          <p>
            在书架右键任意 EPUB 或 PDF
            书籍，选择「制定阅读计划」，设定目标和截止日期。
          </p>
          {onShowShelf && (
            <button
              type="button"
              className="ep-btn-ghost"
              onClick={onShowShelf}
            >
              前往书架
            </button>
          )}
        </div>
      )}
    </>
  );
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-');
  return `${year}.${month}.${day}`;
}
