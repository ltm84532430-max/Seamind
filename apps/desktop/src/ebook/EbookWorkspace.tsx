import { useAgentPage } from '../agent/active-page';
import { substringIndex } from '../performance/search/substring-index';
import { useDebouncedValue } from '../workbench/use-debounced-value';
import { lazy, memo, Suspense, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { useNotebookLmStore } from '../notebooklm/notebooklm-store';
import { EbookPageNavigation, type EbookPage } from './EbookPageNavigation';
import {
  EbookContextMenu,
  type BookContextMenuTarget,
} from './EbookContextMenu';
import type {
  EpubBookDocument,
  LibrarySnapshot,
  PdfBookDocument,
} from '../library/library';
import { libraryApi } from '../library/library-api';
import {
  getPdfBookSummary,
  loadPdfBookMetadata,
  savePdfBookMetadata,
} from './pdf-book-store';
import PdfBookCover from './PdfBookCover';
import type { EpubExamSummary } from '../exams/epub-exams';
import {
  examLinks,
  linkedKey,
  registerExamBook,
  examBelongsHere,
} from '../exams/exam-library';
import { listEpubExams } from '../exams/epub-exams';
import {
  clearEpubReaderData,
  deleteEpubReadingPlan,
  EBOOK_READING_ACTIVITY_EVENT,
  epubProgressKey,
  loadEpubAnnotations,
  loadEpubBookMetadata,
  loadEpubReadingActivity,
  loadEpubReadingPlan,
  pdfProgressKey,
  saveEpubBookMetadata,
  saveEpubReadingPlan,
} from './ebook-storage';
import { scheduleExamReview } from '../exams/review-schedule';
import { subscribeEpubCoverHydration } from './epub-cover-store';
import type { EpubBookMetadata, EpubReadingPlan } from './ebook-storage';
import { formatReadingDurationCompact } from './ebook-reading-analytics';
import {
  buildShelfGridCssVars,
  loadShelfColumns,
  MAX_SHELF_COLUMNS,
  MIN_SHELF_COLUMNS,
  saveShelfColumns,
} from './ebook-shelf-density';
import EbookReadingDashboard from './EbookReadingDashboard';
import type { EbookDashboardBook } from './EbookReadingDashboard';
import EbookReadingHeatmap from './EbookReadingHeatmap';
import ZlibSearchDialog from './ZlibSearchDialog';
import {
  Bookshelf3DView,
  type Bookshelf3DItem,
  type Bookshelf3DTier,
} from './folio-3d/Bookshelf3DView';

const NotebookStudioWorkspace = lazy(async () => {
  const studio = await import('../notebooklm/NotebookStudioWorkspace');
  return { default: memo(studio.NotebookStudioWorkspace) };
});

type ShelfSort = 'recent' | 'title' | 'added';
type ShelfViewMode = 'grid' | 'shelf3d';

const SHELF_VIEW_STORAGE_KEY = 'seamind:ebook:shelf-view';

function loadShelfViewMode(): ShelfViewMode {
  try {
    return localStorage.getItem(SHELF_VIEW_STORAGE_KEY) === 'shelf3d'
      ? 'shelf3d'
      : 'grid';
  } catch {
    return 'grid';
  }
}

function saveShelfViewMode(mode: ShelfViewMode): void {
  try {
    localStorage.setItem(SHELF_VIEW_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}
type CategoryTarget =
  | { kind: 'epub'; book: EpubBookDocument }
  | { kind: 'pdf'; book: PdfBookDocument };
type ReadingPlanTarget =
  | { kind: 'epub'; book: EpubBookDocument }
  | { kind: 'pdf'; book: PdfBookDocument };
type CategoryGroupItem =
  | { kind: 'epub'; book: EpubBookDocument; metadata: EpubBookMetadata | null }
  | { kind: 'pdf'; book: PdfBookDocument };

export default function EbookWorkspace({
  active,
  snapshot,
  busy,
  onImport,
  bookImportResetPending,
  onBookImportShown,
  onRefresh,
  onChooseRoot,
  onOpenBook,
  onOpenPdfBook,
  onCreateTask,
  onDeleteBook,
  onDeletePdfBook,
  onOpenExams,
}: {
  active: boolean;
  snapshot: LibrarySnapshot | null;
  busy: boolean;
  onImport: () => void;
  bookImportResetPending: boolean;
  onBookImportShown: () => void;
  onRefresh: () => void;
  onChooseRoot: () => void;
  onOpenBook: (book: EpubBookDocument) => void;
  onOpenPdfBook: (book: PdfBookDocument) => void;
  onCreateTask: (book: EpubBookDocument) => void;
  onDeleteBook: (book: EpubBookDocument) => Promise<void>;
  onDeletePdfBook: (book: PdfBookDocument) => Promise<void>;
  onOpenExams: (bookKey: string) => void;
}) {
  const books = snapshot?.books ?? [];
  const pdfBooks = snapshot?.pdfBooks ?? [];
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<EbookPage>('shelf');
  useAgentPage(
    'reader',
    active
      ? {
          subView: page === 'notebook' ? 'research' : page,
          label: {
            shelf: '我的书架',
            notebook: '研究笔记本',
            plan: '阅读计划',
            online: '在线找书',
            heatmap: '阅读热力',
          }[page],
        }
      : null,
  );
  const [notebookOpened, setNotebookOpened] = useState(false);
  function selectPage(next: EbookPage) {
    if (next === 'notebook') setNotebookOpened(true);
    setPage(next);
  }
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [categoryError, setCategoryError] = useState('');
  const [categoryTarget, setCategoryTarget] = useState<CategoryTarget | null>(
    null,
  );
  const [newCategoryName, setNewCategoryName] = useState('');
  const [sortBy, setSortBy] = useState<ShelfSort>('recent');
  const [shelfViewMode, setShelfViewMode] =
    useState<ShelfViewMode>(loadShelfViewMode);
  const updateShelfViewMode = (next: ShelfViewMode) => {
    setShelfViewMode(next);
    saveShelfViewMode(next);
  };
  const [shelfColumns, setShelfColumns] = useState<number>(() =>
    loadShelfColumns(),
  );
  const updateShelfColumns = (cols: number) => {
    const saved = saveShelfColumns(cols);
    setShelfColumns(saved);
  };
  const shelfGridStyle = useMemo(
    () => buildShelfGridCssVars(shelfColumns),
    [shelfColumns],
  );
  const [deleteTarget, setDeleteTarget] = useState<EpubBookDocument | null>(
    null,
  );
  const [pdfDeleteTarget, setPdfDeleteTarget] =
    useState<PdfBookDocument | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deletingPath, setDeletingPath] = useState('');
  const [bookContextMenu, setBookContextMenu] =
    useState<BookContextMenuTarget | null>(null);
  const [planTarget, setPlanTarget] = useState<ReadingPlanTarget | null>(null);
  const [planTargetTitle, setPlanTargetTitle] = useState('');
  const [planChapters, setPlanChapters] = useState('5');
  const [planDueDate, setPlanDueDate] = useState(defaultPlanDate);
  const [planError, setPlanError] = useState('');
  const [dashboardRevision, setDashboardRevision] = useState(0);
  const [exams, setExams] = useState<EpubExamSummary[]>([]);

  useEffect(() => {
    if (!bookImportResetPending) return;
    setQuery('');
    setCategoryFilter('all');
    setSortBy('added');
    onBookImportShown();
  }, [bookImportResetPending, onBookImportShown]);

  useEffect(() => {
    let active = true;
    void listEpubExams()
      .then((items) => {
        if (active) setExams(items);
      })
      .catch(() => {
        if (active) setExams([]);
      });
    return () => {
      active = false;
    };
  }, [snapshot?.books, active]);

  useEffect(() => {
    const syncActivity = () => {
      setDashboardRevision((value) => value + 1);
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.includes('epub-reading-activity')) {
        syncActivity();
      }
    };
    window.addEventListener(EBOOK_READING_ACTIVITY_EVENT, syncActivity);
    window.addEventListener('storage', onStorage);
    const unsubCovers = subscribeEpubCoverHydration(syncActivity);
    return () => {
      window.removeEventListener(EBOOK_READING_ACTIVITY_EVENT, syncActivity);
      window.removeEventListener('storage', onStorage);
      unsubCovers();
    };
  }, []);

  useEffect(() => {
    setBookContextMenu(null);
  }, [page, categoryFilter, query]);

  const rootPath = snapshot?.rootPath ?? '';

  const dashboardBooks = useMemo<EbookDashboardBook[]>(() => {
    const epubEntries: EbookDashboardBook[] = books.map((book) => {
      const progressKey = epubProgressKey(book);
      const metadata = loadEpubBookMetadata(progressKey);
      return {
        kind: 'epub',
        progressKey,
        title: metadata?.title || book.title,
        metadata,
        activity: loadEpubReadingActivity(progressKey),
        plan: loadEpubReadingPlan(progressKey),
      };
    });
    const pdfEntries: EbookDashboardBook[] = pdfBooks.map((book) => {
      const progressKey = pdfProgressKey(book);
      const manualCategory =
        loadPdfBookMetadata(rootPath, book.relativePath).manualCategory ?? '';
      const summary = getPdfBookSummary(rootPath, book.relativePath);
      const progress =
        summary?.pageCount && summary.pageCount > 0
          ? Math.min(1, Math.max(0, summary.pageNumber / summary.pageCount))
          : 0;
      return {
        kind: 'pdf',
        progressKey,
        title: book.title,
        pdfBook: book,
        metadata: {
          title: book.title,
          author: '',
          manualCategory,
          progress,
          lastReadAt: (summary?.updatedAt ?? 0) * 1000,
        },
        activity: null,
        plan: loadEpubReadingPlan(progressKey),
      };
    });
    return [...epubEntries, ...pdfEntries];
  }, [books, pdfBooks, rootPath, dashboardRevision]);

  const activePlanCount = useMemo(
    () => dashboardBooks.filter((item) => Boolean(item.plan)).length,
    [dashboardBooks],
  );

  const search = useDebouncedValue(query, 120);
  const epubRows = useMemo(
    () =>
      books.map((book, i) => {
        const metadata = dashboardBooks[i].metadata;
        return {
          book,
          metadata,
          manualCategory: metadata?.manualCategory ?? '',
        };
      }),
    [books, dashboardBooks],
  );
  const pdfRows = useMemo(
    () =>
      pdfBooks.map((book) => ({
        book,
        manualCategory:
          loadPdfBookMetadata(rootPath, book.relativePath).manualCategory ?? '',
        progress: getPdfBookSummary(rootPath, book.relativePath),
      })),
    [pdfBooks, rootPath, dashboardRevision],
  );
  const bookCategories = useMemo(
    () => [
      ...new Set(
        [...epubRows, ...pdfRows]
          .map((row) => row.manualCategory)
          .filter(Boolean),
      ),
    ],
    [epubRows, pdfRows],
  );
  const searchEpub = useMemo(
    () =>
      substringIndex(epubRows, ({ book, metadata, manualCategory }) => [
        book.title,
        metadata?.title,
        metadata?.author,
        book.relativePath,
        book.category,
        manualCategory,
      ]),
    [epubRows],
  );
  const searchPdf = useMemo(
    () =>
      substringIndex(pdfRows, ({ book, manualCategory }) => [
        book.title,
        book.relativePath,
        book.category,
        manualCategory,
      ]),
    [pdfRows],
  );
  const byCategory = useMemo(
    () =>
      ({ manualCategory }: { manualCategory: string }) => {
        if (categoryFilter === '__uncategorized__') return !manualCategory;
        return (
          !categoryFilter.startsWith('category:') ||
          manualCategory === categoryFilter.slice('category:'.length)
        );
      },
    [categoryFilter],
  );
  const visibleBooks = useMemo(() => {
    const rows = searchEpub(search).filter(byCategory);
    if (sortBy === 'title') {
      return rows.sort((a, b) =>
        (a.metadata?.title || a.book.title).localeCompare(
          b.metadata?.title || b.book.title,
          'zh-CN',
        ),
      );
    }
    if (sortBy === 'added') {
      return rows.sort((a, b) => b.book.updatedAt - a.book.updatedAt);
    }
    return rows.sort(
      (a, b) =>
        (b.metadata?.lastReadAt ?? 0) - (a.metadata?.lastReadAt ?? 0) ||
        b.book.updatedAt - a.book.updatedAt,
    );
  }, [byCategory, searchEpub, search, sortBy]);

  const visiblePdfBooks = useMemo(() => {
    const rows = searchPdf(search).filter(byCategory);
    if (sortBy === 'title') {
      return rows.sort((a, b) =>
        a.book.title.localeCompare(b.book.title, 'zh-CN'),
      );
    }
    if (sortBy === 'recent') {
      return rows.sort(
        (a, b) =>
          (b.progress?.updatedAt ?? b.book.updatedAt) -
          (a.progress?.updatedAt ?? a.book.updatedAt),
      );
    }
    return rows.sort((a, b) => b.book.updatedAt - a.book.updatedAt);
  }, [byCategory, searchPdf, search, sortBy]);

  const categoryGroups = useMemo(() => {
    const groups = new Map<string, CategoryGroupItem[]>();
    for (const row of visibleBooks) {
      if (!row.manualCategory) continue;
      const group = groups.get(row.manualCategory) ?? [];
      group.push({ kind: 'epub', book: row.book, metadata: row.metadata });
      groups.set(row.manualCategory, group);
    }
    for (const row of visiblePdfBooks) {
      if (!row.manualCategory) continue;
      const group = groups.get(row.manualCategory) ?? [];
      group.push({ kind: 'pdf', book: row.book });
      groups.set(row.manualCategory, group);
    }
    return [...groups].map(([category, groupedItems]) => ({
      category,
      items: groupedItems,
    }));
  }, [visibleBooks, visiblePdfBooks]);

  const ungroupedBooks =
    categoryFilter === 'all'
      ? visibleBooks.filter((row) => !row.manualCategory)
      : visibleBooks;

  const ungroupedPdfBooks =
    categoryFilter === 'all'
      ? visiblePdfBooks.filter((row) => !row.manualCategory)
      : visiblePdfBooks;

  const persistBookCategory = (book: EpubBookDocument, category: string) => {
    setCategoryError('');
    const progressKey = epubProgressKey(book);
    saveEpubBookMetadata(progressKey, { manualCategory: category });
    const savedCategory =
      loadEpubBookMetadata(progressKey)?.manualCategory ?? '';
    if (savedCategory !== category) {
      setCategoryError('分类没有保存成功，请检查本地存储空间后重试。');
      return false;
    }
    setDashboardRevision((revision) => revision + 1);
    return true;
  };

  const persistPdfBookCategory = (book: PdfBookDocument, category: string) => {
    setCategoryError('');
    const ok = savePdfBookMetadata(rootPath, book.relativePath, {
      manualCategory: category,
    });
    const savedCategory =
      loadPdfBookMetadata(rootPath, book.relativePath).manualCategory ?? '';
    if (!ok || savedCategory !== category) {
      setCategoryError('分类没有保存成功，请检查本地存储空间后重试。');
      return false;
    }
    setDashboardRevision((revision) => revision + 1);
    return true;
  };

  const assignBookCategory = (book: EpubBookDocument, value: string) => {
    persistBookCategory(book, value);
  };

  const assignPdfBookCategory = (book: PdfBookDocument, value: string) => {
    persistPdfBookCategory(book, value);
  };

  const openNewBookCategoryDialog = (target: CategoryTarget) => {
    setCategoryError('');
    setCategoryTarget(target);
    setNewCategoryName('');
  };

  const saveNewBookCategory = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!categoryTarget) return;
    const category = newCategoryName.trim();
    if (!category || category.length > 24) {
      setCategoryError('分类名称不能为空，且最多 24 个字符。');
      return;
    }
    const saved =
      categoryTarget.kind === 'epub'
        ? persistBookCategory(categoryTarget.book, category)
        : persistPdfBookCategory(categoryTarget.book, category);
    if (saved) {
      setCategoryTarget(null);
      setNewCategoryName('');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deletingPath) return;
    setDeletingPath(deleteTarget.relativePath);
    setDeleteError('');
    try {
      await onDeleteBook(deleteTarget);
      clearEpubReaderData(epubProgressKey(deleteTarget));
      setDeleteTarget(null);
      setDashboardRevision((value) => value + 1);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeletingPath('');
    }
  };

  const openReadingPlan = (target: ReadingPlanTarget, title: string) => {
    const progressKey =
      target.kind === 'epub'
        ? epubProgressKey(target.book)
        : pdfProgressKey(target.book);
    const plan = loadEpubReadingPlan(progressKey);
    setBookContextMenu(null);
    setPlanTarget(target);
    setPlanTargetTitle(title);
    setPlanChapters(
      String(plan?.targetChapters ?? (target.kind === 'pdf' ? 20 : 5)),
    );
    setPlanDueDate(plan?.dueDate ?? defaultPlanDate());
    setPlanError('');
  };

  const saveReadingPlan = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!planTarget) return;
    const targetChapters = Math.floor(Number(planChapters));
    if (
      !Number.isFinite(targetChapters) ||
      targetChapters < 1 ||
      !planDueDate
    ) {
      return;
    }
    const now = Date.now();
    let saved = false;
    if (planTarget.kind === 'epub') {
      const progressKey = epubProgressKey(planTarget.book);
      const existing: EpubReadingPlan | null = loadEpubReadingPlan(progressKey);
      const metadata = loadEpubBookMetadata(progressKey);
      const startPending =
        existing?.startPending ??
        (metadata?.currentChapterIndex === undefined &&
          (metadata?.progress ?? 0) > 0);
      const startChapterIndex =
        existing?.startChapterIndex ??
        (startPending ? 0 : (metadata?.currentChapterIndex ?? 0));
      saved = saveEpubReadingPlan(progressKey, {
        unit: 'chapter',
        targetChapters,
        dueDate: planDueDate,
        startPending,
        startChapterIndex,
        startChapterHref:
          existing?.startChapterHref ?? metadata?.currentChapterHref ?? '',
        startChapterLabel:
          existing?.startChapterLabel ??
          (startPending
            ? '当前章节'
            : (metadata?.currentChapterLabel ?? '第 1 章')),
        furthestChapterIndex:
          existing?.furthestChapterIndex ?? startChapterIndex,
        chapterCount: existing?.chapterCount ?? metadata?.chapterCount ?? 0,
        reachedBookEnd: existing?.reachedBookEnd ?? false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    } else {
      const progressKey = pdfProgressKey(planTarget.book);
      const existing: EpubReadingPlan | null = loadEpubReadingPlan(progressKey);
      const summary = getPdfBookSummary(rootPath, planTarget.book.relativePath);
      const currentPage = Math.max(1, Math.floor(summary?.pageNumber ?? 1));
      const startChapterIndex = existing?.startChapterIndex ?? currentPage - 1;
      const startPageLabel = `第 ${startChapterIndex + 1} 页`;
      saved = saveEpubReadingPlan(progressKey, {
        unit: 'page',
        targetChapters,
        dueDate: planDueDate,
        startPending: false,
        startChapterIndex,
        startChapterHref: '',
        startChapterLabel: existing?.startChapterLabel || startPageLabel,
        furthestChapterIndex: Math.max(
          existing?.furthestChapterIndex ?? startChapterIndex,
          currentPage - 1,
        ),
        chapterCount: Math.max(
          existing?.chapterCount ?? 0,
          summary?.pageCount ?? 0,
        ),
        reachedBookEnd:
          existing?.reachedBookEnd ??
          Boolean(summary?.pageCount && currentPage >= summary.pageCount),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    }
    if (!saved) {
      setPlanError('本地存储不可用，计划未能保存。');
      return;
    }
    setPlanTarget(null);
    setPlanError('');
    setDashboardRevision((value) => value + 1);
  };

  const cancelReadingPlan = (progressKey: string) => {
    deleteEpubReadingPlan(progressKey);
    setDashboardRevision((value) => value + 1);
  };

  const planEditorIsPdf = planTarget?.kind === 'pdf';
  const planEditorKey = planTarget
    ? planTarget.kind === 'epub'
      ? epubProgressKey(planTarget.book)
      : pdfProgressKey(planTarget.book)
    : '';
  const planEditorStoredPlan = planTarget
    ? loadEpubReadingPlan(planEditorKey)
    : null;
  const planEditorMetadata =
    planTarget?.kind === 'epub' ? loadEpubBookMetadata(planEditorKey) : null;
  const planEditorPdfSummary =
    planTarget?.kind === 'pdf'
      ? getPdfBookSummary(rootPath, planTarget.book.relativePath)
      : null;
  const planStartPending =
    !planEditorIsPdf &&
    (planEditorStoredPlan?.startPending ??
      (planTarget?.kind === 'epub' &&
        planEditorMetadata?.currentChapterIndex === undefined &&
        (planEditorMetadata?.progress ?? 0) > 0));

  const sourceLinks = useMemo(() => examLinks(rootPath), [rootPath, exams]);
  const examKey = (book: EpubBookDocument) => {
    const key = linkedKey(rootPath, book, sourceLinks);
    if (key) return key;
    if (sourceLinks.some((l) => l.key === book.relativePath)) return '';
    const from = exams.find(
      (exam) =>
        exam.bookKey === book.relativePath && examBelongsHere(rootPath, exam),
    );
    return from &&
      (!from.sourceFileFingerprint ||
        from.sourceFileFingerprint === epubProgressKey(book))
      ? from.bookKey
      : '';
  };
  const examCounts = new Map<string, number>();
  const dueExamCounts = new Map<string, number>();
  const examNow = Date.now();
  for (const exam of exams) {
    examCounts.set(exam.bookKey, (examCounts.get(exam.bookKey) ?? 0) + 1);
    const urgency = scheduleExamReview(exam, examNow).urgency;
    if (urgency === 'overdue' || urgency === 'today') {
      dueExamCounts.set(
        exam.bookKey,
        (dueExamCounts.get(exam.bookKey) ?? 0) + 1,
      );
    }
  }
  const linkedExamCount = deleteTarget
    ? (examCounts.get(examKey(deleteTarget)) ?? 0)
    : 0;

  const companionBookNoteTitles = useMemo(() => {
    const matched = new Set<string>();
    const docs = snapshot?.documents ?? [];
    for (const doc of docs) {
      const ref = doc.sourceRef as
        | { bookKey?: string; relativePath?: string; title?: string }
        | null
        | undefined;
      if (ref?.relativePath) matched.add(ref.relativePath.toLowerCase());
      if (ref?.bookKey) matched.add(ref.bookKey.toLowerCase());
      if (ref?.title) matched.add(ref.title.trim().toLowerCase());
      const normTitle = doc.title.trim().toLowerCase();
      if (normTitle) matched.add(normTitle);
    }
    return matched;
  }, [snapshot?.documents]);

  const hasBookCompanionNote = (
    relativePath: string,
    title: string,
    progressKey?: string,
  ): boolean => {
    if (companionBookNoteTitles.has(relativePath.toLowerCase())) return true;
    if (progressKey && companionBookNoteTitles.has(progressKey.toLowerCase()))
      return true;
    const normTitle = title.trim().toLowerCase();
    if (!normTitle) return false;
    if (companionBookNoteTitles.has(normTitle)) return true;
    for (const docTitle of companionBookNoteTitles) {
      if (
        docTitle.length >= 4 &&
        (docTitle.includes(normTitle) || normTitle.includes(docTitle))
      ) {
        return true;
      }
    }
    return false;
  };

  const shelf3dTiers = useMemo<Bookshelf3DTier[]>(() => {
    if (shelfViewMode !== 'shelf3d') return [];
    const toEpubItem = (
      row: (typeof visibleBooks)[number],
    ): Bookshelf3DItem => {
      const pKey = epubProgressKey(row.book);
      const eKey = examKey(row.book);
      const displayTitle = row.metadata?.title?.trim() || row.book.title;
      const annotations = loadEpubAnnotations(pKey);
      const activity = loadEpubReadingActivity(pKey);
      let totalSeconds = 0;
      for (const sec of Object.values(activity?.dailySeconds ?? {})) {
        totalSeconds += sec;
      }
      let latestExcerpt = '';
      if (annotations.length > 0) {
        let newest = annotations[0];
        for (const ann of annotations) {
          if (
            (ann.updatedAt || ann.createdAt) >
            (newest.updatedAt || newest.createdAt)
          ) {
            newest = ann;
          }
        }
        latestExcerpt = newest.note?.trim() || newest.text?.trim() || '';
      }
      return {
        kind: 'epub',
        key: `epub:${row.book.relativePath}`,
        title: displayTitle,
        fileSize: row.book.fileSize,
        updatedAt: row.book.updatedAt,
        lastReadAt: row.metadata?.lastReadAt ?? 0,
        hasCover: Boolean(row.metadata?.coverDataUrl),
        progressPercent: Math.round((row.metadata?.progress ?? 0) * 100),
        coverDataUrl: row.metadata?.coverDataUrl ?? null,
        currentChapterLabel: row.metadata?.currentChapterLabel?.trim() || '',
        latestExcerpt,
        category: row.manualCategory,
        annotationCount: annotations.length,
        hasNote: hasBookCompanionNote(
          row.book.relativePath,
          displayTitle,
          pKey,
        ),
        examCount: eKey ? (examCounts.get(eKey) ?? 0) : 0,
        dueExamCount: eKey ? (dueExamCounts.get(eKey) ?? 0) : 0,
        readingMinutes: Math.round(totalSeconds / 60),
        epub: row.book,
        epubMeta: row.metadata,
      };
    };
    const toPdfItem = (
      row: (typeof visiblePdfBooks)[number],
    ): Bookshelf3DItem => {
      const eKey = examKey(row.book);
      return {
        kind: 'pdf',
        key: `pdf:${row.book.relativePath}`,
        title: row.book.title,
        fileSize: row.book.fileSize,
        updatedAt: row.book.updatedAt,
        hasCover: true,
        progressPercent: 0,
        pageNumber: row.progress?.pageNumber,
        coverDataUrl: null,
        category: row.manualCategory,
        annotationCount: 0,
        hasNote: hasBookCompanionNote(row.book.relativePath, row.book.title),
        examCount: eKey ? (examCounts.get(eKey) ?? 0) : 0,
        dueExamCount: eKey ? (dueExamCounts.get(eKey) ?? 0) : 0,
        readingMinutes: 0,
        pdf: row.book,
      };
    };

    if (categoryFilter === 'all') {
      const tiers: Bookshelf3DTier[] = [];
      for (const { category, items } of categoryGroups) {
        const tierItems: Bookshelf3DItem[] = [];
        for (const item of items) {
          if (item.kind === 'epub') {
            const match = visibleBooks.find(
              (r) => r.book.relativePath === item.book.relativePath,
            );
            if (match) tierItems.push(toEpubItem(match));
          } else {
            const match = visiblePdfBooks.find(
              (r) => r.book.relativePath === item.book.relativePath,
            );
            if (match) tierItems.push(toPdfItem(match));
          }
        }
        if (tierItems.length) {
          tiers.push({
            id: `cat:${category}`,
            label: category,
            categoryValue: category,
            items: tierItems,
          });
        }
      }
      const ungroupedItems: Bookshelf3DItem[] = [
        ...ungroupedBooks.map(toEpubItem),
        ...ungroupedPdfBooks.map(toPdfItem),
      ];
      if (ungroupedItems.length) {
        tiers.push({
          id: 'tier:library',
          label: tiers.length ? '未分类藏书' : '我的书架',
          categoryValue: '',
          items: ungroupedItems,
        });
      }
      return tiers;
    }

    const allFiltered: Bookshelf3DItem[] = [
      ...visibleBooks.map(toEpubItem),
      ...visiblePdfBooks.map(toPdfItem),
    ];
    if (!allFiltered.length) return [];
    const heading = categoryFilter.startsWith('category:')
      ? categoryFilter.slice('category:'.length)
      : '未分类藏书';
    return [{ id: 'tier:filtered', label: heading, items: allFiltered }];
  }, [
    shelfViewMode,
    categoryFilter,
    categoryGroups,
    visibleBooks,
    visiblePdfBooks,
    ungroupedBooks,
    ungroupedPdfBooks,
    exams,
    companionBookNoteTitles,
    dashboardRevision,
  ]);

  const activeContext3dKey = bookContextMenu
    ? `${bookContextMenu.kind}:${bookContextMenu.book.relativePath}`
    : null;

  const openShelf3dItem = (item: Bookshelf3DItem) => {
    if (item.kind === 'epub' && item.epub) {
      onOpenBook(item.epub);
    } else if (item.kind === 'pdf' && item.pdf) {
      onOpenPdfBook(item.pdf);
    }
  };

  const openShelf3dContextMenu = (
    item: Bookshelf3DItem,
    x: number,
    y: number,
  ) => {
    if (item.kind === 'epub' && item.epub) {
      const progressKey = epubProgressKey(item.epub);
      const count = examCounts.get(examKey(item.epub)) ?? 0;
      const plan = loadEpubReadingPlan(progressKey);
      setBookContextMenu({
        kind: 'epub',
        x,
        y,
        book: item.epub,
        title: item.title,
        currentCategory: item.category,
        progressPercent: item.progressPercent,
        examCount: count,
        hasPlan: Boolean(plan),
      });
    } else if (item.kind === 'pdf' && item.pdf) {
      const count = examCounts.get(examKey(item.pdf)) ?? 0;
      const plan = loadEpubReadingPlan(pdfProgressKey(item.pdf));
      setBookContextMenu({
        kind: 'pdf',
        x,
        y,
        book: item.pdf,
        title: item.title,
        currentCategory: item.category,
        pageNumber: item.pageNumber,
        examCount: count,
        hasPlan: Boolean(plan),
      });
    }
  };

  return (
    <main className="ebook-shelf" data-ebook-page={page} aria-label="电子书">
      <EbookPageNavigation
        page={page}
        onSelect={selectPage}
        books={books.length + pdfBooks.length}
        plans={activePlanCount}
        categories={bookCategories.length}
      />
      <div
        className="ebook-shelf-content"
        id="ebook-panel-shelf"
        role="tabpanel"
        aria-labelledby="ebook-tab-shelf"
        hidden={page !== 'shelf'}
      >
        {!snapshot?.rootPath ? (
          <section className="ebook-shelf-empty">
            <div className="ebook-shelf-empty-icon" aria-hidden="true">
              ▤
            </div>
            <h2>先选择书架存储位置</h2>
            <p>电子书会复制到该文件库的 books 文件夹中。</p>
            <button type="button" onClick={onChooseRoot}>
              选择文件库位置
            </button>
          </section>
        ) : books.length || pdfBooks.length ? (
          <>
            <div className="ebook-shelf-toolbar">
              <label className="ebook-shelf-search">
                <svg
                  className="ebook-shelf-search-icon"
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.55"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="7.2" cy="7.2" r="4.6" />
                  <path d="m10.7 10.7 2.8 2.8" />
                </svg>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索书名、作者或文件夹"
                  aria-label="搜索电子书"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="清除搜索"
                  >
                    ×
                  </button>
                )}
              </label>

              <div className="ebook-shelf-toolbar-controls">
                <div
                  className="ebook-shelf-view-switch"
                  role="group"
                  aria-label="书架视图模式"
                >
                  <button
                    type="button"
                    className={shelfViewMode === 'grid' ? 'is-active' : ''}
                    aria-pressed={shelfViewMode === 'grid'}
                    title="平面封面网格视图"
                    onClick={() => updateShelfViewMode('grid')}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      aria-hidden="true"
                    >
                      <rect x="2" y="2" width="4.8" height="4.8" rx="1" />
                      <rect x="9.2" y="2" width="4.8" height="4.8" rx="1" />
                      <rect x="2" y="9.2" width="4.8" height="4.8" rx="1" />
                      <rect x="9.2" y="9.2" width="4.8" height="4.8" rx="1" />
                    </svg>
                    <span>网格</span>
                  </button>
                  <button
                    type="button"
                    className={shelfViewMode === 'shelf3d' ? 'is-active' : ''}
                    aria-pressed={shelfViewMode === 'shelf3d'}
                    title="3D 实体立式书脊书架（悬停抽书查看封面）"
                    onClick={() => updateShelfViewMode('shelf3d')}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="2.2" y="2.4" width="3" height="10.2" rx="0.6" />
                      <rect x="6.5" y="3.6" width="3" height="9" rx="0.6" />
                      <path d="M11 3.2 13.6 3.9v8.7H11V3.2Z" />
                      <path d="M1.4 13.8h13.2" />
                    </svg>
                    <span>3D 书架</span>
                  </button>
                </div>

                <label className="ebook-shelf-select-pill ebook-shelf-sort">
                  <span className="ebook-shelf-pill-key">排序</span>
                  <select
                    value={sortBy}
                    onChange={(event) =>
                      setSortBy(event.target.value as ShelfSort)
                    }
                  >
                    <option value="recent">最近阅读</option>
                    <option value="added">最近加入</option>
                    <option value="title">书名</option>
                  </select>
                  <svg
                    className="ebook-shelf-select-caret"
                    width="11"
                    height="11"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4.2 6.2 8 10l3.8-3.8" />
                  </svg>
                </label>

                <label className="ebook-shelf-select-pill ebook-shelf-category-filter">
                  <span className="ebook-shelf-pill-key">分类</span>
                  <select
                    value={categoryFilter}
                    onChange={(event) => setCategoryFilter(event.target.value)}
                    aria-label="按书籍分类筛选"
                  >
                    <option value="all">全部分类</option>
                    <option value="__uncategorized__">未分类</option>
                    {bookCategories.map((category) => (
                      <option key={category} value={`category:${category}`}>
                        {category}
                      </option>
                    ))}
                  </select>
                  <svg
                    className="ebook-shelf-select-caret"
                    width="11"
                    height="11"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4.2 6.2 8 10l3.8-3.8" />
                  </svg>
                </label>

                {shelfViewMode === 'grid' && (
                  <div
                    className="ebook-shelf-density-slider"
                    role="group"
                    aria-label="书架排版列数"
                    title={`调节每行显示列数（当前 ${shelfColumns} 列，支持 ${MIN_SHELF_COLUMNS}–${MAX_SHELF_COLUMNS} 列）`}
                  >
                    <button
                      type="button"
                      className="ebook-shelf-density-step"
                      disabled={shelfColumns <= MIN_SHELF_COLUMNS}
                      aria-label="减少每行列数（放大封面）"
                      title="减少列数（更大封面）"
                      onClick={() => updateShelfColumns(shelfColumns - 1)}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        aria-hidden="true"
                      >
                        <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1" />
                        <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1" />
                        <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1" />
                        <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1" />
                      </svg>
                    </button>
                    <div className="ebook-shelf-density-track-wrap">
                      <input
                        type="range"
                        className="ebook-shelf-density-range"
                        min={MIN_SHELF_COLUMNS}
                        max={MAX_SHELF_COLUMNS}
                        step={1}
                        value={shelfColumns}
                        style={
                          {
                            '--density-pct': `${((shelfColumns - MIN_SHELF_COLUMNS) / Math.max(1, MAX_SHELF_COLUMNS - MIN_SHELF_COLUMNS)) * 100}%`,
                          } as CSSProperties
                        }
                        aria-label="书架每行电子书数量"
                        onChange={(event) =>
                          updateShelfColumns(Number(event.target.value))
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="ebook-shelf-density-step"
                      disabled={shelfColumns >= MAX_SHELF_COLUMNS}
                      aria-label="增加每行列数（更紧凑）"
                      title="增加列数（更紧凑）"
                      onClick={() => updateShelfColumns(shelfColumns + 1)}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.45"
                        aria-hidden="true"
                      >
                        <rect x="2" y="2" width="3" height="3" rx="0.6" />
                        <rect x="6.5" y="2" width="3" height="3" rx="0.6" />
                        <rect x="11" y="2" width="3" height="3" rx="0.6" />
                        <rect x="2" y="6.5" width="3" height="3" rx="0.6" />
                        <rect x="6.5" y="6.5" width="3" height="3" rx="0.6" />
                        <rect x="11" y="6.5" width="3" height="3" rx="0.6" />
                        <rect x="2" y="11" width="3" height="3" rx="0.6" />
                        <rect x="6.5" y="11" width="3" height="3" rx="0.6" />
                        <rect x="11" y="11" width="3" height="3" rx="0.6" />
                      </svg>
                    </button>
                    <span className="ebook-shelf-density-readout">
                      {shelfColumns}列
                    </span>
                  </div>
                )}

                <span className="ebook-shelf-toolbar-sep" aria-hidden="true" />

                <button
                  type="button"
                  className="ebook-shelf-refresh-button is-primary"
                  onClick={onImport}
                  disabled={busy}
                  title="导入 EPUB 或 PDF 电子书到书架"
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M8 3.2v9.6M3.2 8h9.6" />
                  </svg>
                  <span>添加电子书</span>
                </button>

                <button
                  type="button"
                  className={`ebook-shelf-refresh-button is-icon-only${busy ? ' is-busy' : ''}`}
                  onClick={onRefresh}
                  disabled={busy}
                  aria-label="刷新书架"
                  title="刷新书架"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.55"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M13.2 8A5.2 5.2 0 1 1 11.7 4.3M13.2 2.7v2.8h-2.8" />
                  </svg>
                </button>
              </div>
            </div>

            {categoryError && !categoryTarget && (
              <p className="ebook-category-error" role="alert">
                {categoryError}
              </p>
            )}

            {categoryFilter.startsWith('category:') && (
              <header className="ebook-category-content-heading">
                <button type="button" onClick={() => setCategoryFilter('all')}>
                  ← 返回书架
                </button>
                <div>
                  <h2>{categoryFilter.slice('category:'.length)}</h2>
                  <span>
                    {visibleBooks.length + visiblePdfBooks.length} 本书
                  </span>
                </div>
              </header>
            )}

            {visibleBooks.length || visiblePdfBooks.length ? (
              shelfViewMode === 'shelf3d' ? (
                <Bookshelf3DView
                  tiers={shelf3dTiers}
                  rootPath={snapshot.rootPath!}
                  busy={busy}
                  activeContextKey={activeContext3dKey}
                  onOpenItem={openShelf3dItem}
                  onContextMenuItem={openShelf3dContextMenu}
                  onMoveItemCategory={(item, targetCategory) => {
                    if (item.kind === 'epub' && item.epub) {
                      persistBookCategory(item.epub, targetCategory);
                    } else if (item.kind === 'pdf' && item.pdf) {
                      persistPdfBookCategory(item.pdf, targetCategory);
                    }
                  }}
                  onImport={onImport}
                />
              ) : (
                <section
                  className="ebook-shelf-grid"
                  data-shelf-columns={shelfColumns}
                  style={shelfGridStyle}
                  aria-label="已导入的电子书"
                >
                  {categoryFilter === 'all' &&
                    categoryGroups.map(({ category, items: groupedItems }) => {
                      const previewItems = groupedItems.slice(0, 4);
                      const isSingleBook = previewItems.length === 1;
                      const emptySlotsCount = isSingleBook
                        ? 0
                        : Math.max(0, 4 - previewItems.length);
                      let categorySeconds = 0;
                      for (const row of groupedItems) {
                        if (row.kind !== 'epub') continue;
                        const act = loadEpubReadingActivity(
                          epubProgressKey(row.book),
                        );
                        for (const sec of Object.values(
                          act?.dailySeconds ?? {},
                        )) {
                          categorySeconds += sec;
                        }
                      }
                      return (
                        <button
                          type="button"
                          className="ebook-category-folder"
                          key={`category:${category}`}
                          aria-label={`打开分类 ${category}，共 ${groupedItems.length} 本书`}
                          title={`打开分类「${category}」（${groupedItems.length} 本书${categorySeconds > 0 ? ` · 已读 ${formatReadingDurationCompact(categorySeconds)}` : ''}）`}
                          onClick={() =>
                            setCategoryFilter(`category:${category}`)
                          }
                        >
                          <span
                            className={`ebook-category-folder-preview ${isSingleBook ? 'has-1' : 'has-grid'}`}
                            aria-hidden="true"
                          >
                            {previewItems.map((item, previewIndex) => (
                              <span
                                className="ebook-category-folder-cover"
                                key={`${item.kind}:${item.book.relativePath}:${previewIndex}`}
                              >
                                {item.kind === 'epub' ? (
                                  item.metadata?.coverDataUrl ? (
                                    <img
                                      src={item.metadata.coverDataUrl}
                                      alt=""
                                    />
                                  ) : (
                                    <span
                                      className={`cover-${previewIndex % 6}`}
                                    >
                                      {(
                                        item.metadata?.title || item.book.title
                                      ).slice(0, 1)}
                                    </span>
                                  )
                                ) : (
                                  <PdfBookCover
                                    rootPath={rootPath}
                                    book={item.book}
                                    colorIndex={previewIndex}
                                    compact
                                  />
                                )}
                                {previewIndex === 3 &&
                                  groupedItems.length > 4 && (
                                    <em>+{groupedItems.length - 3}</em>
                                  )}
                              </span>
                            ))}
                            {Array.from(
                              { length: emptySlotsCount },
                              (_, slotIdx) => (
                                <span
                                  key={`slot-${slotIdx}`}
                                  className="ebook-category-folder-slot is-empty"
                                />
                              ),
                            )}
                          </span>
                          <strong>{category}</strong>
                        </button>
                      );
                    })}
                  {ungroupedBooks.map(({ book, metadata }, index) => {
                    const title = metadata?.title || book.title;
                    const progress = metadata?.progress ?? 0;
                    const progressPercent = Math.round(progress * 100);
                    const progressKey = epubProgressKey(book);
                    const plan = loadEpubReadingPlan(progressKey);
                    const bookExamCount = examCounts.get(examKey(book)) ?? 0;
                    const isContextActive =
                      bookContextMenu?.kind === 'epub' &&
                      bookContextMenu.book.relativePath === book.relativePath;
                    const openContextAt = (x: number, y: number) => {
                      setBookContextMenu({
                        kind: 'epub',
                        x,
                        y,
                        book,
                        title,
                        currentCategory: metadata?.manualCategory ?? '',
                        examCount: bookExamCount,
                        hasPlan: Boolean(plan),
                        progressPercent,
                      });
                    };
                    return (
                      <article
                        className={`ebook-book-card${isContextActive ? ' is-context-active' : ''}`}
                        key={book.relativePath}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          openContextAt(event.clientX, event.clientY);
                        }}
                      >
                        <button
                          type="button"
                          className="ebook-book-open"
                          onClick={() => onOpenBook(book)}
                          onKeyDown={(event) => {
                            if (
                              event.key === 'ContextMenu' ||
                              (event.shiftKey && event.key === 'F10')
                            ) {
                              event.preventDefault();
                              const rect =
                                event.currentTarget.getBoundingClientRect();
                              openContextAt(
                                rect.left + rect.width * 0.5,
                                rect.top + rect.height * 0.45,
                              );
                            }
                          }}
                          title={`《${title}》· ${metadata?.lastReadAt ? `读至 ${progressPercent}%` : `${formatBookSize(book.fileSize)} · ${formatBookDate(book.updatedAt)}`}（右键打开操作菜单）`}
                        >
                          <span
                            className={`ebook-book-cover cover-${index % 6}`}
                            aria-hidden="true"
                          >
                            {metadata?.coverDataUrl ? (
                              <img src={metadata.coverDataUrl} alt="" />
                            ) : (
                              <>
                                <span className="ebook-book-cover-rule" />
                                <strong>{title}</strong>
                              </>
                            )}
                          </span>
                          <span className="ebook-book-title" title={title}>
                            {title}
                          </span>
                          <span
                            className="ebook-book-progress"
                            aria-label={`阅读进度 ${progressPercent}%`}
                          >
                            <i style={{ width: `${progressPercent}%` }} />
                          </span>
                        </button>
                      </article>
                    );
                  })}
                  {ungroupedPdfBooks.map(
                    ({ book, manualCategory, progress }, index) => {
                      const count = examCounts.get(examKey(book)) ?? 0;
                      const plan = loadEpubReadingPlan(pdfProgressKey(book));
                      const pdfMenuKey = `pdf:${book.relativePath}`;
                      const isContextActive =
                        bookContextMenu?.kind === 'pdf' &&
                        bookContextMenu.book.relativePath === book.relativePath;
                      const openContextAt = (x: number, y: number) => {
                        setBookContextMenu({
                          kind: 'pdf',
                          x,
                          y,
                          book,
                          title: book.title,
                          currentCategory: manualCategory,
                          pageNumber: progress?.pageNumber,
                          examCount: count,
                          hasPlan: Boolean(plan),
                        });
                      };
                      return (
                        <article
                          className={`ebook-book-card ebook-pdf-book-card${isContextActive ? ' is-context-active' : ''}`}
                          key={pdfMenuKey}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            openContextAt(event.clientX, event.clientY);
                          }}
                        >
                          <button
                            type="button"
                            className="ebook-book-open"
                            onClick={() => onOpenPdfBook(book)}
                            onKeyDown={(event) => {
                              if (
                                event.key === 'ContextMenu' ||
                                (event.shiftKey && event.key === 'F10')
                              ) {
                                event.preventDefault();
                                const rect =
                                  event.currentTarget.getBoundingClientRect();
                                openContextAt(
                                  rect.left + rect.width * 0.5,
                                  rect.top + rect.height * 0.45,
                                );
                              }
                            }}
                            title={`PDF《${book.title}》· ${progress ? `读至第 ${progress.pageNumber} 页` : `${formatBookSize(book.fileSize)} · ${formatBookDate(book.updatedAt)}`}（右键打开操作菜单）`}
                          >
                            <PdfBookCover
                              rootPath={snapshot.rootPath!}
                              book={book}
                              colorIndex={index}
                            />
                            <span
                              className="ebook-book-title"
                              title={book.title}
                            >
                              {book.title}
                            </span>
                            <span
                              className="ebook-book-progress is-empty"
                              aria-hidden="true"
                            />
                          </button>
                        </article>
                      );
                    },
                  )}
                  <button
                    type="button"
                    className="ebook-book-card ebook-book-add-card"
                    onClick={onImport}
                    disabled={busy || !snapshot?.rootPath}
                    title={
                      snapshot?.rootPath
                        ? '选择或拖入 EPUB、PDF 文件到书架'
                        : '请先选择文件库位置'
                    }
                    aria-label="添加电子书到书架，支持 EPUB 和 PDF"
                  >
                    <div className="ebook-book-add-cover" aria-hidden="true">
                      <span className="ebook-book-add-plus">＋</span>
                      <span className="ebook-book-add-label">添加电子书</span>
                      <span className="ebook-book-add-hint">
                        EPUB · PDF · 可拖入
                      </span>
                      {busy && (
                        <span className="ebook-book-add-busy-text">
                          导入中…
                        </span>
                      )}
                    </div>
                  </button>
                </section>
              )
            ) : (
              <section className="ebook-shelf-empty ebook-shelf-no-results">
                <h2>没有找到匹配的电子书</h2>
                <p>试试书名、作者或文件夹名称。</p>
                <button type="button" onClick={() => setQuery('')}>
                  清除搜索
                </button>
              </section>
            )}
          </>
        ) : (
          <section className="ebook-shelf-empty">
            <div className="ebook-shelf-empty-icon" aria-hidden="true">
              ＋
            </div>
            <h2>书架还是空的</h2>
            <p>选择或拖入 EPUB、PDF 文件后会复制到当前文件库。</p>
            <div className="ebook-shelf-empty-actions">
              <button type="button" onClick={onImport} disabled={busy}>
                添加电子书（EPUB / PDF）
              </button>
            </div>
          </section>
        )}

        {deleteTarget && (
          <div
            className="ebook-delete-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deletingPath) {
                setDeleteTarget(null);
              }
            }}
          >
            <section
              className="ebook-delete-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="ebook-delete-title"
            >
              <h2 id="ebook-delete-title">删除这本电子书？</h2>
              <p>
                “{deleteTarget.title}
                ”会从当前文件库中移除，阅读位置、书签、标注、热力图记录和单书阅读计划也会清除。
                {linkedExamCount > 0
                  ? `关联的 ${linkedExamCount} 份试卷、答案和自评会保留，可在试卷书库重新关联。`
                  : '试卷和作答记录会保留。'}
                技能阅读路径中会保留这本书的位置并标记为已移出书架。
              </p>
              {deleteError && (
                <p className="ebook-delete-error" role="alert">
                  {deleteError}
                </p>
              )}
              <div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={Boolean(deletingPath)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => void confirmDelete()}
                  disabled={Boolean(deletingPath)}
                >
                  {deletingPath ? '正在删除…' : '确认删除'}
                </button>
              </div>
            </section>
          </div>
        )}
        {pdfDeleteTarget && (
          <div
            className="ebook-delete-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deletingPath)
                setPdfDeleteTarget(null);
            }}
          >
            <section
              className="ebook-delete-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="ebook-pdf-delete-title"
            >
              <h2 id="ebook-pdf-delete-title">删除这本 PDF？</h2>
              <p>
                “{pdfDeleteTarget.title}”会从书架移除，同时清除这本 PDF
                在书架里的阅读位置、书签和批注。试卷和作答记录会保留，可在试卷书库重新关联。
              </p>
              {deleteError && (
                <p className="ebook-delete-error" role="alert">
                  {deleteError}
                </p>
              )}
              <div>
                <button
                  type="button"
                  disabled={Boolean(deletingPath)}
                  onClick={() => setPdfDeleteTarget(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="is-danger"
                  disabled={Boolean(deletingPath)}
                  onClick={() => {
                    const target = pdfDeleteTarget;
                    setDeletingPath(target.relativePath);
                    void onDeletePdfBook(target)
                      .then(() => {
                        deleteEpubReadingPlan(pdfProgressKey(target));
                        setPdfDeleteTarget(null);
                        setDashboardRevision((value) => value + 1);
                      })
                      .catch((error) =>
                        setDeleteError(
                          error instanceof Error
                            ? error.message
                            : String(error),
                        ),
                      )
                      .finally(() => setDeletingPath(''));
                  }}
                >
                  {deletingPath ? '正在删除…' : '确认删除'}
                </button>
              </div>
            </section>
          </div>
        )}

        {categoryTarget && (
          <div
            className="ebook-category-backdrop"
            role="presentation"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setCategoryTarget(null);
                setCategoryError('');
              }
            }}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setCategoryTarget(null);
                setCategoryError('');
              }
            }}
          >
            <form
              className="ebook-category-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ebook-category-title"
              onSubmit={saveNewBookCategory}
            >
              <h2 id="ebook-category-title">新建书籍分类</h2>
              <p>为《{categoryTarget.book.title}》创建并应用一个分类。</p>
              <label>
                <span>分类名称</span>
                <input
                  value={newCategoryName}
                  onChange={(event) => setNewCategoryName(event.target.value)}
                  maxLength={24}
                  autoFocus
                  required
                />
              </label>
              {categoryError && (
                <p className="ebook-category-error" role="alert">
                  {categoryError}
                </p>
              )}
              <div className="ebook-category-dialog-actions">
                <button
                  type="button"
                  onClick={() => {
                    setCategoryTarget(null);
                    setCategoryError('');
                  }}
                >
                  取消
                </button>
                <button type="submit" className="is-primary">
                  保存分类
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {bookContextMenu && (
        <EbookContextMenu
          target={bookContextMenu}
          categories={bookCategories}
          onClose={() => setBookContextMenu(null)}
          onOpenEpub={onOpenBook}
          onOpenPdf={onOpenPdfBook}
          onRevealInExplorer={(target) => {
            setCategoryError('');
            void libraryApi
              .openGraphFile({
                relativePath: target.book.relativePath,
                reveal: true,
              })
              .catch((err) => {
                setCategoryError(
                  err instanceof Error
                    ? err.message
                    : `无法定位本地文件：${String(err)}`,
                );
              });
          }}
          onOpenLocalFile={(target) => {
            setCategoryError('');
            void libraryApi
              .openGraphFile({
                relativePath: target.book.relativePath,
                reveal: false,
              })
              .catch((err) => {
                setCategoryError(
                  err instanceof Error
                    ? err.message
                    : `无法打开本地文件：${String(err)}`,
                );
              });
          }}
          onAssignEpubCategory={assignBookCategory}
          onAssignPdfCategory={assignPdfBookCategory}
          onCreateNewCategory={openNewBookCategoryDialog}
          onOpenExams={() => {
            const target = bookContextMenu;
            if (!target) return;
            const key =
              examKey(target.book) ||
              registerExamBook(rootPath, { ...target.book, kind: target.kind });
            onOpenExams(key);
          }}
          onOpenReadingPlan={openReadingPlan}
          onCreateTask={onCreateTask}
          onSendToNotebook={(target) => {
            useNotebookLmStore.getState().openSendDialog({
              kind: target.kind === 'epub' ? 'epub' : 'file',
              title: target.title,
              subtitle: target.book.relativePath,
              relativePath: target.book.relativePath,
              sourceOrigin: 'ebook',
            });
          }}
          onRequestDeleteEpub={(book) => {
            setDeleteError('');
            setDeleteTarget(book);
          }}
          onRequestDeletePdf={(book) => {
            setDeleteError('');
            setPdfDeleteTarget(book);
          }}
        />
      )}

      {planTarget && (
        <div
          className="ebook-plan-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPlanTarget(null);
          }}
        >
          <form
            className="ebook-plan-dialog"
            aria-labelledby="ebook-plan-title"
            onSubmit={saveReadingPlan}
          >
            <header>
              <div>
                <span className="ebook-plan-kicker">READING PLAN</span>
                <h2 id="ebook-plan-title">
                  {planEditorStoredPlan ? '编辑阅读计划' : '制定阅读计划'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setPlanTarget(null)}
              >
                ×
              </button>
            </header>
            <p className="ebook-plan-book-title" title={planTargetTitle}>
              {planTargetTitle}
            </p>
            <label>
              <span>{planEditorIsPdf ? '目标页数' : '目标章节'}</span>
              <div className="ebook-plan-number-field">
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={planChapters}
                  onChange={(event) => setPlanChapters(event.target.value)}
                />
                <small>{planEditorIsPdf ? '页' : '章'}</small>
              </div>
            </label>
            <label>
              <span>完成日期</span>
              <input
                type="date"
                required
                min={localDateKey(new Date())}
                value={planDueDate}
                onChange={(event) => setPlanDueDate(event.target.value)}
              />
            </label>
            <p className="ebook-plan-hint">
              {planEditorIsPdf
                ? `从${
                    planEditorStoredPlan?.startChapterLabel ||
                    `第 ${Math.max(1, Math.floor(planEditorPdfSummary?.pageNumber ?? 1))} 页`
                  }开始计算，翻页阅读进度会自动更新。`
                : planStartPending
                  ? '打开这本书后会从当前阅读位置校准计划起点。'
                  : `从${
                      planEditorStoredPlan?.startChapterLabel ||
                      planEditorMetadata?.currentChapterLabel ||
                      '第 1 章'
                    }开始计算，阅读进度会自动更新。`}
            </p>
            {planError && (
              <p className="ebook-plan-error" role="alert">
                {planError}
              </p>
            )}
            <footer>
              <button type="button" onClick={() => setPlanTarget(null)}>
                取消
              </button>
              <button
                type="submit"
                className="is-primary"
                disabled={
                  !planChapters || Number(planChapters) < 1 || !planDueDate
                }
              >
                保存计划
              </button>
            </footer>
          </form>
        </div>
      )}

      <div
        className="ebook-notebook-page"
        id="ebook-panel-notebook"
        role="tabpanel"
        aria-labelledby="ebook-tab-notebook"
        hidden={page !== 'notebook'}
      >
        {notebookOpened && (
          <Suspense fallback={<div role="status">正在打开研究笔记本…</div>}>
            <NotebookStudioWorkspace
              active={active && page === 'notebook'}
              libraryBooks={books}
              libraryPdfBooks={pdfBooks}
              onRefreshLibrary={onRefresh}
            />
          </Suspense>
        )}
      </div>
      <div
        className="ebook-plan-page"
        id="ebook-panel-plan"
        role="tabpanel"
        aria-labelledby="ebook-tab-plan"
        hidden={page !== 'plan'}
      >
        <EbookReadingDashboard
          books={dashboardBooks}
          pageMode
          onShowShelf={() => setPage('shelf')}
          onCancelPlan={cancelReadingPlan}
          rootPath={snapshot?.rootPath ?? ''}
          libraryBooks={books}
          libraryPdfBooks={pdfBooks}
          onOpenBook={onOpenBook}
          onOpenPdfBook={onOpenPdfBook}
        />
      </div>
      <div
        className="ebook-online-page"
        id="ebook-panel-online"
        role="tabpanel"
        aria-labelledby="ebook-tab-online"
        hidden={page !== 'online'}
      >
        <ZlibSearchDialog
          active={active && page === 'online'}
          hasRoot={Boolean(snapshot?.rootPath)}
          onBookDownloaded={(doc, openImmediately) => {
            onRefresh();
            if (openImmediately) onOpenBook(doc);
          }}
        />
      </div>
      <div
        className="ebook-heatmap-page"
        id="ebook-panel-heatmap"
        role="tabpanel"
        aria-labelledby="ebook-tab-heatmap"
        hidden={page !== 'heatmap'}
      >
        <EbookReadingHeatmap
          books={dashboardBooks}
          onActivityChanged={() => setDashboardRevision((value) => value + 1)}
        />
      </div>
    </main>
  );
}

function defaultPlanDate() {
  const date = new Date();
  date.setDate(date.getDate() + 14);
  return localDateKey(date);
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatBookSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatBookDate(timestamp: number) {
  if (!timestamp) return '已加入书架';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp * 1000));
}
