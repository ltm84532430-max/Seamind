import { useWorkspacePhase } from '../performance/lifecycle/use-workspace-runtime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import {
  fallbackClothPalette,
  sampleCoverClothPalette,
  type BookclothPalette,
} from './folio-3d/spine-palette';
import type { FolioLightingPreset } from './folio-3d/folio-page-shader';
import {
  FolioEpubBookShell,
  type FolioDeskHandle,
} from './folio-3d/FolioEpubBookShell';
import { DeskPageTurns } from './folio-3d/desk-page-turn';
import {
  classifyReaderTapZone,
  classifyReaderWheelTurn,
  PAGE_TURN_STYLES,
  readSavedPageTurnStyle,
  savePageTurnStyle,
  type PageTurnStyle,
} from './folio-3d/turn-gesture';
import { visibleBookmarkCfi } from './visible-bookmark';
import './folio-3d/epub-folio-desk.css';
import {
  applyEpubResponsiveLayout,
  computeEpubStageLayout,
  type EpubLayoutTier,
} from './reader-layout';
import ReaderHeader from './ReaderHeader';
import { EpubTocPanel } from './EpubTocPanel';
import { ReaderPixelProgressBar } from '../components/ReaderPixelProgressBar';
import { notifyResourceProgress } from '../tasks/task-api';
import ResourceTaskLinks from '../tasks/ResourceTaskLinks';
import type {
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { epubApi } from './epub-api';
import { systemApi } from '../system/system-api';
import { addWideTableControl } from '../workbench/wide-table';
import {
  epubBookIdentity,
  loadEpubBookMetadata,
  loadEpubReadingActivity,
  loadEpubAnnotations,
  loadEpubBookmarks,
  recordEpubChapterProgress,
  recordEpubReadingDuration,
  recordEpubReadingProgress,
  saveEpubReadingWordEstimate,
  saveEpubAnnotations,
  saveEpubBookmarks,
  saveEpubBookMetadata,
} from './ebook-storage';
import type {
  EpubAnnotation,
  EpubAnnotationStyle,
  EpubBookmark,
} from './ebook-storage';
import type {
  EpubExam,
  EpubExamDifficulty,
  EpubExamQuestion,
} from '../exams/epub-exams';
import { extractEpubSectionPlainText } from '../exams/epub-exams';
import type { Theme } from '../app/app-storage';
import { THEME_PALETTE_CHANGED_EVENT } from '../ui/theme-engine';
import {
  ANNOTATION_COLORS,
  ANNOTATION_STYLES,
  annotationDisplayColor,
  applyReaderSettings,
  createCoverThumbnail,
  DEFAULT_ANNOTATION_COLOR,
  DEFAULT_READER_SETTINGS,
  MAX_READER_FONT_SIZE,
  MIN_READER_FONT_SIZE,
  defaultPaletteForTheme,
  displayLabel,
  estimateBookWordCount,
  flattenTocItems,
  getFolioDeskPaperOverride,
  loadReaderSettings,
  normalizeNavHref,
  normalizeTocHref,
  normalizeTocLabel,
  resolveTocHierarchy,
  safeEpubDestination,
  savedLocationKey,
  savedSettingsKey,
  tocPathForId,
  type FoliateTocItem,
  type ReaderPalette,
  type ReaderSettings,
} from './reader-state';
import {
  defaultExamMix,
  examMixTotal,
  makeExamBatches,
} from '../exams/epub-exam-generation';
import { generateExam } from '../exams/exam-generator';
import { keyForReader } from '../exams/exam-library';
import type { ExamBatch, ExamMix } from '../exams/epub-exam-generation';
import {
  loadExamSourceSegments,
  resolveExamSourcePlan,
} from '../exams/epub-exam-source';
import type { ExamSourceSegment } from '../exams/epub-exam-source';
import {
  getChapterTranslation,
  saveChapterTranslation,
  deleteChapterTranslation,
} from './epub-translation-store';
import type { EpubChapterTranslationRecord } from './epub-translation-store';
import {
  extractTranslatableElements,
  injectTranslationsIntoDoc,
  toggleBilingualDisplay,
  removeTranslationsFromDoc,
} from './epub-translation-dom';
import { translateChapterAll } from './epub-translator';
import '../exams/epub-exam-v2.css';
// @ts-expect-error Foliate ships as an untyped JavaScript submodule.
import { Overlayer } from '../../../../packages/foliate-js/overlayer.js';

export interface EpubReaderSelection {
  source: File | string;
  progressKey: string;
  bookId: string;
  relativePath: string;
  title: string;
}

export interface EpubChapterNavigationRequest {
  id: number;
  progressKey: string;
  href?: string;
  cfi?: string;
  annotationId?: string;
  label: string;
}

export interface EpubChapterChangeInfo {
  chapterIndex: number;
  chapterHref: string;
  chapterLabel: string;
  chapterHierarchy: string[];
  cfi: string;
  fraction: number;
  toc: FoliateTocItem[];
  tocSectionByHref?: Record<string, number>;
}

export interface EpubReaderAgentBridge {
  readCurrentChapter(): Promise<{
    bookKey: string;
    bookTitle: string;
    sectionIndex: number;
    sectionHref: string;
    sectionLabel: string;
    text: string;
    selection: { cfi: string; text: string } | null;
  }>;
  proposeFootnote(input: {
    selectionCfi: string;
    text: string;
  }): Promise<{ annotationId: string }>;
}

type FoliateMetadata = {
  title?: string | Record<string, string>;
  creator?:
    string | Record<string, string> | Array<string | Record<string, string>>;
};

type FoliateLocation = {
  cfi?: string;
  fraction?: number;
  location?: { current?: number; total?: number };
  section?: { current?: number; total?: number };
  tocItem?: {
    href?: string;
    label?: string | Record<string, string>;
    id?: number;
  };
  pageItem?: {
    href?: string;
    label?: string | Record<string, string>;
  };
};

type FoliateRendererElement = HTMLElement & {
  setStyles?: (styles: string) => void;
  getContents?: () => Array<{ doc?: Document; index?: number }>;
};

type FoliateViewElement = HTMLElement & {
  open(book: File | string): Promise<void>;
  init(options: { lastLocation?: string }): Promise<void>;
  goTo(destination: string): Promise<unknown>;
  next(): Promise<void>;
  prev(): Promise<void>;
  getCFI?: (index: number, range?: Range) => string;
  addAnnotation?: (annotation: {
    value: string;
    color: string;
    style?: EpubAnnotationStyle;
    note?: string;
    targetDoc?: Document;
  }) => Promise<void>;
  deleteAnnotation?: (annotation: { value: string }) => Promise<void>;
  showAnnotation?: (annotation: { value: string }) => Promise<void>;
  close(): void;
  renderer?: FoliateRendererElement;
  isFixedLayout?: boolean;
  search?: (options: { query: string }) => AsyncIterable<unknown>;
  clearSearch?: () => void;
  book?: {
    metadata?: FoliateMetadata;
    toc?: FoliateTocItem[];
    pageList?: FoliateTocItem[];
    sections?: Array<{
      loadText?: () => Promise<string | null | undefined>;
    }>;
    resolveHref?: (href: string) => { index: number } | null;
    getCover?: () => Promise<Blob | null>;
  };
};

type FoliateSearchResult = {
  progress?: number;
  label?: string;
  cfi?: string;
  excerpt?: string;
  subitems?: Array<{ cfi: string; excerpt?: string }>;
};

type ReaderSearchResult = {
  cfi: string;
  label: string;
  excerpt: string;
};

type ReaderSelection = {
  cfi: string;
  sectionIndex: number;
  text: string;
  context: string;
  label: string;
  fraction: number;
  left: number;
  top: number;
  anchorLeft: number;
  anchorTop: number;
};

export type EpubAiResponseFormat =
  'structured' | 'concise' | 'example' | 'pitfalls' | 'qa';

const AI_RESPONSE_FORMATS: Array<{
  value: EpubAiResponseFormat;
  label: string;
  hint: string;
}> = [
  {
    value: 'structured',
    label: '要点精析',
    hint: '核心结论 + 关键要点分点拆解',
  },
  {
    value: 'concise',
    label: '极简总结',
    hint: '1~2 句话浓缩核心含义',
  },
  {
    value: 'example',
    label: '通俗举例',
    hint: '结合代码示例或直观类比讲解',
  },
  {
    value: 'pitfalls',
    label: '考点易错',
    hint: '提炼核心考点、边界条件与易错陷阱',
  },
  {
    value: 'qa',
    label: '深度答疑',
    hint: '针对难点或自定义问题循序渐进详尽推导',
  },
];

function renderAiFootnoteContent(text: string): ReactNode {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    return <p className="epub-reader-ai-paragraph">{text}</p>;
  }
  return (
    <div className="epub-reader-ai-structured">
      {lines.map((line, index) => {
        const tagMatch = line.match(/^(【[^】]+】)\s*(.*)$/);
        if (tagMatch) {
          const [, tag, rest] = tagMatch;
          return (
            <div key={index} className="epub-reader-ai-section-line">
              <strong className="epub-reader-ai-tag">{tag}</strong>
              {rest ? <span>{rest}</span> : null}
            </div>
          );
        }
        const bulletMatch = line.match(/^(?:[-•*]|\d+[.)、])\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={index} className="epub-reader-ai-bullet">
              <span className="epub-reader-ai-bullet-dot" aria-hidden="true">
                •
              </span>
              <span>{bulletMatch[1]}</span>
            </div>
          );
        }
        return (
          <p key={index} className="epub-reader-ai-paragraph">
            {line}
          </p>
        );
      })}
    </div>
  );
}

type AiAnalysisPreview = {
  cfi: string;
  text: string;
  left: number;
  top: number;
  source?: 'cli';
  format?: EpubAiResponseFormat;
  question?: string;
};

type AiFootnoteAnchor = {
  annotationId: string;
  cfi: string;
  sectionIndex: number;
  left: number;
  top: number;
  width: number;
};

export interface EpubReaderProviderSettings {
  baseUrl: string;
  model: string;
}

const MAX_EPUB_AI_CONTEXT_CHARS = 6_000;
const MAX_EPUB_AI_ANALYSIS_CHARS = 1_600;
const EPUB_CONTEXT_BLOCK_SELECTOR =
  'p, li, blockquote, pre, h1, h2, h3, h4, h5, h6';

