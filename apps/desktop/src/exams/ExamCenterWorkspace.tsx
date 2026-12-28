import { useAgentPage } from '../agent/active-page';
import { WorkspaceVisual } from '../performance/lifecycle/WorkspaceVisual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EpubBookDocument } from '../library/library';
import { findStoredCoverByBookKey } from '../ebook/ebook-storage';
import type { EpubExamSummary, ExamCodeLanguage } from './epub-exams';
import { listEpubExams } from './epub-exams';
import { EpubExamWorkspace } from './EpubExamWorkspace';
import { ExamGraphView } from './ExamGraphView';
import { ExamActivity } from './ExamActivity';
import type { ActivitySelection } from './exam-activity';
import { ExamScrollMinimap } from './ExamScrollMinimap';
import { reviewUrgencyRank, scheduleExamReview } from './review-schedule';
import type { ExamReviewSchedule } from './review-schedule';
import { ExamToday } from './ExamToday';
import { masteryRate } from './exam-flow';
import './exam-center.css';
import './exam-home.css';
import './exam-library.css';
import { ExamLibraryRail } from './ExamLibraryRail';
import { ExamGenerationDialog } from './ExamGenerationDialog';
import {
  examBelongsHere,
  examLibraryEvent,
  examLinks,
  makeExamGroups,
  storeLinks,
  bookVersion,
  type ExamBook,
} from './exam-library';

type ViewFilter =
  'all' | 'overdue' | 'today' | 'submitted' | 'upcoming' | 'inProgress';
