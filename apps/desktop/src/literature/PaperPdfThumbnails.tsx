import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfDocumentSession } from '../pdf';

export interface PaperPdfThumbnailsProps {
  pdf: PDFDocumentProxy | null;
  nativeSession?: PdfDocumentSession | null;
  pageCount: number;
  currentPage: number;
  columns: 2 | 3;
  basePageSize: { width: number; height: number };
  bookmarkedPages: ReadonlySet<number>;
  annotationCounts: ReadonlyMap<number, number>;
  onSelectPage: (pageNumber: number) => void;
}

const MAX_CACHED_DOCS = 6;
const MAX_VISIBLE_CONCURRENT = 4;
const SMALL_DOC_PREWARM_LIMIT = 36;

// Bounded cross-tab LRU cache so switching sidebar tabs (目录 ↔ 解析 ↔ 批注)
// or toggling 缩略图 ↔ 大纲 renders all cached thumbnails in 0ms.
const thumbDocCache = new Map<string, Map<number, string>>();

function getPdfCacheKey(pdf: PDFDocumentProxy, columns: 2 | 3): string {
  const fp = pdf.fingerprints?.find(Boolean) || 'pdf';
  return `${fp}:${columns}`;
}

function getOrCreateDocCache(key: string): Map<number, string> {
  const existing = thumbDocCache.get(key);
  if (existing) {
    // Refresh LRU order
    thumbDocCache.delete(key);
    thumbDocCache.set(key, existing);
    return existing;
  }
  const created = new Map<number, string>();
  thumbDocCache.set(key, created);
  while (thumbDocCache.size > MAX_CACHED_DOCS) {
    const oldestKey = thumbDocCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = thumbDocCache.get(oldestKey);
    if (evicted) {
      for (const url of evicted.values()) {
        if (url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
      }
    }
    thumbDocCache.delete(oldestKey);
  }
  return created;
}

function encodeCanvasFast(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(URL.createObjectURL(blob));
            return;
          }
          try {
            resolve(canvas.toDataURL('image/jpeg', 0.78));
          } catch {
            resolve('');
          }
        },
        'image/jpeg',
        0.78,
      );
      return;
    }
    try {
      resolve(canvas.toDataURL('image/jpeg', 0.78));
    } catch {
      resolve('');
    }
  });
}

/**
 * High-speed PDF page thumbnail grid:
 * - Persistent session-based render queue (never cancels/drops in-flight renders on scroll or page turn)
 * - 4-way concurrent PDF.js rasterization with off-main-thread JPEG Blob encoding + ObjectURL
 * - Cross-tab LRU cache so reopening the thumbnail tab is instantaneous
 * - Background pre-warming for nearby pages so scrolling never hits grey skeletons
 */
