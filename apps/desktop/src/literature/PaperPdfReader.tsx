import { pdfRenderRadius } from '../performance/memory/cache-budget';
import { useWorkspacePhase } from '../performance/lifecycle/use-workspace-runtime';
import { pdfEngineClient, type PdfDocumentSession } from '../pdf';
import { PdfTextSearchEngine } from './pdf-reader';
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';
import { useNotebookLmStore } from '../notebooklm/notebooklm-store';
import ReaderHeader from '../ebook/ReaderHeader';
import { PdfBookTools } from '../ebook/PdfBookTools';
import { usePdfBookFullscreen } from '../ebook/use-pdf-book-fullscreen';

const FolioPdfBook3D = lazy(() => import('../ebook/folio-3d/FolioPdfBook3D'));
import { libraryApi } from '../library/library-api';
import type { PdfBookDocument } from '../library/library';
import { pdfProgressKey, recordPdfPageProgress } from '../ebook/ebook-storage';
import {
  deletePdfBookAnnotation,
  getPdfBookProgress,
  listPdfBookAnnotations,
  savePdfBookAnnotation,
  savePdfBookProgress,
} from '../ebook/pdf-book-store';
import { literatureApi } from './literature-api';
import type {
  PaperAnnotation,
  PaperAnnotationInput,
  PaperAnnotationRect,
  PaperItem,
} from './types';
import { PaperPdfPage, type PaperTranslationDisplayMode } from './PaperPdfPage';
import { PaperPdfThumbnails } from './PaperPdfThumbnails';
import { ReaderPixelProgressBar } from '../components/ReaderPixelProgressBar';
import { PaperMineruPanel } from './PaperMineruPanel';
import { PaperMineruSettingsModal } from './PaperMineruSettingsModal';
import type {
  MineruConfig,
  MineruContentBlock,
  MineruParsedDocument,
  MineruProgressEvent,
  MineruStatus,
} from './mineru-types';
import {
  importMineruPaperToKnowledge,
  mineruBlocksToParagraphBlocks,
} from './paper-mineru-utils';
import {
  buildPdfPageOffsets,
  pdfPageAtOffset,
  pdfWindowAroundPage,
  pdfWindowAtScroll,
  pdfWindowSpacers,
  PDF_SCROLL_GAP,
  PDF_SCROLL_TOP_PADDING,
} from './pdf-scroll-window';
import {
  PaperSelectionPopover,
  type SelectionPopoverAnchor,
} from './PaperSelectionPopover';
import { PaperTranslationSidebar } from './PaperTranslationPanel';
import {
  ANNOTATION_COLORS,
  bookmarkKey,
  clamp,
  cleanPdfSelectionText,
  extractPageParagraphBlocks,
  fitScaleFor,
  isShortTermSelection,
  MAX_SCALE,
  MIN_SCALE,
  pagesForMode,
  preferenceKey,
  readBookmarks,
  readPdfOutline,
  readPreferences,
  resolvedMode,
  spreadStart,
  type PaperBookmark,
  type PaperParagraphBlock,
  type PaperSearchResult,
  type PdfOutlineEntry,
  type ReaderMode,
  type SidebarTab,
  type ZoomMode,
} from './paper-pdf-layout';
import {
  deletePaperPageTranslation,
  getPaperPageTranslation,
  type DualPdfResult,
  type PaperPageTranslationRecord,
  type PaperSelectionTranslation,
  type Pdf2ZhStatus,
} from './paper-translation-store';
import {
  checkPdf2ZhStatus,
  generateBilingualPaperPdf,
  translatePaperPage,
  translatePaperSelection,
} from './paper-translator';
import './paper-pdf-reader.css';
import './paper-mineru.css';

GlobalWorkerOptions.workerSrc = workerUrl;

type PaperPdfReaderProps = (
  | {
      paper: PaperItem;
      book?: never;
      bookVisible?: never;
      initialBookPage?: never;
      rootPath?: never;
      onClose: () => void;
      onReadStarted: (paperId: string) => void;
      initialMineruViewMode?: 'pdf' | 'split' | 'markdown';
      onOpenMindmap?: (markdown: string, title: string) => void;
      onOpenKnowledgeDoc?: (
        relativePath: string,
        title: string,
      ) => Promise<void> | void;
      onImportEpubToShelf?: (
        epubPath: string,
        title: string,
      ) => Promise<void> | void;
      onPushCodeToLab?: (code: string, title: string) => void;
    }
  | {
      paper?: never;
      book: PdfBookDocument;
      bookVisible?: boolean;
      initialBookPage?: number;
      rootPath: string;
      onClose: () => void;
      onReadStarted?: never;
      initialMineruViewMode?: never;
      onOpenMindmap?: never;
      onOpenKnowledgeDoc?: never;
      onImportEpubToShelf?: never;
      onPushCodeToLab?: never;
    }
) & { onSendSelectionToCodeLab?: CodeLabSelectionHandler };

type CodeLabSelectionHandler = (
  language: 'python' | 'c' | 'cpp',
  source: string,
  origin: { kind: 'pdf'; title: string; locator: string; reference: string },
) => void;

interface SelectionDraft {
  pageNumber: number;
  selectedText: string;
  rects: PaperAnnotationRect[];
  contextBefore: string;
  contextAfter: string;
}