function normalizedBlockText(element: Element) {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function extractSelectionContext(
  doc: Document,
  range: Range,
  selectionText: string,
  chapterLabel: string,
) {
  const contextLimit = Math.max(
    0,
    MAX_EPUB_AI_CONTEXT_CHARS - selectionText.length - chapterLabel.length,
  );
  if (!contextLimit || !doc.body) return '';

  const blocks = Array.from(
    doc.body.querySelectorAll(EPUB_CONTEXT_BLOCK_SELECTOR),
  ).filter((element) => {
    if (!element.matches('li, blockquote')) return true;
    return !element.querySelector('p, pre, h1, h2, h3, h4, h5, h6, blockquote');
  });
  const closestBlock = (node: Node) => {
    const element =
      node.nodeType === Node.ELEMENT_NODE
        ? (node as Element)
        : node.parentElement;
    return element?.closest(EPUB_CONTEXT_BLOCK_SELECTOR) ?? null;
  };
  const startBlock = closestBlock(range.startContainer);
  const endBlock = closestBlock(range.endContainer);
  const indexFor = (block: Element | null, node: Node) =>
    blocks.findIndex(
      (candidate) => candidate === block || candidate.contains(node),
    );
  const startIndex = indexFor(startBlock, range.startContainer);
  const endIndex = indexFor(endBlock, range.endContainer);

  let context = '';
  if (startIndex >= 0 && endIndex >= 0) {
    const first = Math.max(0, startIndex - 1);
    const last = Math.min(
      blocks.length - 1,
      Math.max(startIndex, endIndex) + 1,
    );
    let beforeSelection = '';
    let afterSelection = '';
    try {
      const beforeRange = doc.createRange();
      beforeRange.selectNodeContents(blocks[startIndex]);
      beforeRange.setEnd(range.startContainer, range.startOffset);
      beforeSelection = beforeRange.toString().replace(/\s+/g, ' ').trim();

      const afterRange = doc.createRange();
      afterRange.selectNodeContents(blocks[Math.max(startIndex, endIndex)]);
      afterRange.setStart(range.endContainer, range.endOffset);
      afterSelection = afterRange.toString().replace(/\s+/g, ' ').trim();
    } catch {
      beforeSelection = '';
      afterSelection = '';
    }
    const textBudget = Math.max(0, contextLimit - 3);
    const previousBudget = Math.floor(textBudget * 0.2);
    const beforeBudget = Math.floor(textBudget * 0.3);
    const afterBudget = Math.floor(textBudget * 0.3);
    const nextBudget = textBudget - previousBudget - beforeBudget - afterBudget;
    const previous =
      first < startIndex
        ? normalizedBlockText(blocks[first]).slice(-previousBudget)
        : '';
    const next =
      last > Math.max(startIndex, endIndex)
        ? normalizedBlockText(blocks[last]).slice(0, nextBudget)
        : '';
    context = [
      previous,
      beforeSelection.slice(-beforeBudget),
      afterSelection.slice(0, afterBudget),
      next,
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    const common = range.commonAncestorContainer;
    const scope =
      common.nodeType === Node.ELEMENT_NODE
        ? (common as Element)
        : common.parentElement;
    if (
      scope?.contains(range.startContainer) &&
      scope.contains(range.endContainer)
    ) {
      try {
        const beforeRange = doc.createRange();
        beforeRange.selectNodeContents(scope);
        beforeRange.setEnd(range.startContainer, range.startOffset);
        const afterRange = doc.createRange();
        afterRange.selectNodeContents(scope);
        afterRange.setStart(range.endContainer, range.endOffset);
        const before = beforeRange.toString().replace(/\s+/g, ' ').trim();
        const after = afterRange.toString().replace(/\s+/g, ' ').trim();
        context = [
          before.slice(-Math.floor(contextLimit / 2)),
          after.slice(0, Math.ceil(contextLimit / 2)),
        ]
          .filter(Boolean)
          .join('\n');
      } catch {
        context = '';
      }
    }
  }
  return context.slice(0, contextLimit);
}

export default function EpubReader({
  libraryRoot,
  selection,
  theme,
  provider,
  embedded = false,
  knowledgeOpen = false,
  knowledgeExists = false,
  knowledgeBusy = false,
  mindmapOpen,
  mindmapExists,
  mindmapBusy,
  chapterNavigationRequest,
  onCreateTask,
  onOpenTask,
  onToggleKnowledge,
  onToggleMindmap,
  onWakeAi,
  onAgentBridgeChange,
  onChapterChange,
  onAnnotationsChange,
  onWriteFootnoteToNote,
  onSendSelectionToCodeLab,
  onClose,
}: {
  libraryRoot?: string;
  selection: EpubReaderSelection;
  theme: Theme;
  provider: EpubReaderProviderSettings;
  embedded?: boolean;
  knowledgeOpen?: boolean;
  knowledgeExists?: boolean;
  knowledgeBusy?: boolean;
  mindmapOpen: boolean;
  mindmapExists: boolean;
  mindmapBusy: boolean;
  chapterNavigationRequest: EpubChapterNavigationRequest | null;
  onCreateTask: (chapter: { href: string; label: string }) => void;
  onOpenTask: (id: string) => void;
  onToggleKnowledge?: () => void;
  onToggleMindmap: () => void;
  onWakeAi: () => void;
  onAgentBridgeChange: (bridge: EpubReaderAgentBridge | null) => void;
  onChapterChange?: (info: EpubChapterChangeInfo) => void;
  onAnnotationsChange?: (annotations: EpubAnnotation[]) => void;
  onWriteFootnoteToNote?: (payload: {
    annotation: EpubAnnotation;
    chapterLabel: string;
    chapterHref: string;
    chapterHierarchy: string[];
  }) => void;
  onSendSelectionToCodeLab?: (
    language: 'python' | 'c' | 'cpp',
    source: string,
    origin: { kind: 'epub'; title: string; locator: string; reference: string },
  ) => void;
  onClose: () => void;
}) {
  const readerShellRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateViewElement | null>(null);
  const layoutTierRef = useRef<EpubLayoutTier | null>(null);
  const overlayTocModeRef = useRef<boolean | null>(null);
  const [title, setTitle] = useState(selection.title);
  const [author, setAuthor] = useState('');
  const [coverDataUrl, setCoverDataUrl] = useState(
    () => loadEpubBookMetadata(selection.progressKey)?.coverDataUrl ?? '',
  );
  const [toc, setToc] = useState<FoliateTocItem[]>([]);
  const [pageList, setPageList] = useState<FoliateTocItem[]>([]);
  const [expandedTocNodes, setExpandedTocNodes] = useState<Set<string>>(
    () => new Set(),
  );
  const [activeTocId, setActiveTocId] = useState<number | null>(null);
  const [activeTocHref, setActiveTocHref] = useState('');
  const [dockedOpen, setDockedOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarSection, setSidebarSection] = useState<
    'toc' | 'annotations' | 'bookmarks'
  >('toc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [navigationNotice, setNavigationNotice] = useState<{
    message: string;
    kind: 'success' | 'warning' | 'error';
  } | null>(null);
  const [fraction, setFraction] = useState(0);
  const [readingLocation, setReadingLocation] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [sectionHref, setSectionHref] = useState('');
  const [footerVisible, setFooterVisible] = useState(true);
  const [folioDesk, setFolioDesk] = useState<boolean>(() => {
    try {
      return localStorage.getItem('seamind:epub:folio-desk') === '1';
    } catch {
      return false;
    }
  });
  const [folioLighting, setFolioLighting] = useState<FolioLightingPreset>(
    () => {
      try {
        const saved = localStorage.getItem('seamind:folio3d:lighting');
        if (saved === 'lamp' || saved === 'daylight' || saved === 'night') {
          return saved;
        }
      } catch {
        // Ignore storage errors
      }
      return 'lamp';
    },
  );
  const [folioSpreadLayout, setFolioSpreadLayout] = useState(true);
  const [folioDarkPaper, setFolioDarkPaper] = useState<boolean>(() => {
    try {
      return localStorage.getItem('seamind:epub:folio-dark-paper') === '1';
    } catch {
      return false;
    }
  });
  const toggleFolioDarkPaper = useCallback(() => {
    setFolioDarkPaper((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('seamind:epub:folio-dark-paper', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const deskRef = useRef<FolioDeskHandle>(null);
  const [deskTurns] = useState(() => new DeskPageTurns());
  const [turnStyle, setTurnStyle] = useState<PageTurnStyle>(
    readSavedPageTurnStyle,
  );
  const selectTurnStyle = useCallback(
    (next: PageTurnStyle) => {
      setTurnStyle(next);
      deskTurns.style = next;
      savePageTurnStyle(next);
    },
    [deskTurns],
  );
  useEffect(() => {
    deskTurns.style = turnStyle;
  }, [deskTurns, turnStyle]);
  const [folioCloth, setFolioCloth] = useState<BookclothPalette>(() =>
    fallbackClothPalette(selection.progressKey),
  );
  const toggleFolioDesk = useCallback(() => {
    setFolioDesk((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('seamind:epub:folio-desk', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const selectFolioLighting = useCallback((next: FolioLightingPreset) => {
    setFolioLighting(next);
    try {
      localStorage.setItem('seamind:folio3d:lighting', next);
    } catch {
      // Ignore storage errors
    }
  }, []);
  const [currentCfi, setCurrentCfi] = useState('');
  const [locationText, setLocationText] = useState('正在载入…');
  const [chapterTitle, setChapterTitle] = useState('');
  const [bookmarks, setBookmarks] = useState<EpubBookmark[]>(() =>
    loadEpubBookmarks(selection.progressKey),
  );
  const [annotations, setAnnotations] = useState<EpubAnnotation[]>(() =>
    loadEpubAnnotations(selection.progressKey),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ReaderSearchResult[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchProgress, setSearchProgress] = useState(0);
  const [searchError, setSearchError] = useState('');
  const [editingBookmarkCfi, setEditingBookmarkCfi] = useState('');
  const [editingBookmarkLabel, setEditingBookmarkLabel] = useState('');
  const [selectionDraft, setSelectionDraft] = useState<ReaderSelection | null>(
    null,
  );
  const [selectionToolsExpanded, setSelectionToolsExpanded] = useState(false);
  const [selectionCopyStatus, setSelectionCopyStatus] = useState('');
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  const readerSettingsDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const [selectionToolbarPosition, setSelectionToolbarPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [aiAnalysisBusy, setAiAnalysisBusy] = useState(false);
  const [aiAnalysisError, setAiAnalysisError] = useState('');
  const [aiResponseFormat, setAiResponseFormat] =
    useState<EpubAiResponseFormat>('structured');
  const [aiCustomQuestion, setAiCustomQuestion] = useState('');
  const [savedFootnoteQuestion, setSavedFootnoteQuestion] = useState('');
  const [savedFootnoteBusy, setSavedFootnoteBusy] = useState(false);
  const [savedFootnoteError, setSavedFootnoteError] = useState('');
  const [examDialogOpen, setExamDialogOpen] = useState(false);
  const [examQuestionCount, setExamQuestionCount] = useState('10');
  const [examScope, setExamScope] = useState<'section' | 'chapter'>('section');
  const [examMix, setExamMix] = useState<ExamMix>(() =>
    defaultExamMix(10, /\bC\b|C语言|C Primer/iu.test(selection.title)),
  );
  const [examDraft, setExamDraft] = useState<{
    scope: 'section' | 'chapter';
    label: string;
    href: string;
    mix: ExamMix;
    segments: ExamSourceSegment[];
    batches: ExamBatch[];
    questions: EpubExamQuestion[];
    nextIndex: number;
  } | null>(null);
  const [examProgress, setExamProgress] = useState('');
  const [examDifficulty, setExamDifficulty] =
    useState<EpubExamDifficulty>('medium');
  const [examGenerating, setExamGenerating] = useState(false);
  const [examError, setExamError] = useState('');
  const [unsavedExam, setUnsavedExam] = useState<EpubExam | null>(null);
  const [aiAnalysisPreview, setAiAnalysisPreview] =
    useState<AiAnalysisPreview | null>(null);
  const [activeAiFootnote, setActiveAiFootnote] =
    useState<AiFootnoteAnchor | null>(null);
  const [selectedAnnotationStyle, setSelectedAnnotationStyle] =
    useState<EpubAnnotationStyle>('highlight');
  const [selectedAnnotationColor, setSelectedAnnotationColor] =
    useState<string>(DEFAULT_ANNOTATION_COLOR);
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [editingAnnotationId, setEditingAnnotationId] = useState('');
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const [popoverEditingNote, setPopoverEditingNote] = useState(false);
  const [popoverNoteDraft, setPopoverNoteDraft] = useState('');
  const [sidebarAnnotationFilter, setSidebarAnnotationFilter] = useState<
    'all' | 'footnotes'
  >('all');
  const [activeAnnotationId, setActiveAnnotationId] = useState('');
  const [readerSettings, setReaderSettings] = useState(() =>
    loadReaderSettings(selection.progressKey, theme),
  );
  const readerSettingsRef = useRef(readerSettings);
  const settingsOwnerKeyRef = useRef(selection.progressKey);
  const bookmarksRef = useRef(bookmarks);
  const annotationsRef = useRef(annotations);
  const selectionDraftRef = useRef(selectionDraft);
  const pendingCliFootnoteRef = useRef<{
    cfi: string;
    resolve: (value: { annotationId: string }) => void;
    reject: (reason: Error) => void;
  } | null>(null);
  const agentSelectionPinnedRef = useRef(false);
  const selectionDocumentRef = useRef<Document | null>(null);
  const annotationClickAtRef = useRef(0);
  const footerToggleTimerRef = useRef<number | undefined>(undefined);
  const stagePointerDownRef = useRef<{
    x: number;
    y: number;
    hadSelection: boolean;
  } | null>(null);
  const currentLocationRef = useRef({
    cfi: currentCfi,
    fraction,
    chapterTitle,
    locationText,
    sectionIndex,
    sectionHref,
  });
  const metadataRef = useRef({ title: selection.title, author: '' });
  const tocRef = useRef<FoliateTocItem[]>(toc);
  const activityBaselineRef = useRef(
    loadEpubBookMetadata(selection.progressKey)?.progress ?? 0,
  );
  const searchRequestRef = useRef(0);
  const aiAnalysisRequestRef = useRef(0);
  const handledChapterNavigationIdRef = useRef(0);
  const chapterNavigationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [isFixedLayout, setIsFixedLayout] = useState(false);
  const bridgeChangeRef = useRef(onAgentBridgeChange);
  bridgeChangeRef.current = onAgentBridgeChange;
  const onAnnotationsChangeRef = useRef(onAnnotationsChange);
  onAnnotationsChangeRef.current = onAnnotationsChange;
  const onWriteFootnoteToNoteRef = useRef(onWriteFootnoteToNote);
  onWriteFootnoteToNoteRef.current = onWriteFootnoteToNote;
  const tocSectionByHrefRef = useRef<Record<string, number>>({});

  const [bilingualActive, setBilingualActive] = useState<boolean>(() => {
    try {
      return localStorage.getItem('seamind:epub:bilingual-enabled') === 'true';
    } catch {
      return false;
    }
  });
  const bilingualActiveRef = useRef(bilingualActive);
  bilingualActiveRef.current = bilingualActive;

  const [hasTranslation, setHasTranslation] = useState(false);
  const [translating, setTranslating] = useState(false);
  const translatingRef = useRef(false);
  const [transProgress, setTransProgress] = useState({ done: 0, total: 0 });
  const currentChapterTransRef = useRef<EpubChapterTranslationRecord | null>(
    null,
  );
  const currentSectionIndexRef = useRef(0);
  const loadedDocsMapRef = useRef<Map<number, Document>>(new Map());
  const bilingualMenuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      if (
        bilingualMenuRef.current?.hasAttribute('open') &&
        !bilingualMenuRef.current.contains(e.target as Node)
      ) {
        bilingualMenuRef.current.removeAttribute('open');
      }
    };
    document.addEventListener('click', handleDocumentClick);
    return () => document.removeEventListener('click', handleDocumentClick);
  }, []);

  useEffect(() => {
    loadedDocsMapRef.current.clear();
    setHasTranslation(false);
    currentChapterTransRef.current = null;
  }, [selection.progressKey]);

  bookmarksRef.current = bookmarks;
  annotationsRef.current = annotations;
  selectionDraftRef.current = selectionDraft;
  currentLocationRef.current = {
    cfi: currentCfi,
    fraction,
    chapterTitle,
    locationText,
    sectionIndex,
    sectionHref,
  };

  useEffect(() => {
    if (activeTocId === null) return;
    const path = tocPathForId(toc, activeTocId);
    if (!path?.length) return;
    setExpandedTocNodes((previous) => {
      if (path.every((key) => previous.has(key))) return previous;
      return new Set([...previous, ...path]);
    });
  }, [activeTocId, toc]);

  useEffect(() => {
    if (activeTocId === null) return;
    const path = tocPathForId(toc, activeTocId);
    if (!path?.length) return;
    const key = path[path.length - 1];
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-toc-key="${key}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTocId, expandedTocNodes, toc]);

  const pageLabelsByHref = new Map<string, string>();
  for (const item of flattenTocItems(pageList)) {
    const href = item.href ? normalizeNavHref(item.href) : '';
    const label = displayLabel(item.label);
    if (href && label && !pageLabelsByHref.has(href))
      pageLabelsByHref.set(href, label);
  }

  useEffect(() => {
    const bridge: EpubReaderAgentBridge = {
      async readCurrentChapter() {
        const location = currentLocationRef.current;
        const section =
          viewRef.current?.book?.sections?.[location.sectionIndex];
        if (!section?.loadText) throw new Error('当前章节尚未载入。');
        const source = await section.loadText();
        if (!source) throw new Error('当前章节没有可读取的正文。');
        if (currentLocationRef.current.sectionIndex !== location.sectionIndex) {
          throw new Error('阅读位置已切换，请重新读取当前章节。');
        }
        const selected = selectionDraftRef.current;
        return {
          bookKey: selection.progressKey,
          bookTitle: metadataRef.current.title,
          sectionIndex: location.sectionIndex,
          sectionHref: location.sectionHref,
          sectionLabel:
            location.chapterTitle || `第 ${location.sectionIndex + 1} 节`,
          text: extractEpubSectionPlainText(source),
          selection:
            selected?.sectionIndex === location.sectionIndex
              ? { cfi: selected.cfi, text: selected.text }
              : null,
        };
      },
      proposeFootnote({ selectionCfi, text }) {
        const selected = selectionDraftRef.current;
        if (
          !selected ||
          selected.cfi !== selectionCfi ||
          selected.sectionIndex !== currentLocationRef.current.sectionIndex
        ) {
          return Promise.reject(
            new Error('选区已改变；请重新选中文字并读取当前章节。'),
          );
        }
        if (pendingCliFootnoteRef.current) {
          return Promise.reject(new Error('已有一条脚注等待确认。'));
        }
        return new Promise<{ annotationId: string }>((resolve, reject) => {
          pendingCliFootnoteRef.current = {
            cfi: selectionCfi,
            resolve,
            reject,
          };
          setAiAnalysisPreview({
            cfi: selectionCfi,
            text,
            left: selected.anchorLeft,
            top: selected.anchorTop,
            source: 'cli',
          });
        });
      },
    };
    bridgeChangeRef.current(bridge);
    return () => {
      bridgeChangeRef.current(null);
      pendingCliFootnoteRef.current?.reject(
        new Error('阅读器已关闭，脚注未保存。'),
      );
      pendingCliFootnoteRef.current = null;
    };
  }, [selection.progressKey]);

  const readerPositionForRange = (range: Range) => {
    const main = stageRef.current?.parentElement;
    const rect = range.getBoundingClientRect();
    if (!main || (!rect.width && !rect.height)) return null;
    const mainRect = main.getBoundingClientRect();
    const doc = range.startContainer.ownerDocument;
    const frame = doc?.defaultView?.frameElement as HTMLElement | null;
    const frameRect = frame?.getBoundingClientRect();
    const innerWidth = doc?.defaultView?.innerWidth ?? frameRect?.width ?? 1;
    const innerHeight = doc?.defaultView?.innerHeight ?? frameRect?.height ?? 1;
    const scaleX = frameRect ? frameRect.width / innerWidth : 1;
    const scaleY = frameRect ? frameRect.height / innerHeight : 1;
    const left = frameRect
      ? frameRect.left + (rect.left + rect.width / 2) * scaleX
      : rect.left + rect.width / 2;
    const top = frameRect ? frameRect.top + rect.top * scaleY : rect.top;
    return {
      left: Math.max(8, Math.min(mainRect.width - 8, left - mainRect.left)),
      top: Math.max(8, Math.min(mainRect.height - 8, top - mainRect.top)),
    };
  };

  const notePositionForPoint = (left: number, top: number) => {
    const main = stageRef.current?.parentElement;
    if (!main) return { left, top, width: 380 };
    const width = main.clientWidth;
    const height = main.clientHeight;
    const cardWidth = Math.min(
      380,
      Math.max(280, Math.floor((width - 40) / 2)),
    );
    const gap = 14;
    let x = left + gap;
    if (x + cardWidth > width - 8) x = left - cardWidth - gap;
    x = Math.max(8, Math.min(width - cardWidth - 8, x));
    const estimatedCardHeight = Math.min(380, Math.max(0, height * 0.54));
    let y = top + 10;
    if (y + estimatedCardHeight > height - 8) {
      y = top - estimatedCardHeight - 10;
    }
    y = Math.max(8, Math.min(height - estimatedCardHeight - 8, y));
    return { left: x, top: y, width: cardWidth };
  };

  useEffect(() => {
    const nextThemePalette = defaultPaletteForTheme(theme);
    setReaderSettings((prev) => {
      if (prev.paletteCustom || prev.palette === nextThemePalette) return prev;
      const next = { ...prev, palette: nextThemePalette };
      readerSettingsRef.current = next;
      return next;
    });
  }, [theme]);

  const folioDeskActive = folioDesk && readerSettings.flow === 'paginated';
  const viewActive = useWorkspacePhase('reader') === 'active';
  useEffect(() => {
    const view = viewRef.current;
    if (
      folioDeskActive &&
      viewActive &&
      view &&
      !loading &&
      !error &&
      !isFixedLayout
    ) {
      return deskTurns.attach(view, folioSpreadLayout);
    }
  }, [
    deskTurns,
    folioDeskActive,
    folioSpreadLayout,
    turnStyle,
    viewActive,
    loading,
    error,
    isFixedLayout,
    selection.progressKey,
  ]);
  const sidebarOpen = folioDeskActive ? drawerOpen : dockedOpen;
  // The long-lived Foliate document listeners must follow the active mode.
  const setSidebarOpen = useCallback((open: boolean) => {
    if (deskRef.current) setDrawerOpen(open);
    else setDockedOpen(open);
  }, []);
  useEffect(() => {
    setDrawerOpen(false);
    return () => deskTurns.reset();
  }, [deskTurns, folioDeskActive, selection.progressKey]);
  const folioPaperOverride = useMemo(
    () =>
      folioDeskActive
        ? getFolioDeskPaperOverride(folioLighting, folioDarkPaper)
        : null,
    [folioDeskActive, folioLighting, folioDarkPaper],
  );
  const folioPaperOverrideRef = useRef(folioPaperOverride);
  folioPaperOverrideRef.current = folioPaperOverride;

  useEffect(() => {
    if (settingsOwnerKeyRef.current === selection.progressKey) {
      try {
        localStorage.setItem(
          savedSettingsKey(selection.progressKey),
          JSON.stringify(readerSettings),
        );
      } catch {
        // The reader remains usable when browser storage is unavailable.
      }
    }
  }, [readerSettings, selection.progressKey]);

  useEffect(() => {
    applyReaderSettings(
      viewRef.current,
      readerSettings,
      theme,
      folioPaperOverride,
    );
    const onPaletteChange = () => {
      applyReaderSettings(
        viewRef.current,
        readerSettings,
        theme,
        folioPaperOverrideRef.current,
      );
    };
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, onPaletteChange);
    return () =>
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, onPaletteChange);
  }, [readerSettings, selection.progressKey, theme, folioPaperOverride]);

  useEffect(() => {
    saveEpubBookmarks(selection.progressKey, bookmarks);
  }, [bookmarks, selection.progressKey]);

  useEffect(() => {
    saveEpubAnnotations(selection.progressKey, annotations);
    onAnnotationsChangeRef.current?.(annotations);
  }, [annotations, selection.progressKey]);

  // Active reading duration heartbeat (15s flush, 90s idle cutoff, pauses when hidden)
  useEffect(() => {
    if (!viewActive) return;

    const activeKey = selection.progressKey;
    if (!activeKey) return undefined;

    const TICK_MS = 15_000;
    const IDLE_LIMIT_MS = 90_000;
    let lastInteractionAt = Date.now();
    let lastTickAt = Date.now();

    const markActive = () => {
      const now = Date.now();
      if (now - lastInteractionAt > IDLE_LIMIT_MS) {
        lastTickAt = now;
      }
      lastInteractionAt = now;
    };

    const flushDuration = () => {
      const now = Date.now();
      const elapsedSec = Math.round((now - lastTickAt) / 1000);
      lastTickAt = now;
      if (
        document.visibilityState !== 'visible' ||
        now - lastInteractionAt > IDLE_LIMIT_MS ||
        elapsedSec < 3
      ) {
        return;
      }
      recordEpubReadingDuration(activeKey, elapsedSec);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushDuration();
      } else {
        const now = Date.now();
        lastInteractionAt = now;
        lastTickAt = now;
      }
    };

    const timer = window.setInterval(flushDuration, TICK_MS);
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('wheel', markActive, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      flushDuration();
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('wheel', markActive);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [viewActive, selection.progressKey]);

  useEffect(() => {
    const shell = readerShellRef.current;
    const stage = stageRef.current;
    if (!shell || !stage || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    let settleTimer: number | undefined;
    let prevStageWidth = -1;
    let prevShellWidth = -1;

    const applyLayoutNow = () => {
      const shellW = shell.clientWidth;
      const stageW = viewRef.current?.clientWidth || stage.clientWidth;
      if (shellW <= 0 || stageW <= 0) return;
      if (
        Math.abs(stageW - prevStageWidth) < 2 &&
        Math.abs(shellW - prevShellWidth) < 2 &&
        layoutTierRef.current !== null
      ) {
        return;
      }
      prevStageWidth = stageW;
      prevShellWidth = shellW;

      const layout = computeEpubStageLayout(stageW, {
        shellWidthPx: shellW,
        isFixedLayout,
        previousTier: layoutTierRef.current,
      });
      layoutTierRef.current = layout.tier;
      setFolioSpreadLayout(layout.tier === 'spread');

      // Auto-collapse docked TOC into drawer when entering narrow / dual-screen split
      if (overlayTocModeRef.current !== layout.autoOverlayToc) {
        overlayTocModeRef.current = layout.autoOverlayToc;
        if (layout.autoOverlayToc) {
          setSidebarOpen(false);
        }
      }

      if (viewRef.current) {
        applyEpubResponsiveLayout(viewRef.current, layout);
      }
    };

    const scheduleLayout = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const draggingSplit = Boolean(
          shell.closest('.app-shell.is-split-dragging'),
        );
        if (draggingSplit) {
          if (settleTimer !== undefined) window.clearTimeout(settleTimer);
          settleTimer = window.setTimeout(applyLayoutNow, 110);
          return;
        }
        applyLayoutNow();
      });
    };

    applyLayoutNow();
    const observer = new ResizeObserver(scheduleLayout);
    observer.observe(shell);
    observer.observe(stage);
    return () => {
      observer.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, [isFixedLayout, loading]);

  useEffect(() => {
    const main = stageRef.current?.parentElement;
    if (!main || !activeAiFootnote) return;
    let previousWidth = main.clientWidth;
    let previousHeight = main.clientHeight;
    const observer = new ResizeObserver(() => {
      if (
        Math.abs(main.clientWidth - previousWidth) >= 2 ||
        Math.abs(main.clientHeight - previousHeight) >= 2
      ) {
        setActiveAiFootnote(null);
      }
      previousWidth = main.clientWidth;
      previousHeight = main.clientHeight;
    });
    observer.observe(main);
    return () => observer.disconnect();
  }, [activeAiFootnote]);

  useEffect(() => {
    if (!navigationNotice) return;
    const timer = window.setTimeout(() => setNavigationNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [navigationNotice]);

  useEffect(() => {
    const request = chapterNavigationRequest;
    if (
      !request ||
      loading ||
      request.progressKey !== selection.progressKey ||
      request.id <= handledChapterNavigationIdRef.current
    ) {
      return;
    }

    handledChapterNavigationIdRef.current = request.id;
    setNavigationNotice(null);

    const requestedCfi = request.cfi?.trim() ?? '';
    const validCfi =
      requestedCfi.startsWith('epubcfi(') && requestedCfi.endsWith(')')
        ? requestedCfi
        : '';

    let destination =
      validCfi || (request.href ? safeEpubDestination(request.href) : '');
    if (request.href && !validCfi && !destination) {
      setNavigationNotice({
        message: '章节链接无效，已保留当前阅读位置。',
        kind: 'warning',
      });
      return;
    }

    if (!destination) {
      const normalizedLabel = normalizeTocLabel(request.label);
      const matches = normalizedLabel
        ? flattenTocItems(tocRef.current).filter(
            (item) =>
              normalizeTocLabel(displayLabel(item.label)) === normalizedLabel,
          )
        : [];
      if (matches.length === 0) {
        setNavigationNotice({
          message: '目录中没有唯一匹配的章节，已保留当前阅读位置。',
          kind: 'warning',
        });
        return;
      }
      if (matches.length > 1) {
        setNavigationNotice({
          message: '目录中有多个同名章节，已保留当前阅读位置。',
          kind: 'warning',
        });
        return;
      }
      destination = safeEpubDestination(matches[0].href);
      if (!destination) {
        setNavigationNotice({
          message: '匹配的章节链接无效，已保留当前阅读位置。',
          kind: 'warning',
        });
        return;
      }
    }

    const view = viewRef.current;
    if (!view) return;
    chapterNavigationQueueRef.current = chapterNavigationQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (
          handledChapterNavigationIdRef.current !== request.id ||
          viewRef.current !== view
        ) {
          return;
        }
        const previousCfi = currentLocationRef.current.cfi;
        try {
          let resolved = await view.goTo(destination);
          if (!resolved && validCfi && request.href) {
            const fallbackHref = safeEpubDestination(request.href);
            if (fallbackHref) {
              resolved = await view.goTo(fallbackHref);
            }
          }
          if (!resolved)
            throw new Error('Chapter destination was not resolved.');
          if (
            handledChapterNavigationIdRef.current === request.id &&
            viewRef.current === view
          ) {
            if (request.annotationId) {
              const targetAnnotation = annotationsRef.current.find(
                (item) => item.id === request.annotationId,
              );
              if (targetAnnotation) {
                setActiveAnnotationId(targetAnnotation.id);
                setSidebarSection('annotations');
                setPopoverEditingNote(false);
                if (targetAnnotation.note || targetAnnotation.aiAnalysis) {
                  setActiveAiFootnote({
                    annotationId: targetAnnotation.id,
                    cfi: targetAnnotation.cfi,
                    sectionIndex: targetAnnotation.sectionIndex,
                    ...notePositionForPoint(180, 120),
                  });
                  window.requestAnimationFrame(() => {
                    void view
                      .showAnnotation?.({ value: targetAnnotation.cfi })
                      .catch(() => undefined);
                  });
                }
              }
            }
            setNavigationNotice({
              message: `已定位：${request.label || '对应章节'}`,
              kind: 'success',
            });
          }
        } catch {
          if (
            handledChapterNavigationIdRef.current !== request.id ||
            viewRef.current !== view
          ) {
            return;
          }
          if (previousCfi) {
            try {
              await view.goTo(previousCfi);
            } catch {
              // Keep Foliate's current location if restoration also fails.
            }
          }
          if (
            handledChapterNavigationIdRef.current === request.id &&
            viewRef.current === view
          ) {
            setNavigationNotice({
              message: '章节跳转失败，已保留当前阅读位置。',
              kind: 'error',
            });
          }
        }
      });
  }, [chapterNavigationRequest, loading, selection.progressKey, toc]);

  const searchBook = async (rawQuery: string) => {
    const query = rawQuery.trim();
    const view = viewRef.current;
    const requestId = ++searchRequestRef.current;
    setSearchError('');
    if (!query) {
      view?.clearSearch?.();
      setSearchResults([]);
      setSearchBusy(false);
      return;
    }
    if (!view?.search) {
      setSearchError('当前 EPUB 阅读引擎不支持全文查找。');
      return;
    }

    setSearchBusy(true);
    setSearchProgress(0);
    setSearchResults([]);
    const matches: ReaderSearchResult[] = [];
    try {
      for await (const value of view.search({ query })) {
        if (requestId !== searchRequestRef.current) return;
        if (value === 'done' || !value || typeof value !== 'object') continue;
        const result = value as FoliateSearchResult;
        if (typeof result.progress === 'number') {
          setSearchProgress(Math.round(result.progress * 100));
          continue;
        }
        if (result.subitems?.length) {
          for (const item of result.subitems) {
            if (matches.length < 200) {
              matches.push({
                cfi: item.cfi,
                label: result.label ?? '',
                excerpt: item.excerpt ?? '',
              });
            }
          }
        } else if (result.cfi && matches.length < 200) {
          matches.push({
            cfi: result.cfi,
            label: result.label ?? '',
            excerpt: result.excerpt ?? '',
          });
        }
      }
      if (requestId === searchRequestRef.current) {
        setSearchResults(matches.slice(0, 200));
        setSearchProgress(100);
      }
    } catch (cause) {
      if (requestId === searchRequestRef.current) {
        setSearchError(
          cause instanceof Error ? cause.message : '全文查找失败。',
        );
      }
    } finally {
      if (requestId === searchRequestRef.current) setSearchBusy(false);
    }
  };

  const updateBookmarks = useCallback(
    (update: (previous: EpubBookmark[]) => EpubBookmark[]) => {
      const next = update(bookmarksRef.current);
      bookmarksRef.current = next;
      setBookmarks(next);
    },
    [],
  );

  const toggleBookmarkAt = useCallback(
    (location = currentLocationRef.current) => {
      if (!location.cfi) return;
      const match = visibleBookmarkCfi(location.cfi, bookmarksRef.current);
      if (match) {
        updateBookmarks((previous) =>
          previous.filter((bookmark) => bookmark.cfi !== match),
        );
        return;
      }
      updateBookmarks((previous) =>
        [
          {
            cfi: location.cfi,
            label: location.chapterTitle || location.locationText,
            fraction: location.fraction,
            createdAt: Date.now(),
          },
          ...previous,
        ].slice(0, 200),
      );
    },
    [updateBookmarks],
  );

  const beginRenameBookmark = (bookmark: EpubBookmark) => {
    setEditingBookmarkCfi(bookmark.cfi);
    setEditingBookmarkLabel(bookmark.label);
  };

  const saveBookmarkLabel = (cfi: string) => {
    const label = editingBookmarkLabel.trim().slice(0, 80);
    if (!label) return;
    updateBookmarks((previous) =>
      previous.map((bookmark) =>
        bookmark.cfi === cfi ? { ...bookmark, label } : bookmark,
      ),
    );
    setEditingBookmarkCfi('');
  };

  const clearSelectionDraft = () => {
    agentSelectionPinnedRef.current = false;
    pendingCliFootnoteRef.current?.reject(
      new Error('选区已取消，脚注未保存。'),
    );
    pendingCliFootnoteRef.current = null;
    aiAnalysisRequestRef.current += 1;
    setAiAnalysisBusy(false);
    setAiAnalysisError('');
    setAiAnalysisPreview(null);
    selectionDocumentRef.current?.getSelection()?.removeAllRanges();
    selectionDocumentRef.current = null;
    setSelectionDraft(null);
    setSelectionToolsExpanded(false);
    setSelectionCopyStatus('');
    setSelectionToolbarPosition(null);
    setNoteComposerOpen(false);
    setNoteDraft('');
  };

  useEffect(() => {
    if (!selectionDraft || loading) {
      setSelectionToolbarPosition(null);
      return;
    }
    const toolbarEl = selectionToolbarRef.current;
    const mainEl = stageRef.current?.parentElement;
    if (!toolbarEl || !mainEl) {
      setSelectionToolbarPosition({
        left: selectionDraft.left,
        top: selectionDraft.top,
      });
      return;
    }
    const updatePosition = () => {
      const mainWidth = mainEl.clientWidth;
      const mainHeight = mainEl.clientHeight;
      const toolbarWidth = toolbarEl.offsetWidth;
      const toolbarHeight = toolbarEl.offsetHeight;
      if (!mainWidth || !mainHeight || !toolbarWidth || !toolbarHeight) return;
      const margin = 12;
      const halfWidth = toolbarWidth / 2;
      const minLeft = Math.min(halfWidth + margin, mainWidth / 2);
      const maxLeft = Math.max(minLeft, mainWidth - halfWidth - margin);
      const clampedLeft = Math.min(
        Math.max(selectionDraft.left, minLeft),
        maxLeft,
      );

      const minTop = Math.min(toolbarHeight + margin, mainHeight - margin);
      const maxTop = Math.max(minTop, mainHeight - margin);
      const clampedTop = Math.min(Math.max(selectionDraft.top, minTop), maxTop);

      setSelectionToolbarPosition((prev) =>
        prev &&
        Math.abs(prev.left - clampedLeft) < 0.5 &&
        Math.abs(prev.top - clampedTop) < 0.5
          ? prev
          : { left: clampedLeft, top: clampedTop },
      );
    };
    updatePosition();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updatePosition);
    observer.observe(toolbarEl);
    observer.observe(mainEl);
    return () => observer.disconnect();
  }, [selectionDraft, loading, noteComposerOpen, aiAnalysisError]);

  const wakeAi = () => {
    agentSelectionPinnedRef.current = Boolean(selectionDraftRef.current);
    onWakeAi();
  };

  const updateAnnotations = (
    update: (previous: EpubAnnotation[]) => EpubAnnotation[],
  ) => {
    const next = update(annotationsRef.current);
    annotationsRef.current = next;
    setAnnotations(next);
  };

  const saveSelectedAnnotation = (
    style: EpubAnnotationStyle = selectedAnnotationStyle,
    note?: string,
    aiAnalysis?: string,
  ): EpubAnnotation | null => {
    const selected = selectionDraft;
    if (!selected) return null;
    const now = Date.now();
    const existing = annotationsRef.current.find(
      (annotation) => annotation.cfi === selected.cfi,
    );
    const annotation: EpubAnnotation = {
      id: existing?.id ?? `${now}-${Math.random().toString(36).slice(2, 8)}`,
      cfi: selected.cfi,
      sectionIndex: selected.sectionIndex,
      text: selected.text.slice(0, 2000),
      note: (note ?? existing?.note ?? '').trim().slice(0, 2000),
      ...((aiAnalysis ?? existing?.aiAnalysis)
        ? {
            aiAnalysis: (aiAnalysis ?? existing?.aiAnalysis ?? '')
              .trim()
              .slice(0, MAX_EPUB_AI_ANALYSIS_CHARS),
          }
        : {}),
      color:
        aiAnalysis !== undefined && existing
          ? existing.color
          : selectedAnnotationColor,
      style: aiAnalysis !== undefined && existing ? existing.style : style,
      label: selected.label,
      fraction: selected.fraction,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    updateAnnotations((previous) =>
      existing
        ? previous.map((item) => (item.id === existing.id ? annotation : item))
        : [annotation, ...previous].slice(0, 500),
    );
    void viewRef.current
      ?.addAnnotation?.({
        value: annotation.cfi,
        color: annotation.color,
        style: annotation.style,
        note: annotation.note,
      })
      .catch(() => undefined);
    clearSelectionDraft();
    return annotation;
  };

  const analyzeSelectedText = async (
    formatOverride?: EpubAiResponseFormat,
    questionOverride?: string,
  ) => {
    const selected = selectionDraftRef.current ?? selectionDraft;
    if (!selected || aiAnalysisBusy || pendingCliFootnoteRef.current) return;
    const format = formatOverride ?? aiResponseFormat;
    const question = (questionOverride ?? aiCustomQuestion).trim();
    if (formatOverride) {
      setAiResponseFormat(formatOverride);
    }
    const requestId = ++aiAnalysisRequestRef.current;
    setAiAnalysisBusy(true);
    setAiAnalysisError('');
    try {
      const result = await epubApi.analyzeHighlight({
        baseUrl: provider.baseUrl,
        model: provider.model,
        chapterLabel: selected.label.slice(0, 200),
        selectionText: selected.text,
        context: selected.context,
        responseFormat: format,
        userQuestion: question,
      });
      if (
        requestId !== aiAnalysisRequestRef.current ||
        selectionDraftRef.current?.cfi !== selected.cfi ||
        !selectionDocumentRef.current
      ) {
        return;
      }
      const text = Array.from(result.trim())
        .slice(0, MAX_EPUB_AI_ANALYSIS_CHARS)
        .join('');
      if (!text) throw new Error('AI 服务没有返回可用的分析内容。');
      setAiAnalysisPreview({
        cfi: selected.cfi,
        text,
        left: selected.anchorLeft,
        top: selected.anchorTop,
        format,
        question: question || undefined,
      });
    } catch (cause) {
      if (requestId === aiAnalysisRequestRef.current) {
        setAiAnalysisError(
          cause instanceof Error ? cause.message : String(cause),
        );
      }
    } finally {
      if (requestId === aiAnalysisRequestRef.current) {
        setAiAnalysisBusy(false);
      }
    }
  };

  const reanalyzeSavedFootnote = async (
    annotation: EpubAnnotation,
    formatOverride?: EpubAiResponseFormat,
    questionOverride?: string,
  ) => {
    if (savedFootnoteBusy) return;
    const format = formatOverride ?? aiResponseFormat;
    const question = (questionOverride ?? savedFootnoteQuestion).trim();
    if (formatOverride) {
      setAiResponseFormat(formatOverride);
    }
    setSavedFootnoteBusy(true);
    setSavedFootnoteError('');
    try {
      const result = await epubApi.analyzeHighlight({
        baseUrl: provider.baseUrl,
        model: provider.model,
        chapterLabel: annotation.label.slice(0, 200),
        selectionText: annotation.text,
        context: '',
        responseFormat: format,
        userQuestion: question,
      });
      const text = Array.from(result.trim())
        .slice(0, MAX_EPUB_AI_ANALYSIS_CHARS)
        .join('');
      if (!text) throw new Error('AI 服务没有返回可用的分析内容。');
      const updated: EpubAnnotation = {
        ...annotation,
        aiAnalysis: text,
        updatedAt: Date.now(),
      };
      updateAnnotations((previous) =>
        previous.map((item) => (item.id === annotation.id ? updated : item)),
      );
      notifyResourceProgress();
    } catch (cause) {
      setSavedFootnoteError(
        cause instanceof Error ? cause.message : String(cause),
      );
    } finally {
      setSavedFootnoteBusy(false);
    }
  };

  const runExamDraft = async (draft: NonNullable<typeof examDraft>) => {
    setExamGenerating(true);
    setExamError('');
    try {
      const key = await keyForReader(
        libraryRoot,
        selection.relativePath,
        selection.progressKey,
        title,
      );
      const exam = await generateExam(
        draft,
        {
          bookKey: key,
          bookTitle: title,
          sourceFileFingerprint: selection.progressKey,
          sourceSectionIndex: currentLocationRef.current.sectionIndex,
        },
        examDifficulty,
        provider,
        setExamProgress,
        (next) => setExamDraft({ ...next, scope: draft.scope }),
      );
      setExamProgress('正在保存试卷…');
      try {
        await epubApi.saveExam({ exam });
      } catch (cause) {
        setUnsavedExam(exam);
        throw new Error(
          `试卷已生成，保存失败：${String(cause)}。可直接重试保存。`,
        );
      }
      setExamDraft(null);
      setExamDialogOpen(false);
      setNavigationNotice({
        message: '试卷已生成并保存，可在试卷页继续作答。',
        kind: 'success',
      });
    } catch (cause) {
      setExamError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExamGenerating(false);
      setExamProgress('');
    }
  };

  const createExamFromCurrentSection = async () => {
    if (examGenerating) return;
    if (examDraft) {
      await runExamDraft(examDraft);
      return;
    }
    if (examMixTotal(examMix) !== Number(examQuestionCount)) {
      setExamError('题型数量必须等于试卷总题数。');
      return;
    }
    setExamGenerating(true);
    setExamError('');
    setUnsavedExam(null);
    try {
      const book = viewRef.current?.book;
      const location = currentLocationRef.current;
      const sections = book?.sections ?? [];
      const resolve = (href: string) => book?.resolveHref?.(href) ?? null;
      const plan = resolveExamSourcePlan(
        tocRef.current,
        activeTocHref || location.sectionHref,
        activeTocId,
        location.sectionIndex,
        resolve,
        examScope,
      );
      if (examScope === 'chapter' && !plan)
        throw new Error('目录无法可靠定位整章起止，请使用当前小节出题。');
      let segments: ExamSourceSegment[];
      if (plan)
        segments = await loadExamSourceSegments(
          plan,
          tocRef.current,
          sections,
          resolve,
        );
      else {
        const source = await sections[location.sectionIndex]?.loadText?.();
        if (!source) throw new Error('当前阅读段落没有可用于出题的正文。');
        segments = [
          {
            href: location.sectionHref,
            label:
              location.chapterTitle || `第 ${location.sectionIndex + 1} 节`,
            text: extractEpubSectionPlainText(source),
            sectionIndex: location.sectionIndex,
          },
        ];
      }
      if (examMix.cProgramming > 0) {
        const environment = await systemApi.checkCEnvironment();
        if (!environment.available)
          throw new Error(
            environment.error || '未检测到本地 C 编译器，请将编程题数设为 0。',
          );
      }
      const batches = makeExamBatches(segments, examMix);
      const draft = {
        scope: examScope,
        label: plan?.label || segments[0].label,
        href: plan?.href || segments[0].href,
        mix: { ...examMix },
        segments,
        batches,
        questions: [] as EpubExamQuestion[],
        nextIndex: 0,
      };
      setExamDraft(draft);
      setExamGenerating(false);
      await runExamDraft(draft);
    } catch (cause) {
      setExamError(cause instanceof Error ? cause.message : String(cause));
      setExamGenerating(false);
    }
  };

  const retrySaveGeneratedExam = async () => {
    if (!unsavedExam || examGenerating) return;
    setExamGenerating(true);
    setExamError('');
    try {
      await epubApi.saveExam({ exam: unsavedExam });
      setUnsavedExam(null);
      setExamDialogOpen(false);
      setNavigationNotice({
        message: '试卷已保存，可在试卷页继续作答。',
        kind: 'success',
      });
    } catch (cause) {
      setExamError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExamGenerating(false);
    }
  };

  const saveAiAnalysisAsFootnote = () => {
    const preview = aiAnalysisPreview;
    const selected = selectionDraft;
    if (!preview || !selected || preview.cfi !== selected.cfi) return;
    const pending = pendingCliFootnoteRef.current;
    pendingCliFootnoteRef.current = null;
    const annotation = saveSelectedAnnotation(
      selectedAnnotationStyle,
      undefined,
      preview.text,
    );
    if (!annotation) {
      pending?.reject(new Error('脚注未能保存。'));
      return;
    }
    pending?.resolve({ annotationId: annotation.id });
    const position = notePositionForPoint(
      selected.anchorLeft,
      selected.anchorTop,
    );
    setActiveAnnotationId(annotation.id);
    setActiveAiFootnote({
      annotationId: annotation.id,
      cfi: annotation.cfi,
      sectionIndex: annotation.sectionIndex,
      ...position,
    });
    setAiAnalysisPreview(null);
  };

  const dismissAiAnalysisPreview = () => {
    pendingCliFootnoteRef.current?.reject(new Error('用户取消了脚注提案。'));
    pendingCliFootnoteRef.current = null;
    setAiAnalysisPreview(null);
  };

  const beginEditAnnotation = (annotation: EpubAnnotation) => {
    setEditingAnnotationId(annotation.id);
    setEditingNoteDraft(annotation.note);
  };

  const saveEditedAnnotation = (
    annotation: EpubAnnotation,
    explicitNote?: string,
  ) => {
    const rawDraft = explicitNote ?? editingNoteDraft;
    const updated = {
      ...annotation,
      note: rawDraft.trim().slice(0, 2000),
      updatedAt: Date.now(),
    };
    updateAnnotations((previous) =>
      previous.map((item) => (item.id === annotation.id ? updated : item)),
    );
    setEditingAnnotationId('');
    setPopoverEditingNote(false);
    void viewRef.current
      ?.addAnnotation?.({
        value: updated.cfi,
        color: updated.color,
        style: updated.style,
        note: updated.note,
      })
      .catch(() => undefined);
  };

  const emitWriteFootnoteToNote = (annotation: EpubAnnotation) => {
    const callback = onWriteFootnoteToNoteRef.current;
    if (!callback) return;
    const hierarchy = resolveTocHierarchy(
      tocRef.current,
      activeTocId,
      activeTocHref || sectionHref,
    );
    const label = annotation.label || chapterTitle || '章节笔记';
    callback({
      annotation,
      chapterLabel: label,
      chapterHref: activeTocHref || sectionHref,
      chapterHierarchy: hierarchy.length > 0 ? hierarchy : label ? [label] : [],
    });
  };

  const removeAnnotation = (annotation: EpubAnnotation) => {
    updateAnnotations((previous) =>
      previous.filter((item) => item.id !== annotation.id),
    );
    if (activeAiFootnote?.annotationId === annotation.id) {
      setActiveAiFootnote(null);
    }
    void viewRef.current
      ?.deleteAnnotation?.({ value: annotation.cfi })
      .catch(() => undefined);
  };

  const removeBookmark = (cfi: string) => {
    updateBookmarks((previous) =>
      previous.filter((bookmark) => bookmark.cfi !== cfi),
    );
  };

  const startTranslateCurrentChapter = async (force = false) => {
    if (translatingRef.current) return;
    const curIndex = currentSectionIndexRef.current;
    const curTitle = chapterTitle || `第 ${curIndex + 1} 节`;

    let targetDoc: Document | null =
      loadedDocsMapRef.current.get(curIndex) ?? null;
    if (!targetDoc && viewRef.current?.renderer?.getContents) {
      const contents = (viewRef.current.renderer.getContents() ?? []) as Array<{
        doc?: Document;
        index?: number;
      }>;
      const found = contents.find((c) => c.index === curIndex);
      if (found?.doc) targetDoc = found.doc;
    }
    if (!targetDoc) {
      setNavigationNotice({
        message: '无法获取当前章节文档，请稍候重试。',
        kind: 'warning',
      });
      return;
    }

    if (!force) {
      const cached = await getChapterTranslation(
        selection.progressKey,
        curIndex,
      );
      if (cached && cached.paragraphs && cached.paragraphs.length > 0) {
        extractTranslatableElements(targetDoc);
        injectTranslationsIntoDoc(targetDoc, cached.paragraphs);
        toggleBilingualDisplay(targetDoc, true);
        setBilingualActive(true);
        bilingualActiveRef.current = true;
        try {
          localStorage.setItem('seamind:epub:bilingual-enabled', 'true');
        } catch {
          // ignore storage error
        }
        setHasTranslation(true);
        currentChapterTransRef.current = cached;
        setNavigationNotice({
          message: '已加载已保存的章节译文。',
          kind: 'success',
        });
        return;
      }
    }

    const transBlocks = extractTranslatableElements(targetDoc);
    if (transBlocks.length === 0) {
      setNavigationNotice({
        message: '当前章节未检测到需要翻译的正文段落。',
        kind: 'warning',
      });
      return;
    }

    setTranslating(true);
    translatingRef.current = true;
    setTransProgress({ done: 0, total: transBlocks.length });
    setNavigationNotice({
      message: `开始逐段翻译本章（共 ${transBlocks.length} 段）...`,
      kind: 'success',
    });

    try {
      const paragraphsToTranslate = transBlocks.map((b) => ({
        id: b.id,
        text: b.text,
      }));
      const translated = await translateChapterAll({
        bookTitle: title,
        chapterTitle: curTitle,
        paragraphs: paragraphsToTranslate,
        provider,
        batchSize: 10,
        onProgress: (done, total) => {
          setTransProgress({ done, total });
        },
      });

      const savedRecord = await saveChapterTranslation({
        bookKey: selection.progressKey,
        sectionIndex: curIndex,
        sectionHref,
        chapterTitle: curTitle,
        model: provider.model,
        paragraphs: translated,
      });

      injectTranslationsIntoDoc(targetDoc, savedRecord.paragraphs);
      toggleBilingualDisplay(targetDoc, true);
      setBilingualActive(true);
      bilingualActiveRef.current = true;
      try {
        localStorage.setItem('seamind:epub:bilingual-enabled', 'true');
      } catch {
        // ignore storage error
      }

      setHasTranslation(true);
      currentChapterTransRef.current = savedRecord;
      setNavigationNotice({
        message: `本章翻译完成并已保存（共 ${translated.length} 段）！`,
        kind: 'success',
      });
    } catch (err) {
      setNavigationNotice({
        message: `翻译失败：${err instanceof Error ? err.message : String(err)}`,
        kind: 'error',
      });
    } finally {
      setTranslating(false);
      translatingRef.current = false;
    }
  };

  const toggleBilingualMode = () => {
    if (!hasTranslation) {
      void startTranslateCurrentChapter();
      return;
    }
    const nextActive = !bilingualActive;
    setBilingualActive(nextActive);
    bilingualActiveRef.current = nextActive;
    try {
      localStorage.setItem(
        'seamind:epub:bilingual-enabled',
        String(nextActive),
      );
    } catch {
      // ignore storage error
    }

    for (const doc of loadedDocsMapRef.current.values()) {
      toggleBilingualDisplay(doc, nextActive);
    }
    if (viewRef.current?.renderer?.getContents) {
      const contents = (viewRef.current.renderer.getContents() ?? []) as Array<{
        doc?: Document;
        index?: number;
      }>;
      for (const item of contents) {
        if (item.doc) {
          toggleBilingualDisplay(item.doc, nextActive);
        }
      }
    }
  };

  const handleClearChapterTranslation = async () => {
    const curIndex = currentSectionIndexRef.current;
    await deleteChapterTranslation(selection.progressKey, curIndex);
    const targetDoc = loadedDocsMapRef.current.get(curIndex);
    if (targetDoc) {
      removeTranslationsFromDoc(targetDoc);
    }
    setHasTranslation(false);
    currentChapterTransRef.current = null;
    setNavigationNotice({
      message: '当前章节译文已清除。',
      kind: 'success',
    });
  };

  const handleCopyChapterTranslation = async () => {
    const record = currentChapterTransRef.current;
    if (!record || !record.paragraphs || record.paragraphs.length === 0) {
      setNavigationNotice({
        message: '当前章节暂无译文可复制。',
        kind: 'warning',
      });
      return;
    }
    const text = record.paragraphs
      .map((p) => p.translation)
      .filter(Boolean)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setNavigationNotice({
        message: '本章译文已复制到剪贴板！',
        kind: 'success',
      });
    } catch {
      setNavigationNotice({
        message: '复制失败，请重试。',
        kind: 'error',
      });
    }
  };

  useEffect(() => {
    if (!folioDeskActive) return;
    const fallback = fallbackClothPalette(selection.progressKey);
    setFolioCloth(fallback);
    if (!coverDataUrl) return;
    let alive = true;
    void sampleCoverClothPalette(coverDataUrl, selection.progressKey).then(
      (sampled) => {
        if (alive) setFolioCloth(sampled);
      },
    );
    return () => {
      alive = false;
    };
  }, [coverDataUrl, selection.progressKey, folioDeskActive]);

  const turnPage = useCallback(
    (direction: number) => {
      const view = viewRef.current;
      if (!view) return;
      const dir = direction > 0 ? 'next' : 'prev';
      if (readerSettingsRef.current.flow === 'paginated') {
        deskTurns.request(view, dir);
      } else {
        void view[dir]().catch(() => {});
      }
    },
    [deskTurns],
  );

  useEffect(() => {
    let cancelled = false;
    const cancelSignal = { cancelled: false };
    let view: FoliateViewElement | null = null;
    const pageDocuments = new WeakSet<Document>();
    const wheelListenerController = new AbortController();
    const documentListenerController = new AbortController();
    let wheelAccumulator = 0;
    let wheelGestureLocked = false;
    let wheelResetTimer: number | undefined;
    let wordCountTimer: number | undefined;
    let postInitTimer: number | undefined;
    const overlayRafIds = new Set<number>();
    let cachedFlatTocSource: FoliateTocItem[] | null = null;
    let cachedFlatToc: FoliateTocItem[] = [];
    let restoringBookLocation = true;
    let deferredRelocation: FoliateLocation | null = null;
    let hasInitialActivityBaseline = false;
    const progressKey = savedLocationKey(selection.progressKey);

    let lastTranslationSection = -1;
    let lastSavedLocation: FoliateLocation | undefined;
    const tocIndex = new Map<string, number>();
    const getFlatToc = (currentToc: FoliateTocItem[]) => {
      if (cachedFlatTocSource !== currentToc) {
        cachedFlatTocSource = currentToc;
        cachedFlatToc = flattenTocItems(currentToc);
        tocIndex.clear();
        cachedFlatToc.forEach((item, index) => {
          const href = normalizeTocHref(item.href);
          if (!tocIndex.has(href)) tocIndex.set(href, index);
        });
      }
      return cachedFlatToc;
    };

    const ensureTocSectionByHref = (flatToc: FoliateTocItem[]) => {
      if (
        Object.keys(tocSectionByHrefRef.current).length > 0 ||
        flatToc.length === 0 ||
        !viewRef.current?.book?.resolveHref
      ) {
        return;
      }
      const book = viewRef.current.book;
      const sectionByBasePath = new Map<string, number | null>();
      const nextMap: Record<string, number> = {};
      for (const item of flatToc) {
        if (!item.href) continue;
        const basePath = item.href.split('#')[0];
        let resolvedIndex = sectionByBasePath.get(basePath);
        if (resolvedIndex === undefined) {
          const resolved = book.resolveHref?.(item.href);
          resolvedIndex =
            typeof resolved?.index === 'number' ? resolved.index : null;
          sectionByBasePath.set(basePath, resolvedIndex);
        }
        if (resolvedIndex !== null) {
          nextMap[item.href] = resolvedIndex;
        }
      }
      tocSectionByHrefRef.current = nextMap;
    };

    const onReaderWheel = (event: WheelEvent) => {
      if (readerSettingsRef.current.flow !== 'paginated' || event.ctrlKey) {
        return;
      }
      const signal = classifyReaderWheelTurn({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
      });
      if (!signal.delta) return;

      event.preventDefault();

      // Mouse wheels produce a discrete, larger delta per notch. Trackpads
      // (both vertical and horizontal two-finger swipes) emit many small deltas,
      // which we group into one clean page turn per gesture.
      if (signal.discrete) {
        wheelAccumulator = 0;
        turnPage(signal.delta);
        return;
      }
      const threshold = signal.axis === 'x' ? 42 : 55;
      if (!wheelGestureLocked) {
        wheelAccumulator += signal.delta;
        if (Math.abs(wheelAccumulator) >= threshold) {
          turnPage(wheelAccumulator);
          wheelAccumulator = 0;
          wheelGestureLocked = true;
        }
      }

      if (wheelResetTimer !== undefined) {
        window.clearTimeout(wheelResetTimer);
      }
      wheelResetTimer = window.setTimeout(() => {
        wheelAccumulator = 0;
        wheelGestureLocked = false;
        wheelResetTimer = undefined;
      }, 260);
    };

    const updateDocumentSelection = (doc: Document, sectionIndex: number) => {
      const selected = doc.getSelection();
      if (!selected || selected.isCollapsed || selected.rangeCount === 0) {
        if (agentSelectionPinnedRef.current) return;
        aiAnalysisRequestRef.current += 1;
        setAiAnalysisBusy(false);
        setAiAnalysisError('');
        setAiAnalysisPreview(null);
        setSelectionDraft(null);
        selectionDocumentRef.current = null;
        return;
      }
      const range = selected.getRangeAt(0);
      const text = selected.toString().trim();
      if (!text || text.length > 2000) return;
      let cfi = '';
      try {
        cfi = viewRef.current?.getCFI?.(sectionIndex, range) ?? '';
      } catch {
        return;
      }
      if (!cfi) return;
      if (
        agentSelectionPinnedRef.current &&
        selectionDraftRef.current?.cfi === cfi
      )
        return;

      const rangeRect = range.getBoundingClientRect();
      const mainRect = stageRef.current?.parentElement?.getBoundingClientRect();
      if (!mainRect) return;
      const anchor = readerPositionForRange(range);
      const frame = doc.defaultView?.frameElement as HTMLElement | null;
      const frameRect = frame?.getBoundingClientRect();
      const innerWidth = doc.defaultView?.innerWidth ?? frameRect?.width ?? 1;
      const innerHeight =
        doc.defaultView?.innerHeight ?? frameRect?.height ?? 1;
      const scaleX = frameRect ? frameRect.width / innerWidth : 1;
      const scaleY = frameRect ? frameRect.height / innerHeight : 1;
      const left = frameRect
        ? frameRect.left + (rangeRect.left + rangeRect.width / 2) * scaleX
        : rangeRect.left + rangeRect.width / 2;
      const top = frameRect
        ? frameRect.top + rangeRect.top * scaleY
        : rangeRect.top;

      selectionDocumentRef.current = doc;
      if (
        pendingCliFootnoteRef.current &&
        pendingCliFootnoteRef.current.cfi !== cfi
      ) {
        pendingCliFootnoteRef.current.reject(
          new Error('选区已改变，脚注未保存。'),
        );
        pendingCliFootnoteRef.current = null;
      }
      agentSelectionPinnedRef.current = false;
      aiAnalysisRequestRef.current += 1;
      setAiAnalysisBusy(false);
      setAiAnalysisError('');
      setAiAnalysisPreview(null);
      setActiveAiFootnote(null);
      const label =
        currentLocationRef.current.chapterTitle ||
        currentLocationRef.current.locationText;
      setSelectionDraft({
        cfi,
        sectionIndex,
        text,
        context: extractSelectionContext(doc, range, text, label),
        label,
        fraction: currentLocationRef.current.fraction,
        left: Math.max(
          180,
          Math.min(mainRect.width - 180, left - mainRect.left),
        ),
        top: Math.max(50, top - mainRect.top - 8),
        anchorLeft: anchor?.left ?? left - mainRect.left,
        anchorTop: anchor?.top ?? top - mainRect.top,
      });
      setSelectionToolsExpanded(false);
      setSelectionCopyStatus('');
    };

    const onViewLoad = (event: Event) => {
      const detail = (event as CustomEvent<{ doc?: Document; index?: number }>)
        .detail;
      const doc = detail?.doc;
      const sectionIndex = detail?.index;
      if (!doc) return;
      if (typeof sectionIndex === 'number') {
        loadedDocsMapRef.current.set(sectionIndex, doc);
        getChapterTranslation(selection.progressKey, sectionIndex)
          .then((record) => {
            if (record && record.paragraphs && record.paragraphs.length > 0) {
              extractTranslatableElements(doc);
              injectTranslationsIntoDoc(doc, record.paragraphs);
              toggleBilingualDisplay(doc, bilingualActiveRef.current);
              if (currentSectionIndexRef.current === sectionIndex) {
                setHasTranslation(true);
                currentChapterTransRef.current = record;
              }
            }
          })
          .catch(() => {});
      }
      if (pageDocuments.has(doc)) return;
      pageDocuments.add(doc);
      doc
        .querySelectorAll<HTMLTableElement>('.paper-table-wrap > table')
        .forEach((table) => {
          if (table.parentElement)
            addWideTableControl(table.parentElement, table);
        });
      doc.addEventListener('wheel', onReaderWheel, {
        passive: false,
        signal: wheelListenerController.signal,
      });
      let docPointerDown: {
        x: number;
        y: number;
        hadSelection: boolean;
      } | null = null;
      doc.addEventListener(
        'pointerdown',
        (pointerEvent) => {
          if (pointerEvent.button !== 0) {
            docPointerDown = null;
            return;
          }
          docPointerDown = {
            x: pointerEvent.clientX,
            y: pointerEvent.clientY,
            hadSelection: Boolean(
              doc.getSelection()?.toString().trim() ||
              selectionDraftRef.current,
            ),
          };
        },
        { signal: documentListenerController.signal },
      );
      doc.addEventListener(
        'click',
        (clickEvent) => {
          if (clickEvent.button !== 0 || clickEvent.defaultPrevented) return;
          const down = docPointerDown;
          docPointerDown = null;
          if (
            down &&
            Math.hypot(
              clickEvent.clientX - down.x,
              clickEvent.clientY - down.y,
            ) > 6
          ) {
            return;
          }
          const target = clickEvent.target as Node | null;
          const clickedElement =
            target?.nodeType === 1
              ? (target as Element)
              : target?.parentElement;
          if (
            clickedElement?.closest(
              'a, button, input, textarea, select, [contenteditable], summary, details, video, audio',
            )
          ) {
            return;
          }
          if (footerToggleTimerRef.current !== undefined) {
            window.clearTimeout(footerToggleTimerRef.current);
            footerToggleTimerRef.current = undefined;
          }
          // Wait for double-click selection and Foliate annotation hit testing.
          if (clickEvent.detail > 1) return;
          // If this click dismissed an active text selection, do not also turn or toggle chrome.
          if (down?.hadSelection) return;
          const stageRect = stageRef.current?.getBoundingClientRect();
          const frameRect =
            doc.defaultView?.frameElement?.getBoundingClientRect();
          const absClientX = frameRect
            ? frameRect.left + clickEvent.clientX
            : clickEvent.clientX;
          const tapZone =
            readerSettingsRef.current.flow === 'paginated' && stageRect
              ? classifyReaderTapZone(
                  absClientX,
                  stageRect.left,
                  stageRect.width,
                )
              : 'toggle-chrome';
          footerToggleTimerRef.current = window.setTimeout(
            () => {
              footerToggleTimerRef.current = undefined;
              if (
                doc.getSelection()?.toString().trim() ||
                selectionDraftRef.current ||
                performance.now() - annotationClickAtRef.current < 500
              ) {
                return;
              }
              if (tapZone === 'prev') {
                turnPage(-1);
              } else if (tapZone === 'next') {
                turnPage(1);
              } else {
                setFooterVisible((visible) => !visible);
              }
            },
            tapZone === 'toggle-chrome' ? 220 : 165,
          );
        },
        { signal: documentListenerController.signal },
      );
      if (typeof sectionIndex !== 'number') return;
      const updateSelection = () => updateDocumentSelection(doc, sectionIndex);
      doc.addEventListener('selectionchange', updateSelection, {
        signal: documentListenerController.signal,
      });
      doc.addEventListener(
        'pointerup',
        () => window.setTimeout(updateSelection, 0),
        { signal: documentListenerController.signal },
      );
      doc.addEventListener('keyup', updateSelection, {
        signal: documentListenerController.signal,
      });
      doc.addEventListener(
        'keydown',
        (keyboardEvent) => {
          const target = keyboardEvent.target as HTMLElement | null;
          if (
            target?.isContentEditable ||
            ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
          ) {
            return;
          }
          if (
            (keyboardEvent.ctrlKey || keyboardEvent.metaKey) &&
            keyboardEvent.key.toLowerCase() === 'b'
          ) {
            keyboardEvent.preventDefault();
            toggleBookmarkAt(currentLocationRef.current);
          } else if (
            readerSettingsRef.current.flow === 'paginated' &&
            !keyboardEvent.defaultPrevented &&
            !keyboardEvent.ctrlKey &&
            !keyboardEvent.metaKey &&
            !keyboardEvent.shiftKey &&
            !keyboardEvent.altKey &&
            ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(
              keyboardEvent.key,
            )
          ) {
            keyboardEvent.preventDefault();
            turnPage(
              ['ArrowLeft', 'PageUp'].includes(keyboardEvent.key) ? -1 : 1,
            );
          } else if (
            (keyboardEvent.ctrlKey || keyboardEvent.metaKey) &&
            keyboardEvent.key.toLowerCase() === 'f'
          ) {
            keyboardEvent.preventDefault();
            setSidebarOpen(true);
            setSearchOpen(true);
            window.requestAnimationFrame(() => searchInputRef.current?.focus());
          }
        },
        { signal: documentListenerController.signal },
      );
    };

    const onCreateOverlay = (event: Event) => {
      const detail = (event as CustomEvent<{ index?: number; doc?: Document }>)
        .detail;
      if (typeof detail?.index !== 'number' || !view?.addAnnotation) return;
      const matching = annotationsRef.current.filter(
        (annotation) => annotation.sectionIndex === detail.index,
      );
      if (matching.length === 0) return;
      const activeView = view;
      const targetDoc = detail.doc;
      const BATCH_SIZE = 8;
      let cursor = 0;
      const flushBatch = () => {
        if (cancelled || viewRef.current !== activeView) return;
        const end = Math.min(matching.length, cursor + BATCH_SIZE);
        for (; cursor < end; cursor += 1) {
          const annotation = matching[cursor];
          void activeView
            .addAnnotation?.({
              value: annotation.cfi,
              color: annotation.color,
              style: annotation.style,
              note: annotation.note,
              targetDoc,
            })
            .catch(() => undefined);
        }
        if (cursor < matching.length) {
          const nextId = window.requestAnimationFrame(() => {
            overlayRafIds.delete(nextId);
            flushBatch();
          });
          overlayRafIds.add(nextId);
        }
      };
      const firstId = window.requestAnimationFrame(() => {
        overlayRafIds.delete(firstId);
        flushBatch();
      });
      overlayRafIds.add(firstId);
    };

    const onDrawAnnotation = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          draw: (
            drawFunction: typeof Overlayer.highlight,
            options?: { color: string },
          ) => void;
          annotation: { color?: string; style?: EpubAnnotationStyle };
        }>
      ).detail;
      if (!detail?.draw) return;
      const drawFunction =
        detail.annotation?.style === 'underline'
          ? Overlayer.underline
          : detail.annotation?.style === 'squiggly'
            ? Overlayer.squiggly
            : Overlayer.highlight;
      detail.draw(drawFunction, {
        color: annotationDisplayColor(
          detail.annotation?.color ?? DEFAULT_ANNOTATION_COLOR,
        ),
      });
    };

    const onShowAnnotation = (event: Event) => {
      annotationClickAtRef.current = performance.now();
      const detail = (event as CustomEvent<{ value?: string; range?: Range }>)
        .detail;
      const value = detail?.value;
      const annotation = annotationsRef.current.find(
        (item) => item.cfi === value,
      );
      if (!annotation) return;
      setSidebarOpen(true);
      setSidebarSection('annotations');
      setActiveAnnotationId(annotation.id);
      setPopoverEditingNote(false);
      const point = detail?.range ? readerPositionForRange(detail.range) : null;
      if ((annotation.aiAnalysis || annotation.note) && point) {
        setActiveAiFootnote({
          annotationId: annotation.id,
          cfi: annotation.cfi,
          sectionIndex: annotation.sectionIndex,
          ...notePositionForPoint(point.left, point.top),
        });
      } else {
        setActiveAiFootnote(null);
      }
    };

    const applyRelocation = (
      detail: FoliateLocation,
      deferHeavySideEffects = false,
    ) => {
      if (
        !agentSelectionPinnedRef.current ||
        (typeof detail.section?.current === 'number' &&
          detail.section.current !== selectionDraftRef.current?.sectionIndex)
      ) {
        clearSelectionDraft();
      }
      setActiveAiFootnote(null);
      const currentToc = viewRef.current?.book?.toc ?? tocRef.current;
      const flatToc = getFlatToc(currentToc);
      const tocHref = detail.tocItem?.href ?? '';
      const hrefIndex = tocHref
        ? (tocIndex.get(normalizeTocHref(tocHref)) ?? -1)
        : -1;
      const chapterIndex =
        (typeof detail.tocItem?.id === 'number'
          ? detail.tocItem.id
          : hrefIndex) >= 0
          ? typeof detail.tocItem?.id === 'number'
            ? detail.tocItem.id
            : hrefIndex
          : Math.max(0, detail.section?.current ?? 0);
      const chapterCount =
        flatToc.length ||
        detail.section?.total ||
        viewRef.current?.book?.sections?.length ||
        0;
      const label =
        displayLabel(detail.tocItem?.label) ||
        displayLabel(flatToc[chapterIndex]?.label) ||
        (chapterCount ? `第 ${chapterIndex + 1} 章` : '');
      const chapterHref = tocHref || flatToc[chapterIndex]?.href || '';
      const currentTocId =
        typeof detail.tocItem?.id === 'number'
          ? detail.tocItem.id
          : flatToc[chapterIndex]?.id;
      setActiveTocId(typeof currentTocId === 'number' ? currentTocId : null);
      setActiveTocHref(chapterHref);
      const relSec = Math.max(0, detail.section?.current ?? 0);
      currentSectionIndexRef.current = relSec;
      setSectionIndex(relSec);
      setSectionHref(chapterHref);
      if (
        typeof detail.fraction === 'number' &&
        Number.isFinite(detail.fraction)
      ) {
        setFraction(Math.min(1, Math.max(0, detail.fraction)));
      }
      if (detail.cfi) {
        setCurrentCfi(detail.cfi);
      }
      const current = detail.location?.current;
      const total = detail.location?.total;
      if (
        typeof current === 'number' &&
        typeof total === 'number' &&
        total > 0
      ) {
        setReadingLocation((previous) =>
          previous?.current === current && previous.total === total
            ? previous
            : { current, total },
        );
        setLocationText(`位置 ${current} / ${total}`);
      } else {
        setReadingLocation(null);
        if (
          typeof detail.fraction === 'number' &&
          Number.isFinite(detail.fraction)
        ) {
          setLocationText(`${Math.round(detail.fraction * 100)}%`);
        }
      }
      if (label) setChapterTitle(label);

      const runSideEffects = () => {
        if (cancelled) return;
        if (
          relSec !== lastTranslationSection &&
          relSec === currentSectionIndexRef.current
        ) {
          lastTranslationSection = relSec;
          getChapterTranslation(selection.progressKey, relSec)
            .then((record) => {
              if (!cancelled && currentSectionIndexRef.current === relSec) {
                setHasTranslation(
                  !!(
                    record &&
                    record.paragraphs &&
                    record.paragraphs.length > 0
                  ),
                );
                currentChapterTransRef.current = record;
              }
            })
            .catch(() => {
              if (lastTranslationSection === relSec)
                lastTranslationSection = -1;
            });
        }
        // Foliate can report the same spread several times while a new
        // layout settles. Don't repeatedly write progress or notify the app.
        if (
          detail.cfi &&
          lastSavedLocation?.cfi === detail.cfi &&
          lastSavedLocation.fraction === detail.fraction &&
          lastSavedLocation.tocItem?.href === detail.tocItem?.href &&
          lastSavedLocation.tocItem?.label === detail.tocItem?.label
        )
          return;
        lastSavedLocation = {
          cfi: detail.cfi,
          fraction: detail.fraction,
          tocItem: detail.tocItem,
        };
        if (typeof detail.fraction === 'number') {
          if (!hasInitialActivityBaseline) {
            const existingActivity = loadEpubReadingActivity(
              selection.progressKey,
            );
            if (!existingActivity) {
              activityBaselineRef.current = Math.max(
                activityBaselineRef.current,
                Math.min(1, Math.max(0, detail.fraction)),
              );
            }
            hasInitialActivityBaseline = true;
          }
          recordEpubReadingProgress(
            selection.progressKey,
            detail.fraction,
            activityBaselineRef.current,
          );
          recordEpubChapterProgress(
            selection.progressKey,
            chapterIndex,
            chapterCount,
            detail.fraction,
            chapterHref,
            label,
          );
          notifyResourceProgress();
        }
        if (detail.cfi) {
          try {
            localStorage.setItem(progressKey, detail.cfi);
          } catch {
            // The current page still works when browser storage is unavailable.
          }
        }
        const metadataUpdate: {
          title: string;
          author: string;
          progress?: number;
          lastReadAt?: number;
          currentChapterHref?: string;
          currentChapterLabel?: string;
          currentChapterIndex?: number;
          chapterCount?: number;
        } = { ...metadataRef.current };
        if (typeof detail.fraction === 'number') {
          metadataUpdate.progress = Math.min(1, Math.max(0, detail.fraction));
          metadataUpdate.lastReadAt = Date.now();
        }
        if (chapterCount > 0) metadataUpdate.chapterCount = chapterCount;
        metadataUpdate.currentChapterIndex = chapterIndex;
        metadataUpdate.currentChapterHref = chapterHref;
        metadataUpdate.currentChapterLabel = label;
        saveEpubBookMetadata(selection.progressKey, metadataUpdate);
        const hierarchy = resolveTocHierarchy(
          currentToc,
          currentTocId,
          chapterHref,
        );
        ensureTocSectionByHref(flatToc);
        onChapterChange?.({
          chapterIndex,
          chapterHref,
          chapterLabel: label,
          chapterHierarchy:
            hierarchy.length > 0 ? hierarchy : label ? [label] : [],
          cfi: detail.cfi || '',
          fraction: typeof detail.fraction === 'number' ? detail.fraction : 0,
          toc: currentToc,
          tocSectionByHref: tocSectionByHrefRef.current,
        });
      };

      if (postInitTimer !== undefined) {
        window.clearTimeout(postInitTimer);
        postInitTimer = undefined;
      }
      if (deferHeavySideEffects) {
        postInitTimer = window.setTimeout(() => {
          postInitTimer = undefined;
          runSideEffects();
        }, 0);
      } else {
        runSideEffects();
      }
    };

    const onRelocate = (event: Event) => {
      const detail = (event as CustomEvent<FoliateLocation>).detail;
      if (restoringBookLocation) {
        deferredRelocation = detail;
        return;
      }
      const previous = currentLocationRef.current;
      if (
        view &&
        view === viewRef.current &&
        (detail.cfi
          ? detail.cfi !== previous.cfi
          : typeof detail.fraction === 'number' &&
            detail.fraction !== previous.fraction)
      ) {
        const dir = deskTurns.relocated(view);
        if (dir) deskRef.current?.turn(dir);
      }
      applyRelocation(detail, false);
    };
    const blockExternalLink = (event: Event) => event.preventDefault();

    const openBook = async () => {
      setLoading(true);
      setFraction(0);
      setReadingLocation(null);
      setLocationText('正在载入…');
      setError('');
      tocSectionByHrefRef.current = {};
      const cachedMetadata = loadEpubBookMetadata(selection.progressKey);
      const hasCachedCover = Boolean(cachedMetadata?.coverDataUrl);
      activityBaselineRef.current = cachedMetadata?.progress ?? 0;
      setCoverDataUrl(cachedMetadata?.coverDataUrl ?? '');
      setExpandedTocNodes(new Set());
      setActiveTocId(null);
      setActiveTocHref('');
      setPageList([]);
      const initialSettings = loadReaderSettings(selection.progressKey, theme);
      settingsOwnerKeyRef.current = selection.progressKey;
      const previousSettings = readerSettingsRef.current;
      readerSettingsRef.current = initialSettings;
      if (
        previousSettings.fontSize !== initialSettings.fontSize ||
        previousSettings.lineHeight !== initialSettings.lineHeight ||
        previousSettings.palette !== initialSettings.palette ||
        previousSettings.paletteCustom !== initialSettings.paletteCustom ||
        previousSettings.flow !== initialSettings.flow
      ) {
        setReaderSettings(initialSettings);
      }
      setIsFixedLayout(false);
      try {
        // @ts-expect-error Foliate ships as an untyped JavaScript submodule.
        await import('../../../../packages/foliate-js/view.js');
        if (cancelled || !stageRef.current) return;

        view = document.createElement('foliate-view') as FoliateViewElement;
        view.setAttribute('gap', '8%');
        view.setAttribute('max-inline-size', '760px');
        view.addEventListener('relocate', onRelocate);
        view.addEventListener('load', onViewLoad);
        view.addEventListener('create-overlay', onCreateOverlay);
        view.addEventListener('draw-annotation', onDrawAnnotation);
        view.addEventListener('show-annotation', onShowAnnotation);
        view.addEventListener('external-link', blockExternalLink);
        stageRef.current.replaceChildren(view);
        viewRef.current = view;

        await view.open(selection.source);
        const fixedLayout = Boolean(view.isFixedLayout);
        setIsFixedLayout(fixedLayout);
        applyReaderSettings(
          view,
          readerSettingsRef.current,
          theme,
          folioPaperOverrideRef.current,
        );
        const initialShellW = readerShellRef.current?.clientWidth ?? 0;
        const initialStageW =
          view.clientWidth || stageRef.current?.clientWidth || initialShellW;
        if (initialStageW > 0) {
          const initialLayout = computeEpubStageLayout(initialStageW, {
            shellWidthPx: initialShellW,
            isFixedLayout: fixedLayout,
          });
          layoutTierRef.current = initialLayout.tier;
          setFolioSpreadLayout(initialLayout.tier === 'spread');
          if (initialLayout.autoOverlayToc) {
            overlayTocModeRef.current = true;
            setSidebarOpen(false);
          }
          applyEpubResponsiveLayout(view, initialLayout);
        }
        if (cancelled) {
          view.close();
          view.remove();
          return;
        }

        const metadata = view.book?.metadata;
        const bookTitle = displayLabel(metadata?.title) || selection.title;
        const bookAuthor = displayLabel(metadata?.creator);
        metadataRef.current = { title: bookTitle, author: bookAuthor };
        setTitle(bookTitle);
        setAuthor(bookAuthor);
        const loadedToc = view.book?.toc ?? [];
        tocRef.current = loadedToc;
        setToc(loadedToc);
        setPageList(view.book?.pageList ?? []);
        const flatTocCount =
          getFlatToc(loadedToc).length || view.book?.sections?.length || 0;
        const book = view.book;

        let savedCfi = '';
        try {
          savedCfi = localStorage.getItem(progressKey) ?? '';
        } catch {
          savedCfi = '';
        }
        try {
          await view.init({ lastLocation: savedCfi || undefined });
        } catch (cause) {
          if (!savedCfi || cancelled) throw cause;
          try {
            localStorage.removeItem(progressKey);
          } catch {
            // Ignore unavailable storage.
          }
          await view.init({});
        }
        if (cancelled) return;
        restoringBookLocation = false;
        if (deferredRelocation) {
          const initialLocation = deferredRelocation;
          deferredRelocation = null;
          applyRelocation(initialLocation, true);
        } else {
          saveEpubBookMetadata(selection.progressKey, {
            title: bookTitle,
            author: bookAuthor,
            chapterCount: flatTocCount,
          });
        }
        setLoading(false);

        // Defer non-critical background enrichment (cover thumbnail if not cached
        // and full-book word-count scan) until after the reader is interactive.
        if (!hasCachedCover && book?.getCover) {
          void book
            .getCover()
            .then((cover) => (cover ? createCoverThumbnail(cover) : ''))
            .then((nextCoverDataUrl) => {
              if (!cancelled && nextCoverDataUrl) {
                setCoverDataUrl(nextCoverDataUrl);
                saveEpubBookMetadata(selection.progressKey, {
                  coverDataUrl: nextCoverDataUrl,
                });
              }
            })
            .catch(() => {
              // Books without an extractable cover keep the generated cover tile.
            });
        }
        const existingActivity = loadEpubReadingActivity(selection.progressKey);
        if (
          !existingActivity ||
          existingActivity.estimatedTotalWords === null
        ) {
          wordCountTimer = window.setTimeout(() => {
            wordCountTimer = undefined;
            if (cancelled) return;
            void estimateBookWordCount(book?.sections ?? [], cancelSignal).then(
              (totalWords) => {
                if (!cancelled) {
                  saveEpubReadingWordEstimate(
                    selection.progressKey,
                    totalWords,
                    activityBaselineRef.current,
                  );
                }
              },
            );
          }, 1500);
        }
      } catch (cause) {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? `无法打开这本 EPUB：${cause.message}`
              : '无法打开这本 EPUB，请检查文件是否完整。',
          );
          setLoading(false);
        }
      }
    };

    void openBook();
    return () => {
      cancelled = true;
      cancelSignal.cancelled = true;
      for (const rafId of overlayRafIds) {
        window.cancelAnimationFrame(rafId);
      }
      overlayRafIds.clear();
      if (wordCountTimer !== undefined) {
        window.clearTimeout(wordCountTimer);
      }
      if (postInitTimer !== undefined) {
        window.clearTimeout(postInitTimer);
      }
      if (view) {
        view.clearSearch?.();
        view.removeEventListener('relocate', onRelocate);
        view.removeEventListener('load', onViewLoad);
        view.removeEventListener('create-overlay', onCreateOverlay);
        view.removeEventListener('draw-annotation', onDrawAnnotation);
        view.removeEventListener('show-annotation', onShowAnnotation);
        view.removeEventListener('external-link', blockExternalLink);
        view.close();
        view.remove();
      }
      wheelListenerController.abort();
      documentListenerController.abort();
      if (wheelResetTimer !== undefined) {
        window.clearTimeout(wheelResetTimer);
      }
      if (footerToggleTimerRef.current !== undefined) {
        window.clearTimeout(footerToggleTimerRef.current);
        footerToggleTimerRef.current = undefined;
      }
      if (viewRef.current === view) {
        deskTurns.reset();
        viewRef.current = null;
      }
    };
  }, [selection, turnPage, deskTurns]);

  const updateReaderSettings = (next: Partial<ReaderSettings>) => {
    const updated = { ...readerSettingsRef.current, ...next };
    readerSettingsRef.current = updated;
    setReaderSettings(updated);
  };

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      stagePointerDownRef.current = null;
      return;
    }
    stagePointerDownRef.current = {
      x: event.clientX,
      y: event.clientY,
      hadSelection: Boolean(
        window.getSelection()?.toString().trim() || selectionDraftRef.current,
      ),
    };
  };

  const handleStageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (loading || event.button !== 0 || event.defaultPrevented) return;
    const down = stagePointerDownRef.current;
    stagePointerDownRef.current = null;
    if (
      down &&
      Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6
    ) {
      return;
    }
    const path = event.nativeEvent.composedPath();
    for (const node of path) {
      if (
        node instanceof Element &&
        node.matches(
          'a, button, input, textarea, select, [contenteditable], summary, details, video, audio',
        )
      ) {
        return;
      }
    }
    if (footerToggleTimerRef.current !== undefined) {
      window.clearTimeout(footerToggleTimerRef.current);
      footerToggleTimerRef.current = undefined;
    }
    if (event.detail > 1 || down?.hadSelection) return;
    const stageRect = stageRef.current?.getBoundingClientRect();
    const tapZone =
      readerSettingsRef.current.flow === 'paginated' && stageRect
        ? classifyReaderTapZone(event.clientX, stageRect.left, stageRect.width)
        : 'toggle-chrome';
    if (tapZone === 'prev' || tapZone === 'next') {
      if (
        window.getSelection()?.toString().trim() ||
        selectionDraftRef.current ||
        performance.now() - annotationClickAtRef.current < 500
      ) {
        return;
      }
      turnPage(tapZone === 'next' ? 1 : -1);
      return;
    }
    footerToggleTimerRef.current = window.setTimeout(() => {
      footerToggleTimerRef.current = undefined;
      if (
        window.getSelection()?.toString().trim() ||
        selectionDraftRef.current ||
        performance.now() - annotationClickAtRef.current < 500
      ) {
        return;
      }
      setFooterVisible((visible) => !visible);
    }, 220);
  };

  const dismissDeskDrawer = () => {
    if (!folioDeskActive || !drawerOpen) return;
    setDrawerOpen(false);
    setSearchOpen(false);
    readerShellRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && folioDeskActive && drawerOpen) {
      event.preventDefault();
      event.stopPropagation();
      dismissDeskDrawer();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      setSidebarOpen(true);
      setSearchOpen(true);
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
      return;
    }
    const target = event.target as HTMLElement;
    if (
      target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      (target.tagName === 'BUTTON' &&
        !target.closest(
          '.epub-folio-desk-pill, .epub-folio-corner-curl, .folio-desk-ribbon',
        ))
    ) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
      event.preventDefault();
      event.stopPropagation();
      toggleBookmarkAt();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (examDialogOpen) {
        setExamDialogOpen(false);
      } else if (aiAnalysisPreview) {
        dismissAiAnalysisPreview();
      } else if (selectionDraft) {
        setSelectionDraft(null);
      } else if (activeAiFootnote) {
        setActiveAiFootnote(null);
      } else if (searchOpen) {
        setSearchOpen(false);
      } else if (readerSettingsDetailsRef.current?.open) {
        readerSettingsDetailsRef.current.open = false;
      } else if (overlayTocModeRef.current && sidebarOpen) {
        setSidebarOpen(false);
      } else if (!embedded) {
        onClose();
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      turnPage(-1);
    } else if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault();
      turnPage(1);
    }
  };

  const navigateTo = (href: string) => {
    dismissDeskDrawer();
    void viewRef.current?.goTo(href).catch((cause) => {
      setError(
        cause instanceof Error
          ? `无法跳转到该章节：${cause.message}`
          : '章节跳转失败。',
      );
    });
  };

  const visibleAiAnnotation = activeAiFootnote
    ? annotations.find(
        (annotation) => annotation.id === activeAiFootnote.annotationId,
      )
    : undefined;
  const currentBookmarkExists = useMemo(
    () => Boolean(visibleBookmarkCfi(currentCfi, bookmarks)),
    [currentCfi, bookmarks],
  );

  const chapterExamPlan = useMemo(() => {
    if (!examDialogOpen) return null;
    return resolveExamSourcePlan(
      toc,
      activeTocHref || sectionHref,
      activeTocId,
      sectionIndex,
      (href) => viewRef.current?.book?.resolveHref?.(href) ?? null,
      'chapter',
    );
  }, [
    examDialogOpen,
    toc,
    activeTocHref,
    sectionHref,
    activeTocId,
    sectionIndex,
  ]);

  return (
    <div
      ref={readerShellRef}
      tabIndex={folioDeskActive ? -1 : undefined}
      className={`epub-reader${embedded ? ' is-workspace' : ''}`}
      data-theme={theme}
      data-palette={isFixedLayout ? 'light' : readerSettings.palette}
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : 'true'}
      aria-label={`EPUB 阅读器：${title}`}
      onKeyDown={handleKeyDown}
    >
      <ReaderHeader
        className="epub-reader-header"
        headingClassName="epub-reader-book-heading"
        actionsClassName="epub-reader-header-actions"
        eyebrow="LOCAL EPUB · READER"
        title={title}
        afterTitle={
          <>
            {author && <span className="epub-reader-author">{author}</span>}
            {navigationNotice && (
              <span
                className={`epub-reader-navigation-notice is-${navigationNotice.kind}`}
                role={navigationNotice.kind === 'error' ? 'alert' : 'status'}
                title={navigationNotice.message}
              >
                {navigationNotice.message}
              </span>
            )}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="epub-reader-tool"
              onClick={() => {
                setSidebarOpen(
                  !(
                    folioDeskActive &&
                    drawerOpen &&
                    sidebarSection === 'toc' &&
                    !searchOpen
                  ),
                );
                setSearchOpen(false);
                setSidebarSection('toc');
              }}
              aria-expanded={
                sidebarOpen && sidebarSection === 'toc' && !searchOpen
              }
              aria-label="打开目录"
            >
              目录
            </button>
            <button
              type="button"
              className="epub-reader-tool"
              onClick={() => {
                setSidebarOpen(true);
                setSearchOpen(true);
              }}
              aria-label="搜索本书"
            >
              搜索
            </button>
            <button
              type="button"
              className="epub-reader-tool"
              onClick={() => toggleBookmarkAt()}
              disabled={!currentCfi}
              aria-pressed={currentBookmarkExists}
              aria-label={
                currentBookmarkExists ? '移除当前位置书签' : '添加当前位置书签'
              }
            >
              {currentBookmarkExists ? '已加书签' : '书签'}
            </button>
            <button
              type="button"
              className={`epub-reader-tool${folioDesk ? ' is-folio-active' : ''}`}
              aria-pressed={folioDesk}
              onClick={() => {
                if (!folioDesk && readerSettings.flow !== 'paginated') {
                  updateReaderSettings({ flow: 'paginated' });
                }
                toggleFolioDesk();
              }}
              title={
                folioDesk
                  ? '退出精装书桌视图，恢复纯净平面排版'
                  : '开启精装实体书桌视图（保留全部划词批注、脚注与双语翻译）'
              }
              aria-label="切换精装书桌视图"
            >
              精装书桌
            </button>
            <button
              type="button"
              className="epub-reader-tool"
              onClick={() => {
                setSidebarOpen(true);
                window.requestAnimationFrame(() => {
                  if (readerSettingsDetailsRef.current)
                    readerSettingsDetailsRef.current.open = true;
                });
              }}
              aria-label="打开阅读设置"
            >
              阅读设置
            </button>
            <details className="epub-reader-study-menu">
              <summary className="epub-reader-tool">学习工具</summary>
              <div className="epub-reader-study-menu-panel">
                <ResourceTaskLinks
                  kind="ebook"
                  identity={selection.progressKey}
                  bookId={
                    selection.bookId || epubBookIdentity(selection.relativePath)
                  }
                  onOpenTask={onOpenTask}
                />
                <button
                  type="button"
                  className="epub-reader-tool"
                  onClick={() =>
                    onCreateTask({ href: sectionHref, label: chapterTitle })
                  }
                  disabled={loading}
                  title="将当前章节加入任务工作台"
                >
                  添加任务
                </button>
                <button
                  type="button"
                  className="epub-reader-tool epub-reader-exam-generate"
                  onClick={() => {
                    if (!examDraft && !unsavedExam) {
                      setExamQuestionCount('10');
                      setExamScope('section');
                      setExamMix(
                        defaultExamMix(
                          10,
                          /\bC\b|C语言|C Primer/iu.test(title),
                        ),
                      );
                      setExamDifficulty('medium');
                      setExamError('');
                    }
                    setExamDialogOpen(true);
                  }}
                  disabled={loading || examGenerating}
                  title="根据当前阅读段落生成试卷"
                >
                  {unsavedExam ? '重试保存试卷' : '生成试卷'}
                </button>
                {translating ? (
                  <button
                    type="button"
                    className="epub-reader-tool epub-reader-bilingual-btn is-translating"
                    disabled
                    title={`正在逐段翻译本章（${transProgress.done}/${transProgress.total}）`}
                  >
                    <span
                      className="epub-reader-bilingual-spinner"
                      aria-hidden="true"
                    />
                    翻译中 {transProgress.done}/{transProgress.total}
                  </button>
                ) : !hasTranslation ? (
                  <button
                    type="button"
                    className="epub-reader-tool epub-reader-bilingual-btn"
                    onClick={() => void startTranslateCurrentChapter()}
                    disabled={loading}
                    title="翻译当前章节（逐段双语对照，自动本地持久化保存）"
                  >
                    <span
                      className="epub-reader-bilingual-icon"
                      aria-hidden="true"
                    >
                      文/A
                    </span>
                    翻译本章
                  </button>
                ) : (
                  <div className="epub-reader-bilingual-group">
                    <button
                      type="button"
                      className={`epub-reader-tool epub-reader-bilingual-btn ${bilingualActive ? 'is-active' : ''}`}
                      onClick={toggleBilingualMode}
                      title={
                        bilingualActive
                          ? '隐藏双语对照译文'
                          : '显示双语对照译文'
                      }
                    >
                      <span
                        className="epub-reader-bilingual-icon"
                        aria-hidden="true"
                      >
                        文/A
                      </span>
                      双语 · {bilingualActive ? '开' : '关'}
                    </button>
                    <details
                      className="epub-reader-bilingual-menu"
                      ref={bilingualMenuRef}
                    >
                      <summary
                        className="epub-reader-tool epub-reader-bilingual-menu-trigger"
                        title="译文管理选项"
                        aria-label="译文管理选项"
                      >
                        ▾
                      </summary>
                      <div className="epub-reader-bilingual-dropdown">
                        <button
                          type="button"
                          onClick={() => {
                            bilingualMenuRef.current?.removeAttribute('open');
                            void startTranslateCurrentChapter(true);
                          }}
                        >
                          重新翻译本章
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            bilingualMenuRef.current?.removeAttribute('open');
                            void handleCopyChapterTranslation();
                          }}
                        >
                          复制本章译文
                        </button>
                        <button
                          type="button"
                          className="is-danger"
                          onClick={() => {
                            bilingualMenuRef.current?.removeAttribute('open');
                            void handleClearChapterTranslation();
                          }}
                        >
                          清除本章译文
                        </button>
                      </div>
                    </details>
                  </div>
                )}
              </div>
            </details>
            <button
              type="button"
              className="epub-reader-close"
              onClick={onClose}
              aria-label="关闭阅读器"
              title="关闭阅读器（Esc）"
            >
              ×
            </button>
          </>
        }
      />

      <div
        className={`epub-reader-layout${sidebarOpen ? '' : ' is-toc-closed'}${folioDeskActive ? ' is-desk-layout' : ''}`}
      >
        {folioDeskActive && drawerOpen && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="收起书桌侧栏"
            className="epub-desk-dismiss"
            onClick={dismissDeskDrawer}
          />
        )}
        {sidebarOpen && (
          <aside
            className="epub-reader-toc epub-reader-sidebar"
            aria-label="电子书侧栏"
          >
            <div className="epub-reader-side-book">
              {coverDataUrl ? (
                <img src={coverDataUrl} alt={`${title}封面`} />
              ) : (
                <div
                  className="epub-reader-side-cover-fallback"
                  aria-hidden="true"
                >
                  <ReaderIcon name="book" />
                </div>
              )}
              <div className="epub-reader-side-book-meta">
                <strong title={title}>{title}</strong>
                <span title={author || '作者未知'}>{author || '作者未知'}</span>
                <div
                  className="epub-reader-side-progress"
                  aria-label={`当前阅读进度 ${Math.round(fraction * 100)}%`}
                >
                  <span className="epub-reader-side-progress-track">
                    <i style={{ width: `${Math.round(fraction * 100)}%` }} />
                  </span>
                  <em>{Math.round(fraction * 100)}%</em>
                </div>
              </div>
              <details className="epub-reader-side-book-info">
                <summary aria-label="书籍信息" title="书籍信息">
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="8" r="6" />
                    <path d="M8 7.2v3.6" />
                    <circle
                      cx="8"
                      cy="5.1"
                      r="0.7"
                      fill="currentColor"
                      stroke="none"
                    />
                  </svg>
                </summary>
                <div>
                  <strong>{title}</strong>
                  {author && <span>{author}</span>}
                  {chapterTitle && <small>{chapterTitle}</small>}
                  <small>{locationText}</small>
                </div>
              </details>
            </div>
            <div
              className="epub-reader-sidebar-tools"
              role="toolbar"
              aria-label="阅读操作"
            >
              <button
                type="button"
                className="epub-reader-sidebar-icon"
                aria-label="收起目录侧栏"
                title="收起目录侧栏"
                onClick={() => setSidebarOpen(false)}
              >
                <ReaderIcon name="panel" />
              </button>
              <button
                type="button"
                className={`epub-reader-sidebar-icon${searchOpen ? ' is-active' : ''}`}
                aria-label="全文查找"
                aria-expanded={searchOpen}
                title="全文查找（Ctrl+F）"
                onClick={() => setSearchOpen((open) => !open)}
              >
                <ReaderIcon name="search" />
              </button>
              <details
                className="epub-reader-settings"
                ref={readerSettingsDetailsRef}
              >
                <summary
                  className="epub-reader-sidebar-icon"
                  aria-label="阅读设置"
                  title="阅读设置"
                >
                  <ReaderIcon name="menu" />
                </summary>
                <div className="epub-reader-settings-panel">
                  <div className="epub-reader-setting-row">
                    <span className="epub-reader-setting-label">字号</span>
                    <div className="epub-reader-stepper">
                      <button
                        type="button"
                        aria-label="缩小字号"
                        disabled={
                          isFixedLayout ||
                          readerSettings.fontSize <= MIN_READER_FONT_SIZE
                        }
                        onClick={() =>
                          updateReaderSettings({
                            fontSize: Math.max(
                              MIN_READER_FONT_SIZE,
                              readerSettings.fontSize - 1,
                            ),
                          })
                        }
                      >
                        −
                      </button>
                      <output>{readerSettings.fontSize}px</output>
                      <button
                        type="button"
                        aria-label="增大字号"
                        disabled={
                          isFixedLayout ||
                          readerSettings.fontSize >= MAX_READER_FONT_SIZE
                        }
                        onClick={() =>
                          updateReaderSettings({
                            fontSize: Math.min(
                              MAX_READER_FONT_SIZE,
                              readerSettings.fontSize + 1,
                            ),
                          })
                        }
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="epub-reader-setting-row">
                    <span className="epub-reader-setting-label">行距</span>
                    <div
                      className="epub-reader-segmented"
                      role="radiogroup"
                      aria-label="行距"
                    >
                      {(
                        [
                          [1.4, '紧凑'],
                          [1.6, '标准'],
                          [1.8, '宽松'],
                          [2, '加宽'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          role="radio"
                          aria-checked={readerSettings.lineHeight === val}
                          className={
                            readerSettings.lineHeight === val ? 'is-active' : ''
                          }
                          disabled={isFixedLayout}
                          onClick={() =>
                            updateReaderSettings({ lineHeight: val })
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="epub-reader-setting-row">
                    <span className="epub-reader-setting-label">底色</span>
                    <div
                      className="epub-reader-palette-group"
                      role="radiogroup"
                      aria-label="页面底色"
                    >
                      {(
                        [
                          ['auto', '跟随', 'is-auto'],
                          ['light', '纸白', 'is-light'],
                          ['sepia', '暖纸', 'is-sepia'],
                          ['dark', '深色', 'is-dark'],
                        ] as const
                      ).map(([value, label, swatchClass]) => {
                        const activeKey = readerSettings.paletteCustom
                          ? readerSettings.palette
                          : 'auto';
                        const active = activeKey === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`epub-reader-palette-chip${active ? ' is-active' : ''}`}
                            disabled={isFixedLayout}
                            title={
                              value === 'auto'
                                ? `跟随当前主题（${theme === 'light' ? '纸白' : '深色'}）`
                                : label
                            }
                            onClick={() => {
                              if (value === 'auto') {
                                updateReaderSettings({
                                  palette: defaultPaletteForTheme(theme),
                                  paletteCustom: false,
                                });
                              } else {
                                updateReaderSettings({
                                  palette: value as ReaderPalette,
                                  paletteCustom: true,
                                });
                              }
                            }}
                          >
                            <i
                              className={`epub-reader-swatch ${swatchClass}`}
                              aria-hidden="true"
                            />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="epub-reader-setting-row">
                    <span className="epub-reader-setting-label">翻页</span>
                    <div
                      className="epub-reader-segmented"
                      role="radiogroup"
                      aria-label="翻页方式"
                    >
                      {(
                        [
                          ['paginated', '分页'],
                          ['scrolled', '连续滚动'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          role="radio"
                          aria-checked={readerSettings.flow === val}
                          className={
                            readerSettings.flow === val ? 'is-active' : ''
                          }
                          onClick={() => updateReaderSettings({ flow: val })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {readerSettings.flow === 'paginated' && (
                    <div className="epub-reader-setting-row">
                      <span className="epub-reader-setting-label">动效</span>
                      <div
                        className="epub-reader-segmented"
                        role="radiogroup"
                        aria-label="翻页动效风格"
                      >
                        {PAGE_TURN_STYLES.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={turnStyle === opt.id}
                            className={turnStyle === opt.id ? 'is-active' : ''}
                            title={opt.description}
                            onClick={() => selectTurnStyle(opt.id)}
                          >
                            {opt.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {isFixedLayout && (
                    <p className="epub-reader-settings-hint">
                      这本书使用固定版式，字号、行距和底色由书籍页面决定。
                    </p>
                  )}
                  <div className="epub-reader-settings-foot">
                    <button
                      type="button"
                      className="epub-reader-settings-reset"
                      onClick={() =>
                        updateReaderSettings({
                          ...DEFAULT_READER_SETTINGS,
                          palette: defaultPaletteForTheme(theme),
                          paletteCustom: false,
                        })
                      }
                    >
                      恢复默认设置
                    </button>
                  </div>
                </div>
              </details>
              <button
                type="button"
                className={`epub-reader-sidebar-icon${currentBookmarkExists ? ' is-active' : ''}`}
                aria-label={
                  currentBookmarkExists
                    ? '移除当前位置书签'
                    : '添加当前位置书签'
                }
                aria-pressed={currentBookmarkExists}
                title={
                  currentBookmarkExists
                    ? '移除当前位置书签'
                    : '添加当前位置书签'
                }
                disabled={!currentCfi}
                onClick={() => toggleBookmarkAt()}
              >
                <ReaderIcon name="bookmark" />
              </button>
              {searchOpen && (
                <div className="epub-reader-search-panel">
                  <form
                    className="epub-reader-search-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void searchBook(searchQuery);
                    }}
                  >
                    <label htmlFor="epub-reader-search-input">全文查找</label>
                    <div>
                      <input
                        id="epub-reader-search-input"
                        ref={searchInputRef}
                        value={searchQuery}
                        maxLength={120}
                        onChange={(event) => {
                          searchRequestRef.current += 1;
                          viewRef.current?.clearSearch?.();
                          setSearchBusy(false);
                          setSearchResults([]);
                          setSearchProgress(0);
                          setSearchError('');
                          setSearchQuery(event.target.value);
                        }}
                        placeholder="输入要查找的文字"
                      />
                      <button
                        type="submit"
                        disabled={searchBusy || !searchQuery.trim()}
                      >
                        查找
                      </button>
                    </div>
                  </form>
                  {searchBusy && (
                    <p className="epub-reader-search-status" role="status">
                      正在搜索全书… {searchProgress}%
                    </p>
                  )}
                  {searchError && (
                    <p className="epub-reader-search-error" role="alert">
                      {searchError}
                    </p>
                  )}
                  {!searchBusy &&
                    searchQuery.trim() &&
                    searchResults.length === 0 &&
                    !searchError && (
                      <p className="epub-reader-search-status">没有匹配内容</p>
                    )}
                  <div
                    className="epub-reader-search-results"
                    aria-label="查找结果"
                  >
                    {searchResults.map((result, index) => (
                      <button
                        type="button"
                        key={`${result.cfi}-${index}`}
                        onClick={() => {
                          void viewRef.current
                            ?.goTo(result.cfi)
                            .then(() => {
                              setSearchOpen(false);
                              dismissDeskDrawer();
                            })
                            .catch((cause) => {
                              setSearchError(
                                cause instanceof Error
                                  ? `无法跳转到查找结果：${cause.message}`
                                  : '无法跳转到查找结果。',
                              );
                            });
                        }}
                      >
                        {result.label && <strong>{result.label}</strong>}
                        <span>{result.excerpt || `匹配项 ${index + 1}`}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div
              className="epub-reader-sidebar-tabs is-bottom-nav"
              role="tablist"
              aria-label="阅读器侧栏"
            >
              <button
                type="button"
                role="tab"
                id="epub-reader-toc-tab"
                aria-selected={sidebarSection === 'toc'}
                aria-controls="epub-reader-toc-panel"
                aria-label="目录"
                title="目录"
                className={sidebarSection === 'toc' ? 'is-active' : ''}
                onClick={() => setSidebarSection('toc')}
              >
                <ReaderIcon name="toc" />
              </button>
              <button
                type="button"
                role="tab"
                id="epub-reader-annotations-tab"
                aria-selected={sidebarSection === 'annotations'}
                aria-controls="epub-reader-annotations-panel"
                aria-label={`标注 ${annotations.length}`}
                title={`标注 ${annotations.length}`}
                className={sidebarSection === 'annotations' ? 'is-active' : ''}
                onClick={() => setSidebarSection('annotations')}
              >
                <ReaderIcon name="notes" />
                <span>{annotations.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                id="epub-reader-bookmarks-tab"
                aria-selected={sidebarSection === 'bookmarks'}
                aria-controls="epub-reader-bookmarks-panel"
                aria-label={`书签 ${bookmarks.length}`}
                title={`书签 ${bookmarks.length}`}
                className={sidebarSection === 'bookmarks' ? 'is-active' : ''}
                onClick={() => setSidebarSection('bookmarks')}
              >
                <ReaderIcon name="bookmark" />
                <span>{bookmarks.length}</span>
              </button>
            </div>
            {sidebarSection === 'toc' ? (
              <div
                className="epub-reader-sidebar-content"
                id="epub-reader-toc-panel"
                role="tabpanel"
                aria-labelledby="epub-reader-toc-tab"
              >
                <div className="epub-reader-toc-heading">目录</div>
                <EpubTocPanel
                  toc={toc}
                  activeId={activeTocId}
                  activeHref={activeTocHref}
                  expanded={expandedTocNodes}
                  pageLabels={pageLabelsByHref}
                  onNavigate={navigateTo}
                  onToggle={(key) =>
                    setExpandedTocNodes((previous) => {
                      const next = new Set(previous);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                  onSetExpanded={setExpandedTocNodes}
                />
              </div>
            ) : sidebarSection === 'annotations' ? (
              <div
                className="epub-reader-sidebar-content epub-reader-annotation-content"
                id="epub-reader-annotations-panel"
                role="tabpanel"
                aria-labelledby="epub-reader-annotations-tab"
              >
                <div className="epub-reader-annotation-heading">
                  <div className="epub-reader-annotation-title-row">
                    <strong>
                      {sidebarAnnotationFilter === 'footnotes'
                        ? '书内脚注'
                        : '标注与脚注'}
                    </strong>
                    <div
                      className="epub-reader-annotation-filter"
                      role="group"
                      aria-label="筛选标注类型"
                    >
                      <button
                        type="button"
                        className={
                          sidebarAnnotationFilter === 'all' ? 'is-active' : ''
                        }
                        onClick={() => setSidebarAnnotationFilter('all')}
                      >
                        全部 {annotations.length}
                      </button>
                      <button
                        type="button"
                        className={
                          sidebarAnnotationFilter === 'footnotes'
                            ? 'is-active'
                            : ''
                        }
                        onClick={() => setSidebarAnnotationFilter('footnotes')}
                      >
                        仅脚注{' '}
                        {
                          annotations.filter((a) =>
                            Boolean(a.note.trim() || a.aiAnalysis?.trim()),
                          ).length
                        }
                      </button>
                    </div>
                  </div>
                  <span>选中文字后可添加手写或 AI 脚注</span>
                </div>
                {(() => {
                  const displayedAnnotations =
                    sidebarAnnotationFilter === 'footnotes'
                      ? annotations.filter((a) =>
                          Boolean(a.note.trim() || a.aiAnalysis?.trim()),
                        )
                      : annotations;
                  return displayedAnnotations.length ? (
                    <div className="epub-reader-annotation-list">
                      {displayedAnnotations.map((annotation) => (
                        <article
                          className={`epub-reader-annotation-row${activeAnnotationId === annotation.id ? ' is-active' : ''}`}
                          key={annotation.id}
                        >
                          <button
                            type="button"
                            className="epub-reader-annotation-jump"
                            onClick={() => {
                              setActiveAnnotationId(annotation.id);
                              dismissDeskDrawer();
                              void viewRef.current
                                ?.showAnnotation?.({ value: annotation.cfi })
                                .catch(
                                  () =>
                                    void viewRef.current?.goTo(annotation.cfi),
                                );
                            }}
                          >
                            <div className="epub-reader-annotation-meta">
                              <i
                                className="epub-reader-annotation-color"
                                style={{
                                  backgroundColor: annotationDisplayColor(
                                    annotation.color,
                                  ),
                                }}
                                title={annotation.color}
                              />
                              <small>
                                {annotation.label || '标注'} ·{' '}
                                {ANNOTATION_STYLES.find(
                                  (option) => option.value === annotation.style,
                                )?.label ?? '高亮'}{' '}
                                · {Math.round(annotation.fraction * 100)}%
                              </small>
                              {(annotation.note.trim() ||
                                annotation.aiAnalysis?.trim()) && (
                                <span className="epub-reader-footnote-pill">
                                  脚注
                                </span>
                              )}
                            </div>
                            <span>{annotation.text}</span>
                            {annotation.note && <em>{annotation.note}</em>}
                            {annotation.aiAnalysis && (
                              <div className="epub-reader-annotation-ai">
                                <strong>AI 脚注</strong>
                                <span>{annotation.aiAnalysis}</span>
                              </div>
                            )}
                          </button>
                          <div className="epub-reader-annotation-actions">
                            <button
                              type="button"
                              onClick={() => beginEditAnnotation(annotation)}
                            >
                              {editingAnnotationId === annotation.id
                                ? '编辑中'
                                : '编辑脚注'}
                            </button>
                            {onWriteFootnoteToNote &&
                              (annotation.note.trim() ||
                                annotation.aiAnalysis?.trim()) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    emitWriteFootnoteToNote(annotation)
                                  }
                                  title="追加到右侧本章 Markdown 笔记的脚注区块"
                                >
                                  写入笔记
                                </button>
                              )}
                            <button
                              type="button"
                              aria-label={`删除标注 ${annotation.text.slice(0, 24)}`}
                              onClick={() => removeAnnotation(annotation)}
                            >
                              删除
                            </button>
                          </div>
                          {editingAnnotationId === annotation.id && (
                            <form
                              className="epub-reader-annotation-editor"
                              onSubmit={(event) => {
                                event.preventDefault();
                                saveEditedAnnotation(annotation);
                              }}
                            >
                              <textarea
                                aria-label="编辑标注笔记"
                                value={editingNoteDraft}
                                maxLength={2000}
                                rows={3}
                                placeholder="为这段文字写一条笔记…"
                                onChange={(event) =>
                                  setEditingNoteDraft(event.target.value)
                                }
                              />
                              <div>
                                <button type="submit">保存</button>
                                <button
                                  type="button"
                                  onClick={() => setEditingAnnotationId('')}
                                >
                                  取消
                                </button>
                              </div>
                            </form>
                          )}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="epub-reader-search-status">
                      {sidebarAnnotationFilter === 'footnotes'
                        ? '还没有带内容的书内脚注'
                        : '还没有标注'}
                    </p>
                  );
                })()}
              </div>
            ) : (
              <div
                className="epub-reader-sidebar-content epub-reader-annotation-content epub-reader-bookmark-content"
                id="epub-reader-bookmarks-panel"
                role="tabpanel"
                aria-labelledby="epub-reader-bookmarks-tab"
              >
                <div className="epub-reader-annotation-heading">
                  <strong>书签</strong>
                  <span>保存并返回书中的位置</span>
                </div>
                <button
                  type="button"
                  className={`epub-reader-bookmark-add${currentBookmarkExists ? ' is-saved' : ''}`}
                  disabled={!currentCfi}
                  aria-pressed={currentBookmarkExists}
                  onClick={() => toggleBookmarkAt()}
                >
                  {currentBookmarkExists
                    ? '移除当前位置书签'
                    : '添加当前位置书签'}
                </button>
                {bookmarks.length ? (
                  <div className="epub-reader-bookmark-list">
                    {bookmarks.map((bookmark) => (
                      <div
                        className="epub-reader-bookmark-row"
                        key={bookmark.cfi}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            dismissDeskDrawer();
                            void viewRef.current?.goTo(bookmark.cfi);
                          }}
                        >
                          <strong>{bookmark.label || '书签'}</strong>
                          <small>{Math.round(bookmark.fraction * 100)}%</small>
                        </button>
                        <button
                          type="button"
                          className="epub-reader-bookmark-rename"
                          aria-label={`重命名书签 ${bookmark.label || ''}`}
                          onClick={() => beginRenameBookmark(bookmark)}
                        >
                          改名
                        </button>
                        <button
                          type="button"
                          className="epub-reader-bookmark-remove"
                          aria-label={`删除书签 ${bookmark.label || ''}`}
                          onClick={() => removeBookmark(bookmark.cfi)}
                        >
                          ×
                        </button>
                        {editingBookmarkCfi === bookmark.cfi && (
                          <form
                            className="epub-reader-bookmark-editor"
                            onSubmit={(event) => {
                              event.preventDefault();
                              saveBookmarkLabel(bookmark.cfi);
                            }}
                          >
                            <input
                              autoFocus
                              aria-label="书签名称"
                              value={editingBookmarkLabel}
                              maxLength={80}
                              onChange={(event) =>
                                setEditingBookmarkLabel(event.target.value)
                              }
                            />
                            <button
                              type="submit"
                              disabled={!editingBookmarkLabel.trim()}
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingBookmarkCfi('')}
                            >
                              取消
                            </button>
                          </form>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="epub-reader-search-status">暂时没有书签</p>
                )}
              </div>
            )}
          </aside>
        )}

        <section
          className={`epub-reader-main${footerVisible ? ' has-footer' : ''}${folioDeskActive ? ' is-folio-desk' : ''}`}
          data-folio-lighting={folioDeskActive ? folioLighting : undefined}
          style={
            folioDeskActive && folioPaperOverride
              ? ({
                  '--folio-cloth': folioCloth.cloth,
                  '--folio-paper-bg': folioPaperOverride.background,
                } as CSSProperties)
              : undefined
          }
          aria-label="书籍内容"
        >
          <div
            className="epub-reader-stage"
            ref={stageRef}
            onPointerDown={handleStagePointerDown}
            onClick={handleStageClick}
          />
          {folioDeskActive && (
            <FolioEpubBookShell
              turns={deskTurns}
              isSpread={folioSpreadLayout}
              title={title}
              chapter={chapterTitle}
              bookmarked={currentBookmarkExists}
              canBookmark={!!currentCfi && !loading && !error}
              onBookmark={toggleBookmarkAt}
              fraction={Math.round(fraction * 100) / 100}
              lighting={folioLighting}
              darkPaper={folioDarkPaper}
              turnStyle={turnStyle}
              ref={deskRef}
              onTurnPage={turnPage}
              onSelectLighting={selectFolioLighting}
              onToggleDarkPaper={toggleFolioDarkPaper}
              onSelectTurnStyle={selectTurnStyle}
            />
          )}
          {selectionDraft && !loading && (
            <div
              ref={selectionToolbarRef}
              className={`epub-reader-selection-toolbar${noteComposerOpen ? ' is-composing' : ''}`}
              data-quote-size={
                selectionDraft.text.length > 180
                  ? 'lg'
                  : selectionDraft.text.length > 72
                    ? 'md'
                    : 'sm'
              }
              data-expanded={selectionToolsExpanded ? 'true' : 'false'}
              style={{
                left: `${selectionToolbarPosition?.left ?? selectionDraft.left}px`,
                top: `${selectionToolbarPosition?.top ?? selectionDraft.top}px`,
              }}
              role="toolbar"
              aria-label="文字标注工具"
            >
              <span className="epub-reader-selection-quote">
                <span className="epub-reader-selection-quote-text">
                  {selectionDraft.text}
                </span>
                <small className="epub-reader-selection-quote-count">
                  已选 {selectionDraft.text.length} 字
                </small>
              </span>
              <div
                className="epub-reader-selection-styles"
                role="group"
                aria-label="标注样式"
              >
                {ANNOTATION_STYLES.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    className={
                      selectedAnnotationStyle === option.value
                        ? 'is-active'
                        : ''
                    }
                    aria-pressed={selectedAnnotationStyle === option.value}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setSelectedAnnotationStyle(option.value)}
                    title={option.label}
                  >
                    <span aria-hidden="true">{option.symbol}</span>
                    {option.label}
                  </button>
                ))}
              </div>
              <div
                className="epub-reader-selection-colors"
                role="group"
                aria-label="标注颜色"
              >
                <span>颜色</span>
                {ANNOTATION_COLORS.map((color) => (
                  <button
                    type="button"
                    key={color.value}
                    className={
                      selectedAnnotationColor === color.value ? 'is-active' : ''
                    }
                    style={{ backgroundColor: color.value }}
                    aria-label={`${color.label}标注颜色`}
                    aria-pressed={selectedAnnotationColor === color.value}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setSelectedAnnotationColor(color.value)}
                    title={color.label}
                  />
                ))}
              </div>
              <div className="epub-reader-selection-actions">
                <button
                  type="button"
                  className="epub-reader-selection-apply"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => saveSelectedAnnotation()}
                >
                  应用标注
                </button>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setNoteComposerOpen(true)}
                  title="为选中内容添加书内脚注或手写笔记"
                >
                  添加脚注
                </button>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(selectionDraft.text)
                      .then(() => setSelectionCopyStatus('已复制选中文字'))
                      .catch(() =>
                        setSelectionCopyStatus('复制失败，请使用 Ctrl+C'),
                      );
                  }}
                >
                  复制
                </button>
                <button
                  type="button"
                  aria-expanded={selectionToolsExpanded}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    setSelectionToolsExpanded((expanded) => !expanded)
                  }
                >
                  {selectionToolsExpanded ? '收起' : '更多'}
                </button>
                <button
                  type="button"
                  className="epub-reader-selection-ai epub-reader-selection-extra"
                  disabled={aiAnalysisBusy}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void analyzeSelectedText()}
                  title="将选中文字和附近上下文发送至当前 AI 服务"
                  aria-label="AI 分析；将选中文字和附近段落发送至当前 AI 服务"
                >
                  {aiAnalysisBusy ? '分析中…' : 'AI 分析'}
                </button>
                <button
                  type="button"
                  className="epub-reader-selection-extra"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={wakeAi}
                  title="在右侧终端中向 AI 提问，并可为此选区提议脚注"
                >
                  问终端 AI
                </button>
                {onSendSelectionToCodeLab &&
                  (['python', 'c', 'cpp'] as const).map((codeLanguage) => (
                    <button
                      key={codeLanguage}
                      type="button"
                      className="epub-reader-selection-extra"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        onSendSelectionToCodeLab(
                          codeLanguage,
                          selectionDraft.text,
                          {
                            kind: 'epub',
                            title,
                            locator:
                              selectionDraft.label ||
                              `章节 ${selectionDraft.sectionIndex + 1}`,
                            reference: selectionDraft.cfi,
                          },
                        );
                        setSelectionDraft(null);
                      }}
                      title="把选中代码连同书籍章节定位发送到实验本"
                    >
                      {codeLanguage === 'python'
                        ? '送入 Python'
                        : codeLanguage === 'cpp'
                          ? '送入 C++'
                          : '送入 C'}
                    </button>
                  ))}
                <button
                  type="button"
                  className="epub-reader-selection-dismiss"
                  aria-label="关闭标注工具"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={clearSelectionDraft}
                >
                  ×
                </button>
              </div>
              {selectionCopyStatus && (
                <small
                  className="epub-reader-selection-copy-status"
                  role="status"
                >
                  {selectionCopyStatus}
                </small>
              )}
              <div
                className="epub-reader-ai-format-bar"
                role="group"
                aria-label="AI 分析返回形式"
              >
                <span className="epub-reader-ai-format-label">形式</span>
                {AI_RESPONSE_FORMATS.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    className={
                      aiResponseFormat === option.value ? 'is-active' : ''
                    }
                    aria-pressed={aiResponseFormat === option.value}
                    title={option.hint}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setAiResponseFormat(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <form
                className="epub-reader-ai-prompt-bar"
                onSubmit={(event) => {
                  event.preventDefault();
                  void analyzeSelectedText(aiResponseFormat, aiCustomQuestion);
                }}
              >
                <input
                  type="text"
                  value={aiCustomQuestion}
                  maxLength={500}
                  placeholder="输入想提问的内容（留空则按所选形式直接分析）…"
                  aria-label="自定义 AI 分析提问内容"
                  onChange={(event) => setAiCustomQuestion(event.target.value)}
                />
                <button
                  type="submit"
                  disabled={aiAnalysisBusy}
                  onMouseDown={(event) => event.preventDefault()}
                >
                  {aiAnalysisBusy
                    ? '生成中…'
                    : aiCustomQuestion.trim()
                      ? '提问'
                      : '分析'}
                </button>
              </form>
              <small className="epub-reader-ai-disclosure">
                AI 分析会发送选区与附近段落 · 可切换返回形式或输入具体问题
              </small>
              {noteComposerOpen && (
                <form
                  className="epub-reader-selection-note"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const anchorLeft = selectionDraft.anchorLeft;
                    const anchorTop = selectionDraft.anchorTop;
                    const saved = saveSelectedAnnotation(
                      selectedAnnotationStyle,
                      noteDraft,
                    );
                    if (saved && saved.note.trim()) {
                      setActiveAnnotationId(saved.id);
                      setPopoverEditingNote(false);
                      setActiveAiFootnote({
                        annotationId: saved.id,
                        cfi: saved.cfi,
                        sectionIndex: saved.sectionIndex,
                        ...notePositionForPoint(anchorLeft, anchorTop),
                      });
                    }
                  }}
                >
                  <textarea
                    autoFocus
                    aria-label="书内脚注内容"
                    value={noteDraft}
                    maxLength={2000}
                    rows={3}
                    placeholder="写下这段文字的书内脚注、释义或思考笔记…"
                    onChange={(event) => setNoteDraft(event.target.value)}
                  />
                  <div>
                    <button type="submit">保存脚注</button>
                    <button
                      type="button"
                      onClick={() => {
                        setNoteComposerOpen(false);
                        setNoteDraft('');
                      }}
                    >
                      取消
                    </button>
                  </div>
                </form>
              )}
              {aiAnalysisError && (
                <p className="epub-reader-ai-error" role="alert">
                  {aiAnalysisError}
                </p>
              )}
            </div>
          )}
          {aiAnalysisPreview &&
            selectionDraft?.cfi === aiAnalysisPreview.cfi && (
              <aside
                className="epub-reader-ai-footnote is-preview"
                style={notePositionForPoint(
                  aiAnalysisPreview.left,
                  aiAnalysisPreview.top,
                )}
                aria-label="AI 分析预览"
              >
                <div className="epub-reader-ai-footnote-heading">
                  <strong>
                    AI 分析预览
                    {aiAnalysisPreview.format ? (
                      <span className="epub-reader-ai-mode-badge">
                        {
                          AI_RESPONSE_FORMATS.find(
                            (item) => item.value === aiAnalysisPreview.format,
                          )?.label
                        }
                      </span>
                    ) : null}
                  </strong>
                  <button
                    type="button"
                    aria-label="关闭 AI 分析预览"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={dismissAiAnalysisPreview}
                  >
                    ×
                  </button>
                </div>
                {aiAnalysisPreview.source !== 'cli' && (
                  <div
                    className="epub-reader-ai-format-bar is-in-footnote"
                    role="group"
                    aria-label="切换脚注返回形式"
                  >
                    {AI_RESPONSE_FORMATS.map((option) => (
                      <button
                        type="button"
                        key={option.value}
                        disabled={aiAnalysisBusy}
                        className={
                          (aiAnalysisPreview.format ?? aiResponseFormat) ===
                          option.value
                            ? 'is-active'
                            : ''
                        }
                        title={`切换为「${option.label}」并重新生成：${option.hint}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() =>
                          void analyzeSelectedText(
                            option.value,
                            aiCustomQuestion,
                          )
                        }
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                )}
                {aiAnalysisPreview.question && (
                  <div className="epub-reader-ai-question-echo">
                    <span>提问：</span>
                    <strong>{aiAnalysisPreview.question}</strong>
                  </div>
                )}
                <div className="epub-reader-ai-footnote-body">
                  {renderAiFootnoteContent(aiAnalysisPreview.text)}
                </div>
                {aiAnalysisPreview.source !== 'cli' && (
                  <form
                    className="epub-reader-ai-prompt-bar is-in-footnote"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void analyzeSelectedText(
                        aiResponseFormat,
                        aiCustomQuestion,
                      );
                    }}
                  >
                    <input
                      type="text"
                      value={aiCustomQuestion}
                      maxLength={500}
                      placeholder="更改提问内容或继续追问（按 Enter 重新生成）…"
                      aria-label="在脚注内更改提问内容"
                      onChange={(event) =>
                        setAiCustomQuestion(event.target.value)
                      }
                    />
                    <button
                      type="submit"
                      disabled={aiAnalysisBusy}
                      onMouseDown={(event) => event.preventDefault()}
                    >
                      {aiAnalysisBusy ? '生成中…' : '重新提问'}
                    </button>
                  </form>
                )}
                <small>
                  {aiAnalysisPreview.source === 'cli'
                    ? '来自终端 AI 的脚注提案；确认后写入本书标注。'
                    : '选区与附近上下文已发送至当前 AI 服务。'}
                </small>
                <div className="epub-reader-ai-footnote-actions">
                  <button
                    type="button"
                    className="is-primary"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={saveAiAnalysisAsFootnote}
                  >
                    保存为脚注
                  </button>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={dismissAiAnalysisPreview}
                  >
                    取消
                  </button>
                </div>
              </aside>
            )}
          {visibleAiAnnotation &&
            (visibleAiAnnotation.note.trim() ||
              visibleAiAnnotation.aiAnalysis?.trim()) &&
            activeAiFootnote && (
              <aside
                className="epub-reader-ai-footnote is-saved"
                style={{
                  left: `${activeAiFootnote.left}px`,
                  top: `${activeAiFootnote.top}px`,
                  width: `${activeAiFootnote.width}px`,
                }}
                aria-label="书内脚注"
              >
                <div className="epub-reader-ai-footnote-heading">
                  <strong>
                    {visibleAiAnnotation.note.trim() &&
                    visibleAiAnnotation.aiAnalysis?.trim()
                      ? '书内脚注 + AI'
                      : visibleAiAnnotation.aiAnalysis?.trim()
                        ? 'AI 脚注'
                        : '书内脚注'}
                  </strong>
                  <button
                    type="button"
                    aria-label="收起脚注"
                    onClick={() => {
                      setPopoverEditingNote(false);
                      setActiveAiFootnote(null);
                    }}
                  >
                    ×
                  </button>
                </div>

                <blockquote className="epub-reader-footnote-quote">
                  {visibleAiAnnotation.text}
                </blockquote>

                <div className="epub-reader-footnote-note-section">
                  <div className="epub-reader-footnote-subhead">
                    <span>我的脚注</span>
                    {!popoverEditingNote && (
                      <button
                        type="button"
                        onClick={() => {
                          setPopoverNoteDraft(visibleAiAnnotation.note);
                          setPopoverEditingNote(true);
                        }}
                      >
                        {visibleAiAnnotation.note.trim() ? '编辑' : '+ 添加'}
                      </button>
                    )}
                  </div>
                  {popoverEditingNote ? (
                    <form
                      className="epub-reader-footnote-inline-editor"
                      onSubmit={(event) => {
                        event.preventDefault();
                        saveEditedAnnotation(
                          visibleAiAnnotation,
                          popoverNoteDraft,
                        );
                      }}
                    >
                      <textarea
                        autoFocus
                        rows={3}
                        maxLength={2000}
                        value={popoverNoteDraft}
                        placeholder="写下针对这段文字的书内脚注…"
                        onChange={(event) =>
                          setPopoverNoteDraft(event.target.value)
                        }
                      />
                      <div className="epub-reader-footnote-inline-actions">
                        <button type="submit" className="is-primary">
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setPopoverEditingNote(false)}
                        >
                          取消
                        </button>
                      </div>
                    </form>
                  ) : visibleAiAnnotation.note.trim() ? (
                    <p className="epub-reader-footnote-user-text">
                      {visibleAiAnnotation.note}
                    </p>
                  ) : null}
                </div>

                {visibleAiAnnotation.aiAnalysis ? (
                  <>
                    <div
                      className="epub-reader-ai-format-bar is-in-footnote"
                      role="group"
                      aria-label="切换已保存脚注返回形式"
                    >
                      {AI_RESPONSE_FORMATS.map((option) => (
                        <button
                          type="button"
                          key={option.value}
                          disabled={savedFootnoteBusy}
                          className={
                            aiResponseFormat === option.value ? 'is-active' : ''
                          }
                          title={`按「${option.label}」重新生成并更新脚注：${option.hint}`}
                          onClick={() =>
                            void reanalyzeSavedFootnote(
                              visibleAiAnnotation,
                              option.value,
                              savedFootnoteQuestion,
                            )
                          }
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <div className="epub-reader-ai-footnote-body">
                      {renderAiFootnoteContent(visibleAiAnnotation.aiAnalysis)}
                    </div>
                    <form
                      className="epub-reader-ai-prompt-bar is-in-footnote"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void reanalyzeSavedFootnote(
                          visibleAiAnnotation,
                          aiResponseFormat,
                          savedFootnoteQuestion,
                        );
                      }}
                    >
                      <input
                        type="text"
                        value={savedFootnoteQuestion}
                        maxLength={500}
                        placeholder="更改提问内容并重新生成脚注…"
                        aria-label="在已保存脚注内更改提问内容"
                        onChange={(event) =>
                          setSavedFootnoteQuestion(event.target.value)
                        }
                      />
                      <button type="submit" disabled={savedFootnoteBusy}>
                        {savedFootnoteBusy ? '更新中…' : '提问更新'}
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="epub-reader-footnote-ai-trigger">
                    <button
                      type="button"
                      disabled={savedFootnoteBusy}
                      onClick={() =>
                        void reanalyzeSavedFootnote(
                          visibleAiAnnotation,
                          aiResponseFormat,
                          '',
                        )
                      }
                    >
                      {savedFootnoteBusy ? 'AI 解析中…' : '+ AI 补充解析'}
                    </button>
                  </div>
                )}

                {savedFootnoteError && (
                  <p className="epub-reader-ai-error" role="alert">
                    {savedFootnoteError}
                  </p>
                )}

                <div className="epub-reader-ai-footnote-actions">
                  {onWriteFootnoteToNote && (
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() =>
                        emitWriteFootnoteToNote(visibleAiAnnotation)
                      }
                      title="把这条书内脚注写入右侧对应章节的 Markdown 笔记"
                    >
                      写入右侧笔记
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAnnotation(visibleAiAnnotation)}
                  >
                    删除
                  </button>
                </div>
              </aside>
            )}
          {loading && (
            <div className="epub-reader-loading" role="status">
              {error ? '书籍未能载入' : '正在载入 EPUB…'}
            </div>
          )}
          {error && (
            <div className="epub-reader-error" role="alert">
              {error}
            </div>
          )}
          {chapterTitle && (
            <div className="epub-reader-chapter">{chapterTitle}</div>
          )}
          {footerVisible ? (
            <footer className="epub-reader-footer" aria-label="阅读进度与工具">
              <span className="reader-pixel-readout" title={locationText}>
                <strong>{readingLocation?.current ?? '—'}</strong>
                <em>/</em>
                <span>{readingLocation?.total ?? '—'}</span>
              </span>
              <ReaderPixelProgressBar
                pageNumber={readingLocation?.current ?? 0}
                pageCount={readingLocation?.total ?? 0}
                progress={fraction}
                disabled={loading || !!error}
                onStepPage={turnPage}
              />
              <span className="reader-pixel-percent">
                {loading || error ? '—' : `${Math.round(fraction * 100)}%`}
              </span>
              <span className="epub-reader-footer-divider" aria-hidden="true" />
              <button
                type="button"
                className={`epub-reader-footer-action${knowledgeOpen ? ' is-active' : ''}`}
                aria-label={knowledgeOpen ? '收起知识库笔记' : '打开知识库笔记'}
                aria-pressed={knowledgeOpen}
                disabled={knowledgeBusy}
                title="打开或创建本书的知识库 Markdown 笔记，并排编辑"
                onClick={onToggleKnowledge}
              >
                <ReaderIcon name="notes" />
                <span>
                  {knowledgeBusy
                    ? '打开中…'
                    : knowledgeOpen
                      ? '收起笔记'
                      : knowledgeExists
                        ? '知识库'
                        : '知识库'}
                </span>
              </button>
              <button
                type="button"
                className={`epub-reader-footer-action${mindmapOpen ? ' is-active' : ''}`}
                aria-label={mindmapOpen ? '收起并排导图' : '打开并排导图'}
                aria-pressed={mindmapOpen}
                disabled={mindmapBusy}
                title="生成或打开本书的思维导图，并排编辑"
                onClick={onToggleMindmap}
              >
                <ReaderIcon name="mindmap" />
                <span>
                  {mindmapBusy
                    ? '生成中…'
                    : mindmapOpen
                      ? '收起导图'
                      : mindmapExists
                        ? '并排导图'
                        : '生成导图'}
                </span>
              </button>
              <button
                type="button"
                className="epub-reader-footer-action"
                onClick={wakeAi}
                aria-label="打开当前章节的 AI 终端"
                title="打开已接入当前章节的 CLI AI 终端"
              >
                <ReaderIcon name="terminal" />
                <span>终端 AI</span>
              </button>
            </footer>
          ) : (
            <div
              className="epub-reader-footer-reveal"
              role="button"
              tabIndex={0}
              aria-label="点击显示阅读进度尺与工具栏"
              title="点击显示阅读进度尺"
              onClick={() => {
                if (footerToggleTimerRef.current !== undefined) {
                  window.clearTimeout(footerToggleTimerRef.current);
                  footerToggleTimerRef.current = undefined;
                }
                setFooterVisible(true);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  if (footerToggleTimerRef.current !== undefined) {
                    window.clearTimeout(footerToggleTimerRef.current);
                    footerToggleTimerRef.current = undefined;
                  }
                  setFooterVisible(true);
                  requestAnimationFrame(() =>
                    stageRef.current?.parentElement
                      ?.querySelector<HTMLButtonElement>(
                        '.epub-reader-footer button',
                      )
                      ?.focus(),
                  );
                }
              }}
            />
          )}
        </section>
      </div>
      {examDialogOpen && (
        <div
          className="epub-exam-generate-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !examGenerating) {
              setExamDialogOpen(false);
            }
          }}
        >
          <section
            className="epub-exam-generate-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="epub-exam-generate-title"
          >
            <header>
              <div>
                <span className="ebook-shelf-kicker">GENERATE EPUB EXAM</span>
                <h2 id="epub-exam-generate-title">生成阅读试卷</h2>
              </div>
              <button
                type="button"
                aria-label="关闭生成试卷窗口"
                onClick={() => setExamDialogOpen(false)}
                disabled={examGenerating}
              >
                ×
              </button>
            </header>
            <dl>
              <div>
                <dt>书籍</dt>
                <dd>{title}</dd>
              </div>
              <div>
                <dt>阅读段落</dt>
                <dd>{chapterTitle || `第 ${sectionIndex + 1} 节`}</dd>
              </div>
              <div>
                <dt>内容范围</dt>
                <dd>
                  {examScope === 'chapter'
                    ? chapterExamPlan?.label || '目录未能定位整章'
                    : '当前小节及其子目录正文'}
                </dd>
              </div>
            </dl>
            <fieldset
              className="epub-exam-scope-options"
              disabled={examGenerating || Boolean(examDraft)}
            >
              <legend>组卷范围</legend>
              <label>
                <input
                  type="radio"
                  checked={examScope === 'section'}
                  onChange={() => setExamScope('section')}
                />{' '}
                当前小节
              </label>
              <label title={chapterExamPlan ? '' : '目录无法可靠定位整章起止'}>
                <input
                  type="radio"
                  checked={examScope === 'chapter'}
                  disabled={!chapterExamPlan}
                  onChange={() => setExamScope('chapter')}
                />{' '}
                所在整章
              </label>
            </fieldset>
            {examScope === 'chapter' && chapterExamPlan && (
              <div className="epub-exam-scope-preview">
                <strong>
                  将纳入 {chapterExamPlan.items.length} 个目录节点
                </strong>
                <div>
                  {chapterExamPlan.items.map((item) => item.label).join(' · ')}
                </div>
              </div>
            )}
            <p className="epub-exam-generation-privacy">
              所选范围的教材正文会分批发送给当前配置的 AI
              服务，用于生成题目、评分点、答案和解析。
            </p>
            <label>
              <span>题数</span>
              <select
                value={examQuestionCount}
                onChange={(event) => {
                  const count = Number(event.target.value);
                  setExamQuestionCount(event.target.value);
                  setExamMix(
                    defaultExamMix(count, /\bC\b|C语言|C Primer/iu.test(title)),
                  );
                }}
                disabled={
                  examGenerating || Boolean(unsavedExam) || Boolean(examDraft)
                }
              >
                <option value="5">5 题</option>
                <option value="10">10 题</option>
                <option value="15">15 题</option>
                <option value="20">20 题</option>
                <option value="30">30 题</option>
                <option value="50">50 题</option>
              </select>
            </label>
            <label>
              <span>难度</span>
              <select
                value={examDifficulty}
                onChange={(event) =>
                  setExamDifficulty(event.target.value as EpubExamDifficulty)
                }
                disabled={
                  examGenerating || Boolean(unsavedExam) || Boolean(examDraft)
                }
              >
                <option value="easy">简单</option>
                <option value="medium">中等</option>
                <option value="hard">困难</option>
              </select>
            </label>
            <div className="epub-exam-mix-grid">
              {(
                [
                  ['objective', '客观题'],
                  ['comprehensive', '综合题'],
                  ['engineering', '工程应用题'],
                  ['cProgramming', 'C 编程题'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  <span>{label}</span>
                  <input
                    type="number"
                    min="0"
                    max={examQuestionCount}
                    step="1"
                    value={examMix[key]}
                    disabled={
                      examGenerating ||
                      Boolean(unsavedExam) ||
                      Boolean(examDraft)
                    }
                    onChange={(event) =>
                      setExamMix((current) => ({
                        ...current,
                        [key]: Math.max(
                          0,
                          Math.floor(Number(event.target.value) || 0),
                        ),
                      }))
                    }
                  />
                </label>
              ))}
            </div>
            <p
              className={`epub-exam-mix-total${examMixTotal(examMix) === Number(examQuestionCount) ? '' : ' is-invalid'}`}
            >
              已分配 {examMixTotal(examMix)} / {examQuestionCount} 题
              {examMixTotal(examMix) === Number(examQuestionCount)
                ? ''
                : '；请调整到总题数'}
            </p>
            {(examProgress || examDraft) && (
              <p className="epub-exam-generation-progress" role="status">
                {examProgress ||
                  `已完成 ${examDraft?.nextIndex ?? 0} / ${examDraft?.batches.length ?? 0} 批，可重试当前批。`}
              </p>
            )}
            {examError && (
              <p className="epub-exam-generation-error" role="alert">
                {examError}
              </p>
            )}
            <footer>
              {examDraft && !examGenerating && !unsavedExam && (
                <button
                  type="button"
                  onClick={() => {
                    setExamDraft(null);
                    setExamError('');
                  }}
                >
                  放弃草稿
                </button>
              )}
              <button
                type="button"
                onClick={() => setExamDialogOpen(false)}
                disabled={examGenerating}
              >
                取消
              </button>
              {unsavedExam ? (
                <button
                  type="button"
                  className="is-primary"
                  onClick={() => void retrySaveGeneratedExam()}
                  disabled={examGenerating}
                >
                  {examGenerating ? '正在保存…' : '重试保存'}
                </button>
              ) : (
                <button
                  type="button"
                  className="is-primary"
                  onClick={() => void createExamFromCurrentSection()}
                  disabled={
                    examGenerating ||
                    (!examDraft &&
                      examMixTotal(examMix) !== Number(examQuestionCount))
                  }
                >
                  {examGenerating
                    ? '正在生成…'
                    : examDraft
                      ? '重试当前批'
                      : '生成并保存'}
                </button>
              )}
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

function ReaderIcon({
  name,
}: {
  name:
    | 'panel'
    | 'search'
    | 'menu'
    | 'bookmark'
    | 'book'
    | 'toc'
    | 'notes'
    | 'mindmap'
    | 'terminal';
}) {
  const paths: Record<NonNullable<typeof name>, ReactNode> = {
    panel: (
      <>
        <rect x="3.5" y="4" width="17" height="16" rx="1" />
        <path d="M9 4v16" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    menu: (
      <>
        <path d="M4 6h16M4 12h16M4 18h16" />
      </>
    ),
    bookmark: <path d="M6 4.5h12v16l-6-3.8-6 3.8z" />,
    book: (
      <>
        <path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v17H7a2.5 2.5 0 0 0-2.5 2z" />
        <path d="M4.5 5.5v16.5M8 7h8M8 10h8" />
      </>
    ),
    toc: (
      <>
        <path d="M8 5h12M8 12h12M8 19h12" />
        <circle cx="4" cy="5" r=".8" />
        <circle cx="4" cy="12" r=".8" />
        <circle cx="4" cy="19" r=".8" />
      </>
    ),
    notes: (
      <>
        <path d="M5 3.5h14v17H5z" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </>
    ),
    mindmap: (
      <>
        <rect x="2.5" y="9" width="6" height="6" rx="1" />
        <rect x="15.5" y="3" width="6" height="6" rx="1" />
        <rect x="15.5" y="15" width="6" height="6" rx="1" />
        <path d="M8.5 12h3.5m0 0V6h3.5m-3.5 6v6h3.5" />
      </>
    ),
    terminal: (
      <>
        <rect x="2.5" y="4.5" width="19" height="15" rx="1.5" />
        <path d="m6 9 3 3-3 3m5 0h5" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
