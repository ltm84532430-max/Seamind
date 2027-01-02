import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { WorkspaceMenu } from '../components/WorkspaceMenu';
import type { EpubBookDocument, PdfBookDocument } from '../library/library';
import PdfBookCover from './PdfBookCover';
import {
  epubProgressKey,
  loadEpubBookMetadata,
  loadEpubReadingActivity,
  pdfProgressKey,
  type EpubBookMetadata,
} from './ebook-storage';
import { getPdfBookSummary } from './pdf-book-store';
import {
  learningPathBookProgress,
  learningPathId,
  loadLearningPaths,
  saveLearningPaths,
} from './ebook-learning-path';
import type {
  LearningPath,
  LearningPathBook,
  LearningPathStage,
} from './ebook-learning-path';
import './ebook-learning-paths.css';

function move<T>(items: T[], index: number, direction: -1 | 1) {
  const next = [...items];
  const other = index + direction;
  if (other < 0 || other >= next.length) return next;
  [next[index], next[other]] = [next[other], next[index]];
  return next;
}

function formatWordsCompact(value: number): string {
  if (value >= 100_000) {
    return `${(value / 10_000).toFixed(1)}万`;
  }
  if (value >= 10_000) {
    return `${(value / 10_000).toFixed(2).replace(/\.?0+$/, '')}万`;
  }
  return new Intl.NumberFormat('zh-CN').format(value);
}