export const PaperPdfReader: React.FC<PaperPdfReaderProps> = ({
  paper,
  book,
  bookVisible = true,
  initialBookPage,
  rootPath,
  onClose,
  onReadStarted,
  initialMineruViewMode,
  onOpenMindmap,
  onOpenKnowledgeDoc,
  onImportEpubToShelf,
  onPushCodeToLab,
  onSendSelectionToCodeLab,
}) => {
  const isBook = Boolean(book);
  const { host, fullscreen, toggle } = usePdfBookFullscreen(
    isBook && bookVisible,
  );
  const phase = useWorkspacePhase(isBook ? 'reader' : 'literature');
  const suspended = phase === 'suspended' || phase === 'evicted';
  const readerId = paper?.id ?? `book:${rootPath}:${book?.relativePath}`;
  const readerTitle = paper?.title ?? book?.title ?? 'PDF';
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [nativeSession, setNativeSession] = useState<PdfDocumentSession | null>(
    null,
  );
  const nativeSessionRef = useRef<PdfDocumentSession | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(1);
  const [pdfSha256, setPdfSha256] = useState('');
  const [basePageSize, setBasePageSize] = useState({ width: 612, height: 792 });
  const [measuredPageHeights, setMeasuredPageHeights] = useState<
    Record<number, number>
  >({});
  const [scrollWindow, setScrollWindow] = useState({ start: 1, end: 5 });
  const [annotations, setAnnotations] = useState<PaperAnnotation[]>([]);
  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(
    null,
  );
  const [selectionColor, setSelectionColor] = useState(ANNOTATION_COLORS[0]);
  const [selectionComment, setSelectionComment] = useState('');
  const [editingAnnotationId, setEditingAnnotationId] = useState<string | null>(
    null,
  );
  const [editingComment, setEditingComment] = useState('');
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ReaderMode>('auto');
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fitPage');
  const [windowSidebarOpen, setWindowSidebarOpen] = useState(true);
  const [fullSidebarOpen, setFullSidebarOpen] = useState(false);
  const sidebarOpen = fullscreen ? fullSidebarOpen : windowSidebarOpen;
  const setSidebarOpen = fullscreen ? setFullSidebarOpen : setWindowSidebarOpen;
  const toggleFullscreen = () => {
    if (!fullscreen) setFullSidebarOpen(false);
    toggle();
  };
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(
    isBook ? 'outline' : 'annotations',
  );
  const [outlineViewMode, setOutlineViewMode] = useState<'thumbnails' | 'toc'>(
    'thumbnails',
  );
  const [thumbColumns, setThumbColumns] = useState<2 | 3>(isBook ? 2 : 3);
  const [scrubbingPage, setScrubbingPage] = useState<number | null>(null);
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([]);
  const [bookmarks, setBookmarks] = useState<PaperBookmark[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PaperSearchResult[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchProgress, setSearchProgress] = useState(0);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [pageInput, setPageInput] = useState('1');
  const [popoverAnchor, setPopoverAnchor] =
    useState<SelectionPopoverAnchor | null>(null);
  const [selectionTranslating, setSelectionTranslating] = useState(false);
  const [selectionTranslation, setSelectionTranslation] =
    useState<PaperSelectionTranslation | null>(null);
  const [selectionTransError, setSelectionTransError] = useState<string | null>(
    null,
  );
  const [copiedTransNotice, setCopiedTransNotice] = useState(false);
  const [translationDisplayMode, setTranslationDisplayMode] =
    useState<PaperTranslationDisplayMode>('off');
  const [blocksByPage, setBlocksByPage] = useState<
    Record<number, PaperParagraphBlock[]>
  >({});
  const [translationsByPage, setTranslationsByPage] = useState<
    Record<number, PaperPageTranslationRecord>
  >({});
  const [translatingPage, setTranslatingPage] = useState<number | null>(null);
  const [translationProgress, setTranslationProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const [activeTranslatedBlock, setActiveTranslatedBlock] = useState<{
    pageNumber: number;
    blockId: number;
  } | null>(null);
  const [pdf2ZhStatus, setPdf2ZhStatus] = useState<Pdf2ZhStatus | null>(null);
  const [checkingPdf2Zh, setCheckingPdf2Zh] = useState(false);
  const [generatingDualPdf, setGeneratingDualPdf] = useState(false);
  const [dualPdfResult, setDualPdfResult] = useState<DualPdfResult | null>(
    null,
  );
  const [viewingDualPdf, setViewingDualPdf] = useState(false);
  const [dualPdfError, setDualPdfError] = useState<string | null>(null);
  const [mineruStatus, setMineruStatus] = useState<MineruStatus | null>(null);
  const [checkingMineruStatus, setCheckingMineruStatus] = useState(false);
  const [mineruConfig, setMineruConfig] = useState<MineruConfig | null>(null);
  const [mineruSettingsOpen, setMineruSettingsOpen] = useState(false);
  const [mineruDoc, setMineruDoc] = useState<MineruParsedDocument | null>(null);
  const [mineruParsing, setMineruParsing] = useState(false);
  const [mineruProgress, setMineruProgress] =
    useState<MineruProgressEvent | null>(null);
  const [mineruError, setMineruError] = useState('');
  const [mineruViewMode, setMineruViewMode] = useState<
    'pdf' | 'split' | 'markdown'
  >(initialMineruViewMode ?? 'pdf');
  const [mineruActiveBlock, setMineruActiveBlock] = useState<{
    id: number;
    pageNumber: number;
    bbox: PaperAnnotationRect;
    nonce: number;
  } | null>(null);
  const [mineruImportingKnowledge, setMineruImportingKnowledge] =
    useState(false);
  const [mineruExportingEpub, setMineruExportingEpub] = useState(false);
  const [mineruExportingFiles, setMineruExportingFiles] = useState(false);
  const [mineruActionNotice, setMineruActionNotice] = useState('');
  const effectiveMode = resolvedMode(
    mode,
    stageSize.width || window.innerWidth,
    stageSize.height || window.innerHeight,
  );
  const stageRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const originalPdfPathRef = useRef('');
  const pdfTaskRef = useRef<ReturnType<typeof getDocument> | null>(null);
  const translationCancelRef = useRef(false);
  const preferencesReadyRef = useRef(false);
  const searchEngineRef = useRef(new PdfTextSearchEngine());
  useEffect(() => {
    if (phase === 'evicted') searchEngineRef.current.clear();
  }, [phase]);
  const radius = pdfRenderRadius(
    basePageSize.width,
    basePageSize.height,
    scale,
    window.devicePixelRatio || 1,
  );
  const scrollFrameRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const wheelAccumRef = useRef(0);
  const wheelCooldownUntilRef = useRef(0);
  const restoredBookOffsetRef = useRef<{ page: number; ratio: number } | null>(
    null,
  );
  const initialScrollPendingRef = useRef(true);
  const pageNumberRef = useRef(pageNumber);
  pageNumberRef.current = pageNumber;
  const previousEffectiveModeRef = useRef(effectiveMode);
  const previousScrollModeRef = useRef(effectiveMode);
  const pageOffsets = useMemo(
    () =>
      buildPdfPageOffsets(
        pageCount,
        scale,
        basePageSize.height,
        measuredPageHeights,
      ),
    [basePageSize.height, measuredPageHeights, pageCount, scale],
  );
  const scrollSpacers = useMemo(
    () => pdfWindowSpacers(pageOffsets, scrollWindow),
    [pageOffsets, scrollWindow],
  );
  const onPageSizeMeasured = useCallback((number: number, height: number) => {
    setMeasuredPageHeights((current) =>
      current[number] === height ? current : { ...current, [number]: height },
    );
  }, []);

  useEffect(() => {
    if (
      effectiveMode === 'scroll' &&
      previousScrollModeRef.current !== 'scroll' &&
      pageCount > 0
    ) {
      initialScrollPendingRef.current = true;
      setScrollWindow(pdfWindowAroundPage(pageNumberRef.current, pageCount));
    }
    previousScrollModeRef.current = effectiveMode;
  }, [effectiveMode, pageCount]);

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PaperAnnotation[]>();
    for (const annotation of annotations) {
      const values = map.get(annotation.pageNumber) ?? [];
      values.push(annotation);
      map.set(annotation.pageNumber, values);
    }
    return map;
  }, [annotations]);

  const annotationCountByPage = useMemo(() => {
    const counts = new Map<number, number>();
    for (const [pageKey, items] of annotationsByPage.entries()) {
      counts.set(pageKey, items.length);
    }
    return counts;
  }, [annotationsByPage]);

  const bookmarkPages = useMemo(
    () => bookmarks.map((bookmark) => bookmark.pageNumber),
    [bookmarks],
  );

  const bookmarkedPageSet = useMemo(
    () => new Set(bookmarkPages),
    [bookmarkPages],
  );

  const translationMapsByPage = useMemo(() => {
    const result: Record<number, Record<number, string>> = {};
    for (const [pageKey, record] of Object.entries(translationsByPage)) {
      const lookup: Record<number, string> = {};
      for (const item of record.paragraphs) {
        lookup[item.id] = item.translation;
      }
      result[Number(pageKey)] = lookup;
    }
    return result;
  }, [translationsByPage]);

  const staleAnnotationIds = useMemo(
    () =>
      new Set(
        annotations
          .filter(
            (annotation) =>
              !annotation.pdfSha256 ||
              annotation.pdfSha256 !== pdfSha256 ||
              annotation.rects.length === 0,
          )
          .map((annotation) => annotation.id),
      ),
    [annotations, pdfSha256],
  );

  const visiblePages = useMemo(() => {
    if (effectiveMode === 'scroll') {
      const start = Math.max(1, scrollWindow.start);
      const end = Math.min(pageCount, scrollWindow.end);
      return Array.from(
        { length: Math.max(0, end - start + 1) },
        (_, index) => start + index,
      );
    }
    return pagesForMode(pageNumber, pageCount, effectiveMode);
  }, [effectiveMode, pageCount, pageNumber, scrollWindow]);

  const isSpreadLike =
    effectiveMode === 'spread' || effectiveMode === 'folio3d';
  const displayPageLabel =
    isSpreadLike && pageNumber + 1 <= pageCount
      ? `${pageNumber}–${Math.min(pageNumber + 1, pageCount)}`
      : String(pageNumber);
  const lastNavigationPage = isSpreadLike ? spreadStart(pageCount) : pageCount;
  const fitTargetPage = effectiveMode === 'scroll' ? 1 : pageNumber;

  const persistProgress = useCallback(
    (nextPage: number, nextScale: number, offsetRatio?: number) => {
      const safePage = clamp(nextPage, 1, Math.max(1, pageCount));
      const safeScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      const task =
        book && rootPath
          ? Promise.resolve().then(() => {
              savePdfBookProgress(
                rootPath,
                book.relativePath,
                pdfSha256,
                safePage,
                safeScale,
                offsetRatio,
                pageCount,
              );
              recordPdfPageProgress(pdfProgressKey(book), safePage, pageCount);
            })
          : literatureApi.saveReadingProgress(readerId, safePage, safeScale);
      void task.catch((progressError) =>
        console.error('保存 PDF 阅读进度失败:', progressError),
      );
    },
    [book, pageCount, pdfSha256, readerId, rootPath],
  );

  const narrowShellRef = useRef<boolean | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let rafId = 0;
    let settleTimer: number | undefined;
    const commitSize = () => {
      const nextWidth = stage.clientWidth;
      const nextHeight = stage.clientHeight;
      if (nextWidth <= 0 || nextHeight <= 0) return;
      const shellWidth = shellRef.current?.clientWidth ?? nextWidth;
      const isNarrow = shellWidth <= 840;
      if (narrowShellRef.current !== isNarrow) {
        narrowShellRef.current = isNarrow;
        if (isNarrow) {
          setWindowSidebarOpen(false);
        }
      }
      setStageSize((prev) =>
        Math.abs(prev.width - nextWidth) < 2 &&
        Math.abs(prev.height - nextHeight) < 2
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };
    const scheduleUpdate = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const draggingSplit = Boolean(
          stage.closest('.app-shell.is-split-dragging'),
        );
        if (draggingSplit) {
          if (settleTimer !== undefined) window.clearTimeout(settleTimer);
          settleTimer = window.setTimeout(commitSize, 110);
          return;
        }
        commitSize();
      });
    };
    commitSize();
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(stage);
    if (shellRef.current && shellRef.current !== stage) {
      observer.observe(shellRef.current);
    }
    return () => {
      observer.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, []);

  useEffect(() => {
    shellRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof getDocument> | null = null;
    preferencesReadyRef.current = false;
    searchEngineRef.current.clear();
    setSearchBusy(false);
    setSearchResults([]);
    setSearchProgress(0);
    setSearchError('');
    setLoading(true);
    setError(null);
    setPdf(null);
    setNativeSession(null);
    if (nativeSessionRef.current) {
      void nativeSessionRef.current.dispose(false);
      nativeSessionRef.current = null;
    }
    setMeasuredPageHeights({});
    setScrollWindow({ start: 1, end: 5 });
    setOutline([]);
    setPopoverAnchor(null);
    setSelectionDraft(null);
    setSelectionTranslation(null);
    setSelectionTransError(null);
    setBlocksByPage({});
    setTranslationsByPage({});
    setActiveTranslatedBlock(null);
    setTranslationError(null);
    setDualPdfResult(null);
    setViewingDualPdf(false);
    setDualPdfError(null);
    originalPdfPathRef.current = '';
    restoredBookOffsetRef.current = null;
    initialScrollPendingRef.current = true;

    const load = async () => {
      try {
        const opened = book
          ? await libraryApi.openPdfBook({ relativePath: book.relativePath })
          : await literatureApi.openPdf(readerId);
        const [savedAnnotations, progress] =
          book && rootPath
            ? [
                listPdfBookAnnotations(
                  rootPath,
                  book.relativePath,
                  opened.sha256,
                ),
                getPdfBookProgress(rootPath, book.relativePath, opened.sha256),
              ]
            : await Promise.all([
                literatureApi.listAnnotations(readerId),
                literatureApi.getReadingProgress(readerId),
              ]);
        if (cancelled) return;
        originalPdfPathRef.current = opened.path;
        const preferences = readPreferences(readerId, opened.sha256);
        setPdfSha256(opened.sha256);
        setAnnotations(savedAnnotations);
        setBookmarks(readBookmarks(readerId, opened.sha256));
        setMode(preferences.mode);
        setZoomMode(preferences.zoomMode);
        const openingWidth = stageRef.current?.clientWidth || window.innerWidth;
        setWindowSidebarOpen(preferences.sidebarOpen && openingWidth > 640);
        if (book) {
          setSidebarTab('outline');
          setOutlineViewMode('thumbnails');
          setThumbColumns(2);
        } else {
          setSidebarTab(preferences.sidebarTab);
        }

        // Open Rust native PDF rendering session concurrently with pdf.js text/outline loader
        const nativeOpenPromise = pdfEngineClient.openSession(opened.path);

        const task = getDocument({ url: convertFileSrc(opened.path) });
        loadingTask = task;
        pdfTaskRef.current = task;
        const [loadedPdf, openedNativeSession] = await Promise.all([
          task.promise,
          nativeOpenPromise,
        ]);
        if (cancelled) {
          await task.destroy();
          void openedNativeSession?.dispose(false);
          return;
        }
        nativeSessionRef.current = openedNativeSession;
        setNativeSession(openedNativeSession);
        const safePage = clamp(
          initialBookPage ?? progress?.pageNumber ?? 1,
          1,
          loadedPdf.numPages,
        );
        const firstPage = await loadedPdf.getPage(1);
        const firstViewport = firstPage.getViewport({ scale: 1 });
        setBasePageSize({
          width: firstViewport.width,
          height: firstViewport.height,
        });
        const width = stageRef.current?.clientWidth || window.innerWidth;
        const height = stageRef.current?.clientHeight || window.innerHeight;
        const layout = resolvedMode(preferences.mode, width, height);
        initialScrollPendingRef.current = layout === 'scroll';
        const restoredPage =
          layout === 'spread' || layout === 'folio3d'
            ? spreadStart(safePage)
            : safePage;
        if (
          book &&
          !initialBookPage &&
          layout === 'scroll' &&
          progress &&
          'offsetRatio' in progress &&
          typeof progress.offsetRatio === 'number'
        ) {
          restoredBookOffsetRef.current = {
            page: restoredPage,
            ratio: progress.offsetRatio,
          };
        }
        const restoredScale =
          preferences.zoomMode === 'manual' && progress
            ? clamp(progress.scale, MIN_SCALE, MAX_SCALE)
            : await fitScaleFor(
                loadedPdf,
                restoredPage,
                loadedPdf.numPages,
                layout,
                width,
                height,
                preferences.zoomMode === 'fitWidth' ? 'fitWidth' : 'fitPage',
              );
        if (cancelled) return;
        setPageCount(loadedPdf.numPages);
        setPageNumber(restoredPage);
        setScrollWindow(pdfWindowAroundPage(restoredPage, loadedPdf.numPages));
        setPageInput(String(restoredPage));
        setScale(restoredScale);
        setPdf(loadedPdf);
        if (book && rootPath) {
          savePdfBookProgress(
            rootPath,
            book.relativePath,
            opened.sha256,
            restoredPage,
            restoredScale,
            progress &&
              'offsetRatio' in progress &&
              typeof progress.offsetRatio === 'number'
              ? progress.offsetRatio
              : undefined,
            loadedPdf.numPages,
          );
          recordPdfPageProgress(
            pdfProgressKey(book),
            restoredPage,
            loadedPdf.numPages,
          );
        }
        preferencesReadyRef.current = true;
        void readPdfOutline(loadedPdf)
          .then((items) => {
            if (!cancelled) setOutline(items);
          })
          .catch(() => {
            if (!cancelled) setOutline([]);
          });

        if (paper) {
          try {
            await literatureApi.updateReadStatus(paper.id, 'reading');
            if (!cancelled) onReadStarted?.(paper.id);
          } catch (statusError) {
            console.error('更新论文阅读状态失败:', statusError);
          }
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : String(loadError),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (nativeSessionRef.current) {
        void nativeSessionRef.current.dispose(false);
        nativeSessionRef.current = null;
      }
      if (loadingTask) void loadingTask.destroy();
      if (pdfTaskRef.current && pdfTaskRef.current !== loadingTask) {
        void pdfTaskRef.current.destroy();
      }
      pdfTaskRef.current = null;
    };
  }, [
    book?.relativePath,
    initialBookPage,
    onReadStarted,
    paper?.id,
    readerId,
    rootPath,
  ]);

  // Directional native Rust prefetch when navigating pages or changing scale
  useEffect(() => {
    if (
      !nativeSession ||
      nativeSession.isDisposed() ||
      suspended ||
      loading ||
      effectiveMode === 'folio3d'
    ) {
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetWidth = Math.max(
      256,
      Math.round(basePageSize.width * scale * dpr),
    );
    nativeSession.triggerPrefetch(pageNumber, targetWidth, {
      format: 'png',
      backgroundHex: 'ffffff',
      radius: Math.min(3, Math.max(1, radius)),
    });
  }, [
    basePageSize.width,
    effectiveMode,
    loading,
    nativeSession,
    pageNumber,
    radius,
    scale,
    suspended,
  ]);

  useEffect(() => {
    if (!pdf || loading || effectiveMode !== 'scroll') return;
    const restore = restoredBookOffsetRef.current;
    const frame = window.requestAnimationFrame(() => {
      const stage = stageRef.current;
      if (!stage) return;
      restoredBookOffsetRef.current = null;
      const targetPage = restore?.page ?? pageNumberRef.current;
      const pageHeight =
        pageOffsets[targetPage] - pageOffsets[targetPage - 1] - PDF_SCROLL_GAP;
      stage.scrollTop = Math.max(
        0,
        PDF_SCROLL_TOP_PADDING +
          pageOffsets[targetPage - 1] +
          pageHeight * (restore?.ratio ?? 0.5) -
          stage.clientHeight / 2,
      );
      initialScrollPendingRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
    // Initial positioning belongs to the opened document, not later page-size updates.
  }, [effectiveMode, loading, pdf]);

  const showMineruNotice = useCallback((text: string) => {
    setMineruActionNotice(text);
    window.setTimeout(() => {
      setMineruActionNotice((current) => (current === text ? '' : current));
    }, 3600);
  }, []);

  const refreshMineruStatus = useCallback(async () => {
    setCheckingMineruStatus(true);
    try {
      const next = await literatureApi.checkMineruStatus();
      setMineruStatus(next);
    } catch {
      // Keep previous status if probe fails transiently.
    } finally {
      setCheckingMineruStatus(false);
    }
  }, []);

  useEffect(() => {
    if (isBook || !paper) return;
    let cancelled = false;
    setMineruDoc(null);
    setMineruError('');
    setMineruProgress(null);
    setMineruActiveBlock(null);

    void Promise.all([
      literatureApi.getPaperMineruParse(paper.id).catch(() => null),
      literatureApi.getMineruConfig().catch(() => null),
      literatureApi.checkMineruStatus().catch(() => null),
    ]).then(([cached, cfg, status]) => {
      if (cancelled) return;
      if (cached) {
        setMineruDoc(cached);
        if (initialMineruViewMode && initialMineruViewMode !== 'pdf') {
          setMineruViewMode(initialMineruViewMode);
        }
      }
      if (cfg) setMineruConfig(cfg);
      if (status) setMineruStatus(status);
    });

    let unlisten: (() => void) | null = null;
    void literatureApi
      .listenMineruProgress((event) => {
        if (cancelled || event.paperId !== paper.id) return;
        setMineruProgress(event);
        if (event.stage === 'error') {
          setMineruError(event.message);
          setMineruParsing(false);
        } else if (event.stage === 'cancelled') {
          setMineruParsing(false);
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [initialMineruViewMode, isBook, paper?.id]);

  // Upgrade bilingual translation paragraph extraction whenever MinerU cache becomes ready
  useEffect(() => {
    if (!mineruDoc) return;
    setBlocksByPage({});
  }, [mineruDoc?.parsedAt]);

  const ensurePageLayoutAndCache = useCallback(
    async (targetPage: number): Promise<PaperParagraphBlock[]> => {
      if (!pdf) return [];
      const cachedBlocks = blocksByPage[targetPage];
      let resolvedBlocks = cachedBlocks;
      if (!resolvedBlocks) {
        try {
          const mineruBlocks = mineruDoc
            ? mineruBlocksToParagraphBlocks(mineruDoc, targetPage)
            : [];
          if (mineruBlocks.length > 0) {
            resolvedBlocks = mineruBlocks;
          } else {
            const pdfPage = await pdf.getPage(targetPage);
            resolvedBlocks = await extractPageParagraphBlocks(pdfPage);
          }
          setBlocksByPage((prev) =>
            prev[targetPage]
              ? prev
              : { ...prev, [targetPage]: resolvedBlocks! },
          );
        } catch {
          resolvedBlocks = [];
        }
      }
      if (pdfSha256 && !translationsByPage[targetPage]) {
        try {
          const cachedTrans = await getPaperPageTranslation(
            pdfSha256,
            targetPage,
          );
          if (cachedTrans) {
            setTranslationsByPage((prev) =>
              prev[targetPage] ? prev : { ...prev, [targetPage]: cachedTrans },
            );
          }
        } catch (err) {
          setTranslationError(err instanceof Error ? err.message : String(err));
        }
      }
      return resolvedBlocks;
    },
    [blocksByPage, mineruDoc, pdf, pdfSha256, translationsByPage],
  );

  useEffect(() => {
    if (!pdf || loading || phase !== 'active') return;
    if (translationDisplayMode === 'off' && sidebarTab !== 'translation')
      return;
    const priorityPages =
      effectiveMode === 'scroll'
        ? [pageNumber, pageNumber + 1, pageNumber - 1].filter(
            (n) => n >= 1 && n <= pageCount,
          )
        : visiblePages;
    for (const pg of priorityPages) {
      void ensurePageLayoutAndCache(pg);
    }
  }, [
    phase,
    effectiveMode,
    ensurePageLayoutAndCache,
    loading,
    pageCount,
    pageNumber,
    pdf,
    sidebarTab,
    translationDisplayMode,
    visiblePages,
  ]);

  useEffect(() => {
    if (!pdfSha256 || !preferencesReadyRef.current) return;
    try {
      localStorage.setItem(
        preferenceKey(readerId, pdfSha256),
        JSON.stringify({
          mode,
          zoomMode,
          sidebarOpen: windowSidebarOpen,
          sidebarTab,
        }),
      );
    } catch {
      // Reading remains available if local preferences cannot be saved.
    }
  }, [mode, readerId, pdfSha256, windowSidebarOpen, sidebarTab, zoomMode]);

  useEffect(() => {
    if (!pdfSha256 || !preferencesReadyRef.current) return;
    try {
      localStorage.setItem(
        bookmarkKey(readerId, pdfSha256),
        JSON.stringify(bookmarks),
      );
    } catch {
      // Bookmarks remain available for this session if storage is unavailable.
    }
  }, [bookmarks, readerId, pdfSha256]);

  useEffect(() => {
    if (!pdf || loading || zoomMode === 'manual') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fitScaleFor(
        pdf,
        fitTargetPage,
        pageCount,
        effectiveMode,
        stageSize.width || window.innerWidth,
        stageSize.height || window.innerHeight,
        zoomMode,
      ).then((nextScale) => {
        if (cancelled) return;
        setScale((current) =>
          Math.abs(current - nextScale) < 0.01 ? current : nextScale,
        );
        persistProgress(pageNumberRef.current, nextScale);
      });
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    effectiveMode,
    loading,
    pageCount,
    fitTargetPage,
    pdf,
    persistProgress,
    stageSize.height,
    stageSize.width,
    zoomMode,
  ]);

  useEffect(() => setPageInput(String(pageNumber)), [pageNumber]);

  useEffect(() => {
    if (effectiveMode !== 'spread' && effectiveMode !== 'folio3d') return;
    setPageNumber((current) => spreadStart(current));
  }, [effectiveMode]);

  useEffect(() => {
    if (
      previousEffectiveModeRef.current !== effectiveMode &&
      pdf &&
      zoomMode === 'manual'
    ) {
      setZoomMode('fitPage');
    }
    previousEffectiveModeRef.current = effectiveMode;
  }, [effectiveMode, pdf, zoomMode]);

  const goToPage = useCallback(
    (requestedPage: number) => {
      const safePage = clamp(
        Math.round(requestedPage),
        1,
        Math.max(1, pageCount),
      );
      const targetPage =
        effectiveMode === 'spread' || effectiveMode === 'folio3d'
          ? spreadStart(safePage)
          : safePage;
      setPageNumber(targetPage);
      setSelectionDraft(null);
      persistProgress(targetPage, scale, 0.5);

      if (effectiveMode === 'scroll') {
        setScrollWindow(pdfWindowAroundPage(safePage, pageCount));
        window.requestAnimationFrame(() => {
          const stage = stageRef.current;
          if (!stage) return;
          const pageHeight =
            pageOffsets[safePage] - pageOffsets[safePage - 1] - PDF_SCROLL_GAP;
          const top =
            PDF_SCROLL_TOP_PADDING +
            pageOffsets[safePage - 1] +
            pageHeight / 2 -
            stage.clientHeight / 2;
          stage.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
        });
      }
    },
    [effectiveMode, pageCount, pageOffsets, persistProgress, scale],
  );

  const previousPage = useCallback(() => {
    if (effectiveMode === 'spread' || effectiveMode === 'folio3d') {
      goToPage(pageNumber <= 2 ? 1 : pageNumber - 2);
    } else {
      goToPage(pageNumber - 1);
    }
  }, [effectiveMode, goToPage, pageNumber]);

  const nextPage = useCallback(() => {
    if (effectiveMode === 'spread' || effectiveMode === 'folio3d') {
      goToPage(pageNumber + 2);
    } else {
      goToPage(pageNumber + 1);
    }
  }, [effectiveMode, goToPage, pageNumber]);

  const changeScale = useCallback(
    (nextScale: number) => {
      const safeScale = clamp(
        Math.round(nextScale * 100) / 100,
        MIN_SCALE,
        MAX_SCALE,
      );
      setZoomMode('manual');
      setScale(safeScale);
      persistProgress(pageNumberRef.current, safeScale);
    },
    [persistProgress],
  );

  // Smooth mouse-wheel page turning in single/spread modes (+ Ctrl+Wheel zoom)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !pdf || loading) return;

    const onStageWheel = (event: WheelEvent) => {
      if (effectiveMode === 'folio3d') return;
      const rawDy =
        event.deltaMode === 1
          ? event.deltaY * 24
          : event.deltaMode === 2
            ? event.deltaY * 240
            : event.deltaY;
      if (!Number.isFinite(rawDy) || rawDy === 0) return;

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        changeScale(scale + (rawDy < 0 ? 0.1 : -0.1));
        return;
      }

      if (effectiveMode === 'scroll' || pageCount < 2) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

      const maxScrollTop = Math.max(0, stage.scrollHeight - stage.clientHeight);
      if (rawDy > 0 && stage.scrollTop < maxScrollTop - 2) {
        wheelAccumRef.current = 0;
        return;
      }
      if (rawDy < 0 && stage.scrollTop > 2) {
        wheelAccumRef.current = 0;
        return;
      }

      if (rawDy > 0 && pageNumberRef.current >= lastNavigationPage) return;
      if (rawDy < 0 && pageNumberRef.current <= 1) return;

      event.preventDefault();

      const now = performance.now();
      if (now < wheelCooldownUntilRef.current) return;

      if (
        (rawDy > 0 && wheelAccumRef.current < 0) ||
        (rawDy < 0 && wheelAccumRef.current > 0)
      ) {
        wheelAccumRef.current = 0;
      }
      wheelAccumRef.current += rawDy;

      if (Math.abs(wheelAccumRef.current) < 40) return;

      const forward = wheelAccumRef.current > 0;
      wheelAccumRef.current = 0;
      wheelCooldownUntilRef.current = now + 180;

      if (forward) {
        nextPage();
        window.requestAnimationFrame(() => {
          stage.scrollTop = 0;
        });
      } else {
        previousPage();
        window.requestAnimationFrame(() => {
          const nextMax = Math.max(0, stage.scrollHeight - stage.clientHeight);
          stage.scrollTop = nextMax > 2 ? nextMax : 0;
        });
      }
    };

    stage.addEventListener('wheel', onStageWheel, { passive: false });
    return () => {
      stage.removeEventListener('wheel', onStageWheel);
    };
  }, [
    changeScale,
    effectiveMode,
    lastNavigationPage,
    loading,
    nextPage,
    pageCount,
    pdf,
    previousPage,
    scale,
  ]);

  const chooseFit = (fit: Exclude<ZoomMode, 'manual'>) => {
    setZoomMode(fit);
    if (!pdf) return;
    void fitScaleFor(
      pdf,
      pageNumber,
      pageCount,
      effectiveMode,
      stageSize.width || window.innerWidth,
      stageSize.height || window.innerHeight,
      fit,
    ).then((nextScale) => {
      setScale(nextScale);
      persistProgress(pageNumber, nextScale);
    });
  };

  const captureSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setPopoverAnchor(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const commonNode = range.commonAncestorContainer;
    const commonElement =
      commonNode instanceof Element ? commonNode : commonNode.parentElement;
    const pageElement = commonElement?.closest<HTMLElement>(
      '[data-paper-page-number]',
    );
    const layer = pageElement?.querySelector<HTMLElement>('.textLayer');
    if (
      !pageElement ||
      !layer ||
      !commonElement ||
      !layer.contains(commonElement)
    )
      return;
    const rawSelectedText = selection.toString().trim();
    const selectedText = cleanPdfSelectionText(rawSelectedText);
    if (!selectedText) return;

    const pageBounds = pageElement.getBoundingClientRect();
    if (pageBounds.width <= 0 || pageBounds.height <= 0) return;
    const rects = Array.from(range.getClientRects())
      .map((rect) => {
        const left = clamp(
          (rect.left - pageBounds.left) / pageBounds.width,
          0,
          1,
        );
        const top = clamp(
          (rect.top - pageBounds.top) / pageBounds.height,
          0,
          1,
        );
        const right = clamp(
          (rect.right - pageBounds.left) / pageBounds.width,
          0,
          1,
        );
        const bottom = clamp(
          (rect.bottom - pageBounds.top) / pageBounds.height,
          0,
          1,
        );
        return { x: left, y: top, width: right - left, height: bottom - top };
      })
      .filter((rect) => rect.width > 0 && rect.height > 0);
    if (!rects.length) return;

    const stageBounds = stageRef.current?.getBoundingClientRect();
    const rangeBounds = range.getBoundingClientRect();
    if (stageBounds && stageBounds.width > 0 && stageBounds.height > 0) {
      setPopoverAnchor({
        centerX: rangeBounds.left + rangeBounds.width / 2 - stageBounds.left,
        top: rangeBounds.top - stageBounds.top,
        bottom: rangeBounds.bottom - stageBounds.top,
        stageWidth: stageBounds.width,
        stageHeight: stageBounds.height,
      });
    } else {
      setPopoverAnchor(null);
    }

    const pageText = layer.innerText || '';
    const textIndex = pageText.indexOf(rawSelectedText);
    setSelectionDraft({
      pageNumber: Number(pageElement.dataset.paperPageNumber),
      selectedText,
      rects,
      contextBefore:
        textIndex >= 0
          ? pageText.slice(Math.max(0, textIndex - 100), textIndex)
          : '',
      contextAfter:
        textIndex >= 0
          ? pageText.slice(
              textIndex + rawSelectedText.length,
              textIndex + rawSelectedText.length + 100,
            )
          : '',
    });
    setSelectionComment('');
    setSelectionTranslation(null);
    setSelectionTransError(null);
    setCopiedTransNotice(false);
  };

  const persistDraftAnnotation = async (
    draft: SelectionDraft,
    commentText: string,
  ) => {
    setSaving(true);
    try {
      const input: PaperAnnotationInput = {
        paperId: readerId,
        pageNumber: draft.pageNumber,
        selectedText: draft.selectedText,
        comment: commentText.trim() || null,
        color: selectionColor,
        rects: draft.rects,
        contextBefore: draft.contextBefore,
        contextAfter: draft.contextAfter,
      };
      const saved =
        book && rootPath
          ? savePdfBookAnnotation(rootPath, book.relativePath, pdfSha256, input)
          : await literatureApi.saveAnnotation(input);
      setAnnotations((current) => [...current, saved]);
      setActiveAnnotationId(saved.id);
      setSelectionDraft(null);
      setSelectionComment('');
      setPopoverAnchor(null);
      setSelectionTranslation(null);
      window.getSelection()?.removeAllRanges();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : String(saveError),
      );
    } finally {
      setSaving(false);
    }
  };

  const saveSelection = async () => {
    if (!selectionDraft) return;
    await persistDraftAnnotation(selectionDraft, selectionComment);
  };

  const formatSelectionTranslationNote = (
    item: PaperSelectionTranslation,
  ): string => {
    const parts = [`【译文】${item.translation}`];
    if (item.phoneticOrPos) {
      parts[0] = `【译文】(${item.phoneticOrPos}) ${item.translation}`;
    }
    if (item.termNote) {
      parts.push(`【术语】${item.termNote}`);
    }
    return parts.join('\n');
  };

  const handleTranslateSelection = async (
    preferredMode?: 'word' | 'passage',
    appendToNote = false,
  ) => {
    if (!selectionDraft) return;
    const modeToUse =
      preferredMode ??
      (isShortTermSelection(selectionDraft.selectedText) ? 'word' : 'passage');
    setSelectionTranslating(true);
    setSelectionTransError(null);
    setCopiedTransNotice(false);
    try {
      const result = await translatePaperSelection({
        pdfSha256,
        paperTitle: readerTitle,
        text: selectionDraft.selectedText,
        mode: modeToUse,
        contextBefore: selectionDraft.contextBefore,
        contextAfter: selectionDraft.contextAfter,
      });
      setSelectionTranslation(result);
      if (appendToNote) {
        const note = formatSelectionTranslationNote(result);
        setSelectionComment((prev) =>
          prev.trim() ? `${prev.trim()}\n${note}` : note,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setSelectionTransError(message);
      if (appendToNote) {
        setError(message);
      }
    } finally {
      setSelectionTranslating(false);
    }
  };

  const handlePopoverQuickHighlight = async (withTranslation = false) => {
    if (!selectionDraft) return;
    const note =
      withTranslation && selectionTranslation
        ? formatSelectionTranslationNote(selectionTranslation)
        : selectionComment;
    await persistDraftAnnotation(selectionDraft, note);
    setSidebarTab('annotations');
    setSidebarOpen(true);
  };

  const handlePopoverOpenNote = (withTranslation = false) => {
    if (withTranslation && selectionTranslation) {
      const formatted = formatSelectionTranslationNote(selectionTranslation);
      setSelectionComment((prev) =>
        prev.trim() ? `${prev.trim()}\n${formatted}` : formatted,
      );
    }
    setPopoverAnchor(null);
    setSidebarTab('annotations');
    setSidebarOpen(true);
  };

  const handleCopySelectionTranslation = async () => {
    if (!selectionTranslation?.translation) return;
    try {
      await navigator.clipboard.writeText(selectionTranslation.translation);
      setCopiedTransNotice(true);
      window.setTimeout(() => setCopiedTransNotice(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleTranslatePage = async (targetPage: number, force = false) => {
    if (!pdf) return;
    translationCancelRef.current = false;
    setTranslationError(null);
    setTranslatingPage(targetPage);
    setTranslationProgress(null);
    try {
      const blocks = await ensurePageLayoutAndCache(targetPage);
      const record = await translatePaperPage({
        paperTitle: readerTitle,
        pdfSha256,
        pageNumber: targetPage,
        blocks,
        force,
        onProgress: (done, total) => setTranslationProgress({ done, total }),
        isCancelled: () => translationCancelRef.current,
      });
      setTranslationsByPage((prev) => ({
        ...prev,
        [targetPage]: record,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('已取消')) {
        setTranslationError(msg);
      }
    } finally {
      setTranslatingPage(null);
      setTranslationProgress(null);
    }
  };

  const handleCancelPageTranslation = () => {
    translationCancelRef.current = true;
  };

  const handleClearPageTranslationCache = async (targetPage: number) => {
    if (!pdfSha256) return;
    try {
      await deletePaperPageTranslation(pdfSha256, targetPage);
      setTranslationsByPage((prev) => {
        const next = { ...prev };
        delete next[targetPage];
        return next;
      });
    } catch (err) {
      setTranslationError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSelectTranslatedBlock = (targetPage: number, blockId: number) => {
    if (blockId < 0) {
      setActiveTranslatedBlock(null);
      return;
    }
    setActiveTranslatedBlock({ pageNumber: targetPage, blockId });
    goToPage(targetPage);
    window.setTimeout(() => {
      const focusNode = stageRef.current?.querySelector<HTMLElement>(
        `[data-paper-page-number="${targetPage}"] .paper-pdf-trans-focus`,
      );
      focusNode?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 60);
  };

  const handleSaveBlockAsAnnotation = async (
    block: PaperParagraphBlock,
    translation: string,
  ) => {
    setSaving(true);
    try {
      const input: PaperAnnotationInput = {
        paperId: readerId,
        pageNumber: block.pageNumber,
        selectedText: block.text,
        comment: `【双语译文】${translation}`,
        color: selectionColor,
        rects: block.rects.slice(0, 24),
        contextBefore: null,
        contextAfter: null,
      };
      const saved =
        book && rootPath
          ? savePdfBookAnnotation(rootPath, book.relativePath, pdfSha256, input)
          : await literatureApi.saveAnnotation(input);
      setAnnotations((current) => [...current, saved]);
      setActiveAnnotationId(saved.id);
    } catch (err) {
      setTranslationError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBilingualMode = () => {
    if (translationDisplayMode === 'off') {
      setTranslationDisplayMode('sidebar');
      setSidebarTab('translation');
      setSidebarOpen(true);
      if (!translationsByPage[pageNumber] && translatingPage === null) {
        void handleTranslatePage(pageNumber, false);
      }
    } else {
      setTranslationDisplayMode('off');
    }
  };

  // -------------------------------------------------------------------------
  // Local MinerU Parsing, Bbox Sync & Phase 2 Cross-Workspace Flows
  // -------------------------------------------------------------------------
  const handleStartMineruParse = async (force = false) => {
    if (!paper) return;
    setMineruError('');
    setMineruParsing(true);
    setMineruProgress({
      paperId: paper.id,
      pdfSha256,
      stage: 'probing',
      percent: 5,
      message: '正在启动本地 MinerU 解析引擎…',
      logLine: null,
    });
    if (mineruViewMode === 'pdf') {
      setMineruViewMode('split');
    }
    try {
      const parsed = await literatureApi.startPaperMineruParse(paper.id, force);
      setMineruDoc(parsed);
      showMineruNotice(
        `本地解析完成：${parsed.pageCount} 页 · ${parsed.stats.imageCount} 图 · ${parsed.stats.tableCount} 表 · ${parsed.stats.equationCount} 公式`,
      );
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      if (!msg.includes('已取消')) {
        setMineruError(msg);
      }
    } finally {
      setMineruParsing(false);
    }
  };

  const handleCancelMineruParse = async () => {
    if (!paper) return;
    try {
      await literatureApi.cancelPaperMineruParse(paper.id);
    } catch {
      // Ignore cancel failure when process already exited.
    }
  };

  const handleClearMineruCache = async () => {
    if (!paper) return;
    try {
      await literatureApi.deletePaperMineruParse(paper.id);
      setMineruDoc(null);
      setMineruActiveBlock(null);
      setBlocksByPage({});
      showMineruNotice('已清除本篇论文的本地 MinerU 缓存');
    } catch (cause) {
      setMineruError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleFocusMineruBlock = (block: MineruContentBlock) => {
    setMineruActiveBlock({
      id: block.id,
      pageNumber: block.pageNumber,
      bbox: block.bbox,
      nonce: Date.now(),
    });
    if (mineruViewMode === 'markdown') {
      setMineruViewMode('split');
    }
    goToPage(block.pageNumber);
    window.setTimeout(() => {
      const focusNode = stageRef.current?.querySelector<HTMLElement>(
        `[data-paper-page-number="${block.pageNumber}"] .paper-pdf-mineru-focus`,
      );
      focusNode?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
  };

  const handleImportMineruToKnowledge = async () => {
    if (!paper || !mineruDoc) return;
    setMineruImportingKnowledge(true);
    setMineruError('');
    try {
      const res = await importMineruPaperToKnowledge(paper, mineruDoc);
      showMineruNotice(
        `已导入知识库「${res.title}」（托管 ${res.importedImages} 张图片）`,
      );
      if (onOpenKnowledgeDoc) {
        await onOpenKnowledgeDoc(res.relativePath, res.title);
      }
    } catch (cause) {
      setMineruError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMineruImportingKnowledge(false);
    }
  };

  const handleExportMineruEpubToShelf = async () => {
    if (!paper || !mineruDoc) return;
    setMineruExportingEpub(true);
    setMineruError('');
    try {
      const result = await literatureApi.exportPaperMineruEpub(paper.id, false);
      if (!result) return;
      if (onImportEpubToShelf) {
        await onImportEpubToShelf(result.epubPath, result.title);
        showMineruNotice(
          `已生成 EPUB 3.0（${result.chapterCount} 章 · ${result.imageCount} 图）并导入电子书架`,
        );
      } else {
        showMineruNotice(`已生成 EPUB：${result.epubPath}`);
      }
    } catch (cause) {
      setMineruError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMineruExportingEpub(false);
    }
  };

  const handleSaveMineruEpubAs = async () => {
    if (!paper || !mineruDoc) return;
    setMineruExportingEpub(true);
    setMineruError('');
    try {
      const result = await literatureApi.exportPaperMineruEpub(paper.id, true);
      if (result) {
        showMineruNotice(
          `已导出 EPUB（${result.chapterCount} 章 · ${result.imageCount} 图）至：${result.epubPath}`,
        );
      }
    } catch (cause) {
      setMineruError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMineruExportingEpub(false);
    }
  };

  const handleExportMineruLocalFiles = async () => {
    if (!paper || !mineruDoc) return;
    setMineruExportingFiles(true);
    setMineruError('');
    try {
      const result = await literatureApi.exportPaperMineruFiles(paper.id);
      if (result) {
        showMineruNotice(
          `已导出 Markdown 与 ${result.imageCount} 张图片至：${result.outputDir}`,
        );
      }
    } catch (cause) {
      setMineruError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMineruExportingFiles(false);
    }
  };

  const handleGenerateMineruMindmap = async () => {
    if (!paper || !onOpenMindmap) return;
    try {
      const md = await literatureApi.generateMindmap(paper.id);
      onOpenMindmap(md, paper.title);
      onClose();
    } catch (cause) {
      setMineruError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleCheckPdf2Zh = async () => {
    setCheckingPdf2Zh(true);
    setDualPdfError(null);
    try {
      const status = await checkPdf2ZhStatus();
      setPdf2ZhStatus(status);
    } catch (err) {
      setDualPdfError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingPdf2Zh(false);
    }
  };

  const switchLoadedPdfPath = async (targetPath: string) => {
    const nativeOpenPromise = pdfEngineClient.openSession(targetPath);
    const task = getDocument({ url: convertFileSrc(targetPath) });
    const previousTask = pdfTaskRef.current;
    pdfTaskRef.current = task;
    const [loadedPdf, nextNativeSession] = await Promise.all([
      task.promise,
      nativeOpenPromise,
    ]);
    const previousNative = nativeSessionRef.current;
    nativeSessionRef.current = nextNativeSession;
    setNativeSession(nextNativeSession);
    const firstPage = await loadedPdf.getPage(1);
    const vp = firstPage.getViewport({ scale: 1 });
    setBasePageSize({ width: vp.width, height: vp.height });
    setPageCount(loadedPdf.numPages);
    setPageNumber((curr) => clamp(curr, 1, loadedPdf.numPages));
    setPdf(loadedPdf);
    setBlocksByPage({});
    searchEngineRef.current.clear();
    if (previousNative && previousNative !== nextNativeSession) {
      void previousNative.dispose(false);
    }
    if (previousTask && previousTask !== task) {
      void previousTask.destroy();
    }
  };

  const handleGenerateDualPdf = async (force = false) => {
    if (!paper) return;
    setGeneratingDualPdf(true);
    setDualPdfError(null);
    try {
      const result = await generateBilingualPaperPdf(paper.id, { force });
      setDualPdfResult(result);
      await switchLoadedPdfPath(result.dualPdfPath);
      setViewingDualPdf(true);
    } catch (err) {
      setDualPdfError(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingDualPdf(false);
    }
  };

  const handleToggleDualPdf = async () => {
    if (!dualPdfResult) return;
    setDualPdfError(null);
    try {
      const nextViewingDual = !viewingDualPdf;
      const targetPath = nextViewingDual
        ? dualPdfResult.dualPdfPath
        : originalPdfPathRef.current;
      if (!targetPath) return;
      await switchLoadedPdfPath(targetPath);
      setViewingDualPdf(nextViewingDual);
    } catch (err) {
      setDualPdfError(err instanceof Error ? err.message : String(err));
    }
  };

  const startEditing = (annotation: PaperAnnotation) => {
    setEditingAnnotationId(annotation.id);
    setEditingComment(annotation.comment || '');
  };

  const saveEditedComment = async (annotation: PaperAnnotation) => {
    setSaving(true);
    try {
      const input: PaperAnnotationInput = {
        id: annotation.id,
        paperId: readerId,
        pageNumber: annotation.pageNumber,
        selectedText: annotation.selectedText,
        comment: editingComment.trim() || null,
        color: annotation.color,
        rects: annotation.rects,
        contextBefore: annotation.contextBefore,
        contextAfter: annotation.contextAfter,
      };
      const saved =
        book && rootPath
          ? savePdfBookAnnotation(rootPath, book.relativePath, pdfSha256, input)
          : await literatureApi.saveAnnotation(input);
      setAnnotations((current) =>
        current.map((entry) => (entry.id === saved.id ? saved : entry)),
      );
      setEditingAnnotationId(null);
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : String(saveError),
      );
    } finally {
      setSaving(false);
    }
  };

  const deleteAnnotation = async (annotationId: string) => {
    if (!window.confirm('删除这条页内批注？')) return;
    try {
      if (book && rootPath) {
        deletePdfBookAnnotation(
          rootPath,
          book.relativePath,
          pdfSha256,
          annotationId,
        );
      } else {
        await literatureApi.deleteAnnotation(readerId, annotationId);
      }
      setAnnotations((current) =>
        current.filter((entry) => entry.id !== annotationId),
      );
      if (activeAnnotationId === annotationId) setActiveAnnotationId(null);
      if (editingAnnotationId === annotationId) setEditingAnnotationId(null);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : String(deleteError),
      );
    }
  };

  const toggleBookmark = () => {
    const existing = bookmarks.find(
      (bookmark) => bookmark.pageNumber === pageNumber,
    );
    if (existing) {
      setBookmarks((current) =>
        current.filter((bookmark) => bookmark.id !== existing.id),
      );
      return;
    }
    setBookmarks((current) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        pageNumber,
        label: `第 ${pageNumber} 页`,
        createdAt: Date.now(),
      },
      ...current,
    ]);
  };

  const runSearch = async () => {
    const query = searchQuery.trim();
    if (!pdf || !query || searchBusy) return;
    setSearchBusy(true);
    setSearchError('');
    setSearchResults([]);
    setSearchProgress(0);
    try {
      const results = await searchEngineRef.current.search(
        pdf,
        pageCount,
        query,
        {
          onProgress: (percent, partial) => {
            setSearchProgress(percent);
            setSearchResults(partial);
          },
        },
      );
      if (results === null) return;
      setSearchResults(results);
      setSearchProgress(100);
      if (!results.length) {
        setSearchError('没有找到匹配内容。扫描版 PDF 可能不含可搜索文字。');
      }
    } catch (searchCause) {
      setSearchError(
        searchCause instanceof Error
          ? searchCause.message
          : String(searchCause),
      );
    } finally {
      setSearchBusy(false);
    }
  };

  const handleStageScroll = useCallback(() => {
    if (
      effectiveMode !== 'scroll' ||
      initialScrollPendingRef.current ||
      scrollFrameRef.current !== null
    )
      return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const stage = stageRef.current;
      if (!stage) return;
      const nextWindow = pdfWindowAtScroll(
        pageOffsets,
        stage.scrollTop,
        stage.clientHeight,
      );
      setScrollWindow((current) =>
        current.start === nextWindow.start && current.end === nextWindow.end
          ? current
          : nextWindow,
      );
      const center =
        stage.scrollTop + stage.clientHeight / 2 - PDF_SCROLL_TOP_PADDING;
      const nearestPage = pdfPageAtOffset(pageOffsets, center);
      if (nearestPage === pageNumberRef.current && !book) return;
      if (nearestPage !== pageNumberRef.current) setPageNumber(nearestPage);
      const pageTop = pageOffsets[nearestPage - 1];
      const pageHeight = pageOffsets[nearestPage] - pageTop - PDF_SCROLL_GAP;
      const offsetRatio = clamp(
        (center - pageTop) / Math.max(1, pageHeight),
        0,
        1,
      );
      if (progressTimerRef.current !== null)
        window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = window.setTimeout(() => {
        persistProgress(nearestPage, scale, offsetRatio);
        progressTimerRef.current = null;
      }, 260);
    });
  }, [book, effectiveMode, pageOffsets, persistProgress, scale]);

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null)
        window.cancelAnimationFrame(scrollFrameRef.current);
      if (progressTimerRef.current !== null)
        window.clearTimeout(progressTimerRef.current);
      searchEngineRef.current.cancel();
    },
    [],
  );

  const openSearch = () => {
    setSidebarOpen(true);
    setSidebarTab('search');
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isBook && event.key === 'F11') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleFullscreen();
      return;
    }
    if (
      event.defaultPrevented ||
      (event.target as HTMLElement).closest('.pdf-book-menu')
    )
      return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      openSearch();
      return;
    }
    const target = event.target as HTMLElement;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.isContentEditable
    )
      return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (event.repeat || fullscreen) return;
      if (selectionDraft) {
        setSelectionDraft(null);
        setPopoverAnchor(null);
        return;
      }
      onClose();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
      event.preventDefault();
      toggleBookmark();
    } else if (
      effectiveMode === 'scroll' &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    ) {
      event.preventDefault();
      stageRef.current?.scrollBy({ top: event.key === 'ArrowDown' ? 96 : -96 });
    } else if (
      effectiveMode !== 'folio3d' &&
      (event.key === 'ArrowRight' || event.key === 'PageDown')
    ) {
      event.preventDefault();
      nextPage();
    } else if (
      effectiveMode !== 'folio3d' &&
      (event.key === 'ArrowLeft' || event.key === 'PageUp')
    ) {
      event.preventDefault();
      previousPage();
    } else if (
      (event.ctrlKey || event.metaKey) &&
      ['+', '='].includes(event.key)
    ) {
      event.preventDefault();
      changeScale(scale + 0.1);
    } else if ((event.ctrlKey || event.metaKey) && event.key === '-') {
      event.preventDefault();
      changeScale(scale - 0.1);
    }
  };

  const onPageInputCommit = () => {
    const requested = Number(pageInput);
    if (!Number.isFinite(requested)) {
      setPageInput(String(pageNumber));
      return;
    }
    goToPage(requested);
  };

  const translateOrStop = () => {
    if (translatingPage !== null) {
      handleCancelPageTranslation();
      return;
    }
    if (translationDisplayMode === 'off') setTranslationDisplayMode('sidebar');
    setSidebarTab('translation');
    setSidebarOpen(true);
    void handleTranslatePage(pageNumber, false);
  };
  const stopLabel =
    translatingPage === null
      ? null
      : translationProgress
        ? `停止 (${translationProgress.done}/${translationProgress.total})`
        : '停止翻译';

  const currentBookmark = bookmarks.some(
    (bookmark) => bookmark.pageNumber === pageNumber,
  );
  const fullscreenButton = isBook && (
    <button
      type="button"
      className="pdf-book-fullscreen-toggle"
      title={fullscreen ? '退出全屏 (Esc)' : '全屏阅读 (F11)'}
      aria-label={fullscreen ? '退出全屏' : '全屏阅读'}
      aria-keyshortcuts="F11"
      onClick={toggleFullscreen}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path
          d={
            fullscreen
              ? 'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5'
              : 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5'
          }
        />
      </svg>
      <span className="pdf-book-tool-label">
        {fullscreen ? '退出全屏' : '全屏'}
      </span>
    </button>
  );

  return (
    <div
      ref={host}
      className={`paper-reader-overlay${isBook ? ' is-book-reader' : ''}${fullscreen ? ' is-book-fullscreen' : ''}`}
      role={isBook ? 'region' : 'dialog'}
      aria-modal={isBook ? undefined : 'true'}
      aria-label={isBook ? 'PDF 电子书阅读器' : '论文 PDF 阅读器'}
      onKeyDown={handleKeyDown}
    >
      <div className="paper-reader-shell" ref={shellRef} tabIndex={-1}>
        <ReaderHeader
          className="paper-reader-header"
          headingClassName="paper-reader-heading"
          actionsClassName="paper-reader-header-actions"
          eyebrow={`${isBook ? 'PDF 电子书' : '论文原文'} · ${displayPageLabel} / ${pageCount || '—'}`}
          title={readerTitle}
          actions={
            <>
              {(book?.relativePath || paper?.pdfPath) && (
                <button
                  type="button"
                  className="paper-reader-side-toggle"
                  title="将此 PDF 发送至 NotebookLM 笔记本"
                  onClick={() => {
                    useNotebookLmStore.getState().openSendDialog({
                      kind: 'file',
                      title: readerTitle,
                      ...(book?.relativePath
                        ? {
                            relativePath: book.relativePath,
                            subtitle: book.relativePath,
                          }
                        : {
                            filePath: paper?.pdfPath ?? undefined,
                            subtitle: paper?.pdfPath ?? undefined,
                          }),
                      sourceOrigin: isBook ? 'ebook' : 'literature',
                    });
                  }}
                >
                  NotebookLM
                </button>
              )}
              {!fullscreen && fullscreenButton}
              <button
                type="button"
                className="paper-reader-side-toggle"
                aria-pressed={sidebarOpen}
                onClick={() => setSidebarOpen((open) => !open)}
                title={sidebarOpen ? '收起侧栏' : '打开侧栏'}
              >
                {sidebarOpen ? '收起侧栏' : '显示侧栏'}
              </button>
              <button
                type="button"
                className="paper-reader-close"
                onClick={onClose}
              >
                {isBook ? '返回书架' : '返回文献'}
              </button>
            </>
          }
        />

        <div
          className={
            isBook
              ? 'paper-reader-toolbar pdf-book-toolbar'
              : 'paper-reader-toolbar'
          }
          role="toolbar"
          aria-label="PDF 阅读设置"
        >
          {fullscreen && (
            <button
              type="button"
              className="pdf-book-sidebar-toggle"
              aria-pressed={sidebarOpen}
              aria-label={sidebarOpen ? '收起侧栏' : '显示侧栏'}
              title={sidebarOpen ? '收起侧栏' : '显示侧栏'}
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="M3 4h18v16H3zM9 4v16" />
              </svg>
            </button>
          )}
          <div className="paper-reader-pages">
            <label htmlFor="paper-reader-page-input">页码</label>
            <input
              id="paper-reader-page-input"
              aria-label="跳转到页码"
              type="number"
              min={1}
              max={pageCount || 1}
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value)}
              onBlur={onPageInputCommit}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  (event.target as HTMLInputElement).blur();
                }
              }}
              disabled={loading || !pageCount}
            />
            <span>/ {pageCount || '—'}</span>
          </div>

          {isBook ? (
            <PdfBookTools
              loading={loading}
              mode={mode}
              setMode={setMode}
              narrowSpread={mode === 'spread' && effectiveMode !== 'spread'}
              scale={scale}
              zoomMode={zoomMode}
              changeScale={changeScale}
              chooseFit={chooseFit}
              bookmarked={currentBookmark}
              toggleBookmark={toggleBookmark}
              translation={translationDisplayMode}
              setTranslation={setTranslationDisplayMode}
              toggleBilingual={handleToggleBilingualMode}
              translatePage={translateOrStop}
              stopLabel={stopLabel}
              search={openSearch}
              previousPage={previousPage}
              nextPage={nextPage}
            />
          ) : (
            <>
              <label className="paper-reader-mode">
                <span>页面</span>
                <select
                  aria-label="页面显示方式"
                  value={mode}
                  onChange={(event) =>
                    setMode(event.target.value as ReaderMode)
                  }
                  disabled={loading}
                >
                  <option value="auto">自动</option>
                  <option value="single">单页</option>
                  <option value="spread">双页</option>
                  <option value="scroll">连续阅读</option>
                  <option value="folio3d">3D 精装</option>
                </select>
              </label>
              {mode === 'spread' && effectiveMode !== 'spread' && (
                <span className="paper-reader-mode-notice" role="status">
                  当前阅读区较窄，暂按单页显示；收起目录可展开双页
                </span>
              )}

              <div className="paper-reader-zoom" aria-label="页面缩放">
                <button
                  type="button"
                  onClick={() => changeScale(scale - 0.1)}
                  disabled={loading}
                  aria-label="缩小"
                >
                  −
                </button>
                <span>{Math.round(scale * 100)}%</span>
                <button
                  type="button"
                  onClick={() => changeScale(scale + 0.1)}
                  disabled={loading}
                  aria-label="放大"
                >
                  +
                </button>
                <button
                  type="button"
                  className={zoomMode === 'fitWidth' ? 'is-selected' : ''}
                  onClick={() => chooseFit('fitWidth')}
                  disabled={loading}
                  title="让页面宽度适配阅读区"
                >
                  适合宽度
                </button>
                <button
                  type="button"
                  className={zoomMode === 'fitPage' ? 'is-selected' : ''}
                  onClick={() => chooseFit('fitPage')}
                  disabled={loading}
                  title="让整页适配当前窗口"
                >
                  适合页面
                </button>
              </div>

              <button
                type="button"
                className={`paper-reader-bookmark-toggle${currentBookmark ? ' is-selected' : ''}`}
                onClick={toggleBookmark}
                disabled={loading}
                aria-pressed={currentBookmark}
              >
                {currentBookmark ? '已加书签' : '添加书签'}
              </button>

              <div className="paper-reader-translation-toolbar">
                <button
                  type="button"
                  className={
                    translationDisplayMode !== 'off' ? 'is-selected' : ''
                  }
                  onClick={handleToggleBilingualMode}
                  disabled={loading}
                  aria-pressed={translationDisplayMode !== 'off'}
                  title="开启或关闭论文双语对照翻译"
                >
                  {translationDisplayMode !== 'off' ? '双语：开' : '双语对照'}
                </button>
                {translationDisplayMode !== 'off' && (
                  <select
                    aria-label="双语译文显示方式"
                    value={translationDisplayMode}
                    onChange={(event) =>
                      setTranslationDisplayMode(
                        event.target.value as PaperTranslationDisplayMode,
                      )
                    }
                  >
                    <option value="sidebar">侧栏对照</option>
                    <option value="overlay">页内覆盖</option>
                    <option value="bilingual">页内浮卡</option>
                  </select>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={translateOrStop}
                  title="使用 AI 翻译当前页全部段落"
                >
                  {stopLabel ?? '翻译本页'}
                </button>
              </div>

              {paper && (
                <div className="paper-reader-mineru-toolbar">
                  <button
                    type="button"
                    className={
                      mineruDoc || mineruParsing || mineruViewMode !== 'pdf'
                        ? 'is-selected'
                        : ''
                    }
                    disabled={loading}
                    onClick={() => {
                      if (mineruDoc) {
                        setMineruViewMode((prev) =>
                          prev === 'pdf' ? 'split' : 'pdf',
                        );
                      } else if (!mineruParsing) {
                        if (mineruStatus?.ready) {
                          void handleStartMineruParse(false);
                        } else {
                          setMineruViewMode('split');
                          setMineruSettingsOpen(true);
                        }
                      } else {
                        setMineruViewMode('split');
                      }
                    }}
                    title="使用本地 MinerU 引擎解析版面、LaTeX 公式、复杂表格与图片"
                  >
                    {mineruParsing
                      ? `MinerU ${mineruProgress?.percent ?? 0}%`
                      : mineruDoc
                        ? 'MinerU 已解析'
                        : 'MinerU 解析'}
                  </button>
                  {(mineruDoc || mineruParsing || mineruViewMode !== 'pdf') && (
                    <>
                      <button
                        type="button"
                        className={
                          mineruViewMode === 'pdf' ? 'is-selected' : ''
                        }
                        onClick={() => setMineruViewMode('pdf')}
                        title="仅显示 PDF 原文"
                      >
                        原文
                      </button>
                      <button
                        type="button"
                        className={
                          mineruViewMode === 'split' ? 'is-selected' : ''
                        }
                        onClick={() => setMineruViewMode('split')}
                        title="左侧 PDF 原文 + 右侧 MinerU 结构化对照（点击双向高亮）"
                      >
                        对照
                      </button>
                      <button
                        type="button"
                        className={
                          mineruViewMode === 'markdown' ? 'is-selected' : ''
                        }
                        onClick={() => setMineruViewMode('markdown')}
                        title="沉浸式 MinerU 结构化 Markdown 精读"
                      >
                        精读
                      </button>
                    </>
                  )}
                </div>
              )}

              <span className="paper-reader-hint">
                滚轮 / ← → 翻页 · Ctrl+滚轮缩放 · Ctrl+F 搜索 · Ctrl+B 书签
              </span>
            </>
          )}
          {fullscreen && fullscreenButton}
        </div>

        <div
          className={`paper-reader-body${sidebarOpen ? '' : ' is-sidebar-closed'}${!isBook && mineruViewMode === 'split' ? ' is-mineru-split' : ''}${!isBook && mineruViewMode === 'markdown' ? ' is-mineru-only' : ''}`}
        >
          <div className="paper-reader-stage-shell">
            <main
              className={`paper-reader-stage is-${effectiveMode}`}
              ref={stageRef}
              onScroll={handleStageScroll}
            >
              {loading && (
                <div className="paper-reader-message" role="status">
                  正在打开并绘制 PDF…
                </div>
              )}
              {error && (
                <div className="paper-reader-error" role="alert">
                  {error}
                </div>
              )}
              {!loading && !error && pdf && effectiveMode === 'folio3d' && (
                <Suspense
                  fallback={
                    <div className="folio-3d-loading" role="status">
                      正在铺开 3D 精装书桌…
                    </div>
                  }
                >
                  <FolioPdfBook3D
                    pdf={pdf}
                    nativeSession={nativeSession}
                    pageNumber={pageNumber}
                    pageCount={pageCount}
                    bookTitle={readerTitle}
                    bookKey={book?.relativePath ?? readerId}
                    suspended={suspended}
                    onPageChange={(nextPage) => goToPage(nextPage)}
                    onExitFolioMode={() => setMode('spread')}
                  />
                </Suspense>
              )}
              {!loading && !error && pdf && effectiveMode !== 'folio3d' && (
                <div
                  className={`paper-reader-page-scroller is-${effectiveMode}`}
                  onMouseUp={captureSelection}
                >
                  {effectiveMode === 'scroll' && (
                    <div
                      className="paper-reader-virtual-spacer"
                      style={{ height: scrollSpacers.top }}
                      aria-hidden="true"
                    />
                  )}
                  {visiblePages.map((number) => (
                    <PaperPdfPage
                      key={number}
                      pdf={pdf}
                      nativeSession={nativeSession}
                      pageNumber={number}
                      scale={scale}
                      pdfSha256={pdfSha256}
                      annotations={annotationsByPage.get(number) ?? []}
                      activeAnnotationId={activeAnnotationId}
                      lazy={effectiveMode === 'scroll'}
                      shouldRender={
                        !suspended &&
                        (effectiveMode !== 'scroll' ||
                          Math.abs(number - pageNumber) <= radius)
                      }
                      baseSize={basePageSize}
                      onSizeMeasured={
                        effectiveMode === 'scroll'
                          ? onPageSizeMeasured
                          : undefined
                      }
                      paragraphBlocks={blocksByPage[number]}
                      pageTranslations={translationMapsByPage[number]}
                      translationDisplayMode={
                        viewingDualPdf ? 'off' : translationDisplayMode
                      }
                      activeTranslatedBlockId={
                        activeTranslatedBlock?.pageNumber === number
                          ? activeTranslatedBlock.blockId
                          : null
                      }
                      mineruHighlightRect={
                        mineruActiveBlock?.pageNumber === number
                          ? mineruActiveBlock.bbox
                          : null
                      }
                      mineruHighlightNonce={mineruActiveBlock?.nonce ?? 0}
                      hasMineruParse={Boolean(mineruDoc)}
                      onSelectTranslatedBlock={(pg, blockId) => {
                        handleSelectTranslatedBlock(pg, blockId);
                        if (
                          blockId >= 0 &&
                          translationDisplayMode === 'sidebar'
                        ) {
                          setSidebarTab('translation');
                          setSidebarOpen(true);
                        }
                      }}
                    />
                  ))}
                  {effectiveMode === 'scroll' && (
                    <div
                      className="paper-reader-virtual-spacer"
                      style={{ height: scrollSpacers.bottom }}
                      aria-hidden="true"
                    />
                  )}
                </div>
              )}
            </main>

            {selectionDraft && popoverAnchor && (
              <PaperSelectionPopover
                selectedText={selectionDraft.selectedText}
                anchor={popoverAnchor}
                translating={selectionTranslating}
                translation={selectionTranslation}
                error={selectionTransError}
                savingHighlight={saving}
                copiedNotice={copiedTransNotice}
                onTranslate={(preferredMode) =>
                  void handleTranslateSelection(preferredMode)
                }
                onQuickHighlight={(withTranslation) =>
                  void handlePopoverQuickHighlight(withTranslation)
                }
                onOpenAnnotationNote={(withTranslation) =>
                  handlePopoverOpenNote(withTranslation)
                }
                onCopyTranslation={() => void handleCopySelectionTranslation()}
                onSendToCodeLab={
                  onSendSelectionToCodeLab && isBook
                    ? (language) => {
                        onSendSelectionToCodeLab(
                          language,
                          selectionDraft.selectedText,
                          {
                            kind: 'pdf',
                            title: readerTitle,
                            locator: `第 ${selectionDraft.pageNumber} 页`,
                            reference: `${readerId}#page=${selectionDraft.pageNumber}`,
                          },
                        );
                        setPopoverAnchor(null);
                      }
                    : undefined
                }
                onClose={() => setPopoverAnchor(null)}
              />
            )}

            <footer
              className="paper-reader-footer is-pixel-hud"
              aria-label="阅读进度与翻页控制"
            >
              <span
                className="reader-pixel-readout"
                title={`第 ${displayPageLabel} 页 / 共 ${pageCount || '—'} 页`}
              >
                <strong>
                  {scrubbingPage !== null ? scrubbingPage : displayPageLabel}
                </strong>
                <em>/</em>
                <span>{pageCount || '—'}</span>
              </span>

              <ReaderPixelProgressBar
                pageNumber={pageNumber}
                pageCount={pageCount}
                bookmarkPages={bookmarkPages}
                disabled={loading || pageCount < 2}
                onSeekPage={goToPage}
                onStepPage={(delta) =>
                  delta > 0 ? nextPage() : previousPage()
                }
                onScrubPageChange={setScrubbingPage}
              />

              <span className="reader-pixel-percent">
                {pageCount
                  ? `${Math.round(((scrubbingPage ?? pageNumber) / pageCount) * 100)}%`
                  : '—'}
              </span>
            </footer>
          </div>

          {!isBook &&
            paper &&
            (mineruViewMode === 'split' || mineruViewMode === 'markdown') && (
              <section
                className="paper-reader-mineru-pane"
                aria-label="本地 MinerU 结构化精读视图"
              >
                <PaperMineruPanel
                  paperTitle={paper.title}
                  currentPageNumber={pageNumber}
                  status={mineruStatus}
                  parsedDoc={mineruDoc}
                  parsing={mineruParsing}
                  progress={mineruProgress}
                  parseError={mineruError}
                  activeBlockId={mineruActiveBlock?.id ?? null}
                  importingKnowledge={mineruImportingKnowledge}
                  exportingEpub={mineruExportingEpub}
                  exportingFiles={mineruExportingFiles}
                  actionNotice={mineruActionNotice}
                  onStartParse={(force) => void handleStartMineruParse(force)}
                  onCancelParse={() => void handleCancelMineruParse()}
                  onClearCache={() => void handleClearMineruCache()}
                  onOpenSettings={() => setMineruSettingsOpen(true)}
                  onFocusBlock={handleFocusMineruBlock}
                  onImportToKnowledge={() =>
                    void handleImportMineruToKnowledge()
                  }
                  onExportEpubToShelf={() =>
                    void handleExportMineruEpubToShelf()
                  }
                  onSaveEpubAs={() => void handleSaveMineruEpubAs()}
                  onExportLocalFiles={() => void handleExportMineruLocalFiles()}
                  onGenerateMindmap={
                    onOpenMindmap
                      ? () => void handleGenerateMineruMindmap()
                      : undefined
                  }
                  onPushTableToCodeLab={onPushCodeToLab}
                />
              </section>
            )}

          {sidebarOpen && (
            <aside
              className="paper-reader-notes"
              aria-label={isBook ? 'PDF 导航与批注' : '论文导航与批注'}
            >
              <div
                className="paper-reader-sidebar-tabs"
                role="tablist"
                aria-label="阅读侧栏"
              >
                {(
                  [
                    ['outline', '目录'],
                    ['search', '搜索'],
                    ...(!isBook
                      ? ([['mineru', '解析']] as Array<[SidebarTab, string]>)
                      : []),
                    ['translation', '译文'],
                    ['annotations', `批注 ${annotations.length}`],
                    ['bookmarks', `书签 ${bookmarks.length}`],
                  ] as Array<[SidebarTab, string]>
                ).map(([tab, label]) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarTab === tab}
                    className={sidebarTab === tab ? 'is-active' : ''}
                    key={tab}
                    onClick={() => setSidebarTab(tab)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {sidebarTab === 'mineru' && !isBook && paper && (
                <div className="paper-reader-sidebar-content">
                  <PaperMineruPanel
                    paperTitle={paper.title}
                    currentPageNumber={pageNumber}
                    status={mineruStatus}
                    parsedDoc={mineruDoc}
                    parsing={mineruParsing}
                    progress={mineruProgress}
                    parseError={mineruError}
                    activeBlockId={mineruActiveBlock?.id ?? null}
                    importingKnowledge={mineruImportingKnowledge}
                    exportingEpub={mineruExportingEpub}
                    exportingFiles={mineruExportingFiles}
                    actionNotice={mineruActionNotice}
                    onStartParse={(force) => void handleStartMineruParse(force)}
                    onCancelParse={() => void handleCancelMineruParse()}
                    onClearCache={() => void handleClearMineruCache()}
                    onOpenSettings={() => setMineruSettingsOpen(true)}
                    onFocusBlock={handleFocusMineruBlock}
                    onImportToKnowledge={() =>
                      void handleImportMineruToKnowledge()
                    }
                    onExportEpubToShelf={() =>
                      void handleExportMineruEpubToShelf()
                    }
                    onSaveEpubAs={() => void handleSaveMineruEpubAs()}
                    onExportLocalFiles={() =>
                      void handleExportMineruLocalFiles()
                    }
                    onGenerateMindmap={
                      onOpenMindmap
                        ? () => void handleGenerateMineruMindmap()
                        : undefined
                    }
                    onPushTableToCodeLab={onPushCodeToLab}
                  />
                </div>
              )}

              {sidebarTab === 'translation' && (
                <div className="paper-reader-sidebar-content">
                  <div className="paper-reader-sidebar-title">
                    双语对照译文 <span>P.{pageNumber}</span>
                  </div>
                  <PaperTranslationSidebar
                    allowDualPdf={!isBook}
                    visiblePages={
                      effectiveMode === 'scroll' ? [pageNumber] : visiblePages
                    }
                    pageNumber={pageNumber}
                    displayMode={
                      translationDisplayMode === 'off'
                        ? 'sidebar'
                        : translationDisplayMode
                    }
                    onChangeDisplayMode={(nextMode) =>
                      setTranslationDisplayMode(nextMode)
                    }
                    blocksByPage={blocksByPage}
                    translationsByPage={translationsByPage}
                    translatingPage={translatingPage}
                    progress={translationProgress}
                    translationError={translationError}
                    activeBlock={activeTranslatedBlock}
                    onTranslatePage={(targetPage, force) => {
                      if (translationDisplayMode === 'off') {
                        setTranslationDisplayMode('sidebar');
                      }
                      void handleTranslatePage(targetPage, force);
                    }}
                    onCancelTranslate={handleCancelPageTranslation}
                    onClearPageCache={(targetPage) =>
                      void handleClearPageTranslationCache(targetPage)
                    }
                    onSelectBlock={handleSelectTranslatedBlock}
                    onSaveBlockAsAnnotation={(block, translatedText) =>
                      void handleSaveBlockAsAnnotation(block, translatedText)
                    }
                    pdf2ZhStatus={pdf2ZhStatus}
                    checkingPdf2Zh={checkingPdf2Zh}
                    generatingDualPdf={generatingDualPdf}
                    dualPdfResult={dualPdfResult}
                    viewingDualPdf={viewingDualPdf}
                    dualPdfError={dualPdfError}
                    onCheckPdf2Zh={() => void handleCheckPdf2Zh()}
                    onGenerateDualPdf={(force) =>
                      void handleGenerateDualPdf(force)
                    }
                    onToggleDualPdf={() => void handleToggleDualPdf()}
                  />
                </div>
              )}

              {sidebarTab === 'outline' && (
                <div className="paper-reader-sidebar-content paper-reader-outline-pane">
                  <div className="paper-reader-sidebar-title is-thumb-head">
                    <div
                      className="paper-outline-mode-switch"
                      role="tablist"
                      aria-label="目录展示模式"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={outlineViewMode === 'thumbnails'}
                        className={
                          outlineViewMode === 'thumbnails' ? 'is-active' : ''
                        }
                        onClick={() => setOutlineViewMode('thumbnails')}
                      >
                        缩略图
                        {pageCount > 0 && <small>{pageCount}</small>}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={outlineViewMode === 'toc'}
                        className={outlineViewMode === 'toc' ? 'is-active' : ''}
                        onClick={() => setOutlineViewMode('toc')}
                      >
                        大纲
                        {outline.length > 0 && <small>{outline.length}</small>}
                      </button>
                    </div>
                    {outlineViewMode === 'thumbnails' && (
                      <div
                        className="paper-thumb-col-switch"
                        role="group"
                        aria-label="缩略图列数"
                      >
                        <button
                          type="button"
                          className={thumbColumns === 2 ? 'is-active' : ''}
                          title="2 列大图预览"
                          onClick={() => setThumbColumns(2)}
                        >
                          2列
                        </button>
                        <button
                          type="button"
                          className={thumbColumns === 3 ? 'is-active' : ''}
                          title="3 列紧凑总览"
                          onClick={() => setThumbColumns(3)}
                        >
                          3列
                        </button>
                      </div>
                    )}
                  </div>
                  {outlineViewMode === 'thumbnails' ? (
                    <PaperPdfThumbnails
                      pdf={pdf}
                      nativeSession={nativeSession}
                      pageCount={pageCount}
                      currentPage={pageNumber}
                      columns={thumbColumns}
                      basePageSize={basePageSize}
                      bookmarkedPages={bookmarkedPageSet}
                      annotationCounts={annotationCountByPage}
                      onSelectPage={goToPage}
                    />
                  ) : outline.length ? (
                    <nav
                      className="paper-reader-outline"
                      aria-label="PDF 文档目录"
                    >
                      {outline.map((entry, index) => (
                        <button
                          type="button"
                          key={`${entry.pageNumber}-${index}`}
                          style={{
                            paddingInlineStart: `${8 + entry.depth * 11}px`,
                          }}
                          onClick={() => goToPage(entry.pageNumber)}
                        >
                          <span>{entry.title}</span>
                          <small>{entry.pageNumber}</small>
                        </button>
                      ))}
                    </nav>
                  ) : (
                    <div className="paper-reader-empty-box">
                      <p className="paper-reader-empty">
                        这份 PDF
                        没有内置章节书签，可直接浏览页面缩略图或使用“搜索”。
                      </p>
                      <button
                        type="button"
                        className="paper-reader-switch-thumb-btn"
                        onClick={() => setOutlineViewMode('thumbnails')}
                      >
                        切换到页面缩略图
                      </button>
                    </div>
                  )}
                </div>
              )}

              {sidebarTab === 'search' && (
                <div className="paper-reader-sidebar-content">
                  <div className="paper-reader-sidebar-title">查找原文</div>
                  <form
                    className="paper-reader-search-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void runSearch();
                    }}
                  >
                    <input
                      ref={searchInputRef}
                      value={searchQuery}
                      onChange={(event) => {
                        searchEngineRef.current.cancel();
                        setSearchBusy(false);
                        setSearchResults([]);
                        setSearchProgress(0);
                        setSearchError('');
                        setSearchQuery(event.target.value);
                      }}
                      placeholder="输入关键词或术语"
                      aria-label="PDF 全文搜索"
                    />
                    <button
                      type="submit"
                      disabled={loading || searchBusy || !searchQuery.trim()}
                    >
                      {searchBusy ? `${searchProgress}%` : '搜索'}
                    </button>
                    {searchBusy && (
                      <button
                        type="button"
                        onClick={() => {
                          searchEngineRef.current.cancel();
                          setSearchBusy(false);
                        }}
                      >
                        取消
                      </button>
                    )}
                  </form>
                  {searchError && (
                    <p className="paper-reader-search-status">{searchError}</p>
                  )}
                  <div className="paper-reader-search-results">
                    {searchResults.map((result) => (
                      <button
                        type="button"
                        key={result.pageNumber}
                        onClick={() => goToPage(result.pageNumber)}
                      >
                        <span>
                          第 {result.pageNumber} 页 · {result.matchCount} 处
                        </span>
                        <small>{result.excerpt}</small>
                      </button>
                    ))}
                  </div>
                  {searchBusy && (
                    <p className="paper-reader-search-status">正在逐页查找…</p>
                  )}
                </div>
              )}

              {sidebarTab === 'bookmarks' && (
                <div className="paper-reader-sidebar-content">
                  <div className="paper-reader-sidebar-title">书签</div>
                  <button
                    type="button"
                    className="paper-reader-add-bookmark"
                    onClick={toggleBookmark}
                  >
                    {currentBookmark
                      ? '移除当前页书签'
                      : `收藏第 ${pageNumber} 页`}
                  </button>
                  {bookmarks.length ? (
                    <div className="paper-reader-bookmark-list">
                      {bookmarks.map((bookmark) => (
                        <div
                          className="paper-reader-bookmark-row"
                          key={bookmark.id}
                        >
                          <button
                            type="button"
                            onClick={() => goToPage(bookmark.pageNumber)}
                          >
                            <strong>{bookmark.label}</strong>
                            <small>第 {bookmark.pageNumber} 页</small>
                          </button>
                          <button
                            type="button"
                            className="paper-reader-bookmark-remove"
                            aria-label={`删除${bookmark.label}`}
                            onClick={() =>
                              setBookmarks((current) =>
                                current.filter(
                                  (entry) => entry.id !== bookmark.id,
                                ),
                              )
                            }
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="paper-reader-empty">
                      遇到值得回看的页面时，点工具栏的“添加书签”。
                    </p>
                  )}
                </div>
              )}

              {sidebarTab === 'annotations' && (
                <div className="paper-reader-sidebar-content paper-reader-annotation-content">
                  <div className="paper-reader-sidebar-title">
                    页内批注 <span>{annotations.length}</span>
                  </div>
                  {selectionDraft && (
                    <section className="paper-reader-selection">
                      <div className="paper-reader-selection-title">
                        第 {selectionDraft.pageNumber} 页 · 新建高亮
                      </div>
                      <blockquote>{selectionDraft.selectedText}</blockquote>
                      <div
                        className="paper-reader-color-row"
                        aria-label="高亮颜色"
                      >
                        {ANNOTATION_COLORS.map((color) => (
                          <button
                            key={color}
                            type="button"
                            className={
                              selectionColor === color ? 'is-selected' : ''
                            }
                            style={{ backgroundColor: color }}
                            onClick={() => setSelectionColor(color)}
                            aria-label={`选择颜色 ${color}`}
                          />
                        ))}
                      </div>
                      <textarea
                        value={selectionComment}
                        onChange={(event) =>
                          setSelectionComment(event.target.value)
                        }
                        placeholder="写一条简短笔记（可选）"
                        rows={3}
                      />
                      <div className="paper-reader-selection-actions">
                        <button
                          type="button"
                          disabled={selectionTranslating}
                          onClick={() =>
                            void handleTranslateSelection(undefined, true)
                          }
                        >
                          {selectionTranslating ? '翻译中…' : 'AI 译入笔记'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectionDraft(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="is-primary"
                          onClick={() => void saveSelection()}
                          disabled={saving}
                        >
                          {saving ? '保存中…' : '保存高亮'}
                        </button>
                      </div>
                    </section>
                  )}
                  <div className="paper-reader-annotation-list">
                    {annotations.length === 0 && !selectionDraft && (
                      <div className="paper-reader-empty">
                        选中原文后，可在这里保存高亮和笔记。
                      </div>
                    )}
                    {annotations.map((annotation) => {
                      const stale = staleAnnotationIds.has(annotation.id);
                      return (
                        <article
                          key={annotation.id}
                          className={`paper-reader-annotation ${activeAnnotationId === annotation.id ? 'is-active' : ''} ${stale ? 'is-stale' : ''}`}
                        >
                          <button
                            type="button"
                            className="paper-reader-annotation-jump"
                            disabled={stale}
                            onClick={() => {
                              setActiveAnnotationId(annotation.id);
                              goToPage(annotation.pageNumber);
                            }}
                          >
                            <span className="paper-reader-annotation-meta">
                              <span>第 {annotation.pageNumber} 页</span>
                              <i
                                style={{
                                  backgroundColor:
                                    annotation.color || ANNOTATION_COLORS[0],
                                }}
                              />
                            </span>
                            <blockquote>{annotation.selectedText}</blockquote>
                          </button>
                          {stale ? (
                            <p className="paper-reader-stale-message">
                              {!annotation.pdfSha256 ||
                              annotation.rects.length === 0
                                ? '这条旧批注缺少可验证的位置数据，请检查原文后重新标注。'
                                : 'PDF 文件版本已变化，此批注的位置未显示。请检查原文后重新标注。'}
                            </p>
                          ) : editingAnnotationId === annotation.id ? (
                            <div className="paper-reader-edit-note">
                              <textarea
                                value={editingComment}
                                onChange={(event) =>
                                  setEditingComment(event.target.value)
                                }
                                rows={3}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  void saveEditedComment(annotation)
                                }
                                disabled={saving}
                              >
                                保存批注
                              </button>
                            </div>
                          ) : (
                            <p className="paper-reader-annotation-comment">
                              {annotation.comment || '仅高亮'}
                            </p>
                          )}
                          <div className="paper-reader-annotation-actions">
                            {!stale &&
                              editingAnnotationId !== annotation.id && (
                                <button
                                  type="button"
                                  onClick={() => startEditing(annotation)}
                                >
                                  编辑
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() =>
                                void deleteAnnotation(annotation.id)
                              }
                            >
                              删除
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>

        {!isBook && (
          <PaperMineruSettingsModal
            open={mineruSettingsOpen}
            status={mineruStatus}
            config={mineruConfig}
            checkingStatus={checkingMineruStatus}
            onRefreshStatus={refreshMineruStatus}
            onSaveConfig={async (next) => {
              const saved = await literatureApi.saveMineruConfig(next);
              setMineruConfig(saved);
            }}
            onClose={() => setMineruSettingsOpen(false)}
          />
        )}
      </div>
    </div>
  );
};

export default PaperPdfReader;