const views = [
  ['today', '今日学习', 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M8 15l2 2 5-5'],
  ['list', '全部试卷', 'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1'],
  [
    'graph',
    '星系图',
    'M12 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4M3 17C-2 9 18 0 21 7s-15 17-18 10M7 3c-7 4 3 22 10 18S12-1 7 3',
  ],
  [
    'activity',
    '复习记录',
    'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  ],
] as const;
type ViewMode = (typeof views)[number][0];

function ToolIcon({ path }: { path: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

interface Props {
  active: boolean;
  provider: { baseUrl: string; model: string };
  books: EpubBookDocument[];
  libraryRoot: string;
  bookFilter: string;
  onBookFilterChange: (bookKey: string) => void;
  onOpenShelf: () => void;
  pdfBooks: EpubBookDocument[];
  onImportBook: () => Promise<ExamBook | null>;
  onOpenBook: (book: ExamBook, href?: string) => void;
  onOpenInCodeLab?: (
    language: ExamCodeLanguage,
    source: string,
    title: string,
  ) => void;
  onDueCountChange: (count: number) => void;
}

function formatDay(timestamp: number | null): string {
  if (!timestamp) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(timestamp);
}

function urgencyLabel(schedule: ExamReviewSchedule): string {
  switch (schedule.urgency) {
    case 'overdue':
      return `逾期 ${Math.abs(schedule.daysUntil ?? 0)} 天`;
    case 'today':
      return '今天复习';
    case 'inProgress':
      return '重做进行中';
    case 'upcoming':
      return `${schedule.daysUntil} 天后复习`;
    case 'later':
      return `${schedule.daysUntil} 天后复习`;
    case 'notStarted':
      return '尚未交卷';
  }
}

function difficultyLabel(value?: string): string {
  if (value === 'easy') return '易';
  if (value === 'hard') return '难';
  return '中';
}

export default function ExamCenterWorkspace({
  active,
  provider,
  books,
  pdfBooks,
  onImportBook,
  libraryRoot,
  bookFilter,
  onBookFilterChange,
  onOpenShelf,
  onOpenBook,
  onOpenInCodeLab,
  onDueCountChange,
}: Props) {
  const [exams, setExams] = useState<EpubExamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<ViewFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>(
    bookFilter ? 'list' : 'today',
  );
  const [activity, setActivity] = useState<ActivitySelection>({});
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [links, setLinks] = useState(() => examLinks(libraryRoot));
  const [generation, setGeneration] = useState<{
    book: ExamBook;
    key: string;
  } | null>(null);
  const [reveal, setReveal] = useState<{ key: string } | null>(null);
  const guard = useRef<((action: () => void) => void) | null>(null);
  const shelf = useMemo<ExamBook[]>(
    () => [
      ...books.map((book) => ({ ...book, kind: 'epub' as const })),
      ...pdfBooks.map((book) => ({ ...book, kind: 'pdf' as const })),
    ],
    [books, pdfBooks],
  );
  useEffect(() => {
    const update = () => setLinks(examLinks(libraryRoot));
    window.addEventListener(examLibraryEvent, update);
    const external = (event: StorageEvent) => {
      if (event.key?.startsWith('seamind.exams.books.')) update();
    };
    window.addEventListener('storage', external);
    return () => {
      window.removeEventListener(examLibraryEvent, update);
      window.removeEventListener('storage', external);
    };
  }, [libraryRoot]);
  const listing = useRef<HTMLDivElement>(null);
  const scrollPosition = useRef(0);
  const recentKey = 'seamind.exams.recent:' + libraryRoot;
  const [recentId, setRecentId] = useState(() =>
    typeof window === 'undefined' ? null : localStorage.getItem(recentKey),
  );
  const listScrollRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openedExam, setOpenedExam] = useState<EpubExamSummary | null>(null);
  const [now, setNow] = useState(Date.now());

  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const items = await listEpubExams();
      if (request === latest.current) {
        setNow(Date.now());
        setExams(items.filter((item) => examBelongsHere(libraryRoot, item)));
      }
    } catch (cause) {
      if (request !== latest.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [libraryRoot]);

  useEffect(() => {
    void refresh();
  }, [refresh, active, libraryRoot]);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  const entries = useMemo(
    () =>
      exams.map((exam) => ({
        exam,
        schedule: scheduleExamReview(exam, now),
      })),
    [exams, now],
  );

  const dueCount = useMemo(
    () =>
      entries.filter(
        ({ schedule }) =>
          schedule.urgency === 'overdue' || schedule.urgency === 'today',
      ).length,
    [entries],
  );

  useEffect(() => onDueCountChange(dueCount), [dueCount, onDueCountChange]);

  const inProgressCount = entries.filter(
    (item) => item.exam.status === 'inProgress',
  ).length;
  useEffect(() => {
    if (bookFilter && viewMode === 'today') setViewMode('list');
  }, [bookFilter, viewMode]);
  useEffect(() => {
    if (!openedExam) {
      const el = listScrollRef.current ?? listing.current;
      if (el) el.scrollTop = scrollPosition.current;
    }
  }, [openedExam]);
  const remember = useCallback(
    (id: string) => {
      setRecentId(id);
      localStorage.setItem(recentKey, id);
      setSelectedId(id);
    },
    [recentKey],
  );
  const syncDeskExam = useCallback(
    (id: string) => {
      remember(id);
      // Deleting the current paper can advance the session to another paper.
      if (!openedExam || openedExam.id === id) return;
      const next = exams.find(
        (exam) => exam.id === id && exam.bookKey === openedExam.bookKey,
      );
      if (next) {
        setOpenedExam(next);
        void refresh();
      }
    },
    [remember, openedExam, exams, refresh],
  );
  const open = (exam: EpubExamSummary) => {
    scrollPosition.current =
      (listScrollRef.current ?? listing.current)?.scrollTop ?? 0;
    remember(exam.id);
    setOpenedExam(exam);
    if (bookFilter && bookFilter !== exam.bookKey)
      onBookFilterChange(exam.bookKey);
  };
  const select = (id: string) => {
    setSelectedId(id);
    setDetailsOpen(true);
  };
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return entries
      .filter(({ exam, schedule }) => {
        if (viewMode === 'today' || viewMode === 'activity') return true;
        if (bookFilter && exam.bookKey !== bookFilter) return false;
        if (
          needle &&
          !`${exam.bookTitle} ${exam.sourceSectionLabel}`
            .toLocaleLowerCase()
            .includes(needle)
        )
          return false;
        if (filter === 'overdue' && schedule.urgency !== 'overdue')
          return false;
        if (filter === 'today' && schedule.urgency !== 'today') return false;
        if (filter === 'submitted' && exam.status !== 'submitted') return false;
        if (filter === 'upcoming' && schedule.urgency !== 'upcoming')
          return false;
        if (filter === 'inProgress' && exam.status !== 'inProgress')
          return false;
        return true;
      })
      .sort(
        (left, right) =>
          reviewUrgencyRank(left.schedule.urgency) -
            reviewUrgencyRank(right.schedule.urgency) ||
          (left.schedule.dueAt ?? Number.MAX_SAFE_INTEGER) -
            (right.schedule.dueAt ?? Number.MAX_SAFE_INTEGER) ||
          right.exam.createdAt - left.exam.createdAt,
      );
  }, [entries, bookFilter, filter, query, viewMode]);

  const bookGroups = useMemo(
    () => makeExamGroups(libraryRoot, shelf, exams, links),
    [libraryRoot, shelf, exams, links],
  );
  useEffect(() => {
    if (!active || !libraryRoot || loading) return;
    // Adopt old path-keyed exams only when the version still matches a library book.
    const saved = examLinks(libraryRoot);
    const legacy = bookGroups.flatMap(({ key, book }) =>
      book && !key.startsWith('shelf:') && !saved.some((l) => l.key === key)
        ? [
            {
              key,
              path: book.relativePath,
              kind: book.kind,
              title: book.title,
              version: bookVersion(book),
            },
          ]
        : [],
    );
    if (legacy.length)
      try {
        storeLinks(libraryRoot, [...saved, ...legacy]);
      } catch {
        /* Existing exams remain readable. */
      }
  }, [active, libraryRoot, bookGroups, loading]);
  const groupFor = (key: string) =>
    bookGroups.find((group) => group.key === key);
  const navigate = (action: () => void) => {
    if (openedExam && guard.current)
      guard.current(() => {
        action();
        void refresh();
      });
    else action();
  };
  const browse = (key: string) => {
    setOpenedExam(null);
    onBookFilterChange(key);
    setFilter('all');
    setQuery('');
    setViewMode('list');
    setDetailsOpen(false);
    setSelectedId(null);
    scrollPosition.current = 0;
  };
  const previousFilter = useRef('');
  useEffect(() => {
    if (!active) return;
    if (
      bookFilter &&
      previousFilter.current !== bookFilter &&
      openedExam?.bookKey !== bookFilter
    ) {
      const show = () => {
        setOpenedExam(null);
        setViewMode((mode) => (mode === 'graph' ? mode : 'list'));
        setFilter('all');
        setQuery('');
        setReveal({ key: bookFilter });
      };
      if (guard.current) guard.current(show);
      else show();
    }
    previousFilter.current = bookFilter;
  }, [active, bookFilter, openedExam]);
  const selected =
    visible.find(({ exam }) => exam.id === selectedId) ?? visible[0] ?? null;

  const graphBookKey =
    bookFilter || selected?.exam.bookKey || bookGroups[0]?.key || '';
  const graphBook = groupFor(graphBookKey)?.book;
  const graphBookTitle =
    bookGroups.find((group) => group.key === graphBookKey)?.title ||
    graphBook?.title ||
    '未选择书籍';
  const graphCover = useMemo(
    () => findStoredCoverByBookKey(graphBook?.relativePath ?? graphBookKey),
    [graphBookKey, graphBook],
  );
  const selectedBook = selected && groupFor(selected.exam.bookKey)?.book;
  const currentExam = openedExam ?? selected?.exam;
  useAgentPage('exams', {
    label: openedExam ? '试卷详情' : '试卷中心',
    title: currentExam?.bookTitle,
    id: currentExam?.id,
    detail: currentExam?.sourceSectionLabel,
  });
  const sourceBook = openedExam && groupFor(openedExam.bookKey)?.book;
  const filteredBook = bookFilter ? groupFor(bookFilter) : null;
  return (
    <div className="exam-library-layout">
      <ExamLibraryRail
        active={active}
        root={libraryRoot}
        groups={bookGroups}
        books={shelf}
        selected={bookFilter}
        opened={openedExam}
        onOpen={open}
        onBrowse={browse}
        onRead={onOpenBook}
        onImport={onImportBook}
        navigate={navigate}
        reveal={reveal}
        onGenerate={(book, key) => setGeneration({ book, key })}
      />
      <div className="exam-library-content">
        {openedExam ? (
          <EpubExamWorkspace
            key={openedExam.id}
            active={active}
            onExamChange={syncDeskExam}
            onStatusChanged={refresh}
            navigationRef={guard}
            onOpenSource={
              sourceBook
                ? (href) =>
                    onOpenBook(sourceBook, href ?? openedExam.sourceSectionHref)
                : undefined
            }
            onOpenInCodeLab={onOpenInCodeLab}
            provider={provider}
            examId={openedExam.id}
            bookKey={openedExam.bookKey}
            onBack={() => {
              setOpenedExam(null);
              void refresh();
            }}
          />
        ) : (
          <main
            className={`exam-center exam-home filters-closed${detailsOpen ? ' details-open' : ''}`}
            aria-label="试卷与复习工作区"
          >
            <header className="exam-home-header">
              <h1>试卷</h1>
              <nav aria-label="试卷视图">
                {views.map(([mode, label, icon]) => (
                  <button
                    type="button"
                    key={mode}
                    aria-pressed={viewMode === mode}
                    onClick={() => {
                      if (mode === 'today') onBookFilterChange('');
                      setViewMode(mode);
                      setDetailsOpen(false);
                    }}
                  >
                    <ToolIcon path={icon} />
                    <span>{label}</span>
                    {mode === 'today' && dueCount > 0 && (
                      <span className="exam-home-nav-count">{dueCount}</span>
                    )}
                  </button>
                ))}
              </nav>
              <button
                type="button"
                title="刷新试卷"
                aria-label="刷新试卷"
                onClick={() => void refresh()}
                disabled={loading}
              >
                <ToolIcon path="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />
              </button>
              <button
                type="button"
                title="前往电子书"
                aria-label="前往电子书"
                onClick={onOpenShelf}
              >
                <ToolIcon path="M12 6v15M3 4q5-1 9 2 4-3 9-2v15q-5-1-9 2-4-3-9-2z" />
                <span>前往电子书</span>
              </button>
            </header>
            {error && (
              <p role="alert" className="exam-center-error">
                读取试卷失败 · {error}
                <button onClick={() => void refresh()}>重试</button>
              </p>
            )}
            {loading && !exams.length ? (
              <p className="exam-center-empty">正在加载试卷…</p>
            ) : viewMode === 'activity' ? (
              <div ref={listing} className="exam-history-scroll">
                <ExamActivity
                  entries={entries}
                  now={now}
                  selection={activity}
                  onChange={setActivity}
                  onOpen={open}
                />
              </div>
            ) : viewMode === 'today' ? (
              <div ref={listing} className="exam-today-scroll">
                <ExamToday
                  entries={visible}
                  recentId={recentId}
                  onOpen={open}
                  onBrowse={() => {
                    setFilter('all');
                    setQuery('');
                    setViewMode('list');
                  }}
                  onShelf={onOpenShelf}
                />
              </div>
            ) : (
              <div className="exam-center-body">
                <section className="exam-center-list" aria-label="试卷列表">
                  <div className="exam-browse-bar">
                    {filteredBook && (
                      <>
                        <button
                          type="button"
                          title="清除书籍筛选"
                          className="exam-filter-chip"
                          onClick={() => onBookFilterChange('')}
                        >
                          {filteredBook.title} ×
                        </button>
                        {filteredBook.book && (
                          <button
                            type="button"
                            onClick={() =>
                              setGeneration({
                                book: filteredBook.book!,
                                key: filteredBook.key,
                              })
                            }
                          >
                            生成试卷
                          </button>
                        )}
                      </>
                    )}
                    <input
                      type="search"
                      aria-label="搜索试卷"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="搜索章节或书籍…"
                    />
                    <select
                      aria-label="筛选试卷"
                      value={filter}
                      onChange={(event) =>
                        setFilter(event.target.value as ViewFilter)
                      }
                    >
                      <option value="all">全部状态</option>
                      <option value="inProgress">
                        未完成 ({inProgressCount})
                      </option>
                      <option value="overdue">逾期</option>
                      <option value="today">今日到期</option>
                      <option value="upcoming">三日内</option>
                      <option value="submitted">已交卷</option>
                    </select>
                    <small>{visible.length} 份</small>
                    {selected && (
                      <button
                        type="button"
                        aria-expanded={detailsOpen}
                        onClick={() => setDetailsOpen(!detailsOpen)}
                      >
                        详情
                      </button>
                    )}
                  </div>
                  {viewMode === 'graph' && visible.length ? (
                    <WorkspaceVisual id="exams">
                      <ExamGraphView
                        mode={bookFilter ? 'book' : 'library'}
                        bookKey={graphBookKey}
                        bookTitle={graphBookTitle}
                        coverDataUrl={graphCover}
                        items={visible}
                        selectedId={selected?.exam.id ?? null}
                        externalQuery={query}
                        onSelectExam={select}
                        onOpenExam={open}
                        onOpenBook={
                          graphBook ? () => onOpenBook(graphBook) : undefined
                        }
                        onSelectBookFilter={onBookFilterChange}
                      />
                    </WorkspaceVisual>
                  ) : !visible.length ? (
                    <div className="exam-center-empty">
                      <h2>{exams.length ? '没有匹配的试卷' : '还没有试卷'}</h2>
                      <p>从左侧书库添加书籍，选择章节或页码即可生成试卷。</p>
                      <button type="button" onClick={onOpenShelf}>
                        前往电子书阅读器
                      </button>
                    </div>
                  ) : (
                    <div className="exam-center-list-surface">
                      <div
                        ref={listScrollRef}
                        className="exam-center-list-scroll"
                      >
                        <div className="exam-center-table" role="table">
                          <div className="exam-center-table-head" role="row">
                            <span>范围</span>
                            <span>书</span>
                            <span>题量</span>
                            <span>轮次</span>
                            <span>到期</span>
                            <span>操作</span>
                          </div>
                          {visible.map(({ exam, schedule }) => (
                            <button
                              type="button"
                              key={exam.id}
                              role="row"
                              className={`exam-center-row ${selected?.exam.id === exam.id ? 'is-selected' : ''}`}
                              onClick={() => select(exam.id)}
                              onDoubleClick={() => open(exam)}
                              aria-pressed={selected?.exam.id === exam.id}
                            >
                              <span className="exam-row-title">
                                {exam.sourceSectionLabel || exam.bookTitle}
                              </span>
                              <span>{exam.bookTitle}</span>
                              <span>
                                {exam.status === 'inProgress' &&
                                exam.answeredCount !== undefined
                                  ? `${exam.answeredCount} / `
                                  : ''}
                                {exam.questionCount}
                              </span>
                              <span>
                                {schedule.completedRounds > 0
                                  ? `${schedule.completedRounds} 轮`
                                  : '未交'}
                              </span>
                              <span
                                className={
                                  schedule.urgency === 'overdue'
                                    ? 'is-overdue'
                                    : ''
                                }
                              >
                                {schedule.dueAt
                                  ? urgencyLabel(schedule)
                                  : '未交卷'}
                              </span>
                              <span
                                className="exam-row-action-link"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  open(exam);
                                }}
                              >
                                {exam.status === 'submitted'
                                  ? '复盘'
                                  : exam.answeredCount === 0
                                    ? '开始'
                                    : '继续'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                      <ExamScrollMinimap
                        scrollRef={listScrollRef}
                        label="试卷列表缩略导航"
                      />
                    </div>
                  )}
                </section>

                <aside className="exam-center-detail" aria-label="试卷详情">
                  <button
                    className="exam-hide-detail"
                    onClick={() => setDetailsOpen(false)}
                  >
                    关闭详情 ×
                  </button>
                  {selected ? (
                    <>
                      <div className="exam-center-detail-heading">
                        <span className="exam-detail-kicker">本卷</span>
                        <span
                          className={`exam-center-urgency-badge${selected.schedule.urgency === 'overdue' ? ' is-overdue' : ''}`}
                        >
                          {urgencyLabel(selected.schedule)}
                        </span>
                      </div>
                      <h2 className="exam-detail-title">
                        {selected.exam.sourceSectionLabel ||
                          selected.exam.bookTitle}
                      </h2>
                      <p className="exam-center-detail-book">
                        《{selected.exam.bookTitle}》
                      </p>

                      <div className="exam-stat-grid">
                        <div className="exam-stat-cell">
                          <span>题量</span>
                          <strong>
                            {selected.exam.questionCount} <small>题</small>
                          </strong>
                        </div>
                        <div className="exam-stat-cell">
                          <span>自评掌握率</span>
                          <strong>{masteryRate([selected.exam])}</strong>
                        </div>
                        <div className="exam-stat-cell">
                          <span>间隔</span>
                          <strong>
                            {selected.schedule.intervalDays
                              ? `${selected.schedule.intervalDays}`
                              : '—'}{' '}
                            <small>天</small>
                          </strong>
                        </div>
                        <div className="exam-stat-cell">
                          <span>到期</span>
                          <strong>
                            {selected.schedule.dueAt
                              ? formatDay(selected.schedule.dueAt).slice(5)
                              : '—'}
                          </strong>
                        </div>
                      </div>

                      <div className="exam-center-detail-actions">
                        <button
                          type="button"
                          className="is-primary exam-btn-primary"
                          onClick={() => open(selected.exam)}
                        >
                          <span>
                            {selected.exam.status === 'inProgress'
                              ? '继续作答'
                              : '查看复盘'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="exam-btn-secondary"
                          disabled={!selectedBook}
                          onClick={() =>
                            selectedBook &&
                            onOpenBook(
                              selectedBook,
                              selected?.exam.sourceSectionHref,
                            )
                          }
                        >
                          <span>对照原文</span>
                        </button>
                      </div>

                      <dl className="exam-detail-props-list">
                        <div>
                          <dt>上次交卷时间</dt>
                          <dd>
                            {formatDay(selected.exam.lastCompletedAt ?? null)}
                          </dd>
                        </div>
                        <div>
                          <dt>计划复习日期</dt>
                          <dd>{formatDay(selected.schedule.dueAt)}</dd>
                        </div>
                        <div>
                          <dt>当前距到期</dt>
                          <dd>
                            {selected.schedule.daysUntil !== null
                              ? selected.schedule.daysUntil < 0
                                ? `逾期 ${Math.abs(selected.schedule.daysUntil)} 天`
                                : selected.schedule.daysUntil === 0
                                  ? '今日到期'
                                  : `还剩 ${selected.schedule.daysUntil} 天`
                              : '—'}
                          </dd>
                        </div>
                        {selected.exam.difficulty && (
                          <div>
                            <dt>难度</dt>
                            <dd>{difficultyLabel(selected.exam.difficulty)}</dd>
                          </div>
                        )}
                      </dl>

                      <button
                        type="button"
                        className="exam-curve-link"
                        onClick={() => {
                          setActivity({ examId: selected.exam.id });
                          setViewMode('activity');
                          setDetailsOpen(false);
                        }}
                      >
                        查看刷题记录与复习曲线 <span aria-hidden="true">→</span>
                      </button>
                    </>
                  ) : (
                    <div className="exam-center-empty">
                      <p>选择一份试卷，查看题量、间隔和到期。</p>
                    </div>
                  )}
                </aside>
              </div>
            )}
          </main>
        )}
      </div>
      {generation && (
        <ExamGenerationDialog
          book={generation.book}
          bookKey={generation.key}
          provider={provider}
          close={() => setGeneration(null)}
          onSaved={(exam) => {
            setGeneration(null);
            browse(exam.bookKey);
            setSelectedId(exam.id);
            setReveal({ key: exam.bookKey });
            void refresh();
          }}
        />
      )}
    </div>
  );
}