export const PaperPdfThumbnails: React.FC<PaperPdfThumbnailsProps> = ({
  pdf,
  nativeSession = null,
  pageCount,
  currentPage,
  columns,
  basePageSize,
  bookmarkedPages,
  annotationCounts,
  onSelectPage,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const visiblePagesRef = useRef<Set<number>>(new Set());
  const inFlightRef = useRef<Set<number>>(new Set());
  const failedRef = useRef<Set<number>>(new Set());
  const activeWorkersRef = useRef(0);
  const sessionIdRef = useRef(0);
  const pendingUrlsRef = useRef<Record<number, string>>({});
  const flushRafRef = useRef<number | null>(null);

  const pdfRef = useRef<PDFDocumentProxy | null>(pdf);
  pdfRef.current = pdf;
  const pageCountRef = useRef(pageCount);
  pageCountRef.current = pageCount;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const columnsRef = useRef(columns);
  columnsRef.current = columns;

  const [thumbUrls, setThumbUrls] = useState<Record<number, string>>({});
  const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});

  const pages = useMemo(
    () => Array.from({ length: Math.max(0, pageCount) }, (_, i) => i + 1),
    [pageCount],
  );

  const aspectRatio = useMemo(() => {
    const w = basePageSize.width > 0 ? basePageSize.width : 612;
    const h = basePageSize.height > 0 ? basePageSize.height : 792;
    return `${w} / ${h}`;
  }, [basePageSize.height, basePageSize.width]);

  const scheduleFlushUrls = useCallback(() => {
    if (flushRafRef.current !== null) return;
    flushRafRef.current = window.requestAnimationFrame(() => {
      flushRafRef.current = null;
      const batch = pendingUrlsRef.current;
      pendingUrlsRef.current = {};
      if (Object.keys(batch).length === 0) return;
      setThumbUrls((prev) => ({ ...prev, ...batch }));
    });
  }, []);

  const useNativeThumbs = Boolean(nativeSession && !nativeSession.isDisposed());
  const thumbTargetWidth = useMemo(() => {
    const targetCssWidth = columns === 2 ? 136 : 92;
    const renderDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    return Math.round(targetCssWidth * renderDpr);
  }, [columns]);

  const pump = useCallback(() => {
    if (useNativeThumbs) return;
    const activePdf = pdfRef.current;
    const total = pageCountRef.current;
    if (!activePdf || total <= 0) return;

    const cols = columnsRef.current;
    const cacheKey = getPdfCacheKey(activePdf, cols);
    const docCache = getOrCreateDocCache(cacheKey);
    const sessionId = sessionIdRef.current;
    const curPage = currentPageRef.current;
    const targetCssWidth = cols === 2 ? 136 : 92;
    const renderDpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const pickNextPage = (): { page: number; isVisible: boolean } | null => {
      // 1. Prioritize visible viewport pages closest to currentPage
      const visibleCandidates: number[] = [];
      for (const p of visiblePagesRef.current) {
        if (
          p >= 1 &&
          p <= total &&
          !docCache.has(p) &&
          !inFlightRef.current.has(p) &&
          !failedRef.current.has(p)
        ) {
          visibleCandidates.push(p);
        }
      }
      if (visibleCandidates.length > 0) {
        visibleCandidates.sort(
          (a, b) => Math.abs(a - curPage) - Math.abs(b - curPage) || a - b,
        );
        return { page: visibleCandidates[0], isVisible: true };
      }

      // 2. Background pre-warm remaining pages (all pages for <=36p papers, or +-14 around currentPage)
      if (activeWorkersRef.current >= 2) return null;
      const prewarmStart =
        total <= SMALL_DOC_PREWARM_LIMIT ? 1 : Math.max(1, curPage - 14);
      const prewarmEnd =
        total <= SMALL_DOC_PREWARM_LIMIT
          ? total
          : Math.min(total, curPage + 14);
      let bestPage: number | null = null;
      let bestDist = Infinity;
      for (let p = prewarmStart; p <= prewarmEnd; p += 1) {
        if (
          docCache.has(p) ||
          inFlightRef.current.has(p) ||
          failedRef.current.has(p)
        ) {
          continue;
        }
        const dist = Math.abs(p - curPage);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = p;
        }
      }
      return bestPage !== null ? { page: bestPage, isVisible: false } : null;
    };

    while (activeWorkersRef.current < MAX_VISIBLE_CONCURRENT) {
      const picked = pickNextPage();
      if (!picked) return;
      const { page: nextPage } = picked;
      activeWorkersRef.current += 1;
      inFlightRef.current.add(nextPage);

      void (async () => {
        try {
          const pdfPage = await activePdf.getPage(nextPage);
          if (sessionIdRef.current !== sessionId) return;

          const natural = pdfPage.getViewport({ scale: 1 });
          const scale =
            (targetCssWidth * renderDpr) / Math.max(1, natural.width);
          const viewport = pdfPage.getViewport({ scale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext('2d', { alpha: false });
          if (!ctx) throw new Error('Canvas 2D context unavailable');

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          // annotationMode: 0 (DISABLE) skips link/form annotations on tiny thumbnails for faster rasterization
          const renderTask = pdfPage.render({
            canvas,
            viewport,
            intent: 'display',
            annotationMode: 0,
          });
          await renderTask.promise;
          if (sessionIdRef.current !== sessionId) {
            canvas.width = 0;
            canvas.height = 0;
            return;
          }

          const url = await encodeCanvasFast(canvas);
          canvas.width = 0;
          canvas.height = 0;

          if (sessionIdRef.current !== sessionId) {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
            return;
          }
          if (!url) throw new Error('Thumbnail encoding failed');

          docCache.set(nextPage, url);
          pendingUrlsRef.current[nextPage] = url;
          scheduleFlushUrls();
        } catch {
          if (sessionIdRef.current === sessionId) {
            failedRef.current.add(nextPage);
            setFailedPages((prev) =>
              prev[nextPage] ? prev : { ...prev, [nextPage]: true },
            );
          }
        } finally {
          inFlightRef.current.delete(nextPage);
          activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
          if (sessionIdRef.current === sessionId) {
            pump();
          }
        }
      })();
    }
  }, [scheduleFlushUrls]);

  // Reset & hydrate immediately when switching PDF document or column density
  useEffect(() => {
    if (useNativeThumbs) {
      setFailedPages({});
      setThumbUrls({});
      return;
    }
    sessionIdRef.current += 1;
    inFlightRef.current.clear();
    failedRef.current.clear();
    visiblePagesRef.current.clear();
    pendingUrlsRef.current = {};
    activeWorkersRef.current = 0;
    setFailedPages({});

    if (!pdf || pageCount <= 0) {
      setThumbUrls({});
      return;
    }

    const cacheKey = getPdfCacheKey(pdf, columns);
    const docCache = getOrCreateDocCache(cacheKey);
    const hydrated: Record<number, string> = {};
    for (const [p, url] of docCache.entries()) {
      hydrated[p] = url;
    }
    setThumbUrls(hydrated);

    // Seed initial viewport + pages around currentPage immediately on frame 0
    const cur = currentPageRef.current;
    const initialCap = Math.min(pageCount, 18);
    for (let p = 1; p <= initialCap; p += 1) {
      visiblePagesRef.current.add(p);
    }
    for (
      let p = Math.max(1, cur - 6);
      p <= Math.min(pageCount, cur + 6);
      p += 1
    ) {
      visiblePagesRef.current.add(p);
    }
    pump();

    return () => {
      sessionIdRef.current += 1;
      if (flushRafRef.current !== null) {
        window.cancelAnimationFrame(flushRafRef.current);
        flushRafRef.current = null;
      }
    };
  }, [pdf, pageCount, columns, pump, useNativeThumbs]);

  // Observe visible tiles inside scrollable grid without ever resetting active workers
  useEffect(() => {
    if (useNativeThumbs) return;
    const root = containerRef.current;
    if (!root || !pdf || pageCount <= 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let added = false;
        for (const entry of entries) {
          const raw = (entry.target as HTMLElement).dataset.thumbPage;
          const pageNum = raw ? Number(raw) : NaN;
          if (!Number.isFinite(pageNum) || pageNum < 1) continue;
          if (entry.isIntersecting) {
            if (!visiblePagesRef.current.has(pageNum)) {
              visiblePagesRef.current.add(pageNum);
              added = true;
            }
          } else {
            visiblePagesRef.current.delete(pageNum);
          }
        }
        if (added) {
          pump();
        }
      },
      {
        root,
        rootMargin: '360px 0px',
        threshold: 0.01,
      },
    );

    for (const el of itemRefs.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [pdf, pageCount, columns, pump, useNativeThumbs]);

  // Prioritize newly navigated page & keep active card visible
  useEffect(() => {
    if ((!pdf && !useNativeThumbs) || pageCount <= 0) return;
    if (!useNativeThumbs) {
      for (
        let p = Math.max(1, currentPage - 4);
        p <= Math.min(pageCount, currentPage + 4);
        p += 1
      ) {
        visiblePagesRef.current.add(p);
      }
      pump();
    }

    const activeEl = itemRefs.current.get(currentPage);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [currentPage, pageCount, pdf, pump, useNativeThumbs]);

  if ((!pdf && !useNativeThumbs) || pageCount <= 0) {
    return <div className="paper-thumb-empty">正在加载 PDF 页面缩略图…</div>;
  }

  return (
    <div
      ref={containerRef}
      className={`paper-thumb-grid is-cols-${columns}`}
      data-render-backend={useNativeThumbs ? 'rust-native' : 'pdfjs-fallback'}
      role="listbox"
      aria-label="PDF 页面缩略图目录"
    >
      {pages.map((pageNum) => {
        const isActive = pageNum === currentPage;
        const nativeUrl =
          useNativeThumbs && nativeSession
            ? nativeSession.buildPageUrl(pageNum, {
                targetWidth: thumbTargetWidth,
                format: 'jpeg',
                backgroundHex: 'ffffff',
                priority: 'normal',
              })
            : null;
        const url = nativeUrl ?? thumbUrls[pageNum];
        const isFailed = Boolean(failedPages[pageNum]);
        const isBookmarked = bookmarkedPages.has(pageNum);
        const noteCount = annotationCounts.get(pageNum) ?? 0;

        return (
          <button
            key={pageNum}
            ref={(el) => {
              if (el) itemRefs.current.set(pageNum, el);
              else itemRefs.current.delete(pageNum);
            }}
            type="button"
            role="option"
            aria-selected={isActive}
            data-thumb-page={pageNum}
            className={`paper-thumb-card${isActive ? ' is-active' : ''}`}
            title={`跳转到第 ${pageNum} 页${isBookmarked ? ' · 已加书签' : ''}${noteCount > 0 ? ` · ${noteCount} 条批注` : ''}`}
            onClick={() => onSelectPage(pageNum)}
          >
            <span className="paper-thumb-frame" style={{ aspectRatio }}>
              {url && !isFailed ? (
                <img
                  src={url}
                  alt={`第 ${pageNum} 页缩略图`}
                  className="paper-thumb-img"
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => {
                    if (useNativeThumbs) {
                      setFailedPages((prev) =>
                        prev[pageNum] ? prev : { ...prev, [pageNum]: true },
                      );
                    }
                  }}
                />
              ) : (
                <span className="paper-thumb-skeleton" aria-hidden="true">
                  {isFailed ? '—' : ''}
                </span>
              )}
              {isBookmarked && (
                <span
                  className="paper-thumb-bookmark-badge"
                  title="已收藏书签"
                  aria-hidden="true"
                />
              )}
              {noteCount > 0 && (
                <span
                  className="paper-thumb-note-badge"
                  title={`${noteCount} 条高亮批注`}
                  aria-hidden="true"
                >
                  {noteCount}
                </span>
              )}
            </span>
            <span className="paper-thumb-number">{pageNum}</span>
          </button>
        );
      })}
    </div>
  );
};