function BookThumb({
  title,
  coverDataUrl,
  rootPath,
  pdfBook,
  colorIndex = 0,
}: {
  title: string;
  coverDataUrl?: string;
  rootPath?: string;
  pdfBook?: PdfBookDocument;
  colorIndex?: number;
}) {
  return (
    <span className="ep-thumb">
      {pdfBook && rootPath ? (
        <PdfBookCover
          rootPath={rootPath}
          book={pdfBook}
          colorIndex={colorIndex}
          compact
        />
      ) : coverDataUrl ? (
        <img src={coverDataUrl} alt={`${title}封面`} />
      ) : (
        <span className="ep-thumb-fallback" aria-hidden="true">
          {title.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

export default function EbookLearningPaths({
  rootPath,
  books,
  pdfBooks = [],
  onOpenBook,
  onOpenPdfBook,
}: {
  rootPath: string;
  books: EpubBookDocument[];
  pdfBooks?: PdfBookDocument[];
  onOpenBook: (book: EpubBookDocument) => void;
  onOpenPdfBook?: (book: PdfBookDocument) => void;
}) {
  const [paths, setPaths] = useState(() => loadLearningPaths(rootPath));
  const [selectedId, setSelectedId] = useState('');
  const [creatingPath, setCreatingPath] = useState(false);
  const [newPathTitle, setNewPathTitle] = useState('');
  const [creatingStage, setCreatingStage] = useState(false);
  const [newStageTitle, setNewStageTitle] = useState('');
  const [collapsedStages, setCollapsedStages] = useState<
    Record<string, boolean>
  >({});
  const [addingBookStageId, setAddingBookStageId] = useState('');
  const [bookKey, setBookKey] = useState('');
  const [targetWords, setTargetWords] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [editingBookId, setEditingBookId] = useState('');
  const [manualWords, setManualWords] = useState('');
  const [renamingId, setRenamingId] = useState('');
  const [renameTitle, setRenameTitle] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setPaths(loadLearningPaths(rootPath));
    setSelectedId('');
    setAddingBookStageId('');
    setEditingBookId('');
    setCreatingPath(false);
    setCreatingStage(false);
  }, [rootPath]);

  const bookChoices = useMemo(() => {
    const epubChoices = books.map((book) => {
      const key = epubProgressKey(book);
      const metadata = loadEpubBookMetadata(key);
      const activity = loadEpubReadingActivity(key);
      return {
        kind: 'epub' as const,
        epubBook: book,
        pdfBook: undefined as PdfBookDocument | undefined,
        key,
        title: metadata?.title || book.title,
        metadata,
        activity,
      };
    });
    const pdfChoices = pdfBooks.map((book) => {
      const key = pdfProgressKey(book);
      const summary = getPdfBookSummary(rootPath, book.relativePath);
      const progress =
        summary?.pageCount && summary.pageCount > 0
          ? Math.min(1, Math.max(0, summary.pageNumber / summary.pageCount))
          : 0;
      const pdfMetadata: EpubBookMetadata = {
        title: book.title,
        author: '',
        progress,
        lastReadAt: (summary?.updatedAt ?? 0) * 1000,
      };
      return {
        kind: 'pdf' as const,
        epubBook: undefined as EpubBookDocument | undefined,
        pdfBook: book,
        key,
        title: book.title,
        metadata: pdfMetadata,
        activity: null,
      };
    });
    return [...epubChoices, ...pdfChoices];
  }, [books, pdfBooks, rootPath]);
  const openChoiceBook = (choice: (typeof bookChoices)[number]) => {
    if (choice.kind === 'epub' && choice.epubBook) {
      onOpenBook(choice.epubBook);
    } else if (choice.kind === 'pdf' && choice.pdfBook && onOpenPdfBook) {
      onOpenPdfBook(choice.pdfBook);
    }
  };
  const byKey = useMemo(
    () => new Map(bookChoices.map((choice) => [choice.key, choice])),
    [bookChoices],
  );
  const selected = paths.find((path) => path.id === selectedId) ?? paths[0];

  const commit = (next: LearningPath[]) => {
    if (!saveLearningPaths(rootPath, next)) {
      setError('本地存储不可用，修改未保存。');
      return false;
    }
    setPaths(next);
    setError('');
    return true;
  };
  const updateSelected = (update: (path: LearningPath) => LearningPath) => {
    if (!selected) return false;
    return commit(
      paths.map((path) => (path.id === selected.id ? update(path) : path)),
    );
  };
  const updateStage = (
    stageId: string,
    update: (stage: LearningPathStage) => LearningPathStage,
  ) =>
    updateSelected((path) => ({
      ...path,
      stages: path.stages.map((stage) =>
        stage.id === stageId ? update(stage) : stage,
      ),
    }));

  const createPath = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = newPathTitle.trim();
    if (!title) return;
    const path: LearningPath = {
      id: learningPathId(),
      title: title.slice(0, 120),
      stages: [],
      createdAt: Date.now(),
    };
    if (commit([...paths, path])) {
      setSelectedId(path.id);
      setNewPathTitle('');
      setCreatingPath(false);
    }
  };

  const createStage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = newStageTitle.trim();
    if (!title) return;
    if (
      updateSelected((path) => ({
        ...path,
        stages: [
          ...path.stages,
          { id: learningPathId(), title: title.slice(0, 120), books: [] },
        ],
      }))
    ) {
      setNewStageTitle('');
      setCreatingStage(false);
    }
  };

  const toggleStageCollapsed = (stageId: string) => {
    setCollapsedStages((prev) => ({ ...prev, [stageId]: !prev[stageId] }));
  };

  const openBookEditor = (stageId: string) => {
    setCollapsedStages((prev) => ({ ...prev, [stageId]: false }));
    setAddingBookStageId(stageId);
    setEditingBookId('');
    setBookKey('');
    setTargetWords('');
    setDueDate('');
  };

  const selectBook = (key: string) => {
    setBookKey(key);
    const choice = byKey.get(key);
    const remaining = choice?.activity?.estimatedTotalWords
      ? Math.round(
          choice.activity.estimatedTotalWords *
            (1 -
              Math.max(
                choice.activity.furthestProgress,
                choice.metadata?.progress ?? 0,
              )),
        )
      : 0;
    setTargetWords(remaining > 0 ? String(remaining) : '');
  };

  const addBook = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const choice = byKey.get(bookKey);
    const target = Number(targetWords);
    if (
      !choice ||
      !Number.isSafeInteger(target) ||
      target < 1 ||
      target > 100_000_000
    )
      return;
    if (
      selected.stages.some((stage) =>
        stage.books.some((book) => book.progressKey === bookKey),
      )
    ) {
      setError('这本书已经在当前阅读路径中。');
      return;
    }
    const entry: LearningPathBook = {
      id: learningPathId(),
      progressKey: bookKey,
      title: choice.title,
      targetWords: target,
      baselineProgress: Math.max(
        choice.metadata?.progress ?? 0,
        choice.activity?.furthestProgress ?? 0,
      ),
      manualWords: 0,
      dueDate,
    };
    if (
      updateStage(addingBookStageId, (stage) => ({
        ...stage,
        books: [...stage.books, entry],
      }))
    )
      setAddingBookStageId('');
  };

  const saveBookEdit = (
    event: FormEvent<HTMLFormElement>,
    stageId: string,
    entry: LearningPathBook,
  ) => {
    event.preventDefault();
    const target = Number(targetWords);
    const completed = Number(manualWords);
    if (
      !Number.isSafeInteger(target) ||
      target < 1 ||
      target > 100_000_000 ||
      !Number.isSafeInteger(completed) ||
      completed < 0 ||
      completed > 100_000_000
    )
      return;
    if (
      updateStage(stageId, (stage) => ({
        ...stage,
        books: stage.books.map((book) =>
          book.id === entry.id
            ? { ...book, targetWords: target, manualWords: completed, dueDate }
            : book,
        ),
      }))
    )
      setEditingBookId('');
  };

  const rename = (event: FormEvent<HTMLFormElement>, stageId?: string) => {
    event.preventDefault();
    const title = renameTitle.trim().slice(0, 120);
    if (!title) return;
    const saved = stageId
      ? updateStage(stageId, (stage) => ({ ...stage, title }))
      : updateSelected((path) => ({ ...path, title }));
    if (saved) setRenamingId('');
  };

  const moveBookToStage = (
    stageIndex: number,
    entry: LearningPathBook,
    direction: -1 | 1,
  ) => {
    const destinationIndex = stageIndex + direction;
    updateSelected((path) => ({
      ...path,
      stages: path.stages.map((stage, index) => {
        if (index === stageIndex)
          return {
            ...stage,
            books: stage.books.filter((book) => book.id !== entry.id),
          };
        if (index === destinationIndex)
          return {
            ...stage,
            books:
              direction < 0 ? [...stage.books, entry] : [entry, ...stage.books],
          };
        return stage;
      }),
    }));
  };

  const allEntries = selected?.stages.flatMap((stage) => stage.books) ?? [];
  const totalWords = allEntries.reduce(
    (sum, book) => sum + book.targetWords,
    0,
  );
  const completedWords = allEntries.reduce((sum, book) => {
    const choice = byKey.get(book.progressKey);
    return (
      sum +
      learningPathBookProgress(
        book,
        choice?.metadata ?? null,
        choice?.activity ?? null,
      ).completedWords
    );
  }, 0);
  const completedBookCount = allEntries.filter((book) => {
    const choice = byKey.get(book.progressKey);
    return (
      learningPathBookProgress(
        book,
        choice?.metadata ?? null,
        choice?.activity ?? null,
      ).completedWords >= book.targetWords
    );
  }).length;
  const totalPercent = totalWords
    ? Math.min(100, Math.round((completedWords / totalWords) * 100))
    : 0;
  const nextBook = allEntries.find((book) => {
    const choice = byKey.get(book.progressKey);
    return (
      learningPathBookProgress(
        book,
        choice?.metadata ?? null,
        choice?.activity ?? null,
      ).completedWords < book.targetWords
    );
  });
  const nextBookChoice = nextBook ? byKey.get(nextBook.progressKey) : undefined;
  const allCompleted =
    allEntries.length > 0 && completedBookCount === allEntries.length;

  let sequence = 0;

  return (
    <section className="ep-root" aria-label="技能阅读路径">
      {error && (
        <p className="ep-error" role="alert">
          {error}
        </p>
      )}
      <div className="ep-switcher-block">
        <h2 className="ep-goal-heading">技能目标</h2>
        <div className="ep-switcher-row">
          <nav className="ep-pill-list" aria-label="技能目标列表">
            {paths.map((path) => {
              const count = path.stages.reduce(
                (sum, stage) => sum + stage.books.length,
                0,
              );
              const isSelected = path.id === selected?.id;
              return (
                <button
                  key={path.id}
                  type="button"
                  className={`ep-pill${isSelected ? ' is-active' : ''}`}
                  aria-current={isSelected ? 'page' : undefined}
                  title={`${path.title}（${path.stages.length} 阶段 · ${count} 本）`}
                  onClick={() => {
                    setSelectedId(path.id);
                    setAddingBookStageId('');
                    setEditingBookId('');
                  }}
                >
                  <span className="ep-pill-name">{path.title}</span>
                  <span className="ep-pill-count">{count}</span>
                </button>
              );
            })}
            <button
              type="button"
              className={`ep-pill ep-pill-add${creatingPath ? ' is-open' : ''}`}
              aria-expanded={creatingPath}
              onClick={() => setCreatingPath((v) => !v)}
            >
              ＋ 新目标
            </button>
          </nav>
        </div>

        {creatingPath && (
          <form className="ep-inline-form" onSubmit={createPath}>
            <input
              autoFocus
              id="ebook-path-new-title"
              value={newPathTitle}
              onChange={(event) => setNewPathTitle(event.target.value)}
              maxLength={120}
              placeholder="输入新技能目标名称…"
              required
            />
            <button type="submit" className="ep-btn-primary">
              创建
            </button>
            <button
              type="button"
              className="ep-btn-ghost"
              onClick={() => {
                setCreatingPath(false);
                setNewPathTitle('');
              }}
            >
              取消
            </button>
          </form>
        )}
      </div>

      {selected ? (
        <div className="ep-detail">
          {/* 2. Focused Summary Card */}
          <header className="ep-summary">
            <div className="ep-summary-head">
              {renamingId === `path:${selected.id}` ? (
                <form
                  className="ep-inline-form ep-rename-form"
                  onSubmit={(event) => rename(event)}
                >
                  <input
                    autoFocus
                    value={renameTitle}
                    maxLength={120}
                    required
                    onChange={(event) => setRenameTitle(event.target.value)}
                    aria-label="技能目标名称"
                  />
                  <button type="submit" className="ep-btn-primary">
                    保存
                  </button>
                  <button
                    type="button"
                    className="ep-btn-ghost"
                    onClick={() => setRenamingId('')}
                  >
                    取消
                  </button>
                </form>
              ) : (
                <div className="ep-summary-title">
                  <h2>{selected.title}</h2>
                  <span className="ep-summary-pct">{totalPercent}%</span>
                </div>
              )}

              <WorkspaceMenu
                label="路径管理"
                panelClassName="ebook-plan-more-menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRenamingId(`path:${selected.id}`);
                    setRenameTitle(selected.title);
                  }}
                >
                  重命名路径
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `删除「${selected.title}」及其中的阅读阶段？`,
                      )
                    )
                      return;
                    if (commit(paths.filter((path) => path.id !== selected.id)))
                      setSelectedId('');
                  }}
                >
                  删除路径
                </button>
              </WorkspaceMenu>
            </div>

            <div className="ep-path-progress">
              <div className="ep-summary-meta">
                <span>
                  {selected.stages.length} 阶段 · {completedBookCount}/
                  {allEntries.length} 本
                </span>
                <span>
                  {formatWordsCompact(completedWords)} /{' '}
                  {formatWordsCompact(totalWords)} 字
                </span>
              </div>
              <div
                className="ep-meter"
                role="progressbar"
                aria-label="路径总阅读进度"
                aria-valuemin={0}
                aria-valuemax={totalWords || 1}
                aria-valuenow={completedWords}
              >
                <i style={{ width: `${totalPercent}%` }} />
              </div>
            </div>

            {nextBook && nextBookChoice && (
              <div className="ep-next-spotlight">
                <BookThumb
                  title={nextBookChoice.title}
                  coverDataUrl={nextBookChoice.metadata?.coverDataUrl}
                  rootPath={rootPath}
                  pdfBook={nextBookChoice.pdfBook}
                />
                <div className="ep-next-info">
                  <span className="ep-next-tag">当前焦点</span>
                  <strong title={nextBookChoice.title}>
                    {nextBookChoice.title}
                  </strong>
                </div>
                <button
                  type="button"
                  className="ep-btn-primary ep-next-btn"
                  onClick={() => openChoiceBook(nextBookChoice)}
                >
                  继续阅读
                </button>
              </div>
            )}
          </header>

          {/* 3. Bounded Stage Roadmap */}
          <ol className="ep-roadmap">
            {selected.stages.map((stage, stageIndex) => {
              const stageDoneCount = stage.books.filter((entry) => {
                const c = byKey.get(entry.progressKey);
                return (
                  learningPathBookProgress(
                    entry,
                    c?.metadata ?? null,
                    c?.activity ?? null,
                  ).completedWords >= entry.targetWords
                );
              }).length;
              const stageComplete =
                stage.books.length > 0 && stageDoneCount === stage.books.length;
              const stageHasNext = stage.books.some(
                (entry) => entry.id === nextBook?.id,
              );
              const isCollapsed = Boolean(collapsedStages[stage.id]);
              return (
                <li
                  className={`ep-stage${stageComplete ? ' is-complete' : ''}${stageHasNext ? ' is-current' : ''}${isCollapsed ? ' is-collapsed' : ''}`}
                  key={stage.id}
                >
                  <div className="ep-stage-head">
                    <button
                      type="button"
                      className="ep-stage-toggle"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleStageCollapsed(stage.id)}
                    >
                      <span className="ep-stage-num">
                        {String(stageIndex + 1).padStart(2, '0')}
                      </span>
                      <span className="ep-stage-title" title={stage.title}>
                        {stage.title}
                      </span>
                      <span className="ep-stage-stat">
                        {stageDoneCount}/{stage.books.length}
                      </span>
                      <span className="ep-stage-caret" aria-hidden="true">
                        {isCollapsed ? '▸' : '▾'}
                      </span>
                    </button>

                    <div className="ep-stage-tools">
                      <button
                        type="button"
                        className="ep-icon-btn"
                        aria-label={`向「${stage.title}」添加书籍`}
                        title="添加书籍到此阶段"
                        disabled={!bookChoices.length}
                        onClick={() => openBookEditor(stage.id)}
                      >
                        ＋
                      </button>
                      <WorkspaceMenu
                        label={`管理阶段 ${stage.title}`}
                        panelClassName="ebook-plan-more-menu"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setRenamingId(`stage:${stage.id}`);
                            setRenameTitle(stage.title);
                          }}
                        >
                          重命名
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={stageIndex === 0}
                          onClick={() =>
                            updateSelected((path) => ({
                              ...path,
                              stages: move(path.stages, stageIndex, -1),
                            }))
                          }
                        >
                          上移阶段
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={stageIndex === selected.stages.length - 1}
                          onClick={() =>
                            updateSelected((path) => ({
                              ...path,
                              stages: move(path.stages, stageIndex, 1),
                            }))
                          }
                        >
                          下移阶段
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          onClick={() => {
                            if (
                              stage.books.length &&
                              !window.confirm(
                                `删除「${stage.title}」及其中 ${stage.books.length} 本书？`,
                              )
                            )
                              return;
                            updateSelected((path) => ({
                              ...path,
                              stages: path.stages.filter(
                                (item) => item.id !== stage.id,
                              ),
                            }));
                          }}
                        >
                          删除阶段
                        </button>
                      </WorkspaceMenu>
                    </div>
                  </div>

                  {renamingId === `stage:${stage.id}` && (
                    <form
                      className="ep-inline-form ep-stage-rename"
                      onSubmit={(event) => rename(event, stage.id)}
                    >
                      <input
                        autoFocus
                        value={renameTitle}
                        maxLength={120}
                        required
                        onChange={(event) => setRenameTitle(event.target.value)}
                        aria-label="阶段名称"
                      />
                      <button type="submit" className="ep-btn-primary">
                        保存
                      </button>
                      <button
                        type="button"
                        className="ep-btn-ghost"
                        onClick={() => setRenamingId('')}
                      >
                        取消
                      </button>
                    </form>
                  )}

                  {!isCollapsed && (
                    <div className="ep-stage-body">
                      {stage.books.length > 0 ? (
                        <ol className="ep-book-list">
                          {stage.books.map((entry, bookIndex) => {
                            sequence += 1;
                            const choice = byKey.get(entry.progressKey);
                            const progress = learningPathBookProgress(
                              entry,
                              choice?.metadata ?? null,
                              choice?.activity ?? null,
                            );
                            const done =
                              progress.completedWords >= entry.targetWords;
                            const isNext = entry.id === nextBook?.id;
                            const pct = entry.targetWords
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (progress.completedWords /
                                      entry.targetWords) *
                                      100,
                                  ),
                                )
                              : 0;
                            const displayTitle = choice?.title || entry.title;

                            return (
                              <li
                                className={`ep-book${done ? ' is-done' : ''}${isNext ? ' is-next' : ''}`}
                                key={entry.id}
                              >
                                <span
                                  className="ep-book-dot"
                                  aria-hidden="true"
                                  title={`第 ${sequence} 本`}
                                >
                                  {done ? '✓' : sequence}
                                </span>
                                <BookThumb
                                  title={displayTitle}
                                  coverDataUrl={choice?.metadata?.coverDataUrl}
                                  rootPath={rootPath}
                                  pdfBook={choice?.pdfBook}
                                  colorIndex={bookIndex}
                                />
                                <div className="ep-book-body">
                                  <div className="ep-book-top">
                                    <button
                                      type="button"
                                      className="ep-book-title-btn"
                                      title={displayTitle}
                                      disabled={!choice}
                                      onClick={() => {
                                        if (choice) openChoiceBook(choice);
                                      }}
                                    >
                                      {displayTitle}
                                    </button>
                                    <WorkspaceMenu
                                      label={`管理书籍 ${displayTitle}`}
                                      panelClassName="ebook-plan-more-menu"
                                    >
                                      {choice && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => openChoiceBook(choice)}
                                        >
                                          打开阅读
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setEditingBookId(entry.id);
                                          setAddingBookStageId('');
                                          setTargetWords(
                                            String(entry.targetWords),
                                          );
                                          setManualWords(
                                            String(entry.manualWords),
                                          );
                                          setDueDate(entry.dueDate);
                                        }}
                                      >
                                        编辑进度
                                      </button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        disabled={bookIndex === 0}
                                        onClick={() =>
                                          updateStage(stage.id, (value) => ({
                                            ...value,
                                            books: move(
                                              value.books,
                                              bookIndex,
                                              -1,
                                            ),
                                          }))
                                        }
                                      >
                                        上移一位
                                      </button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        disabled={
                                          bookIndex === stage.books.length - 1
                                        }
                                        onClick={() =>
                                          updateStage(stage.id, (value) => ({
                                            ...value,
                                            books: move(
                                              value.books,
                                              bookIndex,
                                              1,
                                            ),
                                          }))
                                        }
                                      >
                                        下移一位
                                      </button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        disabled={stageIndex === 0}
                                        onClick={() =>
                                          moveBookToStage(stageIndex, entry, -1)
                                        }
                                      >
                                        移至上阶段
                                      </button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        disabled={
                                          stageIndex ===
                                          selected.stages.length - 1
                                        }
                                        onClick={() =>
                                          moveBookToStage(stageIndex, entry, 1)
                                        }
                                      >
                                        移至下阶段
                                      </button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="is-danger"
                                        onClick={() =>
                                          updateStage(stage.id, (value) => ({
                                            ...value,
                                            books: value.books.filter(
                                              (book) => book.id !== entry.id,
                                            ),
                                          }))
                                        }
                                      >
                                        移除书籍
                                      </button>
                                    </WorkspaceMenu>
                                  </div>

                                  <div className="ep-book-sub">
                                    <span className="ep-book-words">
                                      {formatWordsCompact(
                                        progress.completedWords,
                                      )}{' '}
                                      / {formatWordsCompact(entry.targetWords)}
                                      {entry.dueDate
                                        ? ` · ${entry.dueDate}`
                                        : ''}
                                      {!choice ? ' · 已移出书架' : ''}
                                    </span>
                                    <span
                                      className={`ep-book-status${done ? ' is-done' : isNext ? ' is-next' : ''}`}
                                    >
                                      {done
                                        ? '已完成'
                                        : isNext
                                          ? '下一本'
                                          : `${pct}%`}
                                    </span>
                                  </div>

                                  <div
                                    className="ep-meter is-slim"
                                    role="progressbar"
                                    aria-label={`${displayTitle}进度`}
                                    aria-valuemin={0}
                                    aria-valuemax={entry.targetWords}
                                    aria-valuenow={progress.completedWords}
                                  >
                                    <i style={{ width: `${pct}%` }} />
                                  </div>

                                  {editingBookId === entry.id && (
                                    <form
                                      className="ep-form-card"
                                      onSubmit={(event) =>
                                        saveBookEdit(event, stage.id, entry)
                                      }
                                    >
                                      <label>
                                        计划字数
                                        <input
                                          type="number"
                                          min="1"
                                          max="100000000"
                                          step="1"
                                          required
                                          value={targetWords}
                                          onChange={(event) =>
                                            setTargetWords(event.target.value)
                                          }
                                        />
                                      </label>
                                      <label>
                                        手动已读
                                        <input
                                          type="number"
                                          min="0"
                                          max="100000000"
                                          step="1"
                                          required
                                          value={manualWords}
                                          onChange={(event) =>
                                            setManualWords(event.target.value)
                                          }
                                        />
                                      </label>
                                      <label>
                                        目标日期
                                        <input
                                          type="date"
                                          value={dueDate}
                                          onChange={(event) =>
                                            setDueDate(event.target.value)
                                          }
                                        />
                                      </label>
                                      <div className="ep-form-actions">
                                        <button
                                          type="submit"
                                          className="ep-btn-primary"
                                        >
                                          保存
                                        </button>
                                        <button
                                          type="button"
                                          className="ep-btn-ghost"
                                          onClick={() => setEditingBookId('')}
                                        >
                                          取消
                                        </button>
                                      </div>
                                    </form>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <p className="ep-stage-empty">
                          暂无书籍，点击右上角「＋」添加
                        </p>
                      )}

                      {addingBookStageId === stage.id && (
                        <form className="ep-form-card" onSubmit={addBook}>
                          <label>
                            选择书籍
                            <select
                              required
                              value={bookKey}
                              onChange={(event) =>
                                selectBook(event.target.value)
                              }
                            >
                              <option value="">
                                选择书架中的书籍（EPUB / PDF）
                              </option>
                              {bookChoices
                                .filter(
                                  (choice) =>
                                    !allEntries.some(
                                      (entry) =>
                                        entry.progressKey === choice.key,
                                    ),
                                )
                                .map((choice) => (
                                  <option key={choice.key} value={choice.key}>
                                    {choice.kind === 'pdf'
                                      ? `[PDF] ${choice.title}`
                                      : choice.title}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <label>
                            计划字数
                            <input
                              type="number"
                              min="1"
                              max="100000000"
                              step="1"
                              required
                              value={targetWords}
                              onChange={(event) =>
                                setTargetWords(event.target.value)
                              }
                              placeholder="例如 50000"
                            />
                          </label>
                          <label>
                            目标日期
                            <input
                              type="date"
                              value={dueDate}
                              onChange={(event) =>
                                setDueDate(event.target.value)
                              }
                            />
                          </label>
                          <div className="ep-form-actions">
                            <button type="submit" className="ep-btn-primary">
                              加入阶段
                            </button>
                            <button
                              type="button"
                              className="ep-btn-ghost"
                              onClick={() => setAddingBookStageId('')}
                            >
                              取消
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          {/* 4. Clear Terminal Milestone Boundary + Lightweight Add Stage */}
          <footer
            className={`ep-terminal${allCompleted ? ' is-complete' : ''}`}
            aria-label="技能路径终点界限"
          >
            <div className="ep-terminal-line">
              <span className="ep-terminal-dot" aria-hidden="true">
                {allCompleted ? '✓' : '◆'}
              </span>
              <div className="ep-terminal-copy">
                <strong>
                  {allCompleted ? '路径目标已达成' : '终点 · 达成界限'}
                </strong>
                <span>
                  {selected.stages.length > 0
                    ? `完成全部 ${selected.stages.length} 个阶段（${completedBookCount}/${allEntries.length} 本）`
                    : '添加第 1 个阶段以规划路线'}
                </span>
              </div>
            </div>

            {creatingStage ? (
              <form className="ep-inline-form" onSubmit={createStage}>
                <input
                  autoFocus
                  id="ebook-path-stage-title"
                  value={newStageTitle}
                  onChange={(event) => setNewStageTitle(event.target.value)}
                  maxLength={120}
                  placeholder="阶段名（如：基础概念 / 实战）"
                  required
                />
                <button type="submit" className="ep-btn-primary">
                  添加
                </button>
                <button
                  type="button"
                  className="ep-btn-ghost"
                  onClick={() => {
                    setCreatingStage(false);
                    setNewStageTitle('');
                  }}
                >
                  取消
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="ep-add-stage-btn"
                onClick={() => setCreatingStage(true)}
              >
                ＋ 添加阅读阶段
              </button>
            )}
          </footer>
        </div>
      ) : (
        <div className="ep-empty-state">
          <strong>还没有技能路径</strong>
          <p>创建一个技能目标，再按阶段加入要读的书。</p>
        </div>
      )}
    </section>
  );
}
