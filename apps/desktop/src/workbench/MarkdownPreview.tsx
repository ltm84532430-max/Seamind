import {
  forwardRef,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { editorFileId, editorLinkPrefix } from '../knowledge/editor-file-link';
import { KnowledgeRelationshipGraph } from '../knowledge/KnowledgeRelationshipGraph';
import { DocumentHtmlEmbedCard } from '../knowledge/DocumentHtmlEmbedCard';
import { extractHtmlCardFromElement } from '../knowledge/document-html-embed';
import type { HtmlCardDefinition } from '../app/app-style-utils';
import { WikilinkHoverPreview } from '../knowledge/WikilinkHoverPreview';
import {
  parseInlineGraphConfig,
  type InlineGraphConfig,
} from '../knowledge/inline-graph-config';
import { VaultReadingVisibleContext } from '../knowledge/vault-graph-store';
import { hydrateCodeBlocks } from './code-blocks';
import type { CodeBlockHandlers } from './code-blocks';
import { createMarkdownPreviewMinimap } from './markdown-minimap';
import { pickActiveHeadingIndexByTopEdge } from './markdown-outline';
import { computeFootnotePopoverGeometry } from './markdown-footnotes';
import {
  clampLightboxZoom,
  classifyPreviewLinkHref,
  isPreviewImageHref,
} from './markdown-preview-links';
import {
  canInnerContainerConsumeWheel,
  computePageIndexForRelativeX,
  bookChapterAt,
  DOC_FONT_FAMILY_VALUES,
  DOC_LINE_HEIGHT_VALUES,
  readDocBookPosition,
  resolveBookPage,
  writeDocBookPosition,
  type BookPageIndex,
  type DocBookAnchor,
  type DocReadingPrefs,
} from './markdown-book-pagination';
import {
  layoutBookRichBlocks,
  type BookLayoutCache,
} from './book-rich-pagination';
import { useBookStage } from './use-book-stage';
import { parseYouTubeEmbedInput } from '../player/youtube';
import { resolveDocumentMedia } from '../knowledge/document-media';
import { mediaIdFromSource } from '../knowledge/knowledge-paste';
import {
  parseDocumentVideo,
  type DocumentVideo,
  type OpenDocumentVideo,
} from '../knowledge/document-video';
import DocumentVideoEmbedCard from './DocumentVideoEmbedCard';
import {
  useDocumentVideoDrag,
  type RelocateDocumentVideo,
} from './use-document-video-drag';
import {
  useDocumentHtmlDrag,
  type RelocateDocumentHtml,
} from './use-document-html-drag';
import {
  isTauriDesktopRuntime,
  resolveExternalImageUrl,
} from '../browser/browser-api';
import type { Theme } from '../app/app-storage';
import type { MapDocument } from '../library/library';
import './document-video.css';
import MarkdownSelectionTools from './MarkdownSelectionTools';
import type { MarkdownPreviewSelection } from './markdown-selection';
import {
  previewSourceBlockRange,
  previewSourceBlockSelector,
} from './markdown-preview-source';
import type { ResolvedKnowledgeDocumentLocation } from '../knowledge/knowledge-document-location';
import type { OpenKnowledgeNoteOptions } from '../knowledge/use-knowledge-split';

type ActiveImagePreview = {
  src: string;
  alt: string;
  externalHref?: string;
};

type ActiveFootnoteCard = {
  id: string;
  index: string;
  bodyHtml: string;
  fallbackText: string;
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  pinned: boolean;
};

export interface PreviewFootnoteJumpRequest {
  id: string;
  nonce: number;
}

export interface MarkdownPreviewHandle {
  revealLabAnchor(node: Element): void;
  jumpToHeadingIndex(headingIndex: number): boolean;
  jumpToFraction(fraction: number): void;
  jumpToPage(pageIndex: number): void;
}

interface MarkdownPreviewProps {
  articleCode?: boolean;
  html: string;
  source: string;
  selectionSource?: string;
  onCreateNoteFromSelection?: (
    selection: MarkdownPreviewSelection,
    title: string,
  ) => Promise<string | null>;
  locationRequest?: {
    nonce: number;
    location: ResolvedKnowledgeDocumentLocation;
  };
  onMissingLocation?(nonce: number): void;
  onEditSelection?(base: string, source: string): void;
  onAddSelectionFootnote?: (
    source: string,
    offset: number,
    quote: string,
  ) => void;
  theme: Theme;
  hideMinimap?: boolean;
  documentTitle?: string;
  readingPrefs?: DocReadingPrefs;
  onToggleFullscreen?: () => void;
  mediaDocumentPath?: string;
  scrollToFootnoteRequest?: PreviewFootnoteJumpRequest | null;
  onCodeChange?: CodeBlockHandlers['onCodeChange'];
  onOpenPlantUmlEditor?: CodeBlockHandlers['onOpenPlantUmlEditor'];
  onOpenWikilink?: (target: string, options?: OpenKnowledgeNoteOptions) => void;
  onOpenEditorFile?: (fileId: string) => void;
  onOpenYouTubeLink?: (videoId: string, startSeconds: number) => void;
  onOpenDocumentVideo?: OpenDocumentVideo;
  onRelocateDocumentVideo?: RelocateDocumentVideo;
  onRelocateDocumentHtml?: RelocateDocumentHtml;
  onRunInTerminal?: CodeBlockHandlers['onRunInTerminal'];
  onOpenCodeBlockEditor?: CodeBlockHandlers['onOpenCodeBlockEditor'];
  onAddCodeFootnote?: CodeBlockHandlers['onAddCodeFootnote'];
  onEditFootnote?: (footnoteId: string) => void;
  onActiveHeadingChange?: (headingIndex: number) => void;
  onScrollFractionChange?: (fraction: number) => void;
  onUserScrollStart?: () => void;
  documents?: readonly MapDocument[];
  footerSlot?: ReactNode;
}

const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';
const WHEEL_TURN_COOLDOWN_MS = 220;

const MarkdownPreview = forwardRef<MarkdownPreviewHandle, MarkdownPreviewProps>(
  function MarkdownPreview(
    {
      html,
      source,
      selectionSource,
      onCreateNoteFromSelection,
      locationRequest,
      onMissingLocation,
      onEditSelection,
      onAddSelectionFootnote,
      theme,
      hideMinimap = false,
      documentTitle,
      readingPrefs,
      onToggleFullscreen,
      mediaDocumentPath,
      scrollToFootnoteRequest,
      onCodeChange,
      onOpenPlantUmlEditor,
      onOpenWikilink,
      onOpenEditorFile,
      onOpenYouTubeLink,
      onOpenDocumentVideo,
      onRelocateDocumentVideo,
      onRelocateDocumentHtml,
      onRunInTerminal,
      articleCode,
      onOpenCodeBlockEditor,
      onAddCodeFootnote,
      onEditFootnote,
      onActiveHeadingChange,
      onScrollFractionChange,
      onUserScrollStart,
      documents,
      footerSlot,
    },
    ref,
  ) {
    const readingVisible = useContext(VaultReadingVisibleContext);
    const inlinePreviewId = useId();
    const frameRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const rootRef = useRef<HTMLElement>(null);
    const minimapHostRef = useRef<HTMLDivElement>(null);
    const flashTimerRef = useRef<number | null>(null);
    const [activeFootnote, setActiveFootnote] =
      useState<ActiveFootnoteCard | null>(null);
    const [activeImage, setActiveImage] = useState<ActiveImagePreview | null>(
      null,
    );
    const [imageZoom, setImageZoom] = useState(1);
    const [fittedWidth, setFittedWidth] = useState<number | null>(null);
    const lightboxImageRef = useRef<HTMLImageElement>(null);
    const hoverCloseTimerRef = useRef<number | null>(null);
    const hoverOpenTimerRef = useRef<number | null>(null);
    const footnoteCardRef = useRef<HTMLElement>(null);
    const restoringFootnoteFocus = useRef(false);
    const activeAnchorRef = useRef<HTMLElement | null>(null);

    const isPaginated = readingPrefs?.flow === 'paginated';
    const requestedLayout = readingPrefs?.pageLayout ?? 'single';
    const bookPaper = readingPrefs?.paper ?? 'theme';
    const wheelTurnEnabled = readingPrefs?.wheelTurn ?? true;
    const bookFontSize = readingPrefs?.fontSize ?? 16;
    const bookFontFamily = readingPrefs?.fontFamily ?? 'theme';
    const bookFontFamilyValue = DOC_FONT_FAMILY_VALUES[bookFontFamily];
    const bookLineHeight =
      DOC_LINE_HEIGHT_VALUES[readingPrefs?.lineHeight ?? 'standard'];

    const bookActive = isPaginated && readingVisible;
    const {
      layout,
      committed,
      invalidateContent: schedulePaginationReflow,
    } = useBookStage(stageRef, bookActive, requestedLayout);
    const { metrics: bookMetrics, revision: layoutRevision } = layout;
    const pageIndexRef = useRef<BookPageIndex | null>(null);
    const [currentPage, setCurrentPage] = useState(0);
    const [totalPages, setTotalPages] = useState(1);
    const [runningChapter, setRunningChapter] = useState('');

    const currentPageRef = useRef(0);
    const onActiveHeadingChangeRef = useRef(onActiveHeadingChange);
    const onScrollFractionChangeRef = useRef(onScrollFractionChange);
    const onUserScrollStartRef = useRef(onUserScrollStart);
    const lastReportedHeadingRef = useRef<number | null>(null);
    const lastHandledFootnoteNonceRef = useRef<number | null>(null);
    onActiveHeadingChangeRef.current = onActiveHeadingChange;
    onScrollFractionChangeRef.current = onScrollFractionChange;
    onUserScrollStartRef.current = onUserScrollStart;
    const totalPagesRef = useRef(1);
    const bookAnchorRef = useRef<DocBookAnchor>({ blockIndex: 0 });
    const restoredPathRef = useRef<string | null>(null);
    const lastWheelTurnRef = useRef(0);
    const savePosTimerRef = useRef<number | null>(null);
    const pendingSave = useRef<(() => void) | null>(null);
    const bookMetricsRef = useRef(bookMetrics);
    bookMetricsRef.current = bookMetrics;

    // React sets the markup again whenever it gets a new object, even for the same string, and that
    // would wipe the diagrams the effect below has put into the page.
    const markup = useMemo(() => {
      const hasMedia = Boolean(
        mediaDocumentPath && html.includes('seamind-media:'),
      );
      const hasImages = html.includes('<img');
      const hasHtmlCards = html.includes('data-seamind-card="html"');
      const hasVideos = html.includes('data-document-video');
      if (!hasMedia && !hasImages && !hasHtmlCards && !hasVideos)
        return { __html: html };
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      if (hasVideos) {
        parsed
          .querySelectorAll<HTMLElement>(
            'button.workbench-video-card[data-document-video]',
          )
          .forEach((btn) => {
            const host = parsed.createElement('span');
            host.className = 'seamind-doc-video-host';
            for (const attr of Array.from(btn.attributes)) {
              if (attr.name.startsWith('data-')) {
                host.setAttribute(attr.name, attr.value);
              }
            }
            btn.replaceWith(host);
          });
      }
      if (hasMedia || hasImages) {
        parsed.querySelectorAll('img[src]').forEach((image) => {
          const rawSrc = image.getAttribute('src') ?? '';
          if (hasMedia) {
            const mediaId = mediaIdFromSource(rawSrc);
            if (mediaId) {
              image.setAttribute('data-seamind-media-id', mediaId);
              image.removeAttribute('src');
              return;
            }
          }
          if (/^https?:\/\//i.test(rawSrc.trim())) {
            image.setAttribute('referrerpolicy', 'no-referrer');
            image.setAttribute('loading', 'lazy');
            image.setAttribute('decoding', 'async');
            image.setAttribute('data-external-src', rawSrc.trim());
          }
        });
      }
      if (hasHtmlCards) {
        parsed
          .querySelectorAll<HTMLElement>('[data-seamind-card="html"]')
          .forEach((el) => {
            const host = parsed.createElement('div');
            host.className = 'seamind-doc-html-host';
            for (const attr of Array.from(el.attributes)) {
              if (attr.name.startsWith('data-')) {
                host.setAttribute(attr.name, attr.value);
              }
            }
            if (!host.getAttribute('data-seamind-title') && el.textContent) {
              host.setAttribute('data-seamind-title', el.textContent.trim());
            }
            el.replaceWith(host);
          });
      }
      return { __html: parsed.body.innerHTML };
    }, [html, mediaDocumentPath]);

    const [inlineGraphs, setInlineGraphs] = useState<
      Array<{ host: HTMLElement; config: InlineGraphConfig | null }>
    >([]);
    const [inlineHtmlEmbeds, setInlineHtmlEmbeds] = useState<
      Array<{ host: HTMLElement; card: HtmlCardDefinition }>
    >([]);
    const [inlineVideos, setInlineVideos] = useState<
      Array<{
        host: HTMLElement;
        video: DocumentVideo;
        source: string;
        title: string;
        videoLine?: number;
      }>
    >([]);
    useLayoutEffect(() => {
      const blocks = Array.from(
        rootRef.current?.querySelectorAll<HTMLElement>(
          '.seamind-inline-graph-host[data-graph-config]',
        ) ?? [],
      );
      setInlineGraphs(
        blocks.map((host) => {
          let config: InlineGraphConfig | null = null;
          try {
            config = parseInlineGraphConfig(
              decodeURIComponent(host.dataset.graphConfig ?? ''),
            );
          } catch {
            /* best-effort; ignore */
          }
          if (config)
            host.style.setProperty(
              '--graph-block-height',
              `${config.height}px`,
            );
          return { host, config };
        }),
      );

      const htmlHosts = Array.from(
        rootRef.current?.querySelectorAll<HTMLElement>(
          '.seamind-doc-html-host[data-seamind-card="html"]',
        ) ?? [],
      );
      const nextHtmlEmbeds: Array<{
        host: HTMLElement;
        card: HtmlCardDefinition;
      }> = [];
      for (const host of htmlHosts) {
        const card = extractHtmlCardFromElement(host);
        if (card) {
          nextHtmlEmbeds.push({ host, card });
        }
      }
      setInlineHtmlEmbeds(nextHtmlEmbeds);

      const videoHosts = Array.from(
        rootRef.current?.querySelectorAll<HTMLElement>(
          '.seamind-doc-video-host[data-document-video]',
        ) ?? [],
      );
      const nextVideos: Array<{
        host: HTMLElement;
        video: DocumentVideo;
        source: string;
        title: string;
        videoLine?: number;
      }> = [];
      for (const host of videoHosts) {
        const source = host.dataset.documentVideo ?? '';
        const parsedVideo = parseDocumentVideo(source);
        if (!parsedVideo) continue;
        const lineRaw = host.dataset.videoLine;
        const parsedLine =
          lineRaw !== undefined && /^\d+$/.test(lineRaw)
            ? Number(lineRaw)
            : undefined;
        nextVideos.push({
          host,
          video: parsedVideo,
          source,
          title: host.dataset.videoTitle || '文档视频',
          videoLine: parsedLine,
        });
      }
      setInlineVideos(nextVideos);
    }, [isPaginated, markup]);

    // ─── Paginated Reflow & Anchor Lock Engine ─────────────────────────────

    // Geometry selects an LRU entry. Retire all geometry when content changes.
    const bookLayouts = useMemo<BookLayoutCache>(
      () => new Map(),
      [
        markup,
        mediaDocumentPath,
        layoutRevision,
        isPaginated,
        articleCode,
        theme,
      ],
    );
    const typography = [bookFontFamily, bookFontSize, bookLineHeight].join(':');
    const layoutRequest = useMemo(
      () => ({ layout, bookLayouts, typography }),
      [layout, bookLayouts, typography],
    );
    const appliedLayout = useRef<typeof layoutRequest | null>(null);

    const reportBookPage = useCallback((page: number, index: BookPageIndex) => {
      const chapter = bookChapterAt(
        index,
        page,
        bookMetricsRef.current.viewportHeight,
      );
      setRunningChapter(chapter.title);
      if (chapter.active < 0) {
        onScrollFractionChangeRef.current?.(
          index.total > 1 ? page / (index.total - 1) : 0,
        );
      }
      if (lastReportedHeadingRef.current !== chapter.active) {
        lastReportedHeadingRef.current = chapter.active;
        onActiveHeadingChangeRef.current?.(chapter.active);
      }
    }, []);

    const flushPosition = useCallback(() => {
      if (savePosTimerRef.current !== null)
        window.clearTimeout(savePosTimerRef.current);
      savePosTimerRef.current = null;
      pendingSave.current?.();
      pendingSave.current = null;
    }, []);

    const rememberAnchor = useCallback(
      (anchor: DocBookAnchor, page: number, total: number) => {
        bookAnchorRef.current = anchor;
        if (!mediaDocumentPath) return;
        if (savePosTimerRef.current !== null)
          window.clearTimeout(savePosTimerRef.current);
        pendingSave.current = () =>
          writeDocBookPosition(mediaDocumentPath, {
            ...anchor,
            pageFraction: total > 1 ? page / (total - 1) : 0,
            updatedAt: Date.now(),
          });
        savePosTimerRef.current = window.setTimeout(flushPosition, 280);
      },
      [flushPosition, mediaDocumentPath],
    );

    useLayoutEffect(() => {
      restoredPathRef.current = null;
      pageIndexRef.current = null;
      appliedLayout.current = null;
      lastReportedHeadingRef.current = null;
      return flushPosition;
    }, [mediaDocumentPath, isPaginated, flushPosition]);

    const goToBookPage = useCallback(
      (nextPage: number, updateAnchor = true) => {
        const clamped = Math.max(
          0,
          Math.min(totalPagesRef.current - 1, Math.floor(nextPage)),
        );
        rootRef.current?.style.removeProperty('transition');
        currentPageRef.current = clamped;
        setCurrentPage(clamped);
        const index = pageIndexRef.current;
        if (index && updateAnchor) {
          const anchor = index.first.get(clamped);
          if (anchor) rememberAnchor(anchor, clamped, index.total);
          reportBookPage(clamped, index);
        }
      },
      [rememberAnchor, reportBookPage],
    );

    // A selected code line or table row is more precise than the leading block.
    const captureReadingTarget = (event: ReactMouseEvent<HTMLElement>) => {
      const index = pageIndexRef.current;
      const target = event.target;
      if (!index || !(target instanceof Element)) return;
      const block = target.closest<HTMLElement>('[data-kb-block-idx]');
      if (!block || block.parentElement !== rootRef.current) return;
      const row = target.closest('tbody > tr');
      const code = target
        .closest('.kb-code-row')
        ?.querySelector<HTMLElement>('.kb-code-number');
      const blockIndex = Number(block.dataset.kbBlockIdx);
      const slot = index.blocks
        .get(blockIndex)
        ?.find(
          (item) =>
            item.page === currentPageRef.current &&
            (item.rowIndex === undefined ||
              item.rowIndex === Number(block.dataset.kbRowStart)),
        );
      if (!slot) return;
      const rowIndex =
        row && slot.rowIndex !== undefined
          ? slot.rowIndex +
            Array.from(block.querySelectorAll('tbody > tr')).indexOf(row)
          : slot.rowIndex;
      rememberAnchor(
        {
          blockIndex,
          sourceLine: slot.sourceLine,
          columnOffset: slot.columnOffset,
          rowIndex,
          codeLine: Number(code?.dataset.line) || slot.codeLine,
        },
        slot.page,
        index.total,
      );
    };

    useLayoutEffect(() => {
      if (!bookActive || appliedLayout.current === layoutRequest) return;
      const paginate = () => {
        const root = rootRef.current;
        const { layout, bookLayouts, typography } = layoutRequest;
        if (layout !== committed.current) return;
        if (!root || !root.getClientRects().length) return;
        const previousTotal = totalPagesRef.current;
        const previousPage = currentPageRef.current;
        const opening = restoredPathRef.current !== (mediaDocumentPath ?? '');
        const saved = opening ? readDocBookPosition(mediaDocumentPath) : null;
        const anchor = opening
          ? (saved ?? { blockIndex: 0 })
          : bookAnchorRef.current;
        const progress = opening
          ? (saved?.pageFraction ?? 0)
          : previousTotal > 1
            ? previousPage / (previousTotal - 1)
            : 0;
        // A reflow is a position correction, never an animated page turn.
        root.style.transition = 'none';
        const index = layoutBookRichBlocks(
          root,
          layout.metrics,
          bookLayouts,
          typography,
        );
        appliedLayout.current = layoutRequest;
        const resolved = resolveBookPage(index, anchor);
        const target = resolved ?? Math.round(progress * (index.total - 1));
        const page = Math.max(0, Math.min(index.total - 1, target));
        restoredPathRef.current = mediaDocumentPath ?? '';
        pageIndexRef.current = index;
        bookAnchorRef.current =
          resolved === undefined ? (index.first.get(page) ?? anchor) : anchor;
        totalPagesRef.current = index.total;
        currentPageRef.current = page;
        setTotalPages(index.total);
        setCurrentPage(page);
        reportBookPage(page, index);
      };
      // Wait for the initial stage measurement, then commit later reflows
      // before paint so the previous stride cannot flash on screen.
      if (pageIndexRef.current) {
        paginate();
        return;
      }
      const frame = window.requestAnimationFrame(paginate);
      return () => window.cancelAnimationFrame(frame);
    }, [
      bookActive,
      layoutRequest,
      committed,
      mediaDocumentPath,
      reportBookPage,
    ]);

    // Re-paginate cleanly without jumping when async images finish loading
    useEffect(() => {
      if (!isPaginated) return;
      const root = rootRef.current;
      if (!root) return;
      const onMediaLoaded = () => {
        // Events before the first measurement are already accounted for.
        if (pageIndexRef.current) schedulePaginationReflow();
      };
      root.addEventListener('load', onMediaLoaded, true);
      root.addEventListener('error', onMediaLoaded, true);
      root.addEventListener('seamind-rendered-size-change', onMediaLoaded);
      document.fonts.addEventListener('loadingdone', onMediaLoaded);
      return () => {
        root.removeEventListener('load', onMediaLoaded, true);
        root.removeEventListener('error', onMediaLoaded, true);
        root.removeEventListener('seamind-rendered-size-change', onMediaLoaded);
        document.fonts.removeEventListener('loadingdone', onMediaLoaded);
      };
    }, [isPaginated, schedulePaginationReflow]);

    // Resolve local seamind-media: & external web images
    useEffect(() => {
      if (!rootRef.current) return;
      let cancelled = false;
      const isDesktop = isTauriDesktopRuntime();

      if (mediaDocumentPath) {
        const images = Array.from(
          rootRef.current.querySelectorAll<HTMLImageElement>(
            'img[data-seamind-media-id]',
          ),
        );
        for (const image of images) {
          const mediaId = image.dataset.seamindMediaId;
          if (!mediaId) continue;
          const showFailure = (detail: string) => {
            if (cancelled || !image.isConnected) return;
            const fallback = document.createElement('span');
            fallback.className = 'seamind-media-failed';
            fallback.textContent = `图片不可用：${image.alt || mediaId.slice(0, 8)}`;
            fallback.title = detail;
            image.replaceWith(fallback);
            schedulePaginationReflow();
          };
          image.addEventListener(
            'error',
            () => showFailure('本地图片无法解码或读取。'),
            { once: true },
          );
          void resolveDocumentMedia(mediaDocumentPath, mediaId)
            .then((url) => {
              if (!cancelled && image.isConnected) image.src = url;
            })
            .catch((error) => {
              showFailure(
                error instanceof Error ? error.message : String(error),
              );
            });
        }
      }

      if (isDesktop) {
        const externalImages = Array.from(
          rootRef.current.querySelectorAll<HTMLImageElement>(
            'img[data-external-src]',
          ),
        );
        for (const image of externalImages) {
          const extSrc = image.dataset.externalSrc;
          if (!extSrc) continue;
          const recoverViaProxy = () => {
            if (cancelled || !image.isConnected) return;
            if (image.dataset.externalResolved === '1') return;
            image.dataset.externalResolved = '1';
            void resolveExternalImageUrl(extSrc)
              .then((dataUrl) => {
                if (!cancelled && image.isConnected && dataUrl) {
                  image.src = dataUrl;
                }
              })
              .catch(() => {
                // Keep original broken img + alt text without throwing
              });
          };
          if (image.complete && image.naturalWidth === 0) {
            recoverViaProxy();
          } else {
            image.addEventListener('error', recoverViaProxy, { once: true });
          }
        }
      }

      return () => {
        cancelled = true;
      };
    }, [markup, mediaDocumentPath, schedulePaginationReflow]);

    const handlersRef = useRef({
      onCodeChange,
      onOpenPlantUmlEditor,
      onRunInTerminal,
      onOpenCodeBlockEditor,
      onAddCodeFootnote,
      onEditFootnote,
      onOpenWikilink,
    });
    handlersRef.current = {
      onCodeChange,
      onOpenPlantUmlEditor,
      onRunInTerminal,
      onOpenCodeBlockEditor,
      onAddCodeFootnote,
      onEditFootnote,
      onOpenWikilink,
    };

    const scrollAndFlashElement = useCallback(
      (el: Element | null, flashClass = 'is-footnote-flash') => {
        const scroller = rootRef.current;
        if (!scroller || !(el instanceof HTMLElement)) return;

        scroller
          .querySelectorAll('.is-footnote-flash, .is-document-link-flash')
          .forEach((node) =>
            node.classList.remove(
              'is-footnote-flash',
              'is-document-link-flash',
            ),
          );

        if (isPaginated) {
          const relX =
            el.getBoundingClientRect().left -
            scroller.getBoundingClientRect().left;
          const targetPage = computePageIndexForRelativeX(
            relX,
            bookMetricsRef.current,
            totalPagesRef.current,
          );
          goToBookPage(targetPage, true);
        } else {
          const scrollerRect = scroller.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          const targetTop = Math.max(
            0,
            elRect.top - scrollerRect.top + scroller.scrollTop - 36,
          );
          scroller.scrollTo({ top: targetTop, behavior: 'smooth' });
        }

        el.classList.add(flashClass);

        if (flashTimerRef.current !== null) {
          window.clearTimeout(flashTimerRef.current);
        }
        flashTimerRef.current = window.setTimeout(() => {
          el.classList.remove(flashClass);
          flashTimerRef.current = null;
        }, 1800);
      },
      [goToBookPage, isPaginated],
    );

    useEffect(() => {
      const root = rootRef.current;
      const minimapHost = minimapHostRef.current;
      if (!root) return;
      const controller = new AbortController();
      let disposed = false;
      let cleanup = () => {};
      const minimap =
        !isPaginated && !hideMinimap && minimapHost
          ? createMarkdownPreviewMinimap(source, root, minimapHost)
          : null;
      void hydrateCodeBlocks(
        root,
        theme,
        controller.signal,
        {
          onCodeChange: (...args) =>
            handlersRef.current.onCodeChange?.(...args),
          onOpenPlantUmlEditor: (...args) =>
            handlersRef.current.onOpenPlantUmlEditor?.(...args),
          onRunInTerminal: (...args) =>
            handlersRef.current.onRunInTerminal?.(...args),
          onOpenCodeBlockEditor: (...args) =>
            handlersRef.current.onOpenCodeBlockEditor?.(...args),
          onAddCodeFootnote: (...args) =>
            handlersRef.current.onAddCodeFootnote?.(...args),
          onEditFootnote: (...args) =>
            handlersRef.current.onEditFootnote?.(...args),
          onOpenWikilink: (...args) =>
            handlersRef.current.onOpenWikilink?.(...args),
        },
        {
          mode: 'markdown-preview',
          articleCode: articleCode
            ? {
                paginated: isPaginated,
                onLayout: () => schedulePaginationReflow(),
                revealLine: scrollAndFlashElement,
              }
            : undefined,
          documentRelativePath: mediaDocumentPath,
          markdownSource: source,
          documents,
        },
      ).then((release) => {
        if (disposed) {
          release();
        } else {
          cleanup = release;
          if (isPaginated && pageIndexRef.current) {
            schedulePaginationReflow();
          }
        }
      });
      return () => {
        disposed = true;
        controller.abort();
        cleanup();
        minimap?.destroy();
      };
    }, [
      articleCode,
      scrollAndFlashElement,
      markup,
      source,
      theme,
      hideMinimap,
      isPaginated,
      mediaDocumentPath,
      documents,
      schedulePaginationReflow,
    ]);

    const handledLocation = useRef<number | null>(null);
    useEffect(() => {
      if (!locationRequest || handledLocation.current === locationRequest.nonce)
        return;
      const { nonce, location } = locationRequest;
      let frame = 0;
      let attempts = 0;
      const reveal = () => {
        const root = rootRef.current;
        if (
          !root ||
          (isPaginated && !root.querySelector(':scope > [data-kb-block-idx]'))
        ) {
          if (attempts++ < 30) frame = requestAnimationFrame(reveal);
          else onMissingLocation?.(nonce);
          return;
        }
        const mapping = Array.from(
          root.querySelectorAll<HTMLElement>(previewSourceBlockSelector),
        )
          .flatMap((element) => {
            const lines = previewSourceBlockRange(element);
            return lines &&
              lines[0] <= location.bodyLineIndex &&
              location.bodyLineIndex < lines[1]
              ? [{ element, lines }]
              : [];
          })
          .sort((a, b) => a.lines[1] - a.lines[0] - (b.lines[1] - b.lines[0]));
        let target: Element | null = null;
        if (location.blockId) {
          target = root.querySelector(
            `[data-seamind-block-anchor~="${CSS.escape(location.blockId)}"]`,
          );
        }
        if (location.reference) {
          const reference = location.reference;
          for (const { element, lines } of mapping) {
            const matches = Array.from(
              element.querySelectorAll('[data-wikilink]'),
            ).filter(
              (anchor) =>
                anchor
                  .getAttribute('data-wikilink')
                  ?.trim()
                  .normalize('NFC')
                  .toLowerCase() ===
                reference.rawTarget.trim().normalize('NFC').toLowerCase(),
            );
            const earlier = reference.priorBodyLines.filter(
              (index) => index >= lines[0],
            ).length;
            if (matches[earlier + reference.occurrence]) {
              target = matches[earlier + reference.occurrence];
              break;
            }
          }
        }
        target ??=
          location.headingIndex === undefined
            ? (mapping[0]?.element ?? null)
            : (mapping.find(({ element }) => /^H[1-6]$/.test(element.tagName))
                ?.element ??
              root.querySelectorAll('h1, h2, h3, h4, h5, h6')[
                location.headingIndex
              ] ??
              null);
        handledLocation.current = nonce;
        if (target) scrollAndFlashElement(target, 'is-document-link-flash');
        else onMissingLocation?.(nonce);
      };
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(reveal);
      });
      return () => cancelAnimationFrame(frame);
    }, [
      locationRequest,
      markup,
      isPaginated,
      scrollAndFlashElement,
      onMissingLocation,
    ]);

    // Expose imperative jump API for Outline rail (works seamlessly in BOTH Scroll & Book modes)
    useImperativeHandle(
      ref,
      () => ({
        revealLabAnchor(node: Element) {
          if (!rootRef.current?.contains(node)) return;
          scrollAndFlashElement(
            node instanceof HTMLElement
              ? node
              : node.closest('.seamind-mermaid-panel'),
          );
        },
        jumpToHeadingIndex(headingIndex: number): boolean {
          const root = rootRef.current;
          if (!root || headingIndex < 0) return false;
          const target = root.querySelectorAll(HEADING_SELECTOR)[headingIndex];
          if (!target) return false;
          scrollAndFlashElement(target);
          return true;
        },
        jumpToFraction(fraction: number): void {
          const clamped = Math.max(0, Math.min(1, fraction));
          if (isPaginated) {
            goToBookPage(
              Math.round(clamped * Math.max(0, totalPagesRef.current - 1)),
              true,
            );
          } else {
            const root = rootRef.current;
            if (!root) return;
            const range = Math.max(0, root.scrollHeight - root.clientHeight);
            root.scrollTo({
              top: Math.round(clamped * range),
              behavior: 'smooth',
            });
          }
        },
        jumpToPage(pageIndex: number): void {
          if (isPaginated) goToBookPage(pageIndex, true);
        },
      }),
      [goToBookPage, isPaginated, scrollAndFlashElement],
    );

    // Keyboard page turns when in book paginated mode
    useEffect(() => {
      if (!isPaginated || activeImage) return;
      const onKeyDown = (event: KeyboardEvent) => {
        const target = event.target;
        if (target instanceof Element && target.closest('.doc-visual-pane'))
          return;
        if (
          target instanceof HTMLElement &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey) return;

        // Only handle if preview is actually visible on screen
        const frame = frameRef.current;
        if (!frame || frame.offsetParent === null) return;

        if (
          event.key === 'ArrowRight' ||
          event.key === 'PageDown' ||
          (event.key === ' ' && !event.shiftKey)
        ) {
          event.preventDefault();
          goToBookPage(currentPageRef.current + 1, true);
        } else if (
          event.key === 'ArrowLeft' ||
          event.key === 'PageUp' ||
          (event.key === ' ' && event.shiftKey)
        ) {
          event.preventDefault();
          goToBookPage(currentPageRef.current - 1, true);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [activeImage, goToBookPage, isPaginated]);

    const handleBookWheel = useCallback(
      (event: ReactWheelEvent<HTMLDivElement>) => {
        if (!isPaginated || !wheelTurnEnabled) return;
        if (
          document.activeElement instanceof HTMLTextAreaElement &&
          frameRef.current?.contains(document.activeElement)
        )
          return;
        if (event.ctrlKey || event.metaKey) return;
        if (
          canInnerContainerConsumeWheel(
            event.target,
            stageRef.current,
            event.deltaY,
            event.deltaX,
          )
        ) {
          return;
        }

        const primaryDelta =
          Math.abs(event.deltaY) >= Math.abs(event.deltaX)
            ? event.deltaY
            : event.deltaX;
        if (Math.abs(primaryDelta) < 10) return;

        event.preventDefault();
        const now = performance.now();
        if (now - lastWheelTurnRef.current < WHEEL_TURN_COOLDOWN_MS) return;
        lastWheelTurnRef.current = now;

        if (primaryDelta > 0) {
          goToBookPage(currentPageRef.current + 1, true);
        } else {
          goToBookPage(currentPageRef.current - 1, true);
        }
      },
      [goToBookPage, isPaginated, wheelTurnEnabled],
    );

    const cancelHoverClose = useCallback(() => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
    }, []);

    const cancelHoverOpen = useCallback(() => {
      if (hoverOpenTimerRef.current === null) return;
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }, []);

    const closeActiveFootnote = useCallback(() => {
      cancelHoverClose();
      cancelHoverOpen();
      activeAnchorRef.current = null;
      setActiveFootnote(null);
    }, [cancelHoverClose, cancelHoverOpen]);

    const dismissFootnoteAndRestoreFocus = useCallback(() => {
      const anchor = activeAnchorRef.current;
      closeActiveFootnote();
      restoringFootnoteFocus.current = true;
      anchor?.focus({ preventScroll: true });
      restoringFootnoteFocus.current = false;
    }, [closeActiveFootnote]);

    const closeImagePreview = useCallback(() => {
      setActiveImage(null);
      setImageZoom(1);
      setFittedWidth(null);
    }, []);

    const openImagePreview = useCallback(
      (src: string, alt: string, externalHref?: string) => {
        setActiveImage({ src, alt, externalHref });
        setImageZoom(1);
        setFittedWidth(null);
      },
      [],
    );

    const resetImageZoom = useCallback(() => {
      setImageZoom(1);
      setFittedWidth(null);
    }, []);

    const stepImageZoom = useCallback(
      (delta: number) => {
        if (fittedWidth === null) {
          const renderedWidth =
            lightboxImageRef.current?.getBoundingClientRect().width;
          if (renderedWidth && imageZoom > 0) {
            setFittedWidth(Math.max(40, Math.round(renderedWidth / imageZoom)));
          }
        }
        setImageZoom((prev) => clampLightboxZoom(prev + delta));
      },
      [fittedWidth, imageZoom],
    );

    const scheduleHoverClose = useCallback(() => {
      cancelHoverClose();
      cancelHoverOpen();
      hoverCloseTimerRef.current = window.setTimeout(() => {
        hoverCloseTimerRef.current = null;
        setActiveFootnote((prev) => {
          if (prev?.pinned) return prev;
          activeAnchorRef.current = null;
          return null;
        });
      }, 260);
    }, [cancelHoverClose, cancelHoverOpen]);

    useEffect(() => {
      return () => {
        if (flashTimerRef.current !== null) {
          window.clearTimeout(flashTimerRef.current);
        }
        if (hoverCloseTimerRef.current !== null) {
          window.clearTimeout(hoverCloseTimerRef.current);
        }
        cancelHoverOpen();
      };
    }, [cancelHoverOpen]);

    useEffect(() => {
      closeActiveFootnote();
    }, [html, currentPage, closeActiveFootnote]);

    // In book mode the page index supplies both the title and outline position.
    useEffect(() => {
      const root = rootRef.current;
      if (isPaginated || !root) return;
      lastReportedHeadingRef.current = null;
      let rafId = 0;

      const emitHeading = (index: number) => {
        if (lastReportedHeadingRef.current === index) return;
        lastReportedHeadingRef.current = index;
        onActiveHeadingChangeRef.current?.(index);
      };

      const detectActive = () => {
        rafId = 0;
        const container = rootRef.current;
        if (!container) return;
        const headingNodes = Array.from(
          container.querySelectorAll<HTMLElement>(HEADING_SELECTOR),
        );

        const scrollRange = Math.max(
          0,
          container.scrollHeight - container.clientHeight,
        );
        const fraction =
          scrollRange > 0
            ? Math.max(0, Math.min(1, container.scrollTop / scrollRange))
            : 0;
        if (headingNodes.length === 0) {
          onScrollFractionChangeRef.current?.(fraction);
          emitHeading(-1);
          return;
        }

        const containerRect = container.getBoundingClientRect();
        const samples = headingNodes.map((el) => ({
          top: el.getBoundingClientRect().top - containerRect.top,
        }));
        const atBottom =
          scrollRange > 0 && scrollRange - container.scrollTop <= 2;
        const activeIdx = pickActiveHeadingIndexByTopEdge(
          samples,
          containerRect.height || container.clientHeight,
          { atBottom },
        );
        emitHeading(activeIdx);
      };

      const scheduleDetect = () => {
        if (rafId) return;
        rafId = window.requestAnimationFrame(detectActive);
      };

      const handleUserInteract = () => {
        onUserScrollStartRef.current?.();
      };

      scheduleDetect();
      root.addEventListener('scroll', scheduleDetect, { passive: true });
      root.addEventListener('wheel', handleUserInteract, { passive: true });
      root.addEventListener('pointerdown', handleUserInteract, {
        passive: true,
      });
      root.addEventListener('touchstart', handleUserInteract, {
        passive: true,
      });
      const resizeObserver =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(scheduleDetect)
          : null;
      resizeObserver?.observe(root);

      return () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        root.removeEventListener('scroll', scheduleDetect);
        root.removeEventListener('wheel', handleUserInteract);
        root.removeEventListener('pointerdown', handleUserInteract);
        root.removeEventListener('touchstart', handleUserInteract);
        resizeObserver?.disconnect();
      };
    }, [html, isPaginated]);

    useEffect(() => {
      closeImagePreview();
    }, [mediaDocumentPath, closeImagePreview]);

    useEffect(() => {
      if (!activeImage) return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeImagePreview();
        } else if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          stepImageZoom(0.25);
        } else if (event.key === '-') {
          event.preventDefault();
          stepImageZoom(-0.25);
        } else if (event.key === '0') {
          event.preventDefault();
          resetImageZoom();
        }
      };
      window.addEventListener('keydown', handleKeyDown, true);
      return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [activeImage, closeImagePreview, resetImageZoom, stepImageZoom]);

    useEffect(() => {
      if (!activeFootnote?.pinned) return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          if (footnoteCardRef.current?.contains(document.activeElement)) {
            dismissFootnoteAndRestoreFocus();
          } else {
            closeActiveFootnote();
          }
        }
      };
      const handlePointerDown = (event: PointerEvent) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (
          target.closest('.seamind-fn-hover-card') ||
          target.closest('.seamind-image-lightbox') ||
          target.closest('a[data-footnote-id], a[data-footnote-preview]')
        ) {
          return;
        }
        closeActiveFootnote();
      };
      window.addEventListener('keydown', handleKeyDown);
      window.addEventListener('pointerdown', handlePointerDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('pointerdown', handlePointerDown);
      };
    }, [
      activeFootnote?.pinned,
      closeActiveFootnote,
      dismissFootnoteAndRestoreFocus,
    ]);

    useEffect(() => {
      if (
        activeFootnote?.pinned &&
        activeAnchorRef.current?.matches(':focus-visible')
      ) {
        footnoteCardRef.current?.focus({ preventScroll: true });
      }
    }, [activeFootnote?.id, activeFootnote?.pinned]);

    useEffect(() => {
      const anchor = activeAnchorRef.current;
      if (!activeFootnote || !anchor || !anchor.isConnected) return;
      anchor.classList.add('is-footnote-active');
      return () => {
        anchor.classList.remove('is-footnote-active');
      };
    }, [activeFootnote, html]);

    useEffect(() => {
      if (!scrollToFootnoteRequest?.id || !rootRef.current) return;
      if (
        lastHandledFootnoteNonceRef.current === scrollToFootnoteRequest.nonce
      ) {
        return;
      }
      lastHandledFootnoteNonceRef.current = scrollToFootnoteRequest.nonce;
      const escapedId = CSS.escape(scrollToFootnoteRequest.id);
      const frame = window.requestAnimationFrame(() => {
        const target = rootRef.current?.querySelector(
          `[data-footnote-def-id="${escapedId}"]`,
        );
        if (target) scrollAndFlashElement(target);
      });
      return () => window.cancelAnimationFrame(frame);
    }, [scrollToFootnoteRequest, html, scrollAndFlashElement]);

    const resolveFootnoteCardPayload = useCallback(
      (refLink: HTMLElement, pinned: boolean): ActiveFootnoteCard | null => {
        const frame = frameRef.current;
        const root = rootRef.current;
        if (!frame || !root) return null;

        const id = refLink.getAttribute('data-footnote-id')?.trim() || '';
        const index = refLink.getAttribute('data-footnote-index')?.trim() || '';
        const fallbackText =
          refLink.getAttribute('data-footnote-preview')?.trim() || '';
        const defBody = id
          ? root.querySelector<HTMLElement>(
              `[data-footnote-def-id="${CSS.escape(id)}"] .seamind-fn-body`,
            )
          : null;
        const bodyHtml = defBody?.innerHTML?.trim() || '';
        if (!bodyHtml && !fallbackText) return null;

        const viewport = window.visualViewport;
        const viewLeft = viewport?.offsetLeft ?? 0;
        const viewTop = viewport?.offsetTop ?? 0;
        const viewWidth = viewport?.width ?? window.innerWidth;
        const viewHeight = viewport?.height ?? window.innerHeight;
        const geometry = computeFootnotePopoverGeometry(
          frame.getBoundingClientRect(),
          (isPaginated && stageRef.current
            ? stageRef.current
            : root
          ).getBoundingClientRect(),
          refLink.getBoundingClientRect(),
          {
            left: viewLeft,
            top: viewTop,
            right: viewLeft + viewWidth,
            bottom: viewTop + viewHeight,
            width: viewWidth,
            height: viewHeight,
          },
        );

        return {
          id,
          index,
          bodyHtml,
          fallbackText,
          ...geometry,
          pinned,
        };
      },
      [isPaginated],
    );

    useEffect(() => {
      const frame = frameRef.current;
      if (!frame || typeof ResizeObserver === 'undefined') return;
      const update = () => {
        const anchor = activeAnchorRef.current;
        if (anchor?.isConnected)
          setActiveFootnote((current) =>
            current ? resolveFootnoteCardPayload(anchor, current.pinned) : null,
          );
      };
      const observer = new ResizeObserver(update);
      const viewport = window.visualViewport;
      observer.observe(frame);
      viewport?.addEventListener('resize', update);
      viewport?.addEventListener('scroll', update);
      return () => {
        observer.disconnect();
        viewport?.removeEventListener('resize', update);
        viewport?.removeEventListener('scroll', update);
      };
    }, [resolveFootnoteCardPayload]);

    const handleMouseOver = (event: ReactMouseEvent<HTMLElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (activeFootnote?.pinned) return;

      const refLink = target.closest<HTMLElement>(
        'a[data-footnote-id], a[data-footnote-preview]',
      );
      if (!refLink) {
        if (!target.closest('.seamind-fn-hover-card')) scheduleHoverClose();
        return;
      }
      if (
        event.relatedTarget instanceof Node &&
        refLink.contains(event.relatedTarget)
      )
        return;
      cancelHoverClose();
      cancelHoverOpen();
      if (activeAnchorRef.current === refLink) return;
      hoverOpenTimerRef.current = window.setTimeout(() => {
        hoverOpenTimerRef.current = null;
        if (!refLink.isConnected) return;
        const payload = resolveFootnoteCardPayload(refLink, false);
        if (!payload) return;
        activeAnchorRef.current = refLink;
        setActiveFootnote((prev) => (prev?.pinned ? prev : payload));
      }, 160);
    };

    const handleFootnoteFocus = (event: React.FocusEvent<HTMLElement>) => {
      if (
        restoringFootnoteFocus.current ||
        activeFootnote?.pinned ||
        !(event.target instanceof HTMLElement)
      )
        return;
      if (
        !event.target.matches('a[data-footnote-id], a[data-footnote-preview]')
      )
        return;
      if (!event.target.matches(':focus-visible')) return;
      cancelHoverClose();
      cancelHoverOpen();
      const payload = resolveFootnoteCardPayload(event.target, false);
      if (!payload) return;
      activeAnchorRef.current = event.target;
      setActiveFootnote(payload);
    };

    useDocumentVideoDrag(rootRef, markup, isPaginated, onRelocateDocumentVideo);
    useDocumentHtmlDrag(rootRef, markup, isPaginated, onRelocateDocumentHtml);

    const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const footnoteRef = target.closest<HTMLElement>(
        'a[data-footnote-id], a[data-footnote-preview]',
      );
      if (footnoteRef && rootRef.current) {
        event.preventDefault();
        cancelHoverClose();
        cancelHoverOpen();
        const id = footnoteRef.getAttribute('data-footnote-id')?.trim() || '';
        if (
          activeFootnote?.pinned &&
          (activeAnchorRef.current === footnoteRef ||
            (!activeAnchorRef.current && activeFootnote.id === id))
        ) {
          closeActiveFootnote();
          return;
        }
        const payload = resolveFootnoteCardPayload(footnoteRef, true);
        if (payload) {
          activeAnchorRef.current = footnoteRef;
          setActiveFootnote(payload);
          return;
        }
        if (id) {
          const defEl = rootRef.current.querySelector(
            `[data-footnote-def-id="${CSS.escape(id)}"]`,
          );
          scrollAndFlashElement(defEl);
        }
        return;
      }

      const footnoteBackref = target.closest<HTMLElement>(
        'a[data-footnote-backref]',
      );
      if (footnoteBackref && rootRef.current) {
        event.preventDefault();
        const targetId = footnoteBackref.getAttribute(
          'data-footnote-ref-target',
        );
        if (targetId) {
          const refEl =
            rootRef.current
              .querySelector(`#${CSS.escape(targetId)}`)
              ?.closest('.seamind-fn-ref') ??
            rootRef.current.querySelector(`#${CSS.escape(targetId)}`);
          scrollAndFlashElement(refEl);
        }
        return;
      }

      if (onOpenWikilink) {
        const wikilink = target.closest('[data-wikilink]');
        if (wikilink) {
          event.preventDefault();
          const noteTarget = wikilink.getAttribute('data-wikilink')?.trim();
          if (noteTarget) {
            onOpenWikilink(noteTarget, {
              split: event.ctrlKey || event.metaKey || event.altKey,
              sourcePath: mediaDocumentPath,
              allowCreate: wikilink.classList.contains('is-missing'),
            });
          }
          return;
        }
      }

      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      const rawHref = anchor?.getAttribute('href')?.trim() ?? '';
      if (rawHref.startsWith(editorLinkPrefix)) {
        event.preventDefault();
        event.stopPropagation();
        const id = editorFileId(rawHref);
        if (id) onOpenEditorFile?.(id);
        return;
      }

      if (onOpenYouTubeLink && rawHref) {
        const youtube = parseYouTubeEmbedInput(rawHref);
        if (youtube) {
          event.preventDefault();
          onOpenYouTubeLink(youtube.id, youtube.startSeconds);
          return;
        }
      }

      const clickedImage = target.closest<HTMLImageElement>('img');
      if (clickedImage && !clickedImage.closest('.katex')) {
        event.preventDefault();
        event.stopPropagation();
        const src =
          clickedImage.currentSrc ||
          clickedImage.getAttribute('src')?.trim() ||
          '';
        if (src) {
          openImagePreview(
            src,
            clickedImage.getAttribute('alt')?.trim() || '图片预览',
            rawHref && /^https?:\/\//i.test(rawHref) ? rawHref : undefined,
          );
        }
        return;
      }

      if (anchor && rawHref) {
        event.preventDefault();
        const action = classifyPreviewLinkHref(rawHref);
        if (action.kind === 'hash') {
          if (action.id && rootRef.current) {
            const escapedId = CSS.escape(action.id);
            const targetEl =
              rootRef.current.querySelector(`#${escapedId}`) ??
              rootRef.current.querySelector(`[name="${escapedId}"]`);
            if (targetEl) scrollAndFlashElement(targetEl);
          }
          return;
        }
        if (action.kind === 'image') {
          openImagePreview(
            action.url,
            anchor.textContent?.trim() || '图片预览',
            action.url,
          );
          return;
        }
        if (action.kind === 'external') {
          window.open(action.url, '_blank', 'noopener,noreferrer');
        }
      }
    };

    const jumpToActiveFootnoteDef = () => {
      if (!activeFootnote?.id || !rootRef.current) return;
      const defEl = rootRef.current.querySelector(
        `[data-footnote-def-id="${CSS.escape(activeFootnote.id)}"]`,
      );
      closeActiveFootnote();
      scrollAndFlashElement(defEl);
    };

    const lightboxNode =
      activeImage && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="seamind-image-lightbox"
              role="dialog"
              aria-modal="true"
              aria-label={`图片预览：${activeImage.alt}`}
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  closeImagePreview();
                }
              }}
            >
              <div className="seamind-image-lightbox-toolbar">
                <span
                  className="seamind-image-lightbox-title"
                  title={activeImage.alt}
                >
                  {activeImage.alt}
                </span>
                <div className="seamind-image-lightbox-controls">
                  <button
                    type="button"
                    onClick={() => stepImageZoom(-0.25)}
                    aria-label="缩小图片"
                    title="缩小 (-)"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="seamind-image-lightbox-zoom-reset"
                    onClick={resetImageZoom}
                    title="恢复适应窗口 (0)"
                  >
                    {Math.round(imageZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => stepImageZoom(0.25)}
                    aria-label="放大图片"
                    title="放大 (+)"
                  >
                    +
                  </button>
                  {activeImage.externalHref &&
                    !isPreviewImageHref(activeImage.externalHref) && (
                      <button
                        type="button"
                        onClick={() =>
                          window.open(
                            activeImage.externalHref,
                            '_blank',
                            'noopener,noreferrer',
                          )
                        }
                        title="在新窗口打开来源网页"
                      >
                        来源链接
                      </button>
                    )}
                  <button
                    type="button"
                    className="seamind-image-lightbox-exit"
                    onClick={closeImagePreview}
                    aria-label="退出图片预览"
                    title="退出预览 (Esc)"
                    autoFocus
                  >
                    × 退出预览
                  </button>
                </div>
              </div>
              <div
                className="seamind-image-lightbox-stage"
                onClick={(event) => {
                  if (event.target === event.currentTarget) {
                    closeImagePreview();
                  }
                }}
              >
                <img
                  ref={lightboxImageRef}
                  className={`seamind-image-lightbox-img${imageZoom !== 1 ? ' is-zoomed' : ''}`}
                  src={activeImage.src}
                  alt={activeImage.alt}
                  onWheel={(event) => {
                    if (event.ctrlKey || event.metaKey) {
                      event.preventDefault();
                      stepImageZoom(event.deltaY < 0 ? 0.25 : -0.25);
                    }
                  }}
                  onDoubleClick={() => {
                    if (imageZoom === 1) stepImageZoom(0.5);
                    else resetImageZoom();
                  }}
                  style={
                    imageZoom !== 1 && fittedWidth
                      ? {
                          width: `${Math.round(fittedWidth * imageZoom)}px`,
                          height: 'auto',
                          maxWidth: 'none',
                          maxHeight: 'none',
                        }
                      : undefined
                  }
                />
              </div>
            </div>,
            (rootRef.current?.closest('.app-shell') as HTMLElement | null) ??
              document.body,
          )
        : null;

    const readingTypographyStyle = useMemo<CSSProperties | undefined>(
      () =>
        readingPrefs
          ? ({
              '--kb-read-font-size': `${bookFontSize}px`,
              '--kb-read-line-height': String(bookLineHeight),
              '--kb-page-inner-h': `${bookMetrics.viewportHeight}px`,
              ...(bookFontFamilyValue
                ? { '--kb-read-font-family': bookFontFamilyValue }
                : {}),
            } as CSSProperties)
          : undefined,
      [
        readingPrefs,
        bookFontSize,
        bookFontFamilyValue,
        bookLineHeight,
        bookMetrics.viewportHeight,
      ],
    );

    // Sidebar state, popovers and the page header can update independently
    // of the article. Keep hydrated code and diagram DOM owned by this element.
    const bookArticle = useMemo(
      () =>
        isPaginated ? (
          <article
            ref={rootRef}
            className="markdown-rendered-preview is-paginated"
            aria-label="Markdown 书籍翻页视图"
            style={{
              ...readingTypographyStyle,
              width: bookMetrics.viewportWidth,
              height: bookMetrics.viewportHeight,
              columnWidth: bookMetrics.columnWidth,
              columnGap: bookMetrics.columnGap,
              transform:
                'translate3d(' +
                -currentPage * bookMetrics.pageStride +
                'px, 0, 0)',
            }}
            dangerouslySetInnerHTML={markup}
          />
        ) : null,
      [isPaginated, readingTypographyStyle, bookMetrics, currentPage, markup],
    );

    return (
      <div
        ref={frameRef}
        data-book-paper={readingPrefs ? bookPaper : 'theme'}
        data-book-active={bookActive || undefined}
        className={`markdown-preview-frame${hideMinimap || isPaginated ? ' is-minimap-hidden' : ''}${isPaginated ? ' is-book-paginated' : ''}`}
        onMouseLeave={() => {
          if (!activeFootnote?.pinned) {
            scheduleHoverClose();
          }
        }}
      >
        {isPaginated ? (
          <div className="kb-book-shell" onWheel={handleBookWheel}>
            <header
              className="kb-book-header"
              aria-label="书页页眉"
              title={onToggleFullscreen ? '双击切换全屏阅读' : undefined}
              onDoubleClick={() => onToggleFullscreen?.()}
            >
              <span className="kb-book-header-doc" title={documentTitle}>
                {documentTitle || '文档阅读'}
              </span>
              <span className="kb-book-header-meta">
                {runningChapter && (
                  <span
                    className="kb-book-header-chapter"
                    title={runningChapter}
                  >
                    {runningChapter}
                  </span>
                )}
                <span className="kb-book-header-page">
                  {currentPage + 1} / {totalPages}
                </span>
              </span>
            </header>

            <div ref={stageRef} className="kb-book-stage">
              <button
                type="button"
                className="kb-book-edge-btn is-prev"
                disabled={currentPage <= 0}
                aria-label="上一页"
                title="上一页 (← / PageUp / 上滚)"
                onClick={() => goToBookPage(currentPage - 1, true)}
              >
                ‹
              </button>

              <div
                className={`kb-book-sheet${bookMetrics.effectiveLayout === 'spread' ? ' is-spread' : ''}`}
                style={{
                  width: bookMetrics.viewportWidth + 40,
                  height: bookMetrics.viewportHeight + 24,
                }}
              >
                {bookMetrics.effectiveLayout === 'spread' && (
                  <div className="kb-book-spine" aria-hidden="true" />
                )}
                <div
                  className="kb-book-viewport"
                  style={{
                    ...readingTypographyStyle,
                    width: bookMetrics.viewportWidth,
                    height: bookMetrics.viewportHeight,
                  }}
                  onMouseDown={captureReadingTarget}
                  onMouseOver={handleMouseOver}
                  onFocus={handleFootnoteFocus}
                  onBlur={scheduleHoverClose}
                  onClick={handleClick}
                >
                  {bookArticle}
                </div>
              </div>

              <button
                type="button"
                className="kb-book-edge-btn is-next"
                disabled={currentPage >= totalPages - 1}
                aria-label="下一页"
                title="下一页 (→ / PageDown / 空格 / 下滚)"
                onClick={() => goToBookPage(currentPage + 1, true)}
              >
                ›
              </button>
            </div>
          </div>
        ) : (
          <article
            ref={rootRef}
            className="markdown-rendered-preview"
            aria-label="Markdown 渲染视图"
            style={readingTypographyStyle}
            onMouseOver={handleMouseOver}
            onFocus={handleFootnoteFocus}
            onBlur={scheduleHoverClose}
            onClick={handleClick}
          >
            <div
              className="markdown-rendered-prose"
              dangerouslySetInnerHTML={markup}
            />
            {footerSlot}
          </article>
        )}

        {selectionSource !== undefined && onEditSelection && (
          <MarkdownSelectionTools
            rootRef={rootRef}
            source={selectionSource}
            markup={markup}
            paginated={isPaginated}
            documentPath={mediaDocumentPath}
            documents={documents}
            onChange={onEditSelection}
            onAddFootnote={onAddSelectionFootnote}
            onCreateNoteFromSelection={onCreateNoteFromSelection}
          />
        )}

        <WikilinkHoverPreview
          rootRef={rootRef}
          documents={documents}
          sourcePath={mediaDocumentPath}
          onOpenWikilink={onOpenWikilink}
        />

        {inlineGraphs.map(({ host, config }, index) =>
          createPortal(
            config ? (
              <KnowledgeRelationshipGraph
                inline={config}
                inlineInstance={`${inlinePreviewId}:${index}`}
                active={readingVisible}
                focusedPath={mediaDocumentPath}
                onOpen={({ path, location }) =>
                  onOpenWikilink?.(path, {
                    sourcePath: mediaDocumentPath,
                    location,
                    allowCreate: false,
                  })
                }
              />
            ) : (
              <p role="status">关系图谱的 YAML 配置有误。</p>
            ),
            host,
            index,
          ),
        )}

        {inlineHtmlEmbeds.map(({ host, card }, index) =>
          createPortal(
            <DocumentHtmlEmbedCard
              card={card}
              documentRelativePath={mediaDocumentPath}
            />,
            host,
            `doc-html-embed-${card.assetId}-${index}`,
          ),
        )}

        {inlineVideos.map(({ host, video, source, title, videoLine }, index) =>
          createPortal(
            <DocumentVideoEmbedCard
              video={video}
              source={source}
              title={title}
              videoLine={videoLine}
              documentPath={mediaDocumentPath}
              active={readingVisible}
              onOpenInPlayer={onOpenDocumentVideo}
            />,
            host,
            `doc-video-embed-${index}-${source}`,
          ),
        )}

        {activeFootnote && (
          <aside
            ref={footnoteCardRef}
            className={`seamind-fn-hover-card${activeFootnote.pinned ? ' is-pinned' : ''}`}
            style={{
              left: activeFootnote.left,
              width: activeFootnote.width,
              ...(activeFootnote.top !== undefined
                ? { top: activeFootnote.top }
                : { bottom: activeFootnote.bottom }),
              maxHeight: activeFootnote.maxHeight,
            }}
            role="dialog"
            tabIndex={-1}
            aria-label={`脚注 ${activeFootnote.index || '?'}`}
            onMouseEnter={cancelHoverClose}
            onMouseLeave={() => {
              if (!activeFootnote.pinned) {
                scheduleHoverClose();
              }
            }}
            onMouseDown={() => {
              cancelHoverClose();
              setActiveFootnote((prev) =>
                prev && !prev.pinned ? { ...prev, pinned: true } : prev,
              );
            }}
          >
            <div className="seamind-fn-hover-head">
              <span className="seamind-fn-hover-title">
                脚注 [{activeFootnote.index || '?'}]
              </span>
              <div className="seamind-fn-hover-actions">
                {activeFootnote.id && onEditFootnote && (
                  <button
                    type="button"
                    className="seamind-fn-hover-action"
                    onClick={() => {
                      const targetId = activeFootnote.id;
                      closeActiveFootnote();
                      onEditFootnote(targetId);
                    }}
                    title="在独立编辑框中修改此脚注内容"
                  >
                    编辑
                  </button>
                )}
                {activeFootnote.id && (
                  <button
                    type="button"
                    className="seamind-fn-hover-action"
                    onClick={jumpToActiveFootnoteDef}
                    title="跳转到文末脚注定义"
                  >
                    跳至文末
                  </button>
                )}
                <button
                  type="button"
                  className="seamind-fn-hover-close"
                  onClick={dismissFootnoteAndRestoreFocus}
                  aria-label="关闭脚注"
                  title="关闭"
                >
                  ×
                </button>
              </div>
            </div>
            <div className="seamind-fn-hover-scroll" onClick={handleClick}>
              {activeFootnote.bodyHtml ? (
                <div
                  className="seamind-fn-hover-body seamind-fn-body"
                  dangerouslySetInnerHTML={{ __html: activeFootnote.bodyHtml }}
                />
              ) : (
                <p className="seamind-fn-hover-body seamind-fn-hover-body-text">
                  {activeFootnote.fallbackText}
                </p>
              )}
            </div>
          </aside>
        )}
        {!hideMinimap && !isPaginated && (
          <div ref={minimapHostRef} className="markdown-preview-minimap-host" />
        )}
        {lightboxNode}
      </div>
    );
  },
);

export default memo(MarkdownPreview);
