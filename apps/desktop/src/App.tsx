import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type {
  CSSProperties,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  open as openDialog,
  save as saveDialog,
} from '@tauri-apps/plugin-dialog';
import InstallerComponentSetup from './system/InstallerComponentSetup';
import UpdateManager from './system/UpdateManager';
import katex from 'katex';
import markdownItKatex from '@vscode/markdown-it-katex';
import { Transformer } from 'markmap-lib';
import { pluginFrontmatter, pluginSourceLines } from 'markmap-lib/plugins';
import type { PureNode } from 'markmap-lib';
import { Markmap } from 'markmap-view';
import type { Markmap as MarkmapInstance } from 'markmap-view';
import {
  hydrateCodeBlocks,
  updateMarkdownCodeFence,
  updateMarkdownCodeFenceAtRange,
} from './workbench/code-blocks';
import type {
  CodeBlockSourceRange,
  MindmapCodeBlockAgentRequest,
  MindmapCodeBlockFullscreenRequest,
} from './workbench/code-blocks';
import {
  computeCodeBlockResultKey,
  detectMindmapPythonEnvs,
  executeMindmapCCode,
  executeMindmapPythonCode,
  normalizeCodeBlockLanguage,
  setCachedCodeBlockResult,
} from './workbench/code-execution-service';
import {
  MindmapCodeInsertDialog,
  MindmapCodeWorkbenchModal,
} from './mindmap/MindmapCodeWorkbenchModal';
import {
  MindmapExcelImportDialog,
  type ExcelImportConfirmPayload,
} from './mindmap/MindmapExcelImportDialog';
import { MindmapExportHtmlDialog } from './mindmap/MindmapExportHtmlDialog';
import {
  generateOfflineMindmapHtml,
  type OfflineExportOptions,
} from './mindmap/offline-export';
import type {
  AgentWorkspaceContextSnapshot,
  AgentWorkspaceSubView,
  TerminalCodeLabLanguage,
} from './terminal/terminal-types';
import {
  getActiveLabTabSnapshot,
  subscribeActiveLabTabSnapshot,
} from './terminal/codelab-live-bridge';
import {
  CodeLogicDockPanel,
  setLogicGraphSplitBottomPct,
  useLogicGraphDockState,
} from './terminal/logic-graph';
import PetStageOverlay from './pet/PetStageOverlay';
import { PetTopbarMenu } from './pet/PetTopbarMenu';
import { loadCatPetPrefs, saveCatPetPrefs } from './pet/cat-pet-prefs';
import type { CatPetPrefs } from './pet/cat-pet-types';
import { loadDogPetPrefs, saveDogPetPrefs } from './pet/dog-pet-prefs';
import type { DogPetPrefs } from './pet/dog-pet-types';
import type { CodeLabSourceOrigin } from './terminal/terminal-codelab-model';
import MarkdownEditor from './workbench/MarkdownEditor';
import type {
  MarkdownEditorHandle,
  MarkdownSelection,
} from './workbench/MarkdownEditor';
import MarkdownPreview from './workbench/MarkdownPreview';
import type { PreviewFootnoteJumpRequest } from './workbench/MarkdownPreview';
import {
  appendEpubFootnoteToMarkdown,
  enhanceMarkdownFootnotesHtml,
  parseMarkdownFootnotes,
} from './workbench/markdown-footnotes';
import KnowledgeWorkspace, {
  readKnowledgeSidebarCollapsed,
  readKnowledgeSidebarWidth,
} from './knowledge/KnowledgeWorkspace';
import {
  useKnowledgeSplitWorkspace,
  type OpenKnowledgeNoteOptions,
} from './knowledge/use-knowledge-split';
import {
  findWikilinkTarget,
  type KnowledgeNoteTemplate,
} from './knowledge/knowledge-markdown';
import PlantUmlWorkspace, {
  openPlantUmlWorkspace,
  plantUmlWorkspaceEventName,
} from './mindmap/PlantUmlWorkspace';
import type { PlantUmlEditorRequest } from './mindmap/PlantUmlWorkspace';
import DocumentWorkbench from './workbench/DocumentWorkbench';
import { useActiveDocument } from './workbench/use-active-document';
import { NEW_FILE_TEMPLATES } from './workbench/templates';
import type { NewFileKind } from './workbench/templates';
import {
  buildYouTubeEmbedUrl,
  nextYouTubeThumbnail,
  parseYouTubeEmbedInput,
  prepareYouTubeCards,
} from './player/youtube';
import YouTubePlayerDialog from './player/YouTubePlayerDialog';
import type { YouTubePreviewSelection } from './player/YouTubePlayerDialog';
import { installYouTubeDebugHook } from './player/youtube-debug';
import 'katex/dist/katex.min.css';
import LibraryPanel from './library/LibraryPanel';
import { libraryApi } from './library/library-api';
import { epubApi } from './ebook/epub-api';
import { terminalApi } from './terminal/terminal-api';
import { openStandaloneTerminalWindow } from './terminal/terminal-window';
import ExamCenterWorkspace from './exams/ExamCenterWorkspace';
import MindmapMiniTree from './mindmap/MindmapMiniTree';
import type { MindmapMiniTreeNode } from './mindmap/MindmapMiniTree';
import './ebook/ebook-workspace.css';
import './player/player-workspace.css';
import './player/learning-path.css';
import type { PendingTerminalRawInput } from './system/TerminalPanel';
import type {
  EpubChapterChangeInfo,
  EpubChapterNavigationRequest,
  EpubReaderAgentBridge,
  EpubReaderSelection,
} from './ebook/EpubReader';
import {
  epubBookIdentity,
  epubProgressKey,
  findLibraryEpubForTask,
  findStoredCoverByBookKey,
  loadEpubAnnotations,
  loadEpubBookMetadata,
  sameEpubProgressFile,
  type EpubAnnotation,
} from './ebook/ebook-storage';
import AgentPanel from './agent/AgentPanel';
import { agentApi } from './agent/agent-api';
import { createAgentCapabilities } from './agent/adapters';
import {
  agentToolCatalogForWorkspace,
  executeAgentTool,
  mcpToolSpecs,
} from './agent/capabilities';
import type { PendingCliProposal } from './agent/pending-proposal';
import type {
  AgentCapabilities,
  ProposeCodeBlockInput,
  ProposeLearningPathInput,
  ProposeNodeEditInput,
  RunMindmapCodeBlockInput,
} from './agent/capabilities';
import type {
  ActiveKnowledgeDocumentSnapshot,
  ActiveMindmapSnapshot,
  AgentAnalysisMode,
  NodeEditProposal,
  LearningPathProposal,
} from './agent/types';
import {
  buildAgentCodeBlockProposal,
  buildAgentNodeBranchProposal,
  buildAgentNodeEditProposal,
  buildLearningPathProposal,
  readAgentMindmap,
} from './agent/proposals';
import ReaderActionProposalDialog from './agent/ReaderActionProposalDialog';
import FavoritesProposalDialog, {
  applyFavoritesCategorizationProposal,
} from './player/FavoritesProposalDialog';
import LearningPathProposalDialog from './player/LearningPathProposalDialog';
import { playerApi } from './player/player-api';
import type { VideoInput } from './player/types';
import type { PlayerExportedDocument } from './player/PlayerNotePanel';
import {
  sanitizeTranscriptNoteTitle,
  type TranscriptKnowledgeExportPayload,
  type TranscriptKnowledgeExportResult,
} from './player/transcript/export';

import {
  applyConvertNodeToCodeBlockCommand,
  applyInsertCodeBlockCommand,
  applyInsertExcelTableCommand,
  applyInsertImagesCommand,
  applyMarkdownNodeBranch,
  applyMarkdownNodeCommand,
  applyReplaceCodeBlockCommand,
  buildMarkdownNodeSourceMap,
  extractMarkdownCodeFences,
  findSourcePathForLine,
  getMarkdownNodeNote,
  MAX_MARKDOWN_NODE_NOTE_CHARS,
  markdownBody,
  markdownForMindmap,
  normalizeMindmapText,
  type MarkdownNodeSource,
} from './mindmap/commands';
import {
  buildExcelTreeBranchMarkdown,
  buildExternalExcelFence,
  isExcelFilePath,
  shouldExternalizeExcelTable,
  type ParsedExcelWorkbook,
  type StoredExcelTablePayload,
} from './mindmap/mindmap-excel';
import {
  formatTablePasteForMarkdownEditor,
  parseNodeTableInput,
} from './mindmap/mindmap-table-paste';
import {
  extractClipboardImageCandidate,
  formatImagePasteForMarkdownEditor,
} from './mindmap/mindmap-image-paste';
import {
  htmlToKnowledgeMarkdown,
  imageMarkdown,
} from './knowledge/knowledge-paste';
import {
  importDocumentMedia,
  importDocumentMediaFromFile,
} from './knowledge/document-media';
import { createPasteTransaction } from './workbench/markdown-editor-paste';
const TerminalPanel = lazy(() => import('./system/TerminalPanel'));
const EpubReader = lazy(() => import('./ebook/EpubReader'));
const BookPdfReader = lazy(() => import('./literature/PaperPdfReader'));
import { clearPdfBookData } from './ebook/pdf-book-store';
import { clearPdfBookCover } from './ebook/pdf-book-cover';
const EbookWorkspace = lazy(() => import('./ebook/EbookWorkspace'));
const PlayerWorkspace = lazy(() => import('./player/PlayerWorkspace'));
const TaskWorkspace = lazy(() => import('./tasks/TaskWorkspace'));
import type { TaskCreateRequest } from './tasks/TaskWorkspace';
import type { TaskResource } from './tasks/types';
import { formatBadgeCount } from './tasks/habit-list-model';
import { usePendingHabitCount } from './tasks/usePendingHabitCount';
const LiteratureWorkspace = lazy(
  () => import('./literature/LiteratureWorkspace'),
);
const FeedWorkspace = lazy(() => import('./feed/FeedWorkspace'));
const BrowserWorkspace = lazy(() => import('./browser/BrowserWorkspace'));
const WhiteboardWorkspace = lazy(
  () => import('./whiteboard/WhiteboardWorkspace'),
);
import type {
  WhiteboardEntityRef,
  WhiteboardFocusRequest,
} from './whiteboard/whiteboard-types';
import { FeedAudioProvider, useFeedAudio } from './feed/FeedAudioEngine';
import type { FeedArticle } from './feed/types';
import {
  GlobalMediaProvider,
  useGlobalMedia,
  useIsVideoStageOffscreen,
} from './media/global-media-store';
import { TopbarMiniPlayer } from './media/TopbarMiniPlayer';
import {
  dispatchCrossPushToLab,
  dispatchCrossSendToAgent,
  registerWorkspaceSplitCoordinator,
} from './terminal/workspace-cross-bus';
import type { TerminalWorkspaceBridge } from './terminal/terminal-types';
const LabWorkspace = lazy(() =>
  import('./terminal/FocusedWorkspaces').then((m) => ({
    default: m.LabWorkspace,
  })),
);
const AgentWorkspace = lazy(() =>
  import('./terminal/FocusedWorkspaces').then((m) => ({
    default: m.AgentWorkspace,
  })),
);
const ShellWorkspace = lazy(() =>
  import('./terminal/FocusedWorkspaces').then((m) => ({
    default: m.ShellWorkspace,
  })),
);
import type {
  DocumentVersion,
  DocumentVersionSnapshot,
  EpubBookDocument,
  PdfBookDocument,
  LibrarySnapshot,
  MapDocument,
  PlantUmlDocument,
  SaveDocumentInput,
  TextDocument,
} from './library/library';

import {
  ACTIVE_WORKSPACE_KEY,
  LAST_READER_BOOK_KEY,
  RECOVERABLE_DRAFT_KEY,
  TERMINAL_HEIGHT_KEY,
  settingsStorageKey,
  themeStorageKey,
  mindmapStyleStorageKey,
  nodeSpacingStorageKey,
  mindmapMediaBoundsStorageKey,
  aiCollapsedStorageKey,
  defaultNodeSpacing,
  defaultMindmapMediaBounds,
  DEFAULT_READER_SPLIT_LAYOUT,
  mindmapStyles,
  mindmapMediaPresets,
  normalizeMindmapMediaBounds,
  readTerminalHeight,
  readActiveWorkspace,
  readerSplitLayoutKey,
  readReaderSplitLayout,
  readRecoverableDraft,
  readProviderSettings,
  readTheme,
  readMindmapStyle,
  readNodeSpacing,
  readMindmapMediaBounds,
  readAiCollapsed,
  isEpubPath,
  isPdfPath,
  classifyBookDrop,
  normalizeLibraryPath,
  saveEpubMindmapPath,
  resolveBookMindmapTarget,
  saveEpubKnowledgePath,
  resolveBookKnowledgeTarget,
  createDraft,
  type ActiveWorkspace,
  type EditorDraft,
  type MindmapMediaBounds,
  type MindmapStyle,
  type NodeSpacing,
  type ProviderSettings,
  type ReaderSplitLayout,
  type RecoverableDraft,
  type Theme,
} from './app/app-storage';
import {
  clonePureNode,
  findNavigationPath,
  findPureNodeBySourcePath,
  normalizeMindmapPureTree,
  prepareMindmapTree,
} from './library/app-tree-utils';
import {
  createBookKnowledgeStarter,
  createChapterKnowledgeStarter,
  resolveBookChapterKnowledgeTarget,
} from './ebook/book-knowledge-target';
import {
  bookMindmapTitle,
  isLegacyLandmarksOnlyMindmap,
} from './ebook/book-mindmap-target';
import { BookGalaxyGraphView } from './ebook/BookGalaxyGraphView';
import {
  buildBookGalaxyGraph,
  type GalaxyNode,
} from './ebook/book-galaxy-model';
import {
  addMarkdownNodeNoteCards,
  escapeHtmlText,
  htmlCardParserOptions,
  mapNodeColor,
  mapNodeLinkAnchor,
  mapNodeLineWidth,
  parseHtmlCardDefinition,
  prepareHtmlCardNodes,
  renderMarkdownToHtml,
  sanitizeNode,
  sanitizeSvgMarkup,
  type HtmlCanvasEmbedding,
  type HtmlCardDefinition,
  type HtmlPreviewSelection,
} from './app/app-style-utils';
import {
  addFallbackMindmapTitle,
  countKatexRenderErrors,
  errorMessage,
  findMathInNodeLabelLines,
  formatHistoryBytes,
  formatHistoryTimestamp,
  historySourceLabel,
  markdownTitle,
  markdownTitleLineIndex,
  normalizeKatexDelimiters,
  providerLabel,
} from './mindmap/app-mindmap-utils';
import { Icon } from './components/AppIcon';

const THEME_OPTIONS: Record<
  Theme,
  {
    next: Theme;
    name: string;
    title: string;
    icon: 'moon' | 'sun' | 'compass' | 'sparkle';
  }
> = {
  dark: {
    next: 'navy',
    name: '暗色',
    title: '当前主题：暗色（点击切换为深蓝）',
    icon: 'moon',
  },
  navy: {
    next: 'purple',
    name: '深蓝',
    title: '当前主题：深蓝（点击切换为紫色）',
    icon: 'compass',
  },
  purple: {
    next: 'light',
    name: '紫色',
    title: '当前主题：紫色（点击切换为浅色）',
    icon: 'sparkle',
  },
  light: {
    next: 'dark',
    name: '浅色',
    title: '当前主题：浅色（点击切换为暗色）',
    icon: 'sun',
  },
};

interface MapColorNode {
  state: { depth: number; path?: string };
}
type StylableMarkmap = Omit<MarkmapInstance, 'setData'> & {
  options: {
    color: (node: MapColorNode) => string;
    lineWidth: (node: MapColorNode) => number;
    linkAnchor: (node: MapColorNode) => 'bottom' | 'center';
    direction?: 'right' | 'both' | 'down';
    linkShape?: 'curve' | 'orthogonal' | 'rounded-orthogonal';
    linkRadius?: number;
  };
  setData(
    data?: PureNode | null,
    options?: {
      color: (node: MapColorNode) => string;
      lineWidth: (node: MapColorNode) => number;
      linkAnchor: (node: MapColorNode) => 'bottom' | 'center';
      direction?: 'right' | 'both' | 'down';
      linkShape?: 'curve' | 'orthogonal' | 'rounded-orthogonal';
      linkRadius?: number;
    },
  ): Promise<void>;
};
type CenterableMarkmap = MarkmapInstance & {
  centerNode(node: unknown): Promise<void>;
};

interface PlantUmlCanvasSession {
  request: PlantUmlEditorRequest;
  source: string;
  savedSource: string;
}

interface CliAgentToolRequest {
  requestId: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface TerminalCommandRequest {
  id: string;
  language: string;
  source: string;
}

const promptSuggestions = [
  '机器学习核心知识体系',
  'Web 全栈架构全景图',
  '微积分核心概念推导脉络',
  '敏捷项目研发与交付流程',
  '用户增长模型与生命周期',
];

export default function App() {
  return (
    <GlobalMediaProvider initialWorkspace={readActiveWorkspace()}>
      <FeedAudioProvider>
        <AppContent />
      </FeedAudioProvider>
    </GlobalMediaProvider>
  );
}

function AppContent() {
  const media = useGlobalMedia();
  const isVideoStageOffscreen = useIsVideoStageOffscreen();
  const { article: activePodcastArticle } = useFeedAudio();
  const [editorDraft, setEditorDraft] = useState<EditorDraft>(() =>
    createDraft(),
  );
  const [activeWorkspace, setActiveWorkspace] =
    useState<ActiveWorkspace>(readActiveWorkspace);
  const lastKnowledgePageRef = useRef<'knowledge' | 'mindmap'>(
    activeWorkspace === 'mindmap' ? 'mindmap' : 'knowledge',
  );
  const [examBookFilter, setExamBookFilter] = useState('');
  const [dueExamCount, setDueExamCount] = useState(0);
  const pendingHabitCount = usePendingHabitCount();
  // The player page is built the first time it is opened and then kept, so a video can go on
  // playing in the background and the lists keep their place.
  const [playerOpened, setPlayerOpened] = useState(
    () => activeWorkspace === 'player',
  );
  const [feedOpened, setFeedOpened] = useState(
    () => activeWorkspace === 'feed',
  );
  const [browserOpened, setBrowserOpened] = useState(
    () => activeWorkspace === 'browser',
  );
  const [whiteboardOpened, setWhiteboardOpened] = useState(
    () => activeWorkspace === 'whiteboard',
  );
  const [whiteboardFocusRequest, setWhiteboardFocusRequest] =
    useState<WhiteboardFocusRequest | null>(null);
  const whiteboardFocusRequestIdRef = useRef(0);
  const [feedFocusArticleRequest, setFeedFocusArticleRequest] = useState<{
    id: number;
    article: FeedArticle;
  } | null>(null);
  const feedFocusRequestIdRef = useRef(0);
  const [readerOpened, setReaderOpened] = useState(
    () => activeWorkspace === 'reader',
  );
  // 实验室、Agent、终端首次打开后保持挂载，切换工作区时保留 Python/R 内核、对话会话与 PTY 缓冲。
  const [labWorkspaceOpened, setLabWorkspaceOpened] = useState(
    () => activeWorkspace === 'lab',
  );
  const [agentWorkspaceOpened, setAgentWorkspaceOpened] = useState(
    () => activeWorkspace === 'agent',
  );
  const [terminalWorkspaceOpened, setTerminalWorkspaceOpened] = useState(
    () => activeWorkspace === 'terminal',
  );
  // 知识库首次打开后保持挂载，切换工作区时保留多文档标签与分屏布局。
  const [knowledgeWorkspaceOpened, setKnowledgeWorkspaceOpened] = useState(
    () => activeWorkspace === 'knowledge',
  );
  const [tasksOpened, setTasksOpened] = useState(
    () => activeWorkspace === 'tasks',
  );
  const [literatureOpened, setLiteratureOpened] = useState(
    () => activeWorkspace === 'literature',
  );
  const [universalSplitOpen, setUniversalSplitOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('seamind:universal-split-open:v1') === '1';
    } catch {
      return false;
    }
  });
  const [secondaryWorkspace, setSecondaryWorkspace] = useState<ActiveWorkspace>(
    () => {
      try {
        const stored = localStorage.getItem(
          'seamind:universal-split-secondary:v1',
        );
        if (
          stored === 'reader' ||
          stored === 'exams' ||
          stored === 'player' ||
          stored === 'knowledge' ||
          stored === 'mindmap' ||
          stored === 'lab' ||
          stored === 'agent' ||
          stored === 'terminal' ||
          stored === 'tasks' ||
          stored === 'literature' ||
          stored === 'feed' ||
          stored === 'browser' ||
          stored === 'whiteboard'
        ) {
          return stored;
        }
      } catch {
        // ignore storage errors
      }
      return 'player';
    },
  );
  const [universalSplitRatio, setUniversalSplitRatio] = useState<number>(() => {
    try {
      const raw = Number(
        localStorage.getItem('seamind:universal-split-ratio:v1'),
      );
      if (Number.isFinite(raw) && raw >= 0.2 && raw <= 0.8) return raw;
    } catch {
      // ignore storage errors
    }
    return 0.5;
  });
  const [focusedSplitSlot, setFocusedSplitSlot] = useState<
    'primary' | 'secondary'
  >('primary');
  const universalSplitDragRef = useRef(false);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [mindmapStyle, setMindmapStyle] =
    useState<MindmapStyle>(readMindmapStyle);
  const [nodeSpacing, setNodeSpacing] = useState<NodeSpacing>(readNodeSpacing);
  const activeNodeSpacing =
    nodeSpacing && typeof nodeSpacing === 'object'
      ? nodeSpacing
      : readNodeSpacing();
  const [mindmapStyleMenuOpen, setMindmapStyleMenuOpen] = useState(false);
  const [mindmapMediaBounds, setMindmapMediaBounds] =
    useState<MindmapMediaBounds>(readMindmapMediaBounds);
  const [mediaBoundsMenuOpen, setMediaBoundsMenuOpen] = useState(false);
  const [sourceCollapsed, setSourceCollapsed] = useState(false);
  const [markdownPaneMode, setMarkdownPaneMode] = useState<'edit' | 'preview'>(
    'edit',
  );
  const [markdownFullscreen, setMarkdownFullscreen] = useState(false);
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);
  const [knowledgeSidebarWidth, setKnowledgeSidebarWidth] = useState(
    readKnowledgeSidebarWidth,
  );
  const [knowledgeSidebarCollapsed, setKnowledgeSidebarCollapsed] = useState(
    readKnowledgeSidebarCollapsed,
  );
  const [catPetPrefs, setCatPetPrefs] = useState<CatPetPrefs>(loadCatPetPrefs);
  const [dogPetPrefs, setDogPetPrefs] = useState<DogPetPrefs>(loadDogPetPrefs);
  const [petChaseSignal, setPetChaseSignal] = useState(0);
  const [hasDogAlert, setHasDogAlert] = useState(false);
  const logicGraphDock = useLogicGraphDockState();
  const updateCatPetPrefs = useCallback(
    (updater: (prev: CatPetPrefs) => CatPetPrefs) => {
      setCatPetPrefs((prev) => {
        const next = updater(prev);
        saveCatPetPrefs(next);
        return next;
      });
    },
    [],
  );
  const updateDogPetPrefs = useCallback(
    (updater: (prev: DogPetPrefs) => DogPetPrefs) => {
      setDogPetPrefs((prev) => {
        const next = updater(prev);
        saveDogPetPrefs(next);
        return next;
      });
    },
    [],
  );
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'k') {
          event.preventDefault();
          updateCatPetPrefs((prev) => ({ ...prev, enabled: !prev.enabled }));
        } else if (key === 'd') {
          event.preventDefault();
          updateDogPetPrefs((prev) => ({ ...prev, enabled: !prev.enabled }));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [updateCatPetPrefs, updateDogPetPrefs]);
  const onKnowledgeSidebarLayoutChange = useCallback(
    (width: number, collapsed: boolean) => {
      setKnowledgeSidebarWidth(width);
      setKnowledgeSidebarCollapsed(collapsed);
    },
    [],
  );
  const [terminalOpen, setTerminalOpen] = useState(false);
  const feedSelectedArticleIdRef = useRef<string | null>(null);
  const [feedExternalRevision, setFeedExternalRevision] = useState(0);
  const [terminalFeedArticleTitle, setTerminalFeedArticleTitle] = useState('');
  const [terminalHeight, setTerminalHeight] = useState(readTerminalHeight);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [terminalDock, setTerminalDock] = useState<'bottom' | 'right'>(() => {
    try {
      return localStorage.getItem('seamind:terminal-dock:v1') === 'right'
        ? 'right'
        : 'bottom';
    } catch {
      return 'bottom';
    }
  });
  useEffect(() => {
    // 订阅页与知识库/思维导图页默认把终端停靠到右侧（与 LLM 并行）；用户仍可在终端中手动移回底部。
    if (
      activeWorkspace === 'feed' ||
      activeWorkspace === 'mindmap' ||
      activeWorkspace === 'knowledge'
    ) {
      setTerminalDock('right');
    }
  }, [activeWorkspace]);
  const [terminalWidth, setTerminalWidth] = useState(() => {
    try {
      return Math.max(
        320,
        Math.min(
          720,
          Number(localStorage.getItem('seamind:terminal-width:v1')) || 440,
        ),
      );
    } catch {
      return 440;
    }
  });
  const terminalWidthDragRef = useRef<{
    pointerId: number;
    x: number;
    width: number;
  } | null>(null);
  const [terminalCommandConfirmation, setTerminalCommandConfirmation] =
    useState<TerminalCommandRequest | null>(null);
  const [pendingTerminalCommand, setPendingTerminalCommand] =
    useState<TerminalCommandRequest | null>(null);
  const [pendingTerminalRawInput, setPendingTerminalRawInput] =
    useState<PendingTerminalRawInput | null>(null);
  const [runnerTerminalOpen, setRunnerTerminalOpen] = useState(false);
  const [pendingRunnerCommand, setPendingRunnerCommand] =
    useState<TerminalCommandRequest | null>(null);
  const [pendingRunnerRawInput, setPendingRunnerRawInput] =
    useState<PendingTerminalRawInput | null>(null);
  const [terminalSplitRatio, setTerminalSplitRatio] = useState(0.5);
  const terminalCommandResultsRef = useRef(
    new Map<string, (output: string) => void>(),
  );
  const terminalResizeRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
  } | null>(null);
  const [aiCollapsed, setAiCollapsed] = useState<boolean>(readAiCollapsed);
  const [librarySnapshot, setLibrarySnapshot] =
    useState<LibrarySnapshot | null>(null);
  const [mindmapDocuments, setMindmapDocuments] = useState<MapDocument[]>([]);
  const [previewDocumentPath, setPreviewDocumentPath] = useState<string | null>(
    null,
  );
  const [libraryQuery, setLibraryQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [summarizeEpubOnImport, setSummarizeEpubOnImport] = useState(false);
  const [pendingEpubImport, setPendingEpubImport] = useState(false);
  const [epubReader, setEpubReader] = useState<EpubReaderSelection | null>(
    null,
  );
  const [pdfBookReader, setPdfBookReader] = useState<PdfBookDocument | null>(
    null,
  );
  const readerOpenSequenceRef = useRef(0);
  const readerAgentBridgeRef = useRef<EpubReaderAgentBridge | null>(null);
  const [readerSplitOpen, setReaderSplitOpen] = useState(false);
  const [readerKnowledgeOpen, setReaderKnowledgeOpen] = useState(false);
  const [readerSplitLayout, setReaderSplitLayout] = useState<ReaderSplitLayout>(
    DEFAULT_READER_SPLIT_LAYOUT,
  );
  const [readerSplitLayoutLoadedFor, setReaderSplitLayoutLoadedFor] =
    useState('');
  const [epubChapterNavigation, setEpubChapterNavigation] =
    useState<EpubChapterNavigationRequest | null>(null);
  const [currentEpubChapter, setCurrentEpubChapter] =
    useState<EpubChapterChangeInfo | null>(null);
  const [galaxyViewActive, setGalaxyViewActive] = useState(false);
  const [epubAnnotations, setEpubAnnotations] = useState<EpubAnnotation[]>([]);
  const [bookNoteMarkdownCache, setBookNoteMarkdownCache] = useState<
    Record<string, string>
  >({});
  const [docFootnoteJump, setDocFootnoteJump] = useState<
    (PreviewFootnoteJumpRequest & { relativePath: string }) | null
  >(null);
  const [focusedMapPath, setFocusedMapPath] = useState<string | null>(null);
  const [canvasNodeContextMenu, setCanvasNodeContextMenu] = useState<{
    path: string;
    left: number;
    top: number;
  } | null>(null);
  const [mindmapNavigationTree, setMindmapNavigationTree] =
    useState<MindmapMiniTreeNode | null>(null);
  const [bookMindmapBusy, setBookMindmapBusy] = useState(false);
  const [bookKnowledgeBusy, setBookKnowledgeBusy] = useState(false);
  const pickDistinctSecondaryWorkspace = useCallback(
    (primary: ActiveWorkspace, candidate: ActiveWorkspace): ActiveWorkspace => {
      if (candidate !== primary) return candidate;
      if (primary === 'lab') return 'agent';
      if (primary === 'agent') return 'lab';
      if (primary === 'terminal') return 'lab';
      if (primary === 'reader') return 'player';
      if (primary === 'player') return 'knowledge';
      if (primary === 'knowledge') return 'reader';
      if (primary === 'mindmap') return 'reader';
      return 'knowledge';
    },
    [],
  );
  const effectiveSecondaryWorkspace: ActiveWorkspace | null = universalSplitOpen
    ? pickDistinctSecondaryWorkspace(activeWorkspace, secondaryWorkspace)
    : null;
  const universalSplitActive = Boolean(effectiveSecondaryWorkspace);
  const isWorkspaceVisible = useCallback(
    (ws: ActiveWorkspace) =>
      activeWorkspace === ws || effectiveSecondaryWorkspace === ws,
    [activeWorkspace, effectiveSecondaryWorkspace],
  );
  const getWorkspaceSplitSlotClass = (ws: ActiveWorkspace) => {
    if (!universalSplitActive) return '';
    if (activeWorkspace === ws) {
      return ` is-split-pane-primary${focusedSplitSlot === 'primary' ? ' is-split-pane-focused' : ''}`;
    }
    if (effectiveSecondaryWorkspace === ws) {
      return ` is-split-pane-secondary${focusedSplitSlot === 'secondary' ? ' is-split-pane-focused' : ''}`;
    }
    return '';
  };
  const focusSplitSlotForWorkspace = (ws: ActiveWorkspace) => {
    if (!universalSplitActive) return;
    if (activeWorkspace === ws && focusedSplitSlot !== 'primary') {
      setFocusedSplitSlot('primary');
    } else if (
      effectiveSecondaryWorkspace === ws &&
      focusedSplitSlot !== 'secondary'
    ) {
      setFocusedSplitSlot('secondary');
    }
  };
  const setUniversalSplitOpenAndStore = useCallback((open: boolean) => {
    setUniversalSplitOpen(open);
    try {
      localStorage.setItem('seamind:universal-split-open:v1', open ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, []);
  const setSecondaryWorkspaceAndStore = useCallback((ws: ActiveWorkspace) => {
    setSecondaryWorkspace(ws);
    try {
      localStorage.setItem('seamind:universal-split-secondary:v1', ws);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    return registerWorkspaceSplitCoordinator({
      openSplitPair: (primary, secondary) => {
        if (primary === 'lab' || secondary === 'lab')
          setLabWorkspaceOpened(true);
        if (primary === 'agent' || secondary === 'agent')
          setAgentWorkspaceOpened(true);
        if (primary === 'terminal' || secondary === 'terminal')
          setTerminalWorkspaceOpened(true);
        setActiveWorkspace(primary);
        setSecondaryWorkspaceAndStore(secondary);
        setUniversalSplitOpenAndStore(true);
        setFocusedSplitSlot('secondary');
      },
      openInSecondaryPane: (target) => {
        if (target === 'lab') setLabWorkspaceOpened(true);
        if (target === 'agent') setAgentWorkspaceOpened(true);
        if (target === 'terminal') setTerminalWorkspaceOpened(true);
        if (isWorkspaceVisible(target)) return;
        setSecondaryWorkspaceAndStore(target);
        setUniversalSplitOpenAndStore(true);
        setFocusedSplitSlot('secondary');
      },
    });
  }, [
    isWorkspaceVisible,
    setSecondaryWorkspaceAndStore,
    setUniversalSplitOpenAndStore,
  ]);
  const toggleUniversalSplit = () => {
    if (universalSplitActive) {
      setUniversalSplitOpenAndStore(false);
      setFocusedSplitSlot('primary');
      return;
    }
    const nextSecondary = pickDistinctSecondaryWorkspace(
      activeWorkspace,
      secondaryWorkspace,
    );
    setSecondaryWorkspaceAndStore(nextSecondary);
    setUniversalSplitOpenAndStore(true);
    setFocusedSplitSlot('secondary');
  };
  const swapUniversalSplitPanes = () => {
    if (!effectiveSecondaryWorkspace) return;
    const prevPrimary = activeWorkspace;
    const prevSecondary = effectiveSecondaryWorkspace;
    setActiveWorkspace(prevSecondary);
    setSecondaryWorkspaceAndStore(prevPrimary);
  };
  const selectWorkspaceFromTopbar = (
    targetWs: ActiveWorkspace,
    forceSecondary = false,
  ) => {
    if (forceSecondary) {
      if (targetWs === activeWorkspace) {
        if (effectiveSecondaryWorkspace) {
          swapUniversalSplitPanes();
        } else {
          const fallbackPrimary = pickDistinctSecondaryWorkspace(
            targetWs,
            'reader',
          );
          setActiveWorkspace(fallbackPrimary);
          setSecondaryWorkspaceAndStore(targetWs);
          setUniversalSplitOpenAndStore(true);
        }
      } else {
        setSecondaryWorkspaceAndStore(targetWs);
        setUniversalSplitOpenAndStore(true);
      }
      setFocusedSplitSlot('secondary');
      return;
    }
    if (!universalSplitActive) {
      setActiveWorkspace(targetWs);
      return;
    }
    if (focusedSplitSlot === 'secondary') {
      if (targetWs === activeWorkspace && effectiveSecondaryWorkspace) {
        swapUniversalSplitPanes();
      } else {
        setSecondaryWorkspaceAndStore(targetWs);
      }
    } else {
      if (targetWs === effectiveSecondaryWorkspace) {
        swapUniversalSplitPanes();
      } else {
        setActiveWorkspace(targetWs);
      }
    }
  };
  const readerSplitActive =
    !universalSplitActive &&
    activeWorkspace === 'reader' &&
    readerSplitOpen &&
    Boolean(epubReader);
  const readerKnowledgeActive =
    !universalSplitActive &&
    activeWorkspace === 'reader' &&
    readerKnowledgeOpen &&
    Boolean(epubReader);
  const isKnowledgeSurface =
    isWorkspaceVisible('mindmap') || isWorkspaceVisible('knowledge');
  const canDockTerminalRight =
    !universalSplitActive &&
    ((activeWorkspace === 'reader' && viewportWidth >= 1250) ||
      ((activeWorkspace === 'feed' || activeWorkspace === 'player') &&
        viewportWidth >= 1400) ||
      (isKnowledgeSurface && viewportWidth >= 1080));
  const isTerminalDrawerOpen = terminalOpen || runnerTerminalOpen;
  const terminalRightActive =
    isTerminalDrawerOpen && terminalDock === 'right' && canDockTerminalRight;
  const terminalSideWidth =
    readerSplitActive || readerKnowledgeActive
      ? Math.min(terminalWidth, Math.max(300, viewportWidth - 880))
      : isKnowledgeSurface
        ? Math.min(terminalWidth, Math.max(320, viewportWidth - 680))
        : terminalWidth;
  const readerSplitActiveRef = useRef(readerSplitActive);
  readerSplitActiveRef.current = readerSplitActive;
  const epubReaderRef = useRef(epubReader);
  epubReaderRef.current = epubReader;
  const epubChapterNavigationIdRef = useRef(0);
  const fullMindmapRootRef = useRef<PureNode | null>(null);
  const pendingMindmapCenterPathRef = useRef<string | null>(null);
  const splitLayoutDragRef = useRef<'wide' | 'narrow' | null>(null);
  const appShellRef = useRef<HTMLDivElement>(null);
  const epubRestoreAttemptedRef = useRef(false);
  const [bookDropKind, setBookDropKind] = useState<'epub' | 'books' | null>(
    null,
  );
  const [bookImportResetPending, setBookImportResetPending] = useState(false);
  const [libraryError, setLibraryError] = useState('');
  const [saveMessage, setSaveMessage] = useState('正在初始化文件库…');
  const [recoverableDraft, setRecoverableDraft] =
    useState<RecoverableDraft | null>(readRecoverableDraft);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyVersions, setHistoryVersions] = useState<DocumentVersion[]>([]);
  const [historyPreview, setHistoryPreview] =
    useState<DocumentVersionSnapshot | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [htmlImportBusy, setHtmlImportBusy] = useState(false);
  const [htmlPreview, setHtmlPreview] = useState<HtmlPreviewSelection | null>(
    null,
  );
  const [htmlPreviewSrc, setHtmlPreviewSrc] = useState('');
  const [htmlPreviewError, setHtmlPreviewError] = useState('');
  const [youtubePreview, setYoutubePreview] =
    useState<YouTubePreviewSelection | null>(null);
  const [htmlCanvasEmbed, setHtmlCanvasEmbed] =
    useState<HtmlCanvasEmbedding | null>(null);
  const [plantUmlSession, setPlantUmlSession] =
    useState<PlantUmlCanvasSession | null>(null);
  const plantUmlSessionRef = useRef<PlantUmlCanvasSession | null>(null);
  const [codeBlockInsertDialog, setCodeBlockInsertDialog] = useState<{
    nodePath: string;
    nodeLabel: string;
    error: string;
  } | null>(null);
  const [imageImportLoading, setImageImportLoading] = useState(false);
  const [excelImportLoading, setExcelImportLoading] = useState(false);
  const [excelImportSubmitting, setExcelImportSubmitting] = useState(false);
  const [excelImportDialog, setExcelImportDialog] = useState<{
    nodePath: string;
    nodeLabel: string;
    workbook: ParsedExcelWorkbook;
    error: string;
  } | null>(null);
  const [htmlExportDialog, setHtmlExportDialog] = useState<{
    busy: boolean;
    error: string;
    exportedPath: string | null;
    exportedBytes: number;
  } | null>(null);
  const [codeWorkbenchModal, setCodeWorkbenchModal] =
    useState<MindmapCodeBlockFullscreenRequest | null>(null);
  const [codeZoomImageSrc, setCodeZoomImageSrc] = useState<string | null>(null);
  const [externalAgentPrompt, setExternalAgentPrompt] = useState<{
    id: number;
    mode: AgentAnalysisMode;
    prompt: string;
    autoSend?: boolean;
  } | null>(null);
  const [externalCodeLabPush, setExternalCodeLabPush] = useState<{
    id: number;
    language: TerminalCodeLabLanguage;
    source: string;
    autoRun?: boolean;
    origin?: CodeLabSourceOrigin;
  } | null>(null);
  const isStandalonePlantUml = plantUmlSession?.request.saveTarget === 'file';
  // The library file open in the PlantUML canvas; its cache key is "file:<relative path>".
  const openPlantUmlPath =
    isStandalonePlantUml &&
    plantUmlSession?.request.cacheKey?.startsWith('file:')
      ? plantUmlSession.request.cacheKey.slice('file:'.length)
      : null;
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [categoryDraft, setCategoryDraft] = useState('');
  const [providerSettings, setProviderSettings] =
    useState<ProviderSettings>(readProviderSettings);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [providerModels, setProviderModels] = useState<string[]>([]);
  const [providerModelsLoading, setProviderModelsLoading] = useState(false);
  const [providerModelsError, setProviderModelsError] = useState('');
  const [providerModelQuery, setProviderModelQuery] = useState('');
  const [manualProviderModel, setManualProviderModel] = useState('');
  const [aiMode, setAiMode] = useState<AgentAnalysisMode>('drilldown');
  const [prompt, setPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const [generationDialogOpen, setGenerationDialogOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [apiKeySaved, setApiKeySaved] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [pendingCliProposal, setPendingCliProposal] =
    useState<PendingCliProposal | null>(null);
  const [pendingCliBusy, setPendingCliBusy] = useState(false);
  const [pendingCliError, setPendingCliError] = useState('');
  const [agentBridgeError, setAgentBridgeError] = useState('');
  const [playerOpenLearningPathRequest, setPlayerOpenLearningPathRequest] =
    useState<{ id: number; pathId: string } | null>(null);
  const [taskCreateRequest, setTaskCreateRequest] =
    useState<TaskCreateRequest | null>(null);
  const [taskOpenId, setTaskOpenId] = useState<string | null>(null);
  const [playerOpenTaskVideoRequest, setPlayerOpenTaskVideoRequest] = useState<{
    id: number;
    videoId: string;
    title: string;
    startSeconds: number;
  } | null>(null);
  const taskRequestIdRef = useRef(0);
  const [playerOpenFavoritesRequestId, setPlayerOpenFavoritesRequestId] =
    useState<number | null>(null);
  const [activeMapPath, setActiveMapPath] = useState<string | null>(null);
  const [nodeNoteDialog, setNodeNoteDialog] = useState<{
    nodeId: string | null;
    nodePath: string;
    label: string;
    markdown: string;
    error: string;
  } | null>(null);
  const [videoEmbedDialog, setVideoEmbedDialog] = useState<{
    nodePath: string;
    nodeLabel: string;
    input: string;
    title: string;
    error: string;
  } | null>(null);
  const [sourceMapVersion, setSourceMapVersion] = useState(0);
  const [markdownEditorSession, setMarkdownEditorSession] = useState(0);
  const pendingCliProposalRef = useRef<PendingCliProposal | null>(null);
  const agentHostRef = useRef<{
    loadLibrary: (openRecent: boolean) => Promise<unknown>;
    openKnowledgeNote: (note: MapDocument) => Promise<unknown>;
  }>({
    loadLibrary: async () => undefined,
    openKnowledgeNote: async () => undefined,
  });
  const mcpToolChain = useRef(Promise.resolve());
  const playerOpenLearningPathRequestIdRef = useRef(0);
  const playerOpenFavoritesRequestIdRef = useRef(0);
  const youtubeSearchResultsRef = useRef(new Map<string, VideoInput>());
  const svgRef = useRef<SVGSVGElement>(null);
  const markdownEditorRef = useRef<MarkdownEditorHandle | null>(null);
  const markdownPaneModeRef = useRef(markdownPaneMode);
  markdownPaneModeRef.current = markdownPaneMode;
  const pendingMarkdownTitleRef = useRef<string | null>(null);
  const codeBlocksAbortRef = useRef<AbortController | null>(null);
  const codeBlocksCleanupRef = useRef<(() => void) | null>(null);
  const mindmapStylePickerRef = useRef<HTMLDivElement>(null);
  const mediaBoundsPickerRef = useRef<HTMLDivElement>(null);
  const modelPickerRef = useRef<HTMLDivElement>(null);
  const markmapRef = useRef<MarkmapInstance | null>(null);
  // Fit only after a new document is rendered; ordinary edits keep the viewport.
  const pendingInitialFitRef = useRef(true);
  const markdownNodeSourcesRef = useRef<Map<string, MarkdownNodeSource>>(
    new Map(),
  );
  const draftRef = useRef(editorDraft);
  const saveDraftRef = useRef<() => Promise<boolean>>(async () => false);
  const agentCapabilitiesRef = useRef<AgentCapabilities | null>(null);
  const librarySnapshotRef = useRef<LibrarySnapshot | null>(null);
  const historyLoadRequestRef = useRef(0);
  const libraryQueryRef = useRef('');
  const categoryFilterRef = useRef('');
  const activeSaveRef = useRef<Promise<boolean> | null>(null);
  const lastSaveErrorRef = useRef('');
  const codeBlockEditHandlerRef = useRef<
    (
      language: string,
      previous: string,
      next: string,
      sourceRange?: CodeBlockSourceRange,
    ) => boolean
  >(() => false);
  const epubImportInFlightRef = useRef(false);
  const bookImportInFlightRef = useRef(false);
  const epubDropHandlerRef = useRef<(paths: string[]) => void>(() => {});
  const bookShelfDropHandlerRef = useRef<(paths: string[]) => void>(() => {});
  const activeWorkspaceRef = useRef(activeWorkspace);
  activeWorkspaceRef.current = activeWorkspace;
  const searchRequestRef = useRef(0);
  const markdownNodeSourcesMarkdownRef = useRef(editorDraft.markdown);
  // The document open in the workbench, if any: a Markdown document or a diagram. While one is
  // open it takes the mind map's place on screen; the mind map itself stays where it was.
  const workbench = useActiveDocument({
    getSnapshot: () => librarySnapshotRef.current,
    installSnapshot: (snapshot) => installLibrarySnapshot(snapshot),
    refreshList: () => {
      void searchLibrary().catch((error) =>
        setLibraryError(errorMessage(error, '更新搜索索引失败')),
      );
    },
    setStatus: (message) => setSaveMessage(message),
    setError: (message) => setLibraryError(message),
    confirmDiscard: (message) => window.confirm(message),
  });
  const knowledgeSplit = useKnowledgeSplitWorkspace({
    getSnapshot: () => librarySnapshotRef.current,
    installSnapshot: (snapshot) => installLibrarySnapshot(snapshot),
    refreshList: () => {
      void searchLibrary().catch((error) =>
        setLibraryError(errorMessage(error, '更新搜索索引失败')),
      );
    },
    setStatus: (message) => setSaveMessage(message),
    setError: (message) => setLibraryError(message),
    confirmDiscard: (message) => window.confirm(message),
  });
  const activeLabTabSnapshot = useSyncExternalStore(
    subscribeActiveLabTabSnapshot,
    getActiveLabTabSnapshot,
  );
  const knowledgeSplitRef = useRef(knowledgeSplit);
  knowledgeSplitRef.current = knowledgeSplit;
  const activeDocument = workbench.active;
  const effectiveActiveDoc = isWorkspaceVisible('knowledge')
    ? (knowledgeSplit.focusedDocument ?? activeDocument)
    : activeDocument;
  const catalogDocuments = librarySnapshot?.documents ?? [];

  useEffect(() => {
    setBookNoteMarkdownCache({});
    setDocFootnoteJump(null);
    if (!epubReader?.progressKey) {
      setEpubAnnotations([]);
      return;
    }
    setEpubAnnotations(loadEpubAnnotations(epubReader.progressKey));
  }, [epubReader?.progressKey]);

  useEffect(() => {
    if (!galaxyViewActive || !epubReader || !librarySnapshot) return;
    const cleanBook = bookMindmapTitle(epubReader.title);
    const normalizedBookCategory = `读书笔记/${cleanBook}`
      .replaceAll('\\', '/')
      .toLowerCase();
    const bookDocs = librarySnapshot.documents.filter((doc) => {
      if (doc.kind !== 'doc') return false;
      const cat = doc.category.replaceAll('\\', '/').toLowerCase();
      return (
        cat === normalizedBookCategory ||
        cat.startsWith(`${normalizedBookCategory}/`)
      );
    });
    if (bookDocs.length === 0) return;

    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        bookDocs.map(async (doc) => {
          try {
            const opened = await libraryApi.openDocument({
              relativePath: doc.relativePath,
            });
            return [doc.relativePath, opened.markdown] as const;
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      setBookNoteMarkdownCache((prev) => {
        const next = { ...prev };
        for (const item of entries) {
          if (item) {
            next[item[0]] = item[1];
          }
        }
        return next;
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [galaxyViewActive, epubReader, librarySnapshot]);

  const galaxyChapterMarkdownByPath = useMemo(() => {
    if (
      !activeDocument ||
      activeDocument.kind !== 'doc' ||
      !activeDocument.relativePath
    ) {
      return bookNoteMarkdownCache;
    }
    return {
      ...bookNoteMarkdownCache,
      [activeDocument.relativePath]: activeDocument.source,
    };
  }, [bookNoteMarkdownCache, activeDocument]);

  const bookGalaxyGraph = useMemo(() => {
    if (!galaxyViewActive || !epubReader || !librarySnapshot) return null;
    return buildBookGalaxyGraph(
      epubReader.title,
      epubReader.progressKey,
      currentEpubChapter?.toc ?? [],
      librarySnapshot,
      currentEpubChapter?.chapterHref,
      loadEpubBookMetadata(epubReader.progressKey)?.coverDataUrl ||
        findStoredCoverByBookKey(epubReader.progressKey) ||
        undefined,
      {
        annotations: epubAnnotations,
        chapterMarkdownByPath: galaxyChapterMarkdownByPath,
        tocSectionByHref: currentEpubChapter?.tocSectionByHref,
      },
    );
  }, [
    galaxyViewActive,
    epubReader,
    librarySnapshot,
    currentEpubChapter?.toc,
    currentEpubChapter?.chapterHref,
    currentEpubChapter?.tocSectionByHref,
    epubAnnotations,
    galaxyChapterMarkdownByPath,
  ]);

  useEffect(() => {
    const mediaWorkspace: ActiveWorkspace = isWorkspaceVisible('player')
      ? 'player'
      : isWorkspaceVisible('feed')
        ? 'feed'
        : activeWorkspace;
    media.setWorkspace(mediaWorkspace);
    if (activeWorkspace === 'knowledge' || activeWorkspace === 'mindmap')
      lastKnowledgePageRef.current = activeWorkspace;
    try {
      localStorage.setItem(ACTIVE_WORKSPACE_KEY, activeWorkspace);
    } catch {
      // The active workspace remains available for this session.
    }
    if (isWorkspaceVisible('player')) setPlayerOpened(true);
    if (isWorkspaceVisible('feed')) setFeedOpened(true);
    if (isWorkspaceVisible('browser')) setBrowserOpened(true);
    if (isWorkspaceVisible('whiteboard')) setWhiteboardOpened(true);
    if (isWorkspaceVisible('reader')) setReaderOpened(true);
    if (isWorkspaceVisible('knowledge')) setKnowledgeWorkspaceOpened(true);
    if (isWorkspaceVisible('lab')) setLabWorkspaceOpened(true);
    if (isWorkspaceVisible('agent')) setAgentWorkspaceOpened(true);
    if (isWorkspaceVisible('terminal')) setTerminalWorkspaceOpened(true);
    if (isWorkspaceVisible('tasks')) setTasksOpened(true);
    if (isWorkspaceVisible('literature')) setLiteratureOpened(true);
  }, [media, activeWorkspace, effectiveSecondaryWorkspace, isWorkspaceVisible]);

  useEffect(() => {
    if (
      !isWorkspaceVisible('knowledge') ||
      knowledgeSplit.splitState.tabs.length > 0
    ) {
      return;
    }
    const recentDoc = librarySnapshotRef.current?.documents
      .filter((document) => document.kind === 'doc')
      .sort((left, right) => right.updatedAt - left.updatedAt)[0];
    if (recentDoc) {
      void knowledgeSplit.openNote(recentDoc);
    }
  }, [
    isWorkspaceVisible,
    knowledgeSplit,
    knowledgeSplit.splitState.tabs.length,
    librarySnapshot,
  ]);

  useEffect(() => {
    if (!epubReader?.progressKey) {
      setReaderSplitLayoutLoadedFor('');
      return;
    }
    setReaderSplitLayout(readReaderSplitLayout(epubReader.progressKey));
    setReaderSplitLayoutLoadedFor(epubReader.progressKey);
  }, [epubReader?.progressKey]);

  useEffect(() => {
    const progressKey = epubReader?.progressKey;
    if (!progressKey || readerSplitLayoutLoadedFor !== progressKey) return;
    try {
      localStorage.setItem(
        readerSplitLayoutKey(progressKey),
        JSON.stringify(readerSplitLayout),
      );
    } catch {
      // The adjustable split remains available for this session.
    }
  }, [epubReader?.progressKey, readerSplitLayout, readerSplitLayoutLoadedFor]);

  useEffect(() => {
    if (!canvasNodeContextMenu) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.canvas-node-context-menu')
      )
        return;
      setCanvasNodeContextMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCanvasNodeContextMenu(null);
    };
    document.addEventListener('pointerdown', closeOnPointerDown);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [canvasNodeContextMenu]);

  useEffect(() => {
    const openPlantUml = (event: Event) => {
      const request = (event as CustomEvent<PlantUmlEditorRequest>).detail;
      if (!request) return;
      const current = plantUmlSessionRef.current;
      if (
        current &&
        current.source !== current.savedSource &&
        !window.confirm(
          current.request.saveTarget === 'file'
            ? '当前 PUML 文件还有未保存的修改，仍要切换到另一个图表吗？'
            : '当前 PUML 修改还未同步到 Markdown，仍要切换到另一个图表吗？',
        )
      )
        return;
      const nextSession = {
        request,
        source: request.source,
        savedSource: request.source,
      };
      plantUmlSessionRef.current = nextSession;
      setPlantUmlSession(nextSession);
      setSourceCollapsed(false);
      setActiveWorkspace('mindmap');
    };
    const eventName = plantUmlWorkspaceEventName();
    window.addEventListener(eventName, openPlantUml);
    return () => window.removeEventListener(eventName, openPlantUml);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
      if (
        !plantUmlSession &&
        !activeDocument &&
        (isWorkspaceVisible('mindmap') || readerSplitActive)
      ) {
        void markmapRef.current?.fit();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeWorkspace,
    effectiveSecondaryWorkspace,
    universalSplitActive,
    universalSplitRatio,
    isWorkspaceVisible,
    readerSplitActive,
    Boolean(plantUmlSession),
    Boolean(activeDocument),
  ]);

  useEffect(() => {
    if (
      !isWorkspaceVisible('reader') ||
      !librarySnapshot ||
      !librarySnapshot.rootPath ||
      pdfBookReader ||
      epubRestoreAttemptedRef.current
    ) {
      return;
    }

    epubRestoreAttemptedRef.current = true;
    let lastRelativePath = '';
    try {
      lastRelativePath = localStorage.getItem(LAST_READER_BOOK_KEY) ?? '';
    } catch {
      return;
    }
    if (!lastRelativePath) return;

    const book = librarySnapshot.books.find(
      (candidate) => candidate.relativePath === lastRelativePath,
    );
    if (!book) {
      setLibraryError('上次阅读的 EPUB 已不在当前文件库中，请从书架重新导入。');
      return;
    }

    const openSequence = readerOpenSequenceRef.current;
    void libraryApi
      .openEpubBook({
        relativePath: book.relativePath,
      })
      .then((path) => {
        if (openSequence !== readerOpenSequenceRef.current) return;
        setEpubReader({
          source: convertFileSrc(path),
          progressKey: epubProgressKey(book),
          bookId: epubBookIdentity(book.relativePath),
          relativePath: book.relativePath,
          title: book.title,
        });
      })
      .catch((error) => {
        setLibraryError(errorMessage(error, '无法恢复上次阅读的电子书'));
      });
  }, [activeWorkspace, librarySnapshot, pdfBookReader]);

  const transformer = useMemo(() => {
    const instance = new Transformer([pluginFrontmatter, pluginSourceLines]);
    instance.md.set({ html: false });
    instance.md.use(markdownItKatex, { katex, throwOnError: false });
    const defaultFenceRenderer = instance.md.renderer.rules.fence;
    instance.md.renderer.rules.fence = (
      tokens,
      index,
      options,
      env,
      renderer,
    ) => {
      const token = tokens[index];
      const language = token.info.trim().split(/\s+/, 1)[0]?.toLowerCase();
      if (language === 'svg') {
        const svg = sanitizeSvgMarkup(token.content);
        return svg
          ? `${svg}\n`
          : `<pre><code class="language-svg">${escapeHtmlText(token.content)}</code></pre>\n`;
      }
      if (language === 'seamind-html-card') {
        const card = parseHtmlCardDefinition(token.content);
        if (!card)
          return '<pre><code>HTML 卡片声明无效，请重新导入 HTML 文件。</code></pre>\n';
        return `<h6 data-seamind-card="html" data-seamind-asset-id="${escapeHtmlText(card.assetId)}" data-seamind-entry-path="${escapeHtmlText(card.entryPath)}" data-seamind-title="${escapeHtmlText(card.title)}" data-seamind-width="${card.width}" data-seamind-height="${card.height}">${escapeHtmlText(card.title)}</h6>\n`;
      }
      return defaultFenceRenderer
        ? defaultFenceRenderer(tokens, index, options, env, renderer)
        : renderer.renderToken(tokens, index, options);
    };
    return instance;
  }, []);
  const ensureAiMathRenderable = (
    markdown: string,
    source: string,
    checkNodeLabels = true,
  ) => {
    const crowdedMathLines = checkNodeLabels
      ? findMathInNodeLabelLines(markdown)
      : [];
    if (crowdedMathLines.length > 0) {
      const lines = crowdedMathLines.slice(0, 5).join('、');
      const remaining = crowdedMathLines.length - 5;
      throw new Error(
        `${source}把数学公式放进了标题或列表节点（第 ${lines}${remaining > 0 ? ` 等 ${crowdedMathLines.length} 处` : ''} 行）。请将公式移到独立数学段落后再应用。`,
      );
    }
    const { root } = transformer.transform(
      normalizeKatexDelimiters(markdownForMindmap(markdown)),
      htmlCardParserOptions,
    );
    const errorCount = countKatexRenderErrors(root);
    if (errorCount > 0) {
      throw new Error(
        `${source}中有 ${errorCount} 处数学公式无法由 KaTeX 渲染；请让模型修正公式后再应用。`,
      );
    }
  };
  const nodeNotePreviewHtml = useMemo(() => {
    if (!nodeNoteDialog?.markdown.trim()) return '';
    const rendered = renderMarkdownToHtml(
      transformer.md,
      `\n${nodeNoteDialog.markdown}`,
    );
    return sanitizeNode({ content: rendered, children: [] }).content;
  }, [nodeNoteDialog?.markdown, transformer]);
  const markdownPreviewSource = useMemo(
    () => normalizeKatexDelimiters(markdownBody(editorDraft.markdown)),
    [editorDraft.markdown],
  );
  const markdownPreviewHtml = useMemo(() => {
    const source = markdownPreviewSource;
    if (!source.trim()) return '<p>暂无 Markdown 内容</p>';
    const rendered = renderMarkdownToHtml(transformer.md, source);
    return sanitizeNode(
      { content: rendered, children: [] },
      { allowMarkdownImages: true },
    ).content;
  }, [markdownPreviewSource, transformer]);
  const renderDocumentPreview = useMemo(
    () => (markdown: string) => {
      const source = normalizeKatexDelimiters(markdownBody(markdown));
      const { footnotes, bodyWithoutDefinitions } =
        parseMarkdownFootnotes(source);
      if (!bodyWithoutDefinitions.trim() && footnotes.length === 0) {
        return { html: '<p>暂无 Markdown 内容</p>', source };
      }
      const renderedBody = bodyWithoutDefinitions.trim()
        ? renderMarkdownToHtml(transformer.md, bodyWithoutDefinitions)
        : '';
      const sanitizedBody = sanitizeNode(
        { content: renderedBody, children: [] },
        { allowMarkdownImages: true },
      ).content;
      const html = enhanceMarkdownFootnotesHtml(
        sanitizedBody,
        footnotes,
        (footnoteMarkdown) =>
          sanitizeNode(
            {
              content: renderMarkdownToHtml(
                transformer.md,
                normalizeKatexDelimiters(footnoteMarkdown),
              ),
              children: [],
            },
            { allowMarkdownImages: true },
          ).content,
      );
      return { html, source };
    },
    [transformer],
  );
  const historyPreviewHtml = useMemo(() => {
    if (!historyPreview?.markdown.trim())
      return '<p>此版本没有 Markdown 内容。</p>';
    const rendered = renderMarkdownToHtml(
      transformer.md,
      normalizeKatexDelimiters(markdownBody(historyPreview.markdown)),
    );
    return sanitizeNode(
      { content: rendered, children: [] },
      { allowMarkdownImages: true },
    ).content;
  }, [historyPreview?.markdown, transformer]);

  useEffect(() => {
    if (!markdownFullscreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMarkdownFullscreen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [markdownFullscreen]);

  const installDraft = (next: EditorDraft) => {
    const current = draftRef.current;
    if (
      current.relativePath !== next.relativePath ||
      current.title !== next.title
    ) {
      setFocusedMapPath(null);
      setCanvasNodeContextMenu(null);
      setMindmapNavigationTree(null);
    }
    pendingInitialFitRef.current = true;
    markmapRef.current?.setViewAnchorPath(undefined);
    draftRef.current = next;
    setEditorDraft(next);
    setMarkdownEditorSession((session) => session + 1);
    setActiveMapPath(null);
    setNodeNoteDialog(null);
  };

  const patchDraft = (patch: Partial<EditorDraft>) => {
    if (
      previewDocumentPath !== null &&
      previewDocumentPath === draftRef.current.relativePath
    )
      return;
    const next = {
      ...draftRef.current,
      ...patch,
      dirty: true,
      revision: draftRef.current.revision + 1,
    };
    draftRef.current = next;
    setEditorDraft(next);
    setPendingEpubImport(false);
    setSaveMessage('有未保存修改');
  };

  const syncMarkdownNodeSourcesImmediate = (markdown: string) => {
    try {
      const { root } = transformer.transform(
        normalizeKatexDelimiters(markdownForMindmap(markdown)),
        htmlCardParserOptions,
      );
      const safeRoot = normalizeMindmapPureTree(
        prepareHtmlCardNodes(
          prepareYouTubeCards(sanitizeNode(root)),
          undefined,
          { value: false },
        ),
      );
      const nextSources = buildMarkdownNodeSourceMap(markdown, safeRoot);
      markdownNodeSourcesMarkdownRef.current = markdown;
      markdownNodeSourcesRef.current = nextSources;
      return nextSources;
    } catch {
      return markdownNodeSourcesRef.current;
    }
  };

  const handleMarkdownEditorChange = (markdown: string) => {
    const current = draftRef.current;
    const title =
      pendingMarkdownTitleRef.current ||
      (current.title === markdownTitle(current.markdown)
        ? markdownTitle(markdown)
        : null);
    pendingMarkdownTitleRef.current = null;
    syncMarkdownNodeSourcesImmediate(markdown);
    patchDraft({ markdown, ...(title ? { title } : {}) });
  };

  const applyMarkdownFromCanvas = (
    markdown: string,
    options: {
      lineIndex?: number;
      endLineIndex?: number;
      focus?: boolean;
      title?: string;
    } = {},
  ) => {
    if (markdown === draftRef.current.markdown) return;
    pendingMarkdownTitleRef.current = options.title || null;
    const nextSources = syncMarkdownNodeSourcesImmediate(markdown);
    if (markdownEditorRef.current) {
      markdownEditorRef.current.applyDocument(markdown, options);
    } else {
      pendingMarkdownTitleRef.current = null;
      patchDraft({
        markdown,
        ...(options.title ? { title: options.title } : {}),
      });
    }
    if (options.lineIndex !== undefined) {
      const targetPath = findSourcePathForLine(options.lineIndex, nextSources);
      if (targetPath) {
        setActiveMapPath(targetPath);
      }
    }
  };

  const handleMarkdownSelectionChange = (selection: MarkdownSelection) => {
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    setActiveMapPath(
      findSourcePathForLine(
        selection.lineIndex,
        markdownNodeSourcesRef.current,
      ),
    );
  };

  const applySelectedNodeOperation = (
    operation: 'child' | 'sibling' | 'delete',
  ) => {
    if (!activeMapPath) return;
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const source = markdownNodeSourcesRef.current.get(activeMapPath);
    if (!source || (source.kind === 'block' && operation !== 'delete')) return;
    const markdown = draftRef.current.markdown;
    try {
      const command = applyMarkdownNodeCommand(
        markdown,
        source,
        operation === 'child'
          ? 'add_child'
          : operation === 'sibling'
            ? 'add_sibling'
            : 'delete',
        '新主题',
      );
      if (command.markdown === markdown) return;
      setLibraryError('');
      if (operation === 'delete') setActiveMapPath(null);
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: false,
        ...(source.lineIndex === markdownTitleLineIndex(markdown)
          ? { title: markdownTitle(command.markdown) }
          : {}),
      });
    } catch (error) {
      setLibraryError(errorMessage(error, '无法修改所选节点。'));
    }
  };

  const openVideoEmbedDialog = () => {
    if (
      !activeMapPath ||
      markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown
    )
      return;
    const source = markdownNodeSourcesRef.current.get(activeMapPath);
    if (!source || source.kind === 'block') return;
    setVideoEmbedDialog({
      nodePath: activeMapPath,
      nodeLabel: source.label,
      input: '',
      title: '',
      error: '',
    });
  };

  const openCodeBlockInsertDialog = (overridePath?: string) => {
    const targetPath = overridePath ?? activeMapPath;
    if (!targetPath) return;
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const source = markdownNodeSourcesRef.current.get(targetPath);
    if (!source || source.kind === 'block') return;
    setCanvasNodeContextMenu(null);
    setCodeBlockInsertDialog({
      nodePath: targetPath,
      nodeLabel: source.label,
      error: '',
    });
  };

  const handleConfirmInsertCodeBlock = (payload: {
    language: string;
    title: string;
    code: string;
  }) => {
    const dialog = codeBlockInsertDialog;
    if (!dialog) return;
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const source = markdownNodeSourcesRef.current.get(dialog.nodePath);
    if (!source || source.kind === 'block') {
      setCodeBlockInsertDialog((curr) =>
        curr ? { ...curr, error: '找不到目标节点，请关闭后重新选择。' } : curr,
      );
      return;
    }
    try {
      const command = applyInsertCodeBlockCommand(
        draftRef.current.markdown,
        source,
        {
          language: payload.language,
          title: payload.title,
          code: payload.code,
        },
      );
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: false,
      });
      setCodeBlockInsertDialog(null);
    } catch (error) {
      setCodeBlockInsertDialog((curr) =>
        curr
          ? { ...curr, error: errorMessage(error, '无法插入代码块。') }
          : curr,
      );
    }
  };

  const resolveExcelTargetNode = (overridePath?: string) => {
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const candidatePath = overridePath ?? activeMapPath;
    if (candidatePath) {
      const direct = markdownNodeSourcesRef.current.get(candidatePath);
      if (direct && direct.kind !== 'block') {
        return { nodePath: candidatePath, source: direct };
      }
    }
    for (const [path, source] of markdownNodeSourcesRef.current.entries()) {
      if (source.kind !== 'block') {
        return { nodePath: path, source };
      }
    }
    return null;
  };

  const openImageInsertFlow = async (overridePath?: string) => {
    const target = resolveExcelTargetNode(overridePath);
    if (!target) {
      setLibraryError('请先选择一个思维导图标题或列表节点，再插入图片。');
      return;
    }
    setCanvasNodeContextMenu(null);
    try {
      const selected = await openDialog({
        directory: false,
        multiple: true,
        title: '选择要插入思维导图的图片',
        filters: [
          {
            name: '图片文件',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'],
          },
        ],
      });
      const filePaths = (selected ?? []).filter(
        (item): item is string =>
          typeof item === 'string' && item.trim().length > 0,
      );
      if (filePaths.length === 0) return;

      setImageImportLoading(true);
      setLibraryError('');
      setSaveMessage(
        filePaths.length > 1
          ? `正在导入 ${filePaths.length} 张本地图片…`
          : '正在导入本地图片…',
      );

      let targetRelativePath = draftRef.current.relativePath;
      if (!targetRelativePath) {
        const savedDraft = await saveDraft(true);
        targetRelativePath = draftRef.current.relativePath;
        if (!savedDraft || !targetRelativePath) {
          throw new Error('请先选择文件库后再插入本地图片。');
        }
      }

      const importedItems: Array<{ markdown: string }> = [];
      for (const filePath of filePaths) {
        const imported = await importDocumentMediaFromFile(
          targetRelativePath,
          filePath,
        );
        const fileName =
          filePath
            .split(/[\\/]/)
            .pop()
            ?.replace(/\.[^.]+$/, '')
            .trim() || '图片';
        importedItems.push({
          markdown: imageMarkdown(fileName, imported.mediaId),
        });
      }

      if (
        markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown
      ) {
        syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
      }
      const latestSource =
        markdownNodeSourcesRef.current.get(target.nodePath) ?? target.source;
      const command = applyInsertImagesCommand(
        draftRef.current.markdown,
        latestSource,
        importedItems,
      );
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: false,
      });
      setSaveMessage(
        importedItems.length > 1
          ? `已插入 ${importedItems.length} 张图片`
          : '已插入本地图片',
      );
    } catch (error) {
      setLibraryError(errorMessage(error, '导入本地图片失败，请重试。'));
    } finally {
      setImageImportLoading(false);
    }
  };

  const openExcelImportFlow = async (
    overridePath?: string,
    presetFilePath?: string,
  ) => {
    const target = resolveExcelTargetNode(overridePath);
    if (!target) {
      setLibraryError('请先选择一个思维导图标题或列表节点，再导入 Excel。');
      return;
    }
    setCanvasNodeContextMenu(null);
    let filePath = presetFilePath?.trim() ?? '';
    try {
      if (!filePath) {
        const selected = await openDialog({
          directory: false,
          multiple: false,
          title: '选择 Excel 或 CSV 表格文件',
          filters: [
            {
              name: 'Excel 与数据表',
              extensions: ['xlsx', 'xlsm', 'csv', 'tsv'],
            },
          ],
        });
        if (typeof selected !== 'string' || !selected.trim()) return;
        filePath = selected;
      }
      setExcelImportLoading(true);
      setLibraryError('');
      const workbook = await libraryApi.parseExcelWorkbook({ filePath });
      setExcelImportDialog({
        nodePath: target.nodePath,
        nodeLabel: target.source.label,
        workbook,
        error: '',
      });
    } catch (error) {
      setLibraryError(errorMessage(error, '读取 Excel 表格失败。'));
    } finally {
      setExcelImportLoading(false);
    }
  };

  const handleConfirmExcelImport = async (
    payload: ExcelImportConfirmPayload,
  ) => {
    const dialog = excelImportDialog;
    if (!dialog) return;
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const source = markdownNodeSourcesRef.current.get(dialog.nodePath);
    if (!source || source.kind === 'block') {
      setExcelImportDialog((curr) =>
        curr
          ? { ...curr, error: '目标节点已发生变化，请关闭后重新选择节点。' }
          : curr,
      );
      return;
    }
    setExcelImportSubmitting(true);
    setExcelImportDialog((curr) => (curr ? { ...curr, error: '' } : curr));
    try {
      if (payload.mode === 'tree') {
        const branch = buildExcelTreeBranchMarkdown({
          rootTitle: payload.nodeTitle || payload.sheetName || payload.fileName,
          headers: payload.headers,
          rows: payload.rows,
          labelColIndex: payload.labelColIndex,
          groupColIndex: payload.groupColIndex,
        });
        const command = applyMarkdownNodeBranch(
          draftRef.current.markdown,
          source,
          branch.markdown,
        );
        applyMarkdownFromCanvas(command.markdown, {
          lineIndex: command.lineIndex,
          focus: false,
        });
        setSaveMessage(
          branch.omittedRowCount > 0
            ? `已导入前 ${branch.importedRowCount} 条节点（跳过超出上限的 ${branch.omittedRowCount} 行）`
            : `已将 ${branch.importedRowCount} 行 Excel 数据拆分为导图分支`,
        );
        setExcelImportDialog(null);
        return;
      }

      const storagePlan = shouldExternalizeExcelTable({
        headers: payload.headers,
        rows: payload.rows,
        rowCount: payload.rows.length,
        colCount: payload.colCount,
      });

      if (!storagePlan.externalize) {
        const command = applyInsertExcelTableCommand(
          draftRef.current.markdown,
          source,
          {
            title: payload.nodeTitle,
            tableMarkdown: storagePlan.markdownTable,
          },
        );
        applyMarkdownFromCanvas(command.markdown, {
          lineIndex: command.lineIndex,
          focus: false,
        });
        setSaveMessage(`已插入表格卡片（${payload.rows.length} 行）`);
        setExcelImportDialog(null);
        return;
      }

      let targetRelativePath = draftRef.current.relativePath;
      if (!targetRelativePath) {
        const savedDraft = await saveDraft(true);
        targetRelativePath = draftRef.current.relativePath;
        if (!savedDraft || !targetRelativePath) {
          throw new Error(
            '大型 Excel 表格需要保存为工作区资源文件，请先选择文件库后再导入。',
          );
        }
      }

      const tablePayload: StoredExcelTablePayload = {
        title: payload.nodeTitle || payload.sheetName,
        fileName: payload.fileName,
        sheetName: payload.sheetName,
        headers: payload.headers,
        rows: payload.rows,
        rowCount: payload.rows.length,
        colCount: payload.colCount,
      };
      const savedAsset = await libraryApi.saveMindmapTableAsset({
        documentRelativePath: targetRelativePath,
        tableJson: JSON.stringify(tablePayload),
      });
      const excelFence = buildExternalExcelFence({
        assetId: savedAsset.assetId,
        title: tablePayload.title,
        fileName: payload.fileName,
        sheetName: payload.sheetName,
        rowCount: payload.rows.length,
        colCount: payload.colCount,
        headers: payload.headers,
        previewRows: payload.rows.slice(0, 5),
      });
      const command = applyInsertExcelTableCommand(
        draftRef.current.markdown,
        source,
        {
          title: payload.nodeTitle,
          excelFence,
        },
      );
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: false,
      });
      setSaveMessage(
        `已外链保存 ${payload.rows.length} 行 Excel 表格到当前思维导图`,
      );
      setExcelImportDialog(null);
    } catch (error) {
      setExcelImportDialog((curr) =>
        curr
          ? { ...curr, error: errorMessage(error, '写入 Excel 数据失败。') }
          : curr,
      );
    } finally {
      setExcelImportSubmitting(false);
    }
  };

  const openHtmlExportDialog = () => {
    setHtmlExportDialog({
      busy: false,
      error: '',
      exportedPath: null,
      exportedBytes: 0,
    });
  };

  const handleConfirmHtmlExport = async (
    exportOptions: OfflineExportOptions,
  ) => {
    const fullRoot = fullMindmapRootRef.current;
    if (!fullRoot) {
      setHtmlExportDialog((curr) =>
        curr ? { ...curr, error: '当前没有可导出的思维导图内容。' } : curr,
      );
      return;
    }
    const focusedRoot =
      focusedMapPath && exportOptions.scope === 'focused'
        ? findPureNodeBySourcePath(fullRoot, focusedMapPath)
        : null;
    const targetRoot = focusedRoot ?? fullRoot;
    const baseTitle =
      markdownTitle(draftRef.current.markdown) ||
      draftRef.current.title ||
      '思维导图';
    const sanitizedName =
      baseTitle.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'mindmap';

    setHtmlExportDialog((curr) =>
      curr ? { ...curr, busy: true, error: '' } : curr,
    );
    try {
      const selectedPath = await saveDialog({
        title: '保存离线可交互 HTML 思维导图',
        defaultPath: `${sanitizedName}.html`,
        filters: [{ name: 'HTML 离线网页', extensions: ['html', 'htm'] }],
      });
      if (typeof selectedPath !== 'string' || !selectedPath.trim()) {
        setHtmlExportDialog((curr) => (curr ? { ...curr, busy: false } : curr));
        return;
      }

      const direction =
        mindmapStyles.find((s) => s.id === mindmapStyle)?.direction || 'both';
      const { html } = await generateOfflineMindmapHtml({
        title: baseTitle,
        documentId: draftRef.current.id,
        documentRelativePath: draftRef.current.relativePath,
        targetRoot,
        liveMarkmap: markmapRef.current,
        svg: svgRef.current,
        style: mindmapStyle,
        theme,
        direction,
        spacing: activeNodeSpacing,
        mediaBounds: mindmapMediaBounds,
        options: exportOptions,
      });
      const writtenBytes = await libraryApi.writeExportedMindmapHtml({
        filePath: selectedPath,
        html,
      });
      setSaveMessage('已导出离线可交互 HTML');
      setHtmlExportDialog({
        busy: false,
        error: '',
        exportedPath: selectedPath,
        exportedBytes: writtenBytes,
      });
    } catch (error) {
      setHtmlExportDialog((curr) =>
        curr
          ? {
              ...curr,
              busy: false,
              error: errorMessage(error, '导出离线 HTML 失败，请重试。'),
            }
          : curr,
      );
    }
  };

  const handleConvertNodeToCodeBlock = (nodePath: string) => {
    setCanvasNodeContextMenu(null);
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const source = markdownNodeSourcesRef.current.get(nodePath);
    if (!source || source.kind === 'block') return;
    try {
      const command = applyConvertNodeToCodeBlockCommand(
        draftRef.current.markdown,
        source,
      );
      setLibraryError('');
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: false,
      });
      setSaveMessage('已将该节点转换为可运行代码块');
    } catch (error) {
      setLibraryError(errorMessage(error, '无法将该节点转为代码块。'));
    }
  };

  const handleOpenCodeInCodeLab = useCallback(
    (
      language: TerminalCodeLabLanguage,
      source: string,
      origin?: CodeLabSourceOrigin,
    ) => {
      const resolvedOrigin: CodeLabSourceOrigin = origin ?? {
        kind: 'mindmap',
        title:
          markdownTitle(draftRef.current.markdown) ||
          draftRef.current.title ||
          '思维导图',
        locator: focusedMapPath ? `分支 ${focusedMapPath}` : '画布代码块',
        reference: draftRef.current.relativePath || 'mindmap:current',
      };
      setLabWorkspaceOpened(true);
      setExternalCodeLabPush({
        id: Date.now(),
        language,
        source,
        autoRun: false,
        origin: resolvedOrigin,
      });
      if (universalSplitActive) {
        if (!isWorkspaceVisible('lab')) {
          setSecondaryWorkspaceAndStore('lab');
        }
      } else {
        setActiveWorkspace('lab');
      }
    },
    [
      focusedMapPath,
      isWorkspaceVisible,
      setSecondaryWorkspaceAndStore,
      universalSplitActive,
    ],
  );

  const handleAskAgentAboutMindmapCode = useCallback(
    (req: MindmapCodeBlockAgentRequest) => {
      setAiCollapsed(false);
      setAiMode('visualization');
      if (req.nodePath) {
        setActiveMapPath(req.nodePath);
      }
      const rangeNote = req.sourceRange
        ? `（Markdown 第 ${req.sourceRange.lineIndex + 1}–${req.sourceRange.endLineIndex} 行）`
        : '';
      const intentHeader =
        req.intent === 'diagnose'
          ? `请帮我诊断并修复这段思维导图中的 ${req.language.toUpperCase()} 代码块${rangeNote}，修复前可先用 mindmap_run_code_block 试跑验证，再调用 mindmap_propose_code_block(mode="replace") 生成可确认的修改提案：`
          : req.intent === 'refactor'
            ? `请帮我重构优化这段思维导图中的 ${req.language.toUpperCase()} 代码块${rangeNote}，并用 mindmap_propose_code_block(mode="replace") 生成待确认提案：`
            : `请逐段解释这段思维导图中的 ${req.language.toUpperCase()} 代码块${rangeNote} 的核心逻辑、关键参数与潜在风险：`;
      const parts = [
        intentHeader,
        `\`\`\`${req.language}\n${req.source.trimEnd()}\n\`\`\``,
      ];
      if (req.errorText) {
        parts.push(
          `最近一次运行报错：\n\`\`\`text\n${req.errorText.slice(0, 2000)}\n\`\`\``,
        );
      } else if (req.outputSummary) {
        parts.push(
          `最近一次运行输出：\n\`\`\`text\n${req.outputSummary.slice(0, 1200)}\n\`\`\``,
        );
      }
      setExternalAgentPrompt({
        id: Date.now(),
        mode: 'visualization',
        prompt: parts.join('\n\n'),
        autoSend: req.intent === 'diagnose',
      });
    },
    [],
  );

  const insertVideoEmbedChild = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const dialog = videoEmbedDialog;
    if (!dialog) return;
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      setVideoEmbedDialog((current) =>
        current
          ? {
              ...current,
              error: '文档刚刚发生变化，请关闭后重新选择目标节点。',
            }
          : current,
      );
      return;
    }
    const source = markdownNodeSourcesRef.current.get(dialog.nodePath);
    if (!source || source.kind === 'block') {
      setVideoEmbedDialog((current) =>
        current
          ? { ...current, error: '找不到原来的目标节点，请重新选择节点。' }
          : current,
      );
      return;
    }
    const video = parseYouTubeEmbedInput(dialog.input);
    if (!video) {
      setVideoEmbedDialog((current) =>
        current
          ? {
              ...current,
              error:
                '无法识别视频。请粘贴 YouTube 链接，或包含 YouTube embed 地址的 iframe。',
            }
          : current,
      );
      return;
    }

    const title =
      dialog.title
        .trim()
        .replace(/[\r\n]+/g, ' ')
        .slice(0, 120) || 'YouTube 视频';
    const safeTitle = title
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\\/g, '\\\\')
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]');
    const startParameter =
      video.startSeconds > 0 ? `&t=${video.startSeconds}s` : '';
    const childText = `[${safeTitle}](https://www.youtube.com/watch?v=${video.id}${startParameter})`;
    try {
      const command = applyMarkdownNodeCommand(
        draftRef.current.markdown,
        source,
        'add_child',
        childText,
      );
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: true,
      });
      setActiveMapPath(dialog.nodePath);
      setVideoEmbedDialog(null);
    } catch (error) {
      setVideoEmbedDialog((current) =>
        current
          ? {
              ...current,
              error: errorMessage(error, '无法将视频添加到所选节点。'),
            }
          : current,
      );
    }
  };

  const openSelectedNodeNote = (overridePath?: string) => {
    const targetPath = overridePath ?? activeMapPath;
    if (!targetPath) return;
    if (markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown) {
      syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
    }
    const source = markdownNodeSourcesRef.current.get(targetPath);
    if (!source || source.kind === 'block') return;
    setCanvasNodeContextMenu(null);
    const current = draftRef.current.markdown;
    setNodeNoteDialog({
      nodeId: source.id || null,
      nodePath: targetPath,
      label: source.label,
      markdown: source.id ? getMarkdownNodeNote(current, source.id) : '',
      error: '',
    });
  };

  const saveSelectedNodeNote = () => {
    if (!nodeNoteDialog) return;
    if (!nodeNoteDialog.nodeId && !nodeNoteDialog.markdown.trim()) {
      setNodeNoteDialog(null);
      return;
    }
    const current = draftRef.current.markdown;
    const root = transformer.transform(markdownForMindmap(current)).root;
    const sources = buildMarkdownNodeSourceMap(current, root);
    const source = nodeNoteDialog.nodeId
      ? [...sources.values()].find(
          (candidate) => candidate.id === nodeNoteDialog.nodeId,
        )
      : sources.get(nodeNoteDialog.nodePath);
    if (!source) {
      setNodeNoteDialog((dialog) =>
        dialog
          ? { ...dialog, error: '节点已变化，请关闭后重新打开备注。' }
          : dialog,
      );
      return;
    }
    try {
      const command = applyMarkdownNodeCommand(
        current,
        source,
        'set_note',
        nodeNoteDialog.markdown,
      );
      if (command.markdown !== current)
        applyMarkdownFromCanvas(command.markdown);
      setNodeNoteDialog(null);
    } catch (error) {
      setNodeNoteDialog((dialog) =>
        dialog
          ? { ...dialog, error: errorMessage(error, '节点备注无法保存。') }
          : dialog,
      );
    }
  };

  const getAgentMindmap = (): ActiveMindmapSnapshot =>
    readAgentMindmap(draftRef.current, transformer);

  const proposeAgentNodeEdit = (
    input: ProposeNodeEditInput,
  ): NodeEditProposal =>
    buildAgentNodeEditProposal({
      draft: draftRef.current,
      transformer,
      input,
      ensureAiMathRenderable,
    });

  const proposeAgentNodeBranch = (input: {
    baseRevision: number;
    nodeId?: string;
    nodePath?: string;
    analysisMode: AgentAnalysisMode;
    branchMarkdown: string;
    rationale: string;
  }): NodeEditProposal =>
    buildAgentNodeBranchProposal({
      draft: draftRef.current,
      transformer,
      input,
      ensureAiMathRenderable,
    });

  const proposeAgentCodeBlock = (
    input: ProposeCodeBlockInput,
  ): NodeEditProposal =>
    buildAgentCodeBlockProposal({
      draft: draftRef.current,
      transformer,
      input,
    });

  const runAgentMindmapCodeBlock = async (
    input: RunMindmapCodeBlockInput,
  ): Promise<Record<string, unknown>> => {
    const cwd = librarySnapshotRef.current?.rootPath ?? null;
    let language = input.language;
    let source = input.code ?? '';
    let cacheKey: string | null = null;

    if (input.blockIndex !== undefined) {
      const fences = extractMarkdownCodeFences(draftRef.current.markdown);
      const fence = fences[input.blockIndex];
      if (!fence) {
        throw new Error(`找不到索引为 ${input.blockIndex} 的代码块。`);
      }
      source = fence.source;
      const norm = normalizeCodeBlockLanguage(fence.language);
      if (norm !== 'python' && norm !== 'c' && norm !== 'cpp') {
        throw new Error(
          `代码块 #${input.blockIndex} 的语言 (${fence.language}) 暂不支持直接执行。`,
        );
      }
      language = norm;
      cacheKey = computeCodeBlockResultKey(norm, fence.source, {
        lineIndex: fence.startLine,
        endLineIndex: fence.endLine,
      });
    }

    const effectiveLang = language ?? 'python';
    let execRes;
    if (effectiveLang === 'python') {
      let runtime: string | undefined;
      if (input.runtime === 'pyodide') {
        runtime = 'pyodide';
      } else if (input.runtime === 'local') {
        const envs = await detectMindmapPythonEnvs(cwd);
        runtime = envs[0]?.pythonPath ?? 'pyodide';
      }
      execRes = await executeMindmapPythonCode({ source, runtime, cwd });
    } else {
      execRes = await executeMindmapCCode({
        source,
        isCpp: effectiveLang === 'cpp',
        stdinInput: input.stdinInput,
      });
    }

    if (cacheKey) {
      setCachedCodeBlockResult(cacheKey, execRes);
    }

    return {
      ok: execRes.ok,
      language: execRes.language,
      runtimeLabel: execRes.runtimeLabel,
      durationMs: execRes.durationMs,
      exitCode: execRes.exitCode ?? null,
      output: execRes.plainSummary.slice(0, 6000),
      error: execRes.errorText ? execRes.errorText.slice(0, 3000) : '',
      richOutputCount: execRes.outputs.filter(
        (o) =>
          o.kind === 'image/png' ||
          o.kind === 'image/svg+xml' ||
          o.kind === 'text/html' ||
          o.kind === 'text/latex',
      ).length,
    };
  };

  const proposeLearningPath = (
    input: ProposeLearningPathInput,
  ): Promise<LearningPathProposal> =>
    buildLearningPathProposal({
      input,
      cachedVideo: (videoId) => youtubeSearchResultsRef.current.get(videoId),
    });

  const mindmapTurnBrief = useMemo(() => {
    const snapshot = getAgentMindmap();
    return {
      title: snapshot.title,
      revision: snapshot.revision,
      relativePath: snapshot.relativePath,
      nodeCount: snapshot.nodeCount,
      truncated: snapshot.truncated,
    };
  }, [
    editorDraft.markdown,
    editorDraft.revision,
    editorDraft.title,
    editorDraft.relativePath,
    transformer,
  ]);

  const agentCapabilities: AgentCapabilities = createAgentCapabilities({
    feed: {
      getWorkspace: () => activeWorkspace,
      getSelectedArticleId: () => feedSelectedArticleIdRef.current,
      notifySubscriptionsChanged: () =>
        setFeedExternalRevision((revision) => revision + 1),
    },
    reader: {
      getWorkspace: () => activeWorkspace,
      getReader: () => epubReader,
      getReaderBridge: () => readerAgentBridgeRef.current,
      getLibrarySnapshot: () => librarySnapshotRef.current,
      getCurrentChapter: () => currentEpubChapter,
      getOpenDocument: () =>
        isWorkspaceVisible('knowledge')
          ? (knowledgeSplitRef.current.focusedDocument ??
            workbench.controller.getState())
          : workbench.controller.getState(),
      editOpenDocument: (markdown) => {
        if (
          isWorkspaceVisible('knowledge') &&
          knowledgeSplitRef.current.focusedPath
        ) {
          knowledgeSplitRef.current.editDoc(
            knowledgeSplitRef.current.focusedPath,
            markdown,
          );
          return;
        }
        workbench.controller.edit(markdown);
      },
      saveOpenDocument: () => {
        if (
          isWorkspaceVisible('knowledge') &&
          knowledgeSplitRef.current.focusedPath
        ) {
          return knowledgeSplitRef.current.saveDoc(
            knowledgeSplitRef.current.focusedPath,
            true,
          );
        }
        return workbench.controller.save({ manual: true });
      },
      createKnowledgeDocument: async (options) => {
        if (isWorkspaceVisible('knowledge')) {
          const created = await knowledgeSplitRef.current.createNote(options);
          return Boolean(created);
        }
        return workbench.controller.createCustomDocument(options);
      },
      reloadLibrary: () =>
        agentHostRef.current.loadLibrary(false).then(() => undefined),
      openKnowledgeNote: (note) =>
        agentHostRef.current.openKnowledgeNote(note).then(() => undefined),
      navigateToChapter: ({ progressKey, href, label }) => {
        setEpubChapterNavigation({
          id: ++epubChapterNavigationIdRef.current,
          progressKey,
          href,
          label,
        });
      },
      notify: (message) => setSaveMessage(message),
    },
    mindmap: {
      getCurrentMindmap: getAgentMindmap,
      readCurrentKnowledgeDocument:
        (): ActiveKnowledgeDocumentSnapshot | null => {
          const ks = knowledgeSplitRef.current;
          const doc =
            ks.focusedDocument ??
            (() => {
              const wb = workbench.controller.getState();
              return wb && wb.kind === 'doc' ? wb : null;
            })();
          if (!doc) return null;
          return {
            title: doc.title,
            relativePath: doc.relativePath ?? null,
            category: doc.category || '我的笔记',
            kind: 'doc',
            markdown: doc.source,
            dirty: doc.revision !== doc.savedRevision,
            openTabs: ks.splitState.tabs.map((tab) => ({
              title: tab.title,
              relativePath: tab.path,
              active: tab.path === doc.relativePath,
            })),
          };
        },
      searchLibrary: (query, category) =>
        libraryApi.search({
          query,
          category: category || null,
        }),
      readDocument: (relativePath) => libraryApi.openDocument({ relativePath }),
      proposeNodeEdit: proposeAgentNodeEdit,
      proposeNodeBranch: proposeAgentNodeBranch,
      proposeCodeBlock: proposeAgentCodeBlock,
      runMindmapCodeBlock: runAgentMindmapCodeBlock,
    },
    player: {
      rememberYouTubeVideo: (video) => {
        youtubeSearchResultsRef.current.set(video.videoId, video);
      },
      listLearningPaths: async () => (await playerApi.overview()).learningPaths,
      getLearningPath: (pathId) => playerApi.learningPathGet(pathId),
      proposeLearningPath,
      getFavoritesBoard: () => playerApi.favoritesSnapshot(),
    },
  });
  agentCapabilitiesRef.current = agentCapabilities;

  useEffect(() => {
    const isFullToolWs = (ws: ActiveWorkspace | null) =>
      ws === 'lab' || ws === 'agent' || ws === 'terminal';
    const tools =
      isFullToolWs(activeWorkspace) || isFullToolWs(effectiveSecondaryWorkspace)
        ? agentToolCatalogForWorkspace('terminal')
        : agentToolCatalogForWorkspace(activeWorkspace);
    if (!tools) return;
    let cancelled = false;
    const specs = mcpToolSpecs(tools);
    mcpToolChain.current = mcpToolChain.current
      .catch(() => undefined)
      .then(() => agentApi.setBridgeTools({ tools: specs }))
      .then(() => {
        if (!cancelled) setAgentBridgeError('');
      })
      .catch((error: unknown) => {
        console.error('Unable to register Seamind MCP tools', error);
        if (!cancelled) {
          setAgentBridgeError(
            errorMessage(
              error,
              'Seamind 工具注册失败，终端里的 Agent 暂时用不了这些工具。',
            ),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace, effectiveSecondaryWorkspace]);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen<CliAgentToolRequest>(
      'seamind-cli-tool-request',
      async (event) => {
        const { requestId, name, arguments: input } = event.payload;
        const capabilities = agentCapabilitiesRef.current;
        if (!capabilities) {
          await agentApi
            .resolveBridge({
              requestId,
              result: {},
              error: 'Seamind 能力尚未初始化。',
            })
            .catch(() => undefined);
          return;
        }
        try {
          const execution = await executeAgentTool(
            name,
            JSON.stringify(input ?? {}),
            capabilities,
          );
          const blocked = (message: string) =>
            agentApi
              .resolveBridge({
                requestId,
                result: {},
                error: message,
              })
              .catch(() => undefined);
          if (pendingCliProposalRef.current) {
            const waitingOnMindmap = Boolean(execution.proposal);
            if (
              execution.favoritesCategorizationProposal ||
              execution.learningPathProposal ||
              execution.proposal ||
              execution.knowledgeNoteProposal ||
              execution.readerChapterProposal
            ) {
              await blocked(
                waitingOnMindmap
                  ? 'Seamind 正在等待你确认另一条导图修改提案。'
                  : 'Seamind 正在等待你确认另一条提案。',
              );
              return;
            }
          }
          if (execution.favoritesCategorizationProposal) {
            const pending: PendingCliProposal = {
              kind: 'favorites',
              requestId,
              proposal: execution.favoritesCategorizationProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            setActiveWorkspace('player');
            setPlayerOpened(true);
            return;
          }
          if (execution.learningPathProposal) {
            const pending: PendingCliProposal = {
              kind: 'learning-path',
              requestId,
              proposal: execution.learningPathProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            setActiveWorkspace('player');
            setPlayerOpened(true);
            return;
          }
          if (execution.proposal) {
            const pending: PendingCliProposal = {
              kind: 'mindmap',
              requestId,
              proposal: execution.proposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            return;
          }
          const readerProposal =
            execution.knowledgeNoteProposal ?? execution.readerChapterProposal;
          if (readerProposal) {
            const pending: PendingCliProposal = {
              kind: 'reader',
              requestId,
              proposal: readerProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            setActiveWorkspace('reader');
            return;
          }
          const structuredContent = {
            version: execution.version,
            permission: execution.permission,
            ...execution.result,
          };
          await agentApi.resolveBridge({
            requestId,
            result: {
              content: [
                { type: 'text', text: JSON.stringify(structuredContent) },
              ],
              structuredContent,
            },
            error: null,
          });
        } catch (caught) {
          await agentApi
            .resolveBridge({
              requestId,
              result: {},
              error:
                caught instanceof Error ? caught.message : '工具执行失败。',
            })
            .catch(() => undefined);
        }
      },
    )
      .then((stop) => {
        if (alive) unlisten = stop;
        else stop();
      })
      .catch((error: unknown) => {
        console.error('Unable to listen for Seamind MCP requests', error);
      });

    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const applyAgentProposal = async (
    proposal: NodeEditProposal,
  ): Promise<number | null> => {
    const current = draftRef.current;
    if (
      current.revision !== proposal.baseRevision ||
      current.relativePath !== proposal.baseRelativePath ||
      current.markdown !== proposal.baseMarkdown
    ) {
      return null;
    }
    if (proposal.htmlAssets?.length) {
      if (!current.relativePath) {
        throw new Error('请先保存当前思维导图，再插入生成的 HTML 资源。');
      }
      const assetIds = proposal.htmlAssets.map((asset) => asset.assetId);
      await libraryApi.saveGeneratedHtmlAssets({
        documentRelativePath: current.relativePath,
        assets: proposal.htmlAssets,
      });
      const latest = draftRef.current;
      if (
        latest.revision !== proposal.baseRevision ||
        latest.relativePath !== proposal.baseRelativePath ||
        latest.markdown !== proposal.baseMarkdown
      ) {
        await libraryApi
          .discardGeneratedHtmlAssets({
            documentRelativePath: current.relativePath,
            assetIds,
          })
          .catch(() => undefined);
        return null;
      }
    }
    applyMarkdownFromCanvas(proposal.markdown, { title: proposal.title });
    return draftRef.current.revision;
  };

  const resolvePendingCliProposal = async (apply: boolean) => {
    const pending = pendingCliProposalRef.current;
    if (!pending) return;
    if (pending.kind !== 'mindmap' && pendingCliBusy) return;
    if (!apply) {
      const error =
        pending.kind === 'mindmap'
          ? '用户在 Seamind 中拒绝了导图修改提案；导图没有变化。'
          : pending.kind === 'learning-path'
            ? '用户拒绝了学习路径提案；数据库没有变化。'
            : pending.kind === 'favorites'
              ? '用户取消了收藏视频智能归类提案；未做任何改动。'
              : pending.proposal.kind === 'chapter'
                ? '用户取消了章节跳转；阅读位置没有变化。'
                : '用户取消了读书笔记修改；笔记没有变化。';
      pendingCliProposalRef.current = null;
      setPendingCliProposal(null);
      setPendingCliError('');
      await agentApi
        .resolveBridge({
          requestId: pending.requestId,
          result: {},
          error,
        })
        .catch(() => undefined);
      return;
    }

    if (pending.kind === 'mindmap') {
      pendingCliProposalRef.current = null;
      setPendingCliProposal(null);
      let appliedRevision: number | null;
      try {
        appliedRevision = await applyAgentProposal(pending.proposal);
      } catch (error) {
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {},
            error: errorMessage(error, '无法保存下探分支资源。'),
          })
          .catch(() => undefined);
        return;
      }
      if (appliedRevision === null) {
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {},
            error:
              '当前导图在提案生成后发生了变化。请重新读取导图并提出新提案。',
          })
          .catch(() => undefined);
        return;
      }
      await agentApi
        .resolveBridge({
          requestId: pending.requestId,
          result: {
            content: [
              { type: 'text', text: '用户已在 Seamind 中确认并应用修改。' },
            ],
            structuredContent: {
              status: 'applied',
              title: pending.proposal.title,
              relativePath: pending.proposal.baseRelativePath,
              revision: appliedRevision,
            },
          },
          error: null,
        })
        .catch(() => undefined);
      return;
    }

    if (pending.kind === 'reader' && !agentCapabilitiesRef.current) {
      setPendingCliError('Seamind 能力尚未初始化。');
      return;
    }

    setPendingCliBusy(true);
    setPendingCliError('');
    try {
      if (pending.kind === 'learning-path') {
        const saved = await playerApi.learningPathSave(pending.proposal.input);
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        setPlayerOpened(true);
        setActiveWorkspace('player');
        playerOpenLearningPathRequestIdRef.current += 1;
        setPlayerOpenLearningPathRequest({
          id: playerOpenLearningPathRequestIdRef.current,
          pathId: saved.summary.pathId,
        });
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [
                {
                  type: 'text',
                  text: `用户已确认并保存学习路径「${saved.summary.title}」。`,
                },
              ],
              structuredContent: {
                status: 'applied',
                permission: 'user_approval',
                name: 'learning_path_propose',
                pathId: saved.summary.pathId,
                title: saved.summary.title,
                nodeCount: saved.summary.nodeCount,
                videoCount: saved.summary.videoCount,
              },
            },
            error: null,
          })
          .catch(() => undefined);
        return;
      }
      if (pending.kind === 'favorites') {
        const result = await applyFavoritesCategorizationProposal(
          pending.proposal,
        );
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        setPlayerOpened(true);
        setActiveWorkspace('player');
        playerOpenFavoritesRequestIdRef.current += 1;
        setPlayerOpenFavoritesRequestId(
          playerOpenFavoritesRequestIdRef.current,
        );
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [
                {
                  type: 'text',
                  text: `用户已确认并应用收藏视频智能归类：新建 ${result.createdCategories} 个分类、归类 ${result.assignedVideos} 个视频。`,
                },
              ],
              structuredContent: {
                status: 'applied',
                permission: 'user_approval',
                name: 'favorites_propose_categorization',
                createdCategories: result.createdCategories,
                assignedVideos: result.assignedVideos,
              },
            },
            error: null,
          })
          .catch(() => undefined);
        return;
      }

      const capabilities = agentCapabilitiesRef.current;
      if (!capabilities) throw new Error('Seamind 能力尚未初始化。');
      const proposal = pending.proposal;
      let text = '用户已确认。';
      let structuredContent: Record<string, unknown> = {
        status: 'applied',
        permission: 'user_approval',
      };
      if (proposal.kind === 'chapter') {
        if (!capabilities.syncReaderChapter) {
          throw new Error('请先在电子书阅读器中打开一本书。');
        }
        const synced = await capabilities.syncReaderChapter({
          chapterTarget: proposal.chapterTarget,
          reason: proposal.reason,
        });
        text = `用户已确认并跳转到「${synced.targetChapter}」。`;
        structuredContent = {
          ...structuredContent,
          name: 'knowledge_sync_reader_chapter',
          ...synced,
        };
      } else if (proposal.kind === 'update') {
        if (!capabilities.updateBookKnowledgeNote) {
          throw new Error('请先在电子书阅读器中打开一本书。');
        }
        const saved = await capabilities.updateBookKnowledgeNote({
          content: proposal.content,
          mode: proposal.mode,
          rationale: proposal.rationale,
          chapterTarget: proposal.chapterTarget,
        });
        text = `用户已确认并${proposal.mode === 'append' ? '追加' : '更新'}读书笔记「${saved.title}」。`;
        structuredContent = {
          ...structuredContent,
          name: 'knowledge_update_book_note',
          ...saved,
        };
      } else {
        if (!capabilities.appendBookKnowledgeExcerpt) {
          throw new Error('请先在电子书阅读器中打开一本书。');
        }
        const saved = await capabilities.appendBookKnowledgeExcerpt({
          excerpt: proposal.excerpt,
          commentary: proposal.commentary,
          chapterLabel: proposal.chapterLabel,
        });
        text = `用户已确认并把摘录写入「${saved.title}」。`;
        structuredContent = {
          ...structuredContent,
          name: 'knowledge_append_excerpt',
          ...saved,
        };
      }
      pendingCliProposalRef.current = null;
      setPendingCliProposal(null);
      await agentApi
        .resolveBridge({
          requestId: pending.requestId,
          result: {
            content: [{ type: 'text', text }],
            structuredContent,
          },
          error: null,
        })
        .catch(() => undefined);
    } catch (error) {
      const fallback =
        pending.kind === 'learning-path'
          ? '保存学习路径失败。'
          : pending.kind === 'favorites'
            ? '应用收藏视频分类提案失败。'
            : '应用阅读操作失败。';
      setPendingCliError(errorMessage(error, fallback));
    } finally {
      setPendingCliBusy(false);
    }
  };

  const undoAgentProposal = async (
    proposal: NodeEditProposal,
    appliedRevision: number,
  ): Promise<boolean> => {
    const current = draftRef.current;
    if (
      current.revision !== appliedRevision ||
      (proposal.baseRelativePath !== null &&
        current.relativePath !== proposal.baseRelativePath) ||
      current.markdown !== proposal.markdown
    ) {
      return false;
    }
    applyMarkdownFromCanvas(proposal.baseMarkdown, {
      title: proposal.baseTitle,
    });
    if (proposal.htmlAssets?.length && proposal.baseRelativePath) {
      await libraryApi
        .discardGeneratedHtmlAssets({
          documentRelativePath: proposal.baseRelativePath,
          assetIds: proposal.htmlAssets.map((asset) => asset.assetId),
        })
        .catch(() => undefined);
    }
    return true;
  };

  codeBlockEditHandlerRef.current = (
    language: string,
    previous: string,
    next: string,
    sourceRange?: CodeBlockSourceRange,
  ): boolean => {
    const activeDraft = draftRef.current;
    const markdown = sourceRange
      ? updateMarkdownCodeFenceAtRange(
          activeDraft.markdown,
          language,
          sourceRange.lineIndex,
          sourceRange.endLineIndex,
          previous,
          next,
        )
      : updateMarkdownCodeFence(activeDraft.markdown, language, previous, next);
    if (markdown === activeDraft.markdown) return false;
    applyMarkdownFromCanvas(markdown);
    return true;
  };

  const handleMathVisualizationChange = (
    language: string,
    previous: string,
    next: string,
    nodePath: string | null,
  ) => {
    if (
      !nodePath ||
      markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown
    )
      return;
    const source = markdownNodeSourcesRef.current.get(nodePath);
    if (!source || source.kind !== 'block') return;
    const current = draftRef.current.markdown;
    const markdown = updateMarkdownCodeFenceAtRange(
      current,
      language,
      source.lineIndex,
      source.endLineIndex,
      previous,
      next,
    );
    if (markdown === current) {
      setLibraryError('无法定位该数学可视化代码块，请先从源文本重新渲染。');
      return;
    }
    setLibraryError('');
    applyMarkdownFromCanvas(markdown, {
      lineIndex: source.lineIndex,
      endLineIndex: source.endLineIndex,
      focus: true,
    });
  };

  const handleRunCodeInTerminal = useCallback(
    async (language: string, source: string, title?: string) => {
      try {
        const isCpp =
          language === 'cpp' || language === 'c++' || language === 'cxx';
        const stageResult = await terminalApi.stageCSource({
          source,
          suggestedName: title ?? null,
          workspaceRoot: librarySnapshot?.rootPath ?? null,
          isCpp,
        });

        if (
          (activeWorkspace === 'mindmap' || activeWorkspace === 'knowledge') &&
          viewportWidth >= 1080
        ) {
          setTerminalDock('right');
          try {
            localStorage.setItem('seamind:terminal-dock:v1', 'right');
          } catch {
            /* Keep the preference in memory. */
          }
        }
        setRunnerTerminalOpen(true);
        setPendingRunnerRawInput({
          id: `run-c-${Date.now()}`,
          text: stageResult.command,
          execute: true,
        });
      } catch (error) {
        setSaveMessage(
          `启动 C 终端运行失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    [activeWorkspace, librarySnapshot?.rootPath, viewportWidth],
  );

  const onSplitDividerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const panelEl = document.getElementById('seamind-terminal-panel');
      if (!panelEl) return;
      const rect = panelEl.getBoundingClientRect();
      const startY = event.clientY;
      const initialRatio = terminalSplitRatio;

      const onPointerMove = (e: PointerEvent) => {
        const deltaY = e.clientY - startY;
        const newRatio = Math.max(
          0.15,
          Math.min(0.85, initialRatio + deltaY / rect.height),
        );
        setTerminalSplitRatio(newRatio);
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    },
    [terminalSplitRatio],
  );

  const installLibrarySnapshot = (snapshot: LibrarySnapshot) => {
    const rootChanged =
      librarySnapshotRef.current?.rootPath !== snapshot.rootPath;
    if (rootChanged) {
      readerOpenSequenceRef.current += 1;
      setPdfBookReader(null);
    }
    librarySnapshotRef.current = snapshot;
    setLibrarySnapshot(snapshot);
    if (
      rootChanged ||
      (!libraryQueryRef.current && !categoryFilterRef.current)
    ) {
      setMindmapDocuments(
        snapshot.documents.filter((document) => document.kind === 'mindmap'),
      );
    }
  };

  const searchLibrary = async (
    query = libraryQuery,
    category = categoryFilter,
  ) => {
    const sequence = ++searchRequestRef.current;
    const documents = await libraryApi.search({
      query,
      category: category || null,
      kind: 'mindmap',
    });
    if (sequence === searchRequestRef.current) setMindmapDocuments(documents);
  };

  const loadHistoryVersion = async (versionId: string) => {
    const documentId = draftRef.current.id;
    if (!documentId) return;
    const request = ++historyLoadRequestRef.current;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const snapshot = await libraryApi.loadVersion({ documentId, versionId });
      if (
        request === historyLoadRequestRef.current &&
        draftRef.current.id === documentId
      ) {
        setHistoryPreview(snapshot);
      }
    } catch (error) {
      if (request === historyLoadRequestRef.current)
        setHistoryError(errorMessage(error, '无法读取历史版本内容。'));
    } finally {
      if (request === historyLoadRequestRef.current) setHistoryLoading(false);
    }
  };

  const closeDocumentHistory = () => {
    historyLoadRequestRef.current += 1;
    setHistoryOpen(false);
  };

  const openDocumentHistory = async () => {
    const current = draftRef.current;
    if (!current.id || !current.relativePath) return;
    const request = ++historyLoadRequestRef.current;
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError('');
    setHistoryPreview(null);
    setHistoryVersions([]);
    if (current.dirty && !(await saveDraft())) {
      if (request === historyLoadRequestRef.current) {
        setHistoryError('当前修改尚未保存，历史记录未能加载。');
        setHistoryLoading(false);
      }
      return;
    }
    if (request !== historyLoadRequestRef.current) return;
    const target = draftRef.current;
    if (!target.id || target.id !== current.id) {
      setHistoryError('当前思维导图已变化，请重新打开历史记录。');
      setHistoryLoading(false);
      return;
    }
    try {
      const versions = await libraryApi.listVersions({ documentId: target.id });
      if (
        request !== historyLoadRequestRef.current ||
        draftRef.current.id !== target.id
      ) {
        return;
      }
      setHistoryVersions(versions);
      if (versions[0]) await loadHistoryVersion(versions[0].versionId);
    } catch (error) {
      if (request === historyLoadRequestRef.current)
        setHistoryError(errorMessage(error, '无法读取历史版本列表。'));
    } finally {
      if (request === historyLoadRequestRef.current) setHistoryLoading(false);
    }
  };

  const restoreHistoryVersion = async () => {
    const selected = historyPreview;
    const current = draftRef.current;
    if (
      !selected ||
      !current.id ||
      !current.relativePath ||
      current.id !== selected.documentId
    ) {
      setHistoryError('当前思维导图已变化，请重新打开历史记录。');
      return;
    }
    setHistoryBusy(true);
    setHistoryError('');
    try {
      if (current.dirty && !(await saveDraft())) return;
      const latest = draftRef.current;
      if (latest.id !== selected.documentId || !latest.relativePath) {
        setHistoryError('当前思维导图已变化，未执行恢复。');
        return;
      }
      const restored = await libraryApi.restoreVersion({
        documentId: selected.documentId,
        relativePath: latest.relativePath,
        versionId: selected.versionId,
      });
      installDraft(
        createDraft({
          id: restored.document.id,
          relativePath: restored.document.relativePath,
          title: restored.document.title,
          category: restored.document.category || '未分类',
          mapType: restored.document.mapType || '通用',
          tags: restored.document.tags.join(', '),
          markdown: restored.markdown,
          revision: latest.revision + 1,
        }),
      );
      const updatedLibrary = librarySnapshotRef.current;
      if (updatedLibrary) {
        const parts = restored.document.category.split('/').filter(Boolean);
        const categories = new Set(updatedLibrary.categories);
        for (let index = 1; index <= parts.length; index += 1)
          categories.add(parts.slice(0, index).join('/'));
        const nextLibrary = {
          ...updatedLibrary,
          categories: [...categories].sort(),
          documents: [
            restored.document,
            ...updatedLibrary.documents.filter(
              (document) => document.id !== restored.document.id,
            ),
          ],
        };
        installLibrarySnapshot(nextLibrary);
      }
      void searchLibrary().catch((error) =>
        setLibraryError(errorMessage(error, '更新搜索索引失败')),
      );
      closeDocumentHistory();
      setHistoryPreview(null);
      setSaveMessage('已恢复到所选版本');
      setLibraryError('');
    } catch (error) {
      setHistoryError(errorMessage(error, '恢复历史版本失败。'));
    } finally {
      setHistoryBusy(false);
    }
  };

  const saveDraft = async (force = false): Promise<boolean> => {
    if (
      previewDocumentPath !== null &&
      previewDocumentPath === draftRef.current.relativePath
    )
      return true;
    const activeSave = activeSaveRef.current;
    if (activeSave) {
      const saved = await activeSave;
      if (!saved) return false;
      if (draftRef.current.dirty) return saveDraft(force);
      return true;
    }

    const snapshot = draftRef.current;
    if (!force && !snapshot.dirty && snapshot.relativePath) return true;
    if (!librarySnapshotRef.current?.rootPath) {
      setSaveMessage('请先选择文件库目录');
      return false;
    }

    const input: SaveDocumentInput = {
      id: snapshot.id,
      relativePath: snapshot.relativePath,
      title: snapshot.title.trim() || markdownTitle(snapshot.markdown),
      category: snapshot.category,
      mapType: snapshot.mapType,
      tags: snapshot.tags
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
      markdown: snapshot.markdown,
      historySource: force ? 'manual' : 'autosave',
    };
    setSaveMessage('正在保存…');
    const task = (async () => {
      try {
        const savedDocument = await libraryApi.saveDocument({
          input,
        });
        const latest = draftRef.current;
        const unchanged = latest.revision === snapshot.revision;
        const next: EditorDraft = {
          ...latest,
          id: savedDocument.id,
          relativePath: savedDocument.relativePath,
          ...(unchanged
            ? {
                title: savedDocument.title,
                category: savedDocument.category,
                mapType: savedDocument.mapType,
                tags: savedDocument.tags.join(', '),
              }
            : {}),
          dirty: !unchanged,
        };
        draftRef.current = next;
        setEditorDraft(next);
        setPendingEpubImport(false);
        setSaveMessage(unchanged ? '已保存到本机' : '正在保存后续修改…');
        lastSaveErrorRef.current = '';
        setLibraryError('');

        const currentLibrary = librarySnapshotRef.current;
        if (currentLibrary) {
          const categories = new Set(currentLibrary.categories);
          const parts = savedDocument.category.split('/').filter(Boolean);
          for (let index = 1; index <= parts.length; index += 1)
            categories.add(parts.slice(0, index).join('/'));
          const documents = [
            savedDocument,
            ...currentLibrary.documents.filter(
              (document) =>
                document.relativePath !== savedDocument.relativePath &&
                document.id !== savedDocument.id,
            ),
          ];
          const updatedLibrary = {
            ...currentLibrary,
            categories: [...categories].sort(),
            documents,
          };
          librarySnapshotRef.current = updatedLibrary;
          setLibrarySnapshot(updatedLibrary);
        }
        void searchLibrary().catch((error) =>
          setLibraryError(errorMessage(error, '更新搜索索引失败')),
        );
        return true;
      } catch (error) {
        lastSaveErrorRef.current = errorMessage(error, '保存失败');
        setSaveMessage(lastSaveErrorRef.current);
        return false;
      }
    })();
    activeSaveRef.current = task;
    const saved = await task;
    if (activeSaveRef.current === task) activeSaveRef.current = null;
    if (
      saved &&
      draftRef.current.dirty &&
      draftRef.current.revision !== snapshot.revision
    ) {
      return saveDraft(true);
    }
    return saved;
  };
  saveDraftRef.current = () => saveDraft();

  const leavePlantUmlSession = () => {
    const current = plantUmlSessionRef.current;
    if (!current) return true;
    if (
      current.source !== current.savedSource &&
      !window.confirm(
        current.request.saveTarget === 'file'
          ? '当前 PUML 文件有未保存的修改，仍要切换到其他文件吗？'
          : '当前 PUML 修改尚未同步到 Markdown，仍要切换到其他文件吗？',
      )
    ) {
      return false;
    }
    plantUmlSessionRef.current = null;
    setPlantUmlSession(null);
    return true;
  };

  const parkUnsavedDraft = () => {
    const rootPath = librarySnapshotRef.current?.rootPath ?? '';
    if (
      recoverableDraft &&
      (recoverableDraft.rootPath !== rootPath ||
        recoverableDraft.draft.revision !== draftRef.current.revision ||
        recoverableDraft.draft.relativePath !== draftRef.current.relativePath)
    ) {
      setLibraryError(
        '已有一份未保存草稿，请先恢复并处理，再切换另一份保存失败的导图。',
      );
      return false;
    }
    if (
      !window.confirm(
        `${lastSaveErrorRef.current || '保存失败'}\n\n当前导图未能保存。继续切换会暂存这份草稿，之后可在底部点击“恢复草稿”返回。是否继续？`,
      )
    )
      return false;
    const recovery = { rootPath, draft: draftRef.current };
    setRecoverableDraft(recovery);
    try {
      localStorage.setItem(RECOVERABLE_DRAFT_KEY, JSON.stringify(recovery));
    } catch {
      // Keep the draft in memory for this app session.
    }
    const parked = { ...draftRef.current, dirty: false };
    draftRef.current = parked;
    setEditorDraft(parked);
    setSaveMessage('未保存草稿已暂存');
    return true;
  };

  const canLeaveMindmapDraft = async () =>
    !draftRef.current.dirty || (await saveDraft()) || parkUnsavedDraft();

  const restoreRecoverableDraft = async () => {
    const recovery = recoverableDraft;
    if (!recovery) return;
    if (recovery.rootPath !== librarySnapshotRef.current?.rootPath) {
      setLibraryError('这份草稿属于另一个文件库，请先切回原文件库。');
      return;
    }
    if (draftRef.current.dirty && !(await saveDraft())) {
      setLibraryError('当前导图尚未保存，请先处理后再恢复草稿。');
      return;
    }
    if (!leavePlantUmlSession() || !(await workbench.controller.leave()))
      return;
    installDraft({ ...recovery.draft, dirty: true });
    setActiveWorkspace('mindmap');
    setRecoverableDraft(null);
    try {
      localStorage.removeItem(RECOVERABLE_DRAFT_KEY);
    } catch {
      // The restored draft is already open.
    }
    setSaveMessage('已恢复未保存草稿，请修改标题或分类后保存');
  };

  const openMap = async (
    document: Pick<MapDocument, 'relativePath' | 'kind'>,
    options: { asMindmap?: boolean } = {},
  ) => {
    if (!leavePlantUmlSession()) return false;
    if (document.kind === 'doc' && !options.asMindmap) {
      if (!(await canLeaveMindmapDraft())) return false;
      if (await knowledgeSplit.openNote(document)) {
        setPreviewDocumentPath(null);
        setActiveWorkspace('knowledge');
        return true;
      }
      return false;
    }
    if (!(await workbench.controller.leave())) return false;
    if (!(await canLeaveMindmapDraft())) return false;
    setSaveMessage('正在打开思维导图…');
    try {
      const opened = await libraryApi.openDocument({
        relativePath: document.relativePath,
      });
      const next = createDraft({
        id: opened.document.id,
        relativePath: opened.document.relativePath,
        title: opened.document.title,
        category: opened.document.category || '未分类',
        mapType: opened.document.mapType || '通用',
        tags: opened.document.tags.join(', '),
        markdown: opened.markdown,
      });
      installDraft(next);
      setPreviewDocumentPath(
        options.asMindmap && opened.document.kind === 'doc'
          ? opened.document.relativePath
          : null,
      );
      setSaveMessage(options.asMindmap ? '文档导图预览 · 只读' : '已打开');
      setLibraryError('');
      return true;
    } catch (error) {
      setLibraryError(errorMessage(error, '打开思维导图失败'));
      setSaveMessage('打开失败');
      return false;
    }
  };

  const showKnowledgeDocuments = async () => {
    const switchTargetToKnowledge = () => {
      if (
        universalSplitActive &&
        effectiveSecondaryWorkspace === 'mindmap' &&
        activeWorkspace !== 'mindmap'
      ) {
        setSecondaryWorkspaceAndStore('knowledge');
      } else {
        setActiveWorkspace('knowledge');
      }
    };
    if (knowledgeSplit.splitState.tabs.length > 0) {
      switchTargetToKnowledge();
      return;
    }
    const recent = librarySnapshotRef.current?.documents
      .filter((document) => document.kind === 'doc')
      .sort((left, right) => right.updatedAt - left.updatedAt)[0];
    if (recent) {
      await knowledgeSplit.openNote(recent);
      setPreviewDocumentPath(null);
    }
    switchTargetToKnowledge();
  };

  const loadLibrary = async (openRecent: boolean) => {
    setLibraryBusy(true);
    try {
      const snapshot = await libraryApi.status();
      installLibrarySnapshot(snapshot);
      setLibraryError('');
      setSaveMessage(snapshot.rootPath ? '文件库已就绪' : '请选择文件库目录');
      if (openRecent) {
        const recent = snapshot.documents.find(
          (document) =>
            document.kind ===
            (activeWorkspace === 'knowledge' ? 'doc' : 'mindmap'),
        );
        if (recent) await openMap(recent);
      }
    } catch (error) {
      setLibraryError(errorMessage(error, '无法读取文件库'));
      setSaveMessage('文件库不可用');
    } finally {
      setLibraryBusy(false);
    }
  };

  const chooseLibraryRoot = async () => {
    if (draftRef.current.dirty && !(await saveDraft())) return;
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: '选择 Seamind 知识库目录',
      });
      if (typeof selected !== 'string') return;
      if (!leavePlantUmlSession()) return;
      if (!(await workbench.controller.leave())) return;
      if (!(await knowledgeSplit.closeAll())) return;
      const keepKnowledgeWorkspace = activeWorkspace === 'knowledge';
      setLibraryBusy(true);
      const snapshot = await libraryApi.setRoot({
        path: selected,
      });
      installLibrarySnapshot(snapshot);
      setLibraryError('');
      setCategoryFilter('');
      setLibraryQuery('');
      if (keepKnowledgeWorkspace) {
        const firstNote = snapshot.documents.find((doc) => doc.kind === 'doc');
        if (firstNote) await knowledgeSplit.openNote(firstNote);
        setSaveMessage('文件库已设置');
      } else if (snapshot.documents.some((doc) => doc.kind === 'mindmap')) {
        const firstMindmap = snapshot.documents.find(
          (doc) => doc.kind === 'mindmap',
        );
        if (firstMindmap) await openMap(firstMindmap);
      } else {
        installDraft(
          createDraft({
            title: '新建思维导图',
            category: '未分类',
            markdown: '# 新建思维导图\n\n## 主题\n',
          }),
        );
        setSaveMessage('文件库已设置');
      }
    } catch (error) {
      setLibraryError(errorMessage(error, '设置文件库失败'));
    } finally {
      setLibraryBusy(false);
    }
  };

  const createNewDocument = async () => {
    if (!leavePlantUmlSession()) return;
    if (!(await workbench.controller.leave())) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    const revision = draftRef.current.revision + 1;
    const category = categoryFilter || '未分类';
    installDraft(
      createDraft({
        title: '新建思维导图',
        category,
        mapType: category.split('/').at(-1) || '通用',
        markdown: '# 新建思维导图\n\n## 主题\n',
        dirty: true,
        revision,
      }),
    );
    setSaveMessage('正在创建…');
  };

  const prepareForEpubImport = async () => {
    if (pendingEpubImport) {
      if (
        !window.confirm(
          '当前 EPUB 目录草稿还没有保存。继续导入会替换这份草稿，是否继续？',
        )
      )
        return false;
    } else if (draftRef.current.dirty && !(await saveDraft())) {
      return false;
    }
    return leavePlantUmlSession() && (await workbench.controller.leave());
  };

  const importEpubPath = async (
    path: string,
    droppedEpubCount = 1,
    includeAiSummary = false,
  ) => {
    if (epubImportInFlightRef.current) return;
    epubImportInFlightRef.current = true;
    setLibraryBusy(true);
    setSaveMessage('正在读取 EPUB 目录…');
    setLibraryError('');
    try {
      const outline = await epubApi.importToc({ path });
      const currentDraft = draftRef.current;
      const importedDraft = createDraft({
        title: outline.title,
        category: categoryFilter || '未分类',
        mapType: 'EPUB 目录',
        tags: 'EPUB, 目录',
        markdown: outline.markdown,
        dirty: true,
        revision: currentDraft.revision + 1,
      });
      installDraft(importedDraft);
      setPendingEpubImport(true);
      const droppedNotice =
        droppedEpubCount > 1
          ? `（检测到 ${droppedEpubCount} 本 EPUB，本次先导入第一本）`
          : '';
      const sectionNotice =
        outline.sectionCount > 0
          ? `提取正文小节 ${outline.sectionCount} 个，覆盖 ${outline.enrichedChapterCount} 个目录项`
          : '正文未检测到小节标题';
      const skippedNotice =
        outline.skippedChapterCount > 0
          ? `；${outline.skippedChapterCount} 个目录项的小节未能解析`
          : '';
      const warningNotice = outline.warnings[0]
        ? `；提示：${outline.warnings[0]}`
        : '';
      const importNotice = `已从 ${outline.sourceFile} 导入 ${outline.chapterCount} 个目录条目；${sectionNotice}${skippedNotice}${warningNotice}，请检查后保存${droppedNotice}`;
      let aiSummaryNotice = '';
      if (includeAiSummary) {
        setSaveMessage('目录已导入，正在将章节正文发送到当前 AI 模型生成摘要…');
        try {
          const result = await epubApi.summarizeChapters({
            path,
            baseUrl: providerSettings.baseUrl,
            model: providerSettings.model,
            markdown: outline.markdown,
          });
          if (draftRef.current === importedDraft) {
            installDraft({
              ...importedDraft,
              markdown: result.markdown,
              dirty: true,
              revision: importedDraft.revision + 1,
            });
            aiSummaryNotice = `；AI 已生成 ${result.summarizedChapterCount} 章摘要`;
            if (result.truncatedChapterCount > 0) {
              aiSummaryNotice += `（${result.truncatedChapterCount} 章仅使用前约 4000 字）`;
            }
            if (result.unavailableChapterCount > 0) {
              aiSummaryNotice += `；${result.unavailableChapterCount} 章正文未能提取`;
            }
            if (result.notSummarizedChapterCount > 0) {
              aiSummaryNotice += `；${result.notSummarizedChapterCount} 章未获得摘要`;
            }
            if (result.omittedChapterCount > 0) {
              aiSummaryNotice += `；为控制请求范围，跳过 ${result.omittedChapterCount} 章`;
            }
          } else {
            aiSummaryNotice =
              '；AI 摘要已返回，但导入后草稿发生了编辑，未覆盖你的修改';
          }
        } catch (error) {
          aiSummaryNotice = `；AI 摘要失败，仍保留本地目录：${errorMessage(error, '摘要请求失败')}`;
        }
      }
      setSaveMessage(`${importNotice}${aiSummaryNotice}`);
    } catch (error) {
      setLibraryError(errorMessage(error, '导入 EPUB 目录失败'));
      setSaveMessage('EPUB 导入失败');
    } finally {
      epubImportInFlightRef.current = false;
      setLibraryBusy(false);
      setSummarizeEpubOnImport(false);
    }
  };

  const importDroppedEpubs = async (paths: string[]) => {
    const includeAiSummary = summarizeEpubOnImport;
    setSummarizeEpubOnImport(false);
    const epubPaths = paths.filter(isEpubPath);
    if (epubPaths.length === 0) {
      setLibraryError('请拖入 .epub 电子书文件以导入目录。');
      return;
    }
    if (libraryBusy || epubImportInFlightRef.current) {
      setLibraryError('文件库正在处理其他操作，请稍后再导入 EPUB。');
      return;
    }
    if (!(await prepareForEpubImport())) return;
    await importEpubPath(epubPaths[0], epubPaths.length, includeAiSummary);
  };

  epubDropHandlerRef.current = (paths) => {
    if (classifyBookDrop(paths, activeWorkspace === 'reader') === 'books') {
      bookShelfDropHandlerRef.current(paths);
      return;
    }
    const excelPath = paths.find(isExcelFilePath);
    if (
      excelPath &&
      activeWorkspace === 'mindmap' &&
      !plantUmlSessionRef.current &&
      !paths.some(isEpubPath)
    ) {
      void openExcelImportFlow(undefined, excelPath);
      return;
    }
    void importDroppedEpubs(paths);
  };

  const importEpub = async () => {
    const includeAiSummary = summarizeEpubOnImport;
    setSummarizeEpubOnImport(false);
    if (!(await prepareForEpubImport())) return;
    try {
      const selected = await openDialog({
        multiple: false,
        title: '导入 EPUB 目录',
        filters: [{ name: 'EPUB 电子书', extensions: ['epub'] }],
      });
      if (typeof selected !== 'string') return;
      await importEpubPath(selected, 1, includeAiSummary);
    } catch (error) {
      setLibraryError(errorMessage(error, '导入 EPUB 目录失败'));
      setSaveMessage('EPUB 导入失败');
    }
  };

  const openLibraryEpub = async (book: EpubBookDocument) => {
    if (!leavePlantUmlSession()) return false;
    const openSequence = ++readerOpenSequenceRef.current;
    try {
      const path = await libraryApi.openEpubBook({
        relativePath: book.relativePath,
      });
      if (openSequence !== readerOpenSequenceRef.current) return false;
      epubRestoreAttemptedRef.current = true;
      try {
        localStorage.setItem(LAST_READER_BOOK_KEY, book.relativePath);
      } catch {
        // The current book remains open when browser storage is unavailable.
      }
      setEpubReader({
        source: convertFileSrc(path),
        progressKey: epubProgressKey(book),
        bookId: epubBookIdentity(book.relativePath),
        relativePath: book.relativePath,
        title: book.title,
      });
      setPdfBookReader(null);
      setEpubChapterNavigation(null);
      setActiveWorkspace('reader');
      setLibraryError('');
      return true;
    } catch (error) {
      setLibraryError(errorMessage(error, '打开 EPUB 电子书失败'));
      return false;
    }
  };

  const createResourceTask = (resource: TaskResource, title?: string) => {
    taskRequestIdRef.current += 1;
    setTaskCreateRequest({ id: taskRequestIdRef.current, resource, title });
    setActiveWorkspace('tasks');
  };

  const openLinkedTask = (id: string) => {
    setTaskOpenId(id);
    setActiveWorkspace('tasks');
  };

  const createBookTask = (
    book: EpubBookDocument,
    chapter?: { href: string; label: string },
  ) => {
    const rootPath = librarySnapshot?.rootPath;
    if (!rootPath) {
      setLibraryError('请先选择电子书所在的文件库。');
      return;
    }
    createResourceTask(
      {
        kind: 'ebook',
        resourceId: crypto.randomUUID(),
        title: book.title,
        rootPath,
        relativePath: book.relativePath,
        progressKey: epubProgressKey(book),
        bookId: epubBookIdentity(book.relativePath),
        href: chapter?.href || null,
      },
      chapter?.label ? `阅读 ${book.title} · ${chapter.label}` : undefined,
    );
  };

  const openTaskResource = async (resource: TaskResource): Promise<boolean> => {
    if (resource.kind === 'ebook') {
      if (
        !librarySnapshot?.rootPath ||
        librarySnapshot.rootPath !== resource.rootPath
      ) {
        throw new Error('请先切换到这项任务对应的电子书文件库。');
      }
      const book = findLibraryEpubForTask(librarySnapshot.books, resource);
      if (!book) throw new Error('找不到关联电子书，请编辑任务并重新选择。');
      if (
        resource.progressKey &&
        !sameEpubProgressFile(epubProgressKey(book), resource.progressKey)
      ) {
        throw new Error('电子书文件已变化，请编辑任务并确认重新关联。');
      }
      const opened = await openLibraryEpub(book);
      if (opened && resource.href) {
        taskRequestIdRef.current += 1;
        setEpubChapterNavigation({
          id: taskRequestIdRef.current,
          progressKey: epubProgressKey(book),
          href: resource.href,
          label: resource.title,
        });
      }
      return opened;
    }
    taskRequestIdRef.current += 1;
    setPlayerOpenTaskVideoRequest({
      id: taskRequestIdRef.current,
      videoId: resource.resourceId,
      title: resource.title,
      startSeconds: resource.startSeconds ?? 0,
    });
    setPlayerOpened(true);
    setActiveWorkspace('player');
    return true;
  };

  const openYouTubeVideoInPlayer = (
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ) => {
    taskRequestIdRef.current += 1;
    setPlayerOpenTaskVideoRequest({
      id: taskRequestIdRef.current,
      videoId,
      title: fallbackTitle?.trim() || 'YouTube 视频',
      startSeconds: Math.max(0, Math.floor(startSeconds)),
    });
    setPlayerOpened(true);
    if (universalSplitActive) {
      if (!isWorkspaceVisible('player')) {
        setSecondaryWorkspaceAndStore('player');
      }
    } else {
      setActiveWorkspace('player');
    }
  };

  const openWhiteboardEntityRef = async (
    ref: WhiteboardEntityRef,
    options?: { split?: boolean },
  ) => {
    const useSplit = options?.split !== false;
    const placeRightOfWhiteboard = (target: ActiveWorkspace) => {
      setWhiteboardOpened(true);
      setActiveWorkspace('whiteboard');
      setSecondaryWorkspaceAndStore(target);
      setUniversalSplitOpenAndStore(true);
      setFocusedSplitSlot('secondary');
    };

    if (ref.kind === 'video') {
      taskRequestIdRef.current += 1;
      setPlayerOpenTaskVideoRequest({
        id: taskRequestIdRef.current,
        videoId: ref.targetRef,
        title: ref.label?.trim() || 'YouTube 视频',
        startSeconds: Math.max(0, Math.floor(ref.startSeconds ?? 0)),
      });
      setPlayerOpened(true);
      if (useSplit) {
        placeRightOfWhiteboard('player');
      } else {
        setActiveWorkspace('player');
      }
      return;
    }

    const docs = librarySnapshotRef.current?.documents ?? [];
    if (ref.kind === 'doc') {
      const targetDoc =
        docs.find(
          (d) => d.relativePath.toLowerCase() === ref.targetRef.toLowerCase(),
        ) ?? findWikilinkTarget(ref.targetRef, docs);
      setKnowledgeWorkspaceOpened(true);
      if (targetDoc) {
        if (targetDoc.kind === 'mindmap') {
          await openMap(targetDoc);
          if (useSplit) placeRightOfWhiteboard('mindmap');
          return;
        }
        await knowledgeSplit.openNote(targetDoc);
        if (useSplit) {
          placeRightOfWhiteboard('knowledge');
        } else {
          setActiveWorkspace('knowledge');
        }
      } else {
        void openWikilinkTarget(ref.targetRef);
        if (useSplit) placeRightOfWhiteboard('knowledge');
      }
      return;
    }

    if (ref.kind === 'mindmap') {
      const targetMap =
        docs.find(
          (d) => d.relativePath.toLowerCase() === ref.targetRef.toLowerCase(),
        ) ?? findWikilinkTarget(ref.targetRef, docs);
      if (targetMap) {
        await openMap(targetMap);
        if (useSplit) placeRightOfWhiteboard('mindmap');
      }
      return;
    }

    if (ref.kind === 'ebook') {
      const epub = librarySnapshotRef.current?.books.find(
        (b) => b.relativePath.toLowerCase() === ref.targetRef.toLowerCase(),
      );
      if (epub) {
        setReaderOpened(true);
        await openLibraryEpub(epub);
        if (useSplit) placeRightOfWhiteboard('reader');
        return;
      }
      const pdf = librarySnapshotRef.current?.pdfBooks.find(
        (p) => p.relativePath.toLowerCase() === ref.targetRef.toLowerCase(),
      );
      if (pdf) {
        setReaderOpened(true);
        openLibraryPdfBook(pdf);
        if (useSplit) placeRightOfWhiteboard('reader');
      }
      return;
    }

    if (ref.kind === 'paper') {
      setLiteratureOpened(true);
      if (useSplit) {
        placeRightOfWhiteboard('literature');
      } else {
        setActiveWorkspace('literature');
      }
    }
  };

  const openWhiteboardBacklink = (boardId: string, nodeId: string) => {
    whiteboardFocusRequestIdRef.current += 1;
    setWhiteboardOpened(true);
    setWhiteboardFocusRequest({
      id: whiteboardFocusRequestIdRef.current,
      boardId,
      nodeId,
    });
    if (activeWorkspace === 'knowledge' || isWorkspaceVisible('knowledge')) {
      setActiveWorkspace('knowledge');
      setSecondaryWorkspaceAndStore('whiteboard');
      setUniversalSplitOpenAndStore(true);
      setFocusedSplitSlot('secondary');
    } else {
      setActiveWorkspace('whiteboard');
    }
  };

  const openLibraryPlantUml = async (file: PlantUmlDocument) => {
    if (!(await workbench.controller.leave())) return;
    try {
      const source = await libraryApi.openPlantUml({
        relativePath: file.relativePath,
      });
      openPlantUmlWorkspace({
        source,
        language: 'puml',
        saveTarget: 'file',
        cacheKey: `file:${file.relativePath}`,
        documentTitle: file.title,
        onSave: async (nextSource) => {
          const saved = await libraryApi.savePlantUml({
            relativePath: file.relativePath,
            source: nextSource,
          });
          const snapshot = librarySnapshotRef.current;
          if (snapshot) {
            installLibrarySnapshot({
              ...snapshot,
              plantumlFiles: snapshot.plantumlFiles.map((candidate) =>
                candidate.relativePath === saved.relativePath
                  ? saved
                  : candidate,
              ),
            });
          }
          setLibraryError('');
          setSaveMessage('PUML 文件已保存');
        },
      });
      setLibraryError('');
    } catch (error) {
      setLibraryError(errorMessage(error, '打开 PUML 文件失败'));
    }
  };

  const deleteLibraryPlantUmlFile = async (file: PlantUmlDocument) => {
    try {
      await libraryApi.deletePlantUml({
        relativePath: file.relativePath,
      });
      const snapshot = librarySnapshotRef.current;
      if (snapshot) {
        installLibrarySnapshot({
          ...snapshot,
          plantumlFiles: snapshot.plantumlFiles.filter(
            (candidate) => candidate.relativePath !== file.relativePath,
          ),
        });
      }
      setLibraryError('');
      setSaveMessage('PUML 文件已删除');
    } catch (error) {
      setLibraryError(errorMessage(error, '删除 PUML 文件失败'));
    }
  };

  const openLibraryTextDocument = async (file: TextDocument) => {
    if (!leavePlantUmlSession()) return;
    if (!(await canLeaveMindmapDraft())) return;
    if (await workbench.controller.openDiagram(file))
      setActiveWorkspace('mindmap');
  };

  // The knowledge page supports multi-tab & split-pane reading/editing via knowledgeSplit.
  const openKnowledgeWorkspaceNote = async (
    note: MapDocument,
    options?: OpenKnowledgeNoteOptions,
  ) => {
    if (!leavePlantUmlSession()) return;
    if (!(await canLeaveMindmapDraft())) return;
    await knowledgeSplit.openNote(note, options);
  };

  // Ebook split panel & legacy callers open markdown inside single-doc workbench, while knowledge page syncs when active.
  const openKnowledgeNote = async (note: MapDocument) => {
    if (!leavePlantUmlSession()) return;
    if (!(await canLeaveMindmapDraft())) return;
    if (activeWorkspace === 'knowledge') {
      await knowledgeSplit.openNote(note);
      return;
    }
    await workbench.controller.openMarkdown(note);
  };
  agentHostRef.current.loadLibrary = loadLibrary;
  agentHostRef.current.openKnowledgeNote = openKnowledgeNote;

  const createKnowledgeNote = async (
    folder: string,
    template?: KnowledgeNoteTemplate,
    targetPaneIndex?: number,
  ) => {
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再新建笔记。');
      return;
    }
    if (!leavePlantUmlSession()) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    if (template) {
      await knowledgeSplit.createNote({
        category: folder,
        title: template.titlePrefix,
        source: template.source,
        tags: template.tags,
        targetPaneIndex,
      });
      return;
    }
    await knowledgeSplit.createNote({ category: folder, targetPaneIndex });
  };

  const upsertSavedInLibrary = (doc: MapDocument) => {
    const latestSnapshot = librarySnapshotRef.current;
    if (!latestSnapshot) return;
    const categories = new Set(latestSnapshot.categories);
    const parts = doc.category.split('/').filter(Boolean);
    for (let idx = 1; idx <= parts.length; idx += 1) {
      categories.add(parts.slice(0, idx).join('/'));
    }
    installLibrarySnapshot({
      ...latestSnapshot,
      categories: [...categories].sort(),
      documents: [
        doc,
        ...latestSnapshot.documents.filter(
          (candidate) =>
            candidate.relativePath !== doc.relativePath &&
            candidate.id !== doc.id,
        ),
      ],
    });
  };

  const exportTranscriptToKnowledge = async (
    payload: TranscriptKnowledgeExportPayload,
  ): Promise<TranscriptKnowledgeExportResult> => {
    if (!librarySnapshotRef.current?.rootPath) {
      throw new Error('请先在顶部或知识库中选择文件库目录，再导出字幕文档。');
    }

    // 智能去重：检查知识库是否已存在同视频的字幕或笔记文档，避免盲目派生同名副本
    const existingDoc = librarySnapshotRef.current?.documents.find(
      (candidate) =>
        candidate.kind === 'doc' &&
        candidate.sourceRef?.videoId === payload.videoId &&
        (candidate.mapType === '视频字幕' || candidate.origin === 'player'),
    );

    const input: SaveDocumentInput = {
      id: existingDoc ? existingDoc.id : null,
      relativePath: existingDoc ? existingDoc.relativePath : null,
      title: existingDoc ? existingDoc.title : payload.title,
      category: existingDoc?.category || payload.category,
      mapType: '视频字幕',
      tags: payload.tags,
      markdown: payload.markdown,
      historySource: 'manual',
      kind: 'doc',
      origin: 'player',
      sourceRef: {
        videoId: payload.videoId,
        videoUrl: `https://www.youtube.com/watch?v=${payload.videoId}`,
        channelName: payload.channelName,
      },
    };
    let currentDoc = await libraryApi.saveDocument({ input });
    upsertSavedInLibrary(currentDoc);
    void searchLibrary().catch(() => undefined);
    setLibraryError('');
    setSaveMessage(
      existingDoc
        ? `已更新视频字幕笔记「${currentDoc.title}」`
        : `已导出视频字幕至知识库「${currentDoc.title}」`,
    );

    return {
      id: currentDoc.id,
      title: currentDoc.title,
      category: currentDoc.category || payload.category,
      relativePath: currentDoc.relativePath,
      open: () => {
        void (async () => {
          await openKnowledgeWorkspaceNote(currentDoc);
          setActiveWorkspace('knowledge');
        })();
      },
      updateMarkdown: async (nextMarkdown: string, statusLabel?: string) => {
        if (
          !workbench.controller.canSyncSavedMarkdown(currentDoc.relativePath) ||
          !knowledgeSplit.canSyncSavedMarkdown(currentDoc.relativePath)
        ) {
          throw new Error(
            '知识库文档有未保存的编辑，已停止后续阶段精修以保护你的修改。',
          );
        }
        const isPlayerManualEdit = statusLabel === '播放器手动编辑';
        const transcriptTags = isPlayerManualEdit
          ? currentDoc.tags
          : Array.from(new Set([...currentDoc.tags, 'AI精修']));
        const updateInput: SaveDocumentInput = {
          id: currentDoc.id,
          relativePath: currentDoc.relativePath,
          title: currentDoc.title,
          category: currentDoc.category || payload.category,
          mapType: '视频字幕',
          tags: transcriptTags.length > 0 ? transcriptTags : payload.tags,
          markdown: nextMarkdown,
          historySource: isPlayerManualEdit ? 'manual' : 'ai',
          kind: 'doc',
        };
        currentDoc = await libraryApi.saveDocument({
          input: updateInput,
        });
        upsertSavedInLibrary(currentDoc);
        workbench.controller.syncSavedMarkdown(
          currentDoc.relativePath,
          nextMarkdown,
          statusLabel,
        );
        knowledgeSplit.syncSavedMarkdown(
          currentDoc.relativePath,
          nextMarkdown,
          statusLabel,
        );
        if (statusLabel) {
          setSaveMessage(statusLabel);
        }
      },
    };
  };

  const saveVideoNoteToKnowledge = async (payload: {
    videoId: string;
    videoTitle: string;
    channelName?: string;
    markdown: string;
  }): Promise<TranscriptKnowledgeExportResult> => {
    if (!librarySnapshotRef.current?.rootPath) {
      throw new Error('请先在顶部或知识库中选择文件库目录，再保存文稿笔记。');
    }
    const cleanVideoId = payload.videoId.trim();
    const existingDoc = librarySnapshotRef.current?.documents.find(
      (candidate) =>
        candidate.kind === 'doc' &&
        candidate.sourceRef?.videoId === cleanVideoId,
    );
    const safeTitle = sanitizeTranscriptNoteTitle(
      payload.videoTitle,
      cleanVideoId,
    );
    const cleanChannel = payload.channelName?.trim() || '';
    const category =
      existingDoc?.category ||
      (cleanChannel ? `视频笔记/${cleanChannel}` : '视频笔记');
    const tags = Array.from(
      new Set(
        [
          'YouTube',
          '观看笔记',
          cleanChannel,
          ...(existingDoc?.tags ?? []),
        ].filter(Boolean),
      ),
    );

    const input: SaveDocumentInput = {
      id: existingDoc ? existingDoc.id : null,
      relativePath: existingDoc ? existingDoc.relativePath : null,
      title: existingDoc ? existingDoc.title : safeTitle,
      category,
      mapType: existingDoc?.mapType || '观看笔记',
      tags,
      markdown: payload.markdown,
      historySource: 'manual',
      kind: 'doc',
      origin: 'player',
      sourceRef: {
        videoId: cleanVideoId,
        videoUrl: `https://www.youtube.com/watch?v=${cleanVideoId}`,
        channelName: cleanChannel,
      },
    };
    let currentDoc = await libraryApi.saveDocument({ input });
    upsertSavedInLibrary(currentDoc);
    void searchLibrary().catch(() => undefined);
    setLibraryError('');
    setSaveMessage(
      existingDoc
        ? `已同步文稿笔记至知识库「${currentDoc.title}」`
        : `已将文稿笔记沉淀至知识库「${currentDoc.title}」`,
    );

    return {
      id: currentDoc.id,
      title: currentDoc.title,
      category: currentDoc.category || category,
      relativePath: currentDoc.relativePath,
      open: () => {
        void (async () => {
          await openKnowledgeWorkspaceNote(currentDoc);
          setActiveWorkspace('knowledge');
        })();
      },
      updateMarkdown: async (nextMarkdown: string, statusLabel?: string) => {
        if (
          !workbench.controller.canSyncSavedMarkdown(currentDoc.relativePath) ||
          !knowledgeSplit.canSyncSavedMarkdown(currentDoc.relativePath)
        ) {
          throw new Error(
            '知识库文档有未保存的编辑，已暂停自动同步以保护你的修改。',
          );
        }
        const updateInput: SaveDocumentInput = {
          id: currentDoc.id,
          relativePath: currentDoc.relativePath,
          title: currentDoc.title,
          category: currentDoc.category || category,
          mapType: currentDoc.mapType || '观看笔记',
          tags: currentDoc.tags.length > 0 ? currentDoc.tags : tags,
          markdown: nextMarkdown,
          historySource: 'manual',
          kind: 'doc',
          origin: 'player',
          sourceRef: currentDoc.sourceRef,
        };
        currentDoc = await libraryApi.saveDocument({
          input: updateInput,
        });
        upsertSavedInLibrary(currentDoc);
        workbench.controller.syncSavedMarkdown(
          currentDoc.relativePath,
          nextMarkdown,
          statusLabel,
        );
        knowledgeSplit.syncSavedMarkdown(
          currentDoc.relativePath,
          nextMarkdown,
          statusLabel,
        );
        if (statusLabel) {
          setSaveMessage(statusLabel);
        }
      },
    };
  };

  const findVideoKnowledgeDocument = useCallback(
    async (videoId: string): Promise<PlayerExportedDocument | null> => {
      const cleanVideoId = videoId.trim();
      if (!cleanVideoId) return null;
      const doc = librarySnapshotRef.current?.documents.find(
        (candidate) =>
          candidate.kind === 'doc' &&
          candidate.sourceRef?.videoId === cleanVideoId,
      );
      if (!doc) return null;
      try {
        const opened = await libraryApi.openDocument({
          relativePath: doc.relativePath,
        });
        let currentDoc = doc;
        return {
          id: currentDoc.id,
          title: currentDoc.title,
          category: currentDoc.category,
          markdown: opened.markdown,
          openKnowledge: () => {
            void (async () => {
              await openKnowledgeWorkspaceNote(currentDoc);
              setActiveWorkspace('knowledge');
            })();
          },
          updateMarkdown: async (
            nextMarkdown: string,
            statusLabel?: string,
          ) => {
            if (
              !workbench.controller.canSyncSavedMarkdown(
                currentDoc.relativePath,
              ) ||
              !knowledgeSplit.canSyncSavedMarkdown(currentDoc.relativePath)
            ) {
              throw new Error(
                '知识库文档有未保存的编辑，已暂停自动同步以保护你的修改。',
              );
            }
            const updateInput: SaveDocumentInput = {
              id: currentDoc.id,
              relativePath: currentDoc.relativePath,
              title: currentDoc.title,
              category: currentDoc.category,
              mapType: currentDoc.mapType || '观看笔记',
              tags: currentDoc.tags,
              markdown: nextMarkdown,
              historySource: 'manual',
              kind: 'doc',
              origin: 'player',
              sourceRef: currentDoc.sourceRef,
            };
            currentDoc = await libraryApi.saveDocument({
              input: updateInput,
            });
            upsertSavedInLibrary(currentDoc);
            workbench.controller.syncSavedMarkdown(
              currentDoc.relativePath,
              nextMarkdown,
              statusLabel,
            );
            knowledgeSplit.syncSavedMarkdown(
              currentDoc.relativePath,
              nextMarkdown,
              statusLabel,
            );
            if (statusLabel) {
              setSaveMessage(statusLabel);
            }
          },
        };
      } catch {
        return null;
      }
    },
    [],
  );

  const createKnowledgeCategory = async (
    rawCategory: string,
  ): Promise<boolean> => {
    const clean = rawCategory.trim();
    if (!clean) return false;
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再新建分类。');
      return false;
    }
    try {
      const snapshot = await libraryApi.createCategory({
        category: clean,
        kind: 'doc',
      });
      installLibrarySnapshot(snapshot);
      setLibraryError('');
      setSaveMessage(`已创建分类「${clean}」`);
      return true;
    } catch (error) {
      setLibraryError(errorMessage(error, '创建分类失败'));
      return false;
    }
  };

  const openWikilinkTarget = async (
    rawTarget: string,
    options?: OpenKnowledgeNoteOptions,
  ) => {
    const cleanTarget = rawTarget.trim();
    if (!cleanTarget) return;
    const found = findWikilinkTarget(
      cleanTarget,
      librarySnapshotRef.current?.documents ?? [],
    );
    if (found?.kind === 'doc') {
      if (activeWorkspace === 'knowledge') {
        await openKnowledgeWorkspaceNote(found, options);
      } else {
        await openMap(found);
      }
      return;
    }
    if (found?.kind === 'mindmap') {
      await openMap(found);
      setActiveWorkspace('mindmap');
      return;
    }
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再创建双链笔记。');
      return;
    }
    if (!leavePlantUmlSession()) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    if (activeWorkspace === 'knowledge') {
      const currentCategory =
        knowledgeSplit.focusedDocument?.category || categoryFilter || '未分类';
      await knowledgeSplit.createNote({
        category: currentCategory,
        title: cleanTarget,
        source: `# ${cleanTarget}\n\n`,
        split: options?.split,
      });
      return;
    }
    const currentCategory =
      workbench.controller.getState()?.category || categoryFilter || '未分类';
    await workbench.controller.createCustomDocument({
      kind: 'doc',
      category: currentCategory,
      title: cleanTarget,
      source: `# ${cleanTarget}\n\n`,
    });
  };

  // Opening a note as a mind map from the knowledge page shows the mind map on its own workspace.
  const openKnowledgeNoteAsMindmap = async (targetPath?: string) => {
    if (targetPath) {
      if (!(await knowledgeSplit.flushForMindmapPreview(targetPath))) return;
      const opened = await openMap(
        { relativePath: targetPath, kind: 'doc' },
        { asMindmap: true },
      );
      if (opened) setActiveWorkspace('mindmap');
      return;
    }
    await openActiveDocumentAsMindmap();
  };

  const deleteLibraryTextDocument = async (file: TextDocument) => {
    try {
      // A save that is still running must not bring the file back once it is deleted.
      if (workbench.controller.getState()?.relativePath === file.relativePath)
        await workbench.controller.discard();
      await libraryApi.deleteTextDocument({ relativePath: file.relativePath });
      const snapshot = librarySnapshotRef.current;
      if (snapshot) {
        installLibrarySnapshot({
          ...snapshot,
          textDocuments: snapshot.textDocuments.filter(
            (candidate) => candidate.relativePath !== file.relativePath,
          ),
        });
      }
      setLibraryError('');
      setSaveMessage('图表文件已删除');
    } catch (error) {
      setLibraryError(errorMessage(error, '删除图表文件失败'));
    }
  };

  // The "新建" menu: a file of the chosen kind, from its template, in the current folder.
  const createFileOfKind = async (kind: NewFileKind) => {
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再新建文件。');
      return;
    }
    if (!leavePlantUmlSession()) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    const category = categoryFilter || '未分类';
    if (kind === 'plantuml') {
      if (!(await workbench.controller.leave())) return;
      try {
        const template = NEW_FILE_TEMPLATES.plantuml;
        const created = await libraryApi.createPlantUml({
          category,
          title: template.title,
          source: template.source,
        });
        const snapshot = librarySnapshotRef.current;
        if (snapshot) {
          installLibrarySnapshot({
            ...snapshot,
            plantumlFiles: [
              created,
              ...snapshot.plantumlFiles.filter(
                (candidate) => candidate.relativePath !== created.relativePath,
              ),
            ],
          });
        }
        await openLibraryPlantUml(created);
      } catch (error) {
        setLibraryError(errorMessage(error, '新建 PlantUML 图表失败'));
      }
      return;
    }
    if (kind === 'doc') {
      if (await knowledgeSplit.createNote({ category })) {
        setActiveWorkspace('knowledge');
      }
      return;
    }
    if (await workbench.controller.createDocument(kind, category))
      setActiveWorkspace('mindmap');
  };

  const openActiveDocumentAsMindmap = async () => {
    const current = workbench.controller.getState();
    if (current?.kind !== 'doc') return false;
    if (!(await workbench.controller.leave())) return false;
    const opened = await openMap(
      { relativePath: current.relativePath, kind: 'doc' },
      { asMindmap: true },
    );
    if (opened) setActiveWorkspace('mindmap');
    return opened;
  };

  const convertActiveDocumentToMindmap = async (targetPath?: string) => {
    if (
      !window.confirm(
        '转为思维导图后，这份文档会按思维导图打开，内容不变。继续吗？',
      )
    )
      return;
    if (targetPath) {
      const convertedFromSplit =
        await knowledgeSplit.convertToMindmapDoc(targetPath);
      if (convertedFromSplit) {
        await openMap(convertedFromSplit);
        setActiveWorkspace('mindmap');
      }
      return;
    }
    const converted = await workbench.controller.convertToMindmap();
    if (converted) {
      await openMap(converted);
      setActiveWorkspace('mindmap');
    }
  };

  const handleGalaxySelectNode = async (node: GalaxyNode) => {
    if (epubReader && (node.chapterHref || node.footnoteData?.cfi)) {
      setEpubChapterNavigation({
        id: ++epubChapterNavigationIdRef.current,
        progressKey: epubReader.progressKey,
        href: node.chapterHref,
        cfi: node.footnoteData?.cfi,
        annotationId: node.footnoteData?.annotationId,
        label:
          node.kind === 'footnote'
            ? node.parentChapter || node.label
            : node.label,
      });
    }

    const snapshot = librarySnapshotRef.current;
    if (!epubReader || !snapshot) return;

    const book = snapshot.books.find(
      (candidate) =>
        normalizeLibraryPath(candidate.relativePath) ===
        normalizeLibraryPath(epubReader.relativePath),
    );
    if (!book) return;

    try {
      if (node.kind === 'sun') {
        const target = resolveBookKnowledgeTarget(snapshot, book);
        if (target.document) {
          await openKnowledgeNote(target.document);
        } else {
          const starter = createBookKnowledgeStarter({ title: book.title });
          await workbench.controller.createCustomDocument({
            kind: 'doc',
            category: target.category,
            title: target.title,
            source: starter,
            tags: ['读书笔记', '电子书'],
            origin: 'ebook',
            sourceRef: { bookRelativePath: book.relativePath },
          });
        }
      } else if (node.kind === 'footnote') {
        const fnData = node.footnoteData;
        const explicitPath =
          fnData?.notePath ?? fnData?.syncedNotePath ?? node.notePath;
        const jumpKey = fnData?.footnoteKey ?? fnData?.syncedFootnoteKey;
        const explicitDoc = explicitPath
          ? snapshot.documents.find(
              (doc) =>
                doc.kind === 'doc' &&
                normalizeLibraryPath(doc.relativePath) ===
                  normalizeLibraryPath(explicitPath),
            )
          : undefined;

        if (explicitDoc) {
          await openKnowledgeNote(explicitDoc);
          if (jumpKey) {
            setDocFootnoteJump({
              relativePath: explicitDoc.relativePath,
              id: jumpKey,
              nonce: Date.now(),
            });
          }
        } else {
          const chapterHierarchy =
            node.hierarchy.length > 0 ? node.hierarchy.slice(0, -1) : [];
          const chapterLabel =
            node.parentChapter ||
            chapterHierarchy[chapterHierarchy.length - 1] ||
            '';

          if (chapterLabel && chapterLabel !== book.title) {
            const target = resolveBookChapterKnowledgeTarget(snapshot, book, {
              label: chapterLabel,
              href: node.chapterHref,
              hierarchy: chapterHierarchy,
              cfi: fnData?.cfi,
            });
            if (target.document) {
              await openKnowledgeNote(target.document);
            } else {
              const starter = createChapterKnowledgeStarter({
                bookTitle: book.title,
                chapterTitle: chapterLabel,
                parentChapter: chapterHierarchy[0],
                chapterHref: node.chapterHref,
                chapterIndex: node.chapterIndex,
                cfi: fnData?.cfi,
              });
              await workbench.controller.createCustomDocument({
                kind: 'doc',
                category: target.category,
                title: target.title,
                source: starter,
                tags: ['读书笔记', '电子书'],
                origin: 'ebook',
                sourceRef: {
                  bookRelativePath: book.relativePath,
                  chapterHref: node.chapterHref,
                  chapterCfi: fnData?.cfi,
                },
              });
            }
            if (jumpKey) {
              setDocFootnoteJump({
                relativePath: target.relativePath,
                id: jumpKey,
                nonce: Date.now(),
              });
            }
          } else {
            const target = resolveBookKnowledgeTarget(snapshot, book);
            if (target.document) {
              await openKnowledgeNote(target.document);
            } else {
              const starter = createBookKnowledgeStarter({ title: book.title });
              await workbench.controller.createCustomDocument({
                kind: 'doc',
                category: target.category,
                title: target.title,
                source: starter,
                tags: ['读书笔记', '电子书'],
                origin: 'ebook',
                sourceRef: { bookRelativePath: book.relativePath },
              });
            }
            if (jumpKey) {
              setDocFootnoteJump({
                relativePath: target.relativePath,
                id: jumpKey,
                nonce: Date.now(),
              });
            }
          }
        }
      } else {
        const target = resolveBookChapterKnowledgeTarget(snapshot, book, {
          label: node.label,
          href: node.chapterHref,
          hierarchy: node.hierarchy,
        });

        if (target.document) {
          await openKnowledgeNote(target.document);
        } else {
          const starter = createChapterKnowledgeStarter({
            bookTitle: book.title,
            chapterTitle: node.label,
            parentChapter: node.parentChapter,
            chapterHref: node.chapterHref,
            chapterIndex: node.chapterIndex,
          });
          await workbench.controller.createCustomDocument({
            kind: 'doc',
            category: target.category,
            title: target.title,
            source: starter,
            tags: ['读书笔记', '电子书'],
            origin: 'ebook',
            sourceRef: {
              bookRelativePath: book.relativePath,
              chapterHref: node.chapterHref,
            },
          });
        }
      }
      setGalaxyViewActive(false);
    } catch (err) {
      setLibraryError(errorMessage(err, '切换章节笔记失败。'));
    }
  };

  const handleWriteEpubFootnoteToNote = async (payload: {
    annotation: EpubAnnotation;
    chapterLabel: string;
    chapterHref: string;
    chapterHierarchy: string[];
  }) => {
    const selection = epubReader;
    const snapshot = librarySnapshotRef.current;
    if (!selection || !snapshot?.rootPath) {
      setLibraryError('请先打开文件库中的电子书，再写入章节笔记。');
      return;
    }
    const book = snapshot.books.find(
      (candidate) =>
        normalizeLibraryPath(candidate.relativePath) ===
        normalizeLibraryPath(selection.relativePath),
    );
    if (!book) {
      setLibraryError('当前 EPUB 已不在文件库中，请从书架重新打开。');
      return;
    }

    setBookKnowledgeBusy(true);
    setLibraryError('');
    try {
      const target = payload.chapterLabel
        ? resolveBookChapterKnowledgeTarget(snapshot, book, {
            label: payload.chapterLabel,
            href: payload.chapterHref,
            hierarchy: payload.chapterHierarchy,
            cfi: payload.annotation.cfi,
          })
        : resolveBookKnowledgeTarget(snapshot, book);

      if (target.document) {
        await openKnowledgeNote(target.document);
      } else {
        const starter = payload.chapterLabel
          ? createChapterKnowledgeStarter({
              bookTitle: book.title,
              creator: loadEpubBookMetadata(selection.progressKey)?.author,
              chapterTitle: payload.chapterLabel,
              parentChapter: payload.chapterHierarchy?.[0],
              chapterHref: payload.chapterHref,
              cfi: payload.annotation.cfi,
            })
          : createBookKnowledgeStarter({ title: book.title });
        await workbench.controller.createCustomDocument({
          kind: 'doc',
          category: target.category,
          title: target.title,
          source: starter,
          tags: ['读书笔记', '电子书'],
          origin: 'ebook',
          sourceRef: {
            bookRelativePath: book.relativePath,
            chapterHref: payload.chapterHref,
            chapterCfi: payload.annotation.cfi,
          },
        });
      }

      const currentDoc = workbench.controller.getState();
      if (!currentDoc || currentDoc.kind !== 'doc') {
        return;
      }
      if (
        target.document &&
        normalizeLibraryPath(currentDoc.relativePath) !==
          normalizeLibraryPath(target.document.relativePath)
      ) {
        return;
      }

      const appended = appendEpubFootnoteToMarkdown(currentDoc.source, {
        annotationId: payload.annotation.id,
        quote: payload.annotation.text,
        note: payload.annotation.note,
        aiAnalysis: payload.annotation.aiAnalysis,
        chapterLabel: payload.chapterLabel || payload.annotation.label,
      });

      workbench.controller.edit(appended.nextSource);
      await workbench.controller.save({ manual: true });
      const resolvedPath =
        workbench.controller.getState()?.relativePath ??
        currentDoc.relativePath ??
        target.relativePath;
      knowledgeSplit.syncSavedMarkdown(
        resolvedPath,
        appended.nextSource,
        '已同步电子书批注笔记',
      );

      setBookNoteMarkdownCache((prev) => ({
        ...prev,
        [resolvedPath]: appended.nextSource,
      }));
      saveEpubKnowledgePath(snapshot.rootPath, book.relativePath, resolvedPath);
      setReaderKnowledgeOpen(true);
      setGalaxyViewActive(false);
      setActiveWorkspace('reader');
      setDocFootnoteJump({
        relativePath: resolvedPath,
        id: appended.footnoteId,
        nonce: Date.now(),
      });
      setSaveMessage(
        appended.isUpdate
          ? `已更新右侧笔记脚注 [^${appended.footnoteId}]`
          : `已写入右侧笔记脚注 [^${appended.footnoteId}]`,
      );
    } catch (error) {
      setLibraryError(errorMessage(error, '写入章节笔记脚注失败。'));
    } finally {
      setBookKnowledgeBusy(false);
    }
  };

  const toggleBookKnowledge = async () => {
    if (readerKnowledgeOpen) {
      setReaderKnowledgeOpen(false);
      return;
    }

    const selection = epubReader;
    const snapshot = librarySnapshotRef.current;
    if (!selection || !snapshot?.rootPath) {
      setLibraryError('请先打开文件库中的电子书，再关联知识库笔记。');
      return;
    }
    const book = snapshot.books.find(
      (candidate) =>
        normalizeLibraryPath(candidate.relativePath) ===
        normalizeLibraryPath(selection.relativePath),
    );
    if (!book) {
      setLibraryError('当前 EPUB 已不在文件库中，请从书架重新打开。');
      return;
    }

    setBookKnowledgeBusy(true);
    setLibraryError('');
    try {
      const chapterQuery = currentEpubChapter?.chapterLabel
        ? {
            label: currentEpubChapter.chapterLabel,
            href: currentEpubChapter.chapterHref,
            hierarchy: currentEpubChapter.chapterHierarchy,
            cfi: currentEpubChapter.cfi,
          }
        : null;

      const target = chapterQuery
        ? resolveBookChapterKnowledgeTarget(snapshot, book, chapterQuery)
        : resolveBookKnowledgeTarget(snapshot, book);

      if (target.document) {
        await openKnowledgeNote(target.document);
        saveEpubKnowledgePath(
          snapshot.rootPath,
          book.relativePath,
          target.document.relativePath,
        );
      } else {
        const starter = chapterQuery
          ? createChapterKnowledgeStarter({
              bookTitle: book.title,
              creator: loadEpubBookMetadata(selection.progressKey)?.author,
              chapterTitle: chapterQuery.label,
              parentChapter: chapterQuery.hierarchy?.[0],
              chapterHref: chapterQuery.href,
              cfi: chapterQuery.cfi,
            })
          : createBookKnowledgeStarter({
              title: book.title,
            });
        await workbench.controller.createCustomDocument({
          kind: 'doc',
          category: target.category,
          title: target.title,
          source: starter,
          tags: ['读书笔记', '电子书'],
          origin: 'ebook',
          sourceRef: {
            bookRelativePath: book.relativePath,
            chapterHref: chapterQuery?.href,
            chapterCfi: chapterQuery?.cfi,
          },
        });
        saveEpubKnowledgePath(
          snapshot.rootPath,
          book.relativePath,
          target.relativePath,
        );
      }
      setReaderKnowledgeOpen(true);
      setActiveWorkspace('reader');
    } catch (error) {
      setLibraryError(errorMessage(error, '打开知识库笔记失败。'));
    } finally {
      setBookKnowledgeBusy(false);
    }
  };

  const importBookMindmapOutline = async (book: EpubBookDocument) => {
    const path = await libraryApi.openEpubBook({
      relativePath: book.relativePath,
    });
    return epubApi.importToc({ path });
  };

  const preserveBookMindmapTitle = (previous: string, regenerated: string) => {
    const heading = previous.match(/^#\s+[^\r\n]+/mu)?.[0];
    return heading
      ? regenerated.replace(/^#\s+[^\r\n]+/mu, heading)
      : regenerated;
  };

  const toggleBookMindmap = async () => {
    if (readerSplitOpen) {
      setReaderSplitOpen(false);
      return;
    }

    const selection = epubReader;
    const snapshot = librarySnapshotRef.current;
    if (!selection || !snapshot?.rootPath) {
      setLibraryError('请先打开文件库中的电子书，再生成书籍导图。');
      return;
    }
    const book = snapshot.books.find(
      (candidate) =>
        normalizeLibraryPath(candidate.relativePath) ===
        normalizeLibraryPath(selection.relativePath),
    );
    if (!book) {
      setLibraryError('当前 EPUB 已不在文件库中，请从书架重新打开。');
      return;
    }

    setBookMindmapBusy(true);
    setLibraryError('');
    try {
      const target = resolveBookMindmapTarget(snapshot, book);
      if (
        !target.document &&
        normalizeLibraryPath(draftRef.current.relativePath ?? '') ===
          normalizeLibraryPath(target.relativePath)
      ) {
        if (draftRef.current.dirty && !(await saveDraft())) return;
        saveEpubMindmapPath(
          snapshot.rootPath,
          book.relativePath,
          draftRef.current.relativePath ?? target.relativePath,
        );
        setMarkdownFullscreen(false);
        setReaderSplitOpen(true);
        setActiveWorkspace('reader');
        return;
      }
      if (target.document) {
        const savedMap = await libraryApi.openDocument({
          relativePath: target.document.relativePath,
        });
        let repairedOutline: Awaited<
          ReturnType<typeof epubApi.importToc>
        > | null = null;
        if (isLegacyLandmarksOnlyMindmap(savedMap.markdown)) {
          try {
            const outline = await importBookMindmapOutline(book);
            if (
              outline.chapterCount > 0 &&
              !isLegacyLandmarksOnlyMindmap(outline.markdown)
            ) {
              repairedOutline = outline;
            }
          } catch (error) {
            setSaveMessage(
              `旧导图暂未更新：${errorMessage(error, '重新解析 EPUB 目录失败')}`,
            );
          }
        }
        if (!(await openMap(target.document))) return;
        if (
          normalizeLibraryPath(draftRef.current.relativePath ?? '') !==
          normalizeLibraryPath(target.document.relativePath)
        ) {
          return;
        }
        saveEpubMindmapPath(
          snapshot.rootPath,
          book.relativePath,
          target.document.relativePath,
        );
        if (
          repairedOutline &&
          isLegacyLandmarksOnlyMindmap(draftRef.current.markdown)
        ) {
          installDraft({
            ...draftRef.current,
            markdown: preserveBookMindmapTitle(
              draftRef.current.markdown,
              repairedOutline.markdown,
            ),
            dirty: true,
            revision: draftRef.current.revision + 1,
          });
          if (await saveDraft(true)) {
            setSaveMessage(
              `已修复旧书籍导图，导入 ${repairedOutline.chapterCount} 个目录节点、${repairedOutline.sectionCount} 个正文小标题`,
            );
          }
        }
      } else {
        if (draftRef.current.dirty && !(await saveDraft())) return;
        const outline = await importBookMindmapOutline(book);
        const title = target.title;
        const markdown = outline.markdown.trim() || `# ${title}\n`;
        const next = createDraft({
          id: null,
          relativePath: target.relativePath,
          title,
          category: 'books',
          mapType: '电子书导图',
          tags: 'EPUB, 书籍导图',
          markdown,
          dirty: true,
          revision: draftRef.current.revision + 1,
        });
        installDraft(next);
      }

      setMarkdownFullscreen(false);
      setReaderSplitOpen(true);
      setActiveWorkspace('reader');
      if (!target.document) {
        const saved = await saveDraft(true);
        if (saved) {
          saveEpubMindmapPath(
            snapshot.rootPath,
            book.relativePath,
            draftRef.current.relativePath ?? target.relativePath,
          );
        }
      }
    } catch (error) {
      setLibraryError(errorMessage(error, '生成书籍思维导图失败'));
      setSaveMessage('生成书籍导图失败');
    } finally {
      setBookMindmapBusy(false);
    }
  };

  const refreshBookMindmap = async () => {
    const selection = epubReader;
    const snapshot = librarySnapshotRef.current;
    if (!selection || !snapshot?.rootPath || !readerSplitActive) return;
    const book = snapshot.books.find(
      (candidate) =>
        normalizeLibraryPath(candidate.relativePath) ===
        normalizeLibraryPath(selection.relativePath),
    );
    if (!book || draftRef.current.mapType !== '电子书导图') return;
    setBookMindmapBusy(true);
    setLibraryError('');
    try {
      if (draftRef.current.dirty && !(await saveDraft(true))) return;
      const outline = await importBookMindmapOutline(book);
      const current = draftRef.current;
      const markdown = preserveBookMindmapTitle(
        current.markdown,
        outline.markdown,
      );
      if (current.markdown.trim() === markdown.trim()) {
        setSaveMessage(`目录已是最新：${outline.chapterCount} 个目录节点`);
        return;
      }
      if (
        !isLegacyLandmarksOnlyMindmap(current.markdown) &&
        !window.confirm(
          `重新解析得到 ${outline.chapterCount} 个目录节点。更新会替换当前导图内容；旧版本可在历史记录中恢复。是否更新？`,
        )
      )
        return;
      installDraft({
        ...current,
        markdown,
        dirty: true,
        revision: current.revision + 1,
      });
      if (await saveDraft(true)) {
        setSaveMessage(
          `已更新书籍导图：${outline.chapterCount} 个目录节点、${outline.sectionCount} 个正文小标题`,
        );
      }
    } catch (error) {
      setLibraryError(errorMessage(error, '重新解析 EPUB 目录失败'));
    } finally {
      setBookMindmapBusy(false);
    }
  };

  const deleteLibraryEpubBook = async (book: EpubBookDocument) => {
    await libraryApi.deleteEpubBook({ relativePath: book.relativePath });
    const snapshot = librarySnapshotRef.current;
    if (snapshot) {
      installLibrarySnapshot({
        ...snapshot,
        books: snapshot.books.filter(
          (candidate) => candidate.relativePath !== book.relativePath,
        ),
      });
    }
    try {
      if (localStorage.getItem(LAST_READER_BOOK_KEY) === book.relativePath) {
        localStorage.removeItem(LAST_READER_BOOK_KEY);
      }
    } catch {
      // The EPUB file is already removed if browser storage is unavailable.
    }
  };

  const openLibraryPdfBook = (book: PdfBookDocument) => {
    if (!leavePlantUmlSession()) return;
    readerOpenSequenceRef.current += 1;
    epubRestoreAttemptedRef.current = true;
    setEpubReader(null);
    setPdfBookReader(book);
    setActiveWorkspace('reader');
    setLibraryError('');
  };

  const deleteLibraryPdfBook = async (book: PdfBookDocument) => {
    await libraryApi.deletePdfBook({ relativePath: book.relativePath });
    const snapshot = librarySnapshotRef.current;
    if (snapshot) {
      installLibrarySnapshot({
        ...snapshot,
        pdfBooks: snapshot.pdfBooks.filter(
          (candidate) => candidate.relativePath !== book.relativePath,
        ),
      });
      if (snapshot.rootPath) {
        clearPdfBookData(snapshot.rootPath, book.relativePath);
        void clearPdfBookCover(snapshot.rootPath, book.relativePath);
      }
    }
    if (pdfBookReader?.relativePath === book.relativePath) {
      setPdfBookReader(null);
    }
  };

  const importBookPaths = async (paths: string[]) => {
    if (!librarySnapshot?.rootPath) {
      setLibraryError('请先选择文件库位置，再添加电子书。');
      return;
    }
    const bookPaths = [
      ...new Set(paths.filter((path) => isEpubPath(path) || isPdfPath(path))),
    ];
    if (!bookPaths.length) {
      setLibraryError('请选择或拖入 EPUB、PDF 电子书文件。');
      return;
    }
    if (libraryBusy || bookImportInFlightRef.current) {
      setLibraryError('文件库正在处理其他操作，请稍后再添加电子书。');
      return;
    }
    bookImportInFlightRef.current = true;
    setLibraryBusy(true);
    setLibraryError('');
    setSaveMessage(`正在保存 ${bookPaths.length} 本电子书到书架…`);
    try {
      const imported: Array<
        | { kind: 'epub'; book: EpubBookDocument }
        | { kind: 'pdf'; book: PdfBookDocument }
      > = [];
      const failed: string[] = [];
      for (const path of bookPaths) {
        try {
          if (isPdfPath(path)) {
            imported.push({
              kind: 'pdf',
              book: await libraryApi.importPdfBook({ sourcePath: path }),
            });
          } else {
            imported.push({
              kind: 'epub',
              book: await libraryApi.importEpubBook({ sourcePath: path }),
            });
          }
        } catch (error) {
          failed.push(
            `${path.split(/[\\/]/).pop()}: ${errorMessage(error, '添加失败')}`,
          );
        }
      }
      if (imported.length) {
        const snapshot = await libraryApi.status();
        installLibrarySnapshot(snapshot);
        setBookImportResetPending(true);
        if (imported.length === 1 && !failed.length) {
          const entry = imported[0];
          if (entry.kind === 'pdf') {
            openLibraryPdfBook(
              snapshot.pdfBooks.find(
                (candidate) =>
                  candidate.relativePath === entry.book.relativePath,
              ) ?? entry.book,
            );
          } else {
            await openLibraryEpub(
              snapshot.books.find(
                (candidate) =>
                  candidate.relativePath === entry.book.relativePath,
              ) ?? entry.book,
            );
          }
        }
      }
      setSaveMessage(
        failed.length
          ? `已添加 ${imported.length} 本电子书，${failed.length} 本失败`
          : `已添加 ${imported.length} 本电子书到书架`,
      );
      if (failed.length) setLibraryError(failed.join('；'));
    } catch (error) {
      setLibraryError(errorMessage(error, '添加电子书失败'));
      setSaveMessage('电子书添加失败');
    } finally {
      bookImportInFlightRef.current = false;
      setLibraryBusy(false);
    }
  };

  bookShelfDropHandlerRef.current = (paths) => {
    void importBookPaths(paths);
  };

  const importBook = async () => {
    if (!librarySnapshot?.rootPath) {
      setLibraryError('请先选择文件库位置，再添加电子书。');
      return;
    }
    try {
      const selected = await openDialog({
        multiple: true,
        title: '添加电子书到书架',
        filters: [{ name: 'EPUB / PDF 电子书', extensions: ['epub', 'pdf'] }],
      });
      if (!selected) return;
      await importBookPaths(
        typeof selected === 'string' ? [selected] : selected,
      );
    } catch (error) {
      setLibraryError(errorMessage(error, '选择电子书文件失败'));
    }
  };

  const insertSvgTemplate = () => {
    const template = [
      '```svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="130" viewBox="0 0 220 130">',
      '  <rect x="8" y="8" width="204" height="114" rx="12" fill="#f3f6f7" stroke="#758a96" stroke-width="3"/>',
      '  <circle cx="110" cy="65" r="24" fill="#d76e49"/>',
      '</svg>',
      '```',
    ].join('\n');
    const markdown = draftRef.current.markdown.trimEnd();
    patchDraft({
      markdown: `${markdown ? `${markdown}\n\n` : ''}${template}\n`,
    });
    setSaveMessage('已插入 SVG 模板');
  };

  const importHtmlAsset = async () => {
    if (htmlImportBusy) return;
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先设置文件库，再导入 HTML 文件。');
      return;
    }
    setLibraryError('');
    try {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: '导入 HTML 组件',
        filters: [{ name: 'HTML 文件', extensions: ['html', 'htm'] }],
      });
      if (typeof selected !== 'string') return;
      if (!(await saveDraft(true))) return;
      const current = draftRef.current;
      if (!current.relativePath) {
        setLibraryError('请先保存当前思维导图，再导入 HTML 组件。');
        return;
      }

      setHtmlImportBusy(true);
      setSaveMessage('正在导入 HTML 资源…');
      const imported = await libraryApi.importHtmlAsset({
        documentRelativePath: current.relativePath,
        sourcePath: selected,
      });
      const card: HtmlCardDefinition = {
        ...imported,
        width: 420,
        height: 260,
      };
      const cardFence = `\`\`\`seamind-html-card\n${JSON.stringify(card, null, 2)}\n\`\`\``;
      const markdown = current.markdown.trimEnd();
      patchDraft({
        markdown: `${markdown ? `${markdown}\n\n` : ''}${cardFence}\n`,
      });
      setSaveMessage('HTML 组件已插入思维导图');
      setLibraryError('');
    } catch (error) {
      setLibraryError(errorMessage(error, '导入 HTML 组件失败'));
      setSaveMessage('HTML 导入失败');
    } finally {
      setHtmlImportBusy(false);
    }
  };

  const closeHtmlPreview = () => {
    setHtmlPreview(null);
    setHtmlPreviewSrc('');
    setHtmlPreviewError('');
  };

  const embedHtmlPreviewInCanvas = () => {
    if (!htmlPreview || !htmlPreviewSrc) return;
    setHtmlCanvasEmbed({ ...htmlPreview, src: htmlPreviewSrc });
    closeHtmlPreview();
  };

  const closeYouTubePreview = () => setYoutubePreview(null);
  useEffect(() => installYouTubeDebugHook(setYoutubePreview), []);

  const createCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!categoryDraft.trim()) return;
    try {
      const normalizedCategory = categoryDraft
        .trim()
        .replaceAll('\\', '/')
        .split('/')
        .map((part) => part.trim())
        .join('/');
      const snapshot = await libraryApi.createCategory({
        category: categoryDraft.trim(),
        kind: 'mindmap',
      });
      installLibrarySnapshot(snapshot);
      setCategoryFilter(normalizedCategory);
      setCategoryDraft('');
      setCategoryDialogOpen(false);
      setLibraryError('');
    } catch (error) {
      setLibraryError(errorMessage(error, '创建分类失败'));
    }
  };

  const renameLibraryFolder = async (
    relativePath: string,
    newName: string,
    fromSurface: 'mindmap' | 'knowledge' = 'mindmap',
  ) => {
    try {
      const folder = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (fromSurface === 'mindmap') {
        const containsDocuments = librarySnapshotRef.current?.documents.some(
          (document) =>
            document.kind === 'doc' &&
            (document.category === folder ||
              document.category.startsWith(`${folder}/`)),
        );
        if (
          containsDocuments &&
          !window.confirm(
            '这个文件夹也包含知识库文档。重命名会同时移动其中的文档和导图，继续吗？',
          )
        )
          return false;
      } else {
        const containsMindmaps = librarySnapshotRef.current?.documents.some(
          (document) =>
            document.kind === 'mindmap' &&
            (document.category === folder ||
              document.category.startsWith(`${folder}/`)),
        );
        if (
          containsMindmaps &&
          !window.confirm(
            '这个文件夹也包含思维导图。重命名会同时移动其中的文档和导图，继续吗？',
          )
        )
          return false;
      }
      const activeSave = activeSaveRef.current;
      if (activeSave && !(await activeSave)) {
        throw new Error('当前导图保存失败，请处理保存错误后再重命名文件夹。');
      }
      if (!(await knowledgeSplit.saveAll(true))) {
        throw new Error(
          '当前已打开的知识库文档保存失败，请先处理保存错误后再重命名文件夹。',
        );
      }

      const snapshot = await libraryApi.renameFolder({
        relativePath,
        newName,
      });
      installLibrarySnapshot(snapshot);

      const oldFolderPath = relativePath
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '');
      const normalizedName = newName.trim().replace(/\.+$/, '').trimEnd();
      const parent = oldFolderPath.includes('/')
        ? oldFolderPath.slice(0, oldFolderPath.lastIndexOf('/'))
        : '';
      const newFolderPath = parent
        ? `${parent}/${normalizedName}`
        : normalizedName;
      const remapFolderPath = (path: string | null) => {
        if (!path) return path;
        const normalizedPath = path.replace(/\\/g, '/');
        if (normalizedPath === oldFolderPath) return newFolderPath;
        if (normalizedPath.startsWith(`${oldFolderPath}/`)) {
          return `${newFolderPath}${normalizedPath.slice(oldFolderPath.length)}`;
        }
        return path;
      };

      setCategoryFilter((current) => remapFolderPath(current) ?? '');
      workbench.controller.remapPaths(remapFolderPath);
      knowledgeSplit.remapPaths(remapFolderPath);
      const currentDraft = draftRef.current;
      const nextRelativePath = remapFolderPath(currentDraft.relativePath);
      if (nextRelativePath !== currentDraft.relativePath) {
        const nextDraft = {
          ...currentDraft,
          relativePath: nextRelativePath,
          category:
            remapFolderPath(currentDraft.category) ?? currentDraft.category,
        };
        draftRef.current = nextDraft;
        setEditorDraft(nextDraft);
      }

      const currentPlantUml = plantUmlSessionRef.current;
      const currentPlantUmlPath = currentPlantUml?.request.cacheKey?.startsWith(
        'file:',
      )
        ? currentPlantUml.request.cacheKey.slice('file:'.length)
        : null;
      const nextPlantUmlPath = remapFolderPath(currentPlantUmlPath);
      if (
        currentPlantUml &&
        currentPlantUmlPath &&
        nextPlantUmlPath &&
        nextPlantUmlPath !== currentPlantUmlPath
      ) {
        const nextRequest: PlantUmlEditorRequest = {
          ...currentPlantUml.request,
          cacheKey: `file:${nextPlantUmlPath}`,
          onSave: async (nextSource) => {
            const saved = await libraryApi.savePlantUml({
              relativePath: nextPlantUmlPath,
              source: nextSource,
            });
            const currentLibrary = librarySnapshotRef.current;
            if (currentLibrary) {
              installLibrarySnapshot({
                ...currentLibrary,
                plantumlFiles: [
                  saved,
                  ...currentLibrary.plantumlFiles.filter(
                    (candidate) =>
                      candidate.relativePath !== saved.relativePath,
                  ),
                ],
              });
            }
            setLibraryError('');
            setSaveMessage('PUML 文件已保存');
          },
        };
        const nextPlantUml = { ...currentPlantUml, request: nextRequest };
        plantUmlSessionRef.current = nextPlantUml;
        setPlantUmlSession(nextPlantUml);
      }
      setLibraryError('');
      return true;
    } catch (error) {
      const message = errorMessage(error, '重命名文件夹失败');
      setLibraryError(message);
      throw new Error(message);
    }
  };

  const deleteMap = async (
    document: MapDocument,
    options: { skipConfirm?: boolean } = {},
  ) => {
    if (
      !options.skipConfirm &&
      !window.confirm(
        `确定删除“${document.title}”吗？此操作会删除文件库中的 Markdown 文件。`,
      )
    )
      return;
    if (
      draftRef.current.relativePath === document.relativePath &&
      draftRef.current.dirty
    ) {
      if (!(await saveDraft())) return;
    }
    try {
      if (
        workbench.controller.getState()?.relativePath === document.relativePath
      )
        await workbench.controller.discard();
      knowledgeSplit.discardDoc(document.relativePath);
      await libraryApi.deleteDocument({ relativePath: document.relativePath });
      if (draftRef.current.relativePath === document.relativePath) {
        installDraft(
          createDraft({
            title: '新建思维导图',
            category: categoryFilter || '未分类',
            markdown: '# 新建思维导图\n\n## 主题\n',
          }),
        );
      }
      await loadLibrary(false);
      setSaveMessage('已删除');
    } catch (error) {
      setLibraryError(errorMessage(error, '删除失败'));
    }
  };

  const handleGenerate = async () => {
    if (isGenerating || !prompt.trim()) return;
    setGenerationError('');
    setIsGenerating(true);
    try {
      const generatedMarkdown = await agentApi.generateMindmap({
        baseUrl: providerSettings.baseUrl,
        model: providerSettings.model,
        prompt: prompt.trim(),
      });
      ensureAiMathRenderable(generatedMarkdown, 'AI 生成结果');
      const activeDraft = draftRef.current;
      if (activeDraft.relativePath) {
        if (activeDraft.dirty && !(await saveDraft())) {
          setGenerationError(
            '当前思维导图的修改未能保存，AI 结果尚未应用。请先处理保存问题后重试。',
          );
          return;
        }
        const currentDraft = draftRef.current;
        installDraft(
          createDraft({
            title: markdownTitle(generatedMarkdown),
            category: currentDraft.category,
            mapType: currentDraft.mapType,
            markdown: generatedMarkdown,
            dirty: true,
            revision: currentDraft.revision + 1,
          }),
        );
        setSaveMessage('AI 思维导图已生成，正在保存为新文件…');
      } else {
        patchDraft({
          markdown: generatedMarkdown,
          title: markdownTitle(generatedMarkdown),
        });
      }
      setGenerationDialogOpen(false);
    } catch (error) {
      setGenerationError(
        errorMessage(error, '生成失败，请检查模型设置后重试。'),
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const loadProviderModels = async () => {
    setProviderModelsLoading(true);
    setProviderModels([]);
    setProviderModelsError('');
    try {
      const models = await agentApi.listProviderModels({
        baseUrl: providerSettings.baseUrl,
      });
      setProviderModels(models);
    } catch (error) {
      setProviderModels([]);
      setProviderModelsError(
        errorMessage(error, '无法获取模型列表；可以手动填写模型 ID。'),
      );
    } finally {
      setProviderModelsLoading(false);
    }
  };

  const toggleModelPicker = () => {
    if (modelPickerOpen) {
      setModelPickerOpen(false);
      return;
    }
    setProviderModelQuery('');
    setManualProviderModel(providerSettings.model);
    setModelPickerOpen(true);
    void loadProviderModels();
  };

  const chooseProviderModel = (model: string) => {
    const selected = model.trim();
    if (!selected) return;
    setProviderSettings((current) => ({ ...current, model: selected }));
    setManualProviderModel(selected);
    setModelPickerOpen(false);
  };

  const openSettings = () => {
    setSettingsMessage('');
    setSettingsOpen(true);
    void agentApi
      .hasApiKey()
      .then(setApiKeySaved)
      .catch((error) =>
        setSettingsMessage(errorMessage(error, '无法读取密钥状态。')),
      );
  };

  const saveApiKey = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!apiKeyDraft.trim()) return;
    setSettingsMessage('正在安全保存…');
    try {
      await agentApi.saveApiKey({ apiKey: apiKeyDraft.trim() });
      setApiKeyDraft('');
      setApiKeySaved(true);
      setSettingsMessage('密钥已保存到 Windows 凭据管理器。');
    } catch (error) {
      setSettingsMessage(errorMessage(error, '保存密钥失败。'));
    }
  };

  const removeApiKey = async () => {
    setSettingsMessage('');
    try {
      await agentApi.deleteApiKey();
      setApiKeySaved(false);
      setSettingsMessage('已删除保存的 API 密钥。');
    } catch (error) {
      setSettingsMessage(errorMessage(error, '删除密钥失败。'));
    }
  };

  useEffect(() => {
    localStorage.setItem(settingsStorageKey, JSON.stringify(providerSettings));
  }, [providerSettings]);

  useEffect(() => {
    if (!modelPickerOpen) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !modelPickerRef.current?.contains(event.target)
      ) {
        setModelPickerOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModelPickerOpen(false);
    };
    document.addEventListener('pointerdown', closeOnPointerDown);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [modelPickerOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(themeStorageKey, theme);
    } catch {
      // Keep the selected theme for this session when storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(mindmapStyleStorageKey, mindmapStyle);
    } catch {
      // Keep the selected map style for this session when storage is unavailable.
    }
  }, [mindmapStyle]);

  useEffect(() => {
    if (!nodeSpacing || typeof nodeSpacing !== 'object') {
      const migrated = readNodeSpacing();
      setNodeSpacing(migrated);
      try {
        localStorage.setItem(nodeSpacingStorageKey, JSON.stringify(migrated));
      } catch {
        // Keep the selected node spacing for this session.
      }
      return;
    }
    try {
      localStorage.setItem(nodeSpacingStorageKey, JSON.stringify(nodeSpacing));
    } catch {
      // Keep the selected node spacing for this session.
    }
  }, [nodeSpacing]);

  useEffect(() => {
    try {
      localStorage.setItem(aiCollapsedStorageKey, String(aiCollapsed));
    } catch {
      // Keep the state for this session when storage is unavailable.
    }
  }, [aiCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(
        mindmapMediaBoundsStorageKey,
        JSON.stringify(mindmapMediaBounds),
      );
    } catch {
      // Keep the selected image bounds for this session when storage is unavailable.
    }
  }, [mindmapMediaBounds]);

  useEffect(() => {
    if (!mediaBoundsMenuOpen) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !mediaBoundsPickerRef.current?.contains(event.target)
      ) {
        setMediaBoundsMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMediaBoundsMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnPointerDown);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mediaBoundsMenuOpen]);

  useEffect(() => {
    if (!mindmapStyleMenuOpen) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !mindmapStylePickerRef.current?.contains(event.target)
      ) {
        setMindmapStyleMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMindmapStyleMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnPointerDown);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mindmapStyleMenuOpen]);

  useEffect(() => {
    void agentApi
      .hasApiKey()
      .then(setApiKeySaved)
      .catch(() => setApiKeySaved(false));
    void loadLibrary(true);
  }, []);

  useEffect(() => {
    libraryQueryRef.current = libraryQuery;
    categoryFilterRef.current = categoryFilter;
  }, [libraryQuery, categoryFilter]);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen<LibrarySnapshot>('library-changed', (event) => {
      installLibrarySnapshot(event.payload);
    })
      .then((stop) => {
        if (alive) unlisten = stop;
        else stop();
      })
      .catch((error) =>
        setLibraryError(errorMessage(error, '无法监控文件库变化')),
      );
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'enter') {
          setBookDropKind(
            classifyBookDrop(
              payload.paths,
              activeWorkspaceRef.current === 'reader',
            ),
          );
        } else if (payload.type === 'leave') {
          setBookDropKind(null);
        } else if (payload.type === 'drop') {
          setBookDropKind(null);
          epubDropHandlerRef.current(payload.paths);
        }
      })
      .then((stop) => {
        if (alive) unlisten = stop;
        else stop();
      })
      .catch((error) =>
        setLibraryError(errorMessage(error, '无法启用文件拖放导入')),
      );
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!editorDraft.dirty || !librarySnapshot?.rootPath || pendingEpubImport)
      return;
    const timer = window.setTimeout(() => {
      void saveDraft();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    editorDraft.dirty,
    editorDraft.revision,
    librarySnapshot?.rootPath,
    pendingEpubImport,
  ]);

  useEffect(() => {
    if (!librarySnapshot?.rootPath) return;
    const sequence = ++searchRequestRef.current;
    const timer = window.setTimeout(() => {
      void libraryApi
        .search({
          query: libraryQuery,
          category: categoryFilter || null,
          kind: 'mindmap',
        })
        .then((documents) => {
          if (sequence === searchRequestRef.current)
            setMindmapDocuments(documents);
        })
        .catch((error) =>
          setLibraryError(errorMessage(error, '搜索文件库失败')),
        );
    }, 160);
    return () => {
      window.clearTimeout(timer);
      searchRequestRef.current += 1;
    };
  }, [librarySnapshot, libraryQuery, categoryFilter]);

  useEffect(() => {
    if (!svgRef.current) return;
    const svg = svgRef.current;
    const map = Markmap.create(svgRef.current, {
      // Explicit fitting is handled by the initial-document and toolbar paths.
      autoFit: false,
      duration: 220,
      direction:
        mindmapStyles.find((s) => s.id === mindmapStyle)?.direction || 'both',
      linkShape: 'orthogonal',
      linkRadius: 0,
      linkAnchor: (node: MapColorNode) =>
        mapNodeLinkAnchor(mindmapStyle, node.state.depth),
      lineWidth: (node: MapColorNode) => mapNodeLineWidth(node.state.depth),
      color: (node: MapColorNode) =>
        mapNodeColor(
          mindmapStyle,
          node.state.depth,
          node.state.path || '',
          theme,
        ),
      maxWidth: 380,
      spacingHorizontal: defaultNodeSpacing.horizontal,
      spacingVertical: defaultNodeSpacing.vertical,
      fitRatio: 0.9,
      pan: true,
      zoom: true,
    });
    markmapRef.current = map;

    const handleCanvasDoubleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          '.seamind-code-panel, .seamind-mm-table-card, .seamind-mm-media-card, button, input, textarea, .cm-editor',
        )
      )
        return;
      const nodeGroup = target.closest<SVGGElement>('g.markmap-node');
      if (!nodeGroup) return;
      const sourcePath = nodeGroup.getAttribute('data-path');
      if (target.closest('.seamind-node-note')) {
        event.preventDefault();
        event.stopPropagation();
        if (sourcePath) {
          setActiveMapPath(sourcePath);
          openSelectedNodeNote(sourcePath);
        }
        return;
      }
      if (
        markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown
      ) {
        syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
      }
      const source = sourcePath
        ? markdownNodeSourcesRef.current.get(sourcePath)
        : undefined;
      const editor = nodeGroup.querySelector<HTMLElement>(
        'foreignObject > div > div',
      );
      if (!source || source.kind === 'block' || !editor || !sourcePath) return;
      if (svg.querySelector('[contenteditable="true"]')) return;

      event.preventDefault();
      event.stopPropagation();
      setActiveMapPath(sourcePath);
      const originalHtml = editor.innerHTML;
      const hadNodeNote = Boolean(editor.querySelector('.seamind-node-note'));
      const originalText = hadNodeNote
        ? source.label || ''
        : editor.innerText || editor.textContent || '';
      if (hadNodeNote) {
        editor.textContent = originalText;
      }
      let finished = false;
      let importingMedia = false;
      let overrideNextText: string | null = null;
      editor.contentEditable = 'true';
      editor.setAttribute('role', 'textbox');
      editor.setAttribute(
        'aria-label',
        '\u6309 Enter \u6362\u884c\uff0c\u6309 Ctrl+Enter \u6dfb\u52a0\u540c\u7ea7\uff0c\u6309 Tab \u6dfb\u52a0\u5b50\u8282\u70b9',
      );
      editor.setAttribute('spellcheck', 'false');
      editor.classList.add('is-canvas-editing');

      const finish = (action?: 'cancel' | 'sibling' | 'child') => {
        if (finished) return;
        finished = true;
        editor.removeEventListener('keydown', handleKeyDown);
        editor.removeEventListener('paste', handlePaste);
        editor.removeEventListener('blur', handleBlur);
        const nextText =
          action === 'cancel'
            ? originalText
            : (overrideNextText ??
              (editor.innerText || editor.textContent || ''));
        editor.contentEditable = 'false';
        editor.removeAttribute('role');
        editor.removeAttribute('aria-label');
        editor.removeAttribute('spellcheck');
        editor.classList.remove('is-canvas-editing');

        if (action === 'cancel' || (!action && !nextText.trim())) {
          editor.innerHTML = originalHtml;
          return;
        }
        const activeDraft = draftRef.current;
        const titleLineIndex = markdownTitleLineIndex(activeDraft.markdown);
        try {
          const command = applyMarkdownNodeCommand(
            activeDraft.markdown,
            source,
            action === 'child'
              ? 'add_child'
              : action === 'sibling'
                ? 'add_sibling'
                : 'rename',
            nextText,
          );
          if (command.markdown !== activeDraft.markdown) {
            setLibraryError('');
            applyMarkdownFromCanvas(command.markdown, {
              lineIndex: command.lineIndex,
              focus: false,
              ...(!action && source.lineIndex === titleLineIndex
                ? { title: markdownTitle(command.markdown) }
                : {}),
            });
          }
        } catch (error) {
          editor.innerHTML = originalHtml;
          setLibraryError(errorMessage(error, '无法修改所选节点。'));
        }
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.isComposing) return;
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          finish('cancel');
        } else if (
          keyEvent.key === 'Enter' &&
          (keyEvent.ctrlKey || keyEvent.metaKey)
        ) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          finish('sibling');
        } else if (keyEvent.key === 'Enter') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          const selection = window.getSelection();
          if (!selection || selection.rangeCount === 0) return;
          const range = selection.getRangeAt(0);
          if (!editor.contains(range.startContainer)) return;
          range.deleteContents();
          const lineBreak = document.createElement('br');
          range.insertNode(lineBreak);
          range.setStartAfter(lineBreak);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        } else if (keyEvent.key === 'Tab') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          finish('child');
        }
      };
      const handlePaste = (pasteEvent: ClipboardEvent) => {
        const imageCandidate = extractClipboardImageCandidate(
          pasteEvent.clipboardData,
        );
        if (imageCandidate && 'error' in imageCandidate) {
          pasteEvent.preventDefault();
          pasteEvent.stopPropagation();
          setLibraryError(imageCandidate.error);
          return;
        }
        if (imageCandidate) {
          pasteEvent.preventDefault();
          pasteEvent.stopPropagation();
          let remainingText = (
            editor.innerText ||
            editor.textContent ||
            ''
          ).trim();
          const currentSel = window.getSelection();
          if (
            currentSel &&
            currentSel.rangeCount > 0 &&
            editor.contains(currentSel.anchorNode)
          ) {
            const selText = currentSel.toString().trim();
            if (selText === remainingText || remainingText === '新主题') {
              remainingText = '';
            } else if (selText) {
              currentSel.getRangeAt(0).deleteContents();
              remainingText = (
                editor.innerText ||
                editor.textContent ||
                ''
              ).trim();
            }
          } else if (remainingText === '新主题') {
            remainingText = '';
          }

          importingMedia = true;
          editor.textContent = '正在导入截图…';
          setSaveMessage('正在导入本地截图…');
          void (async () => {
            try {
              let targetRelativePath = draftRef.current.relativePath;
              if (!targetRelativePath) {
                const saved = await saveDraftRef.current();
                targetRelativePath = draftRef.current.relativePath;
                if (!saved || !targetRelativePath) {
                  throw new Error('请先选择文件库后再粘贴本地截图。');
                }
              }
              const imported = await importDocumentMedia(
                targetRelativePath,
                imageCandidate,
              );
              const mdImage = imageMarkdown(
                imageCandidate.label,
                imported.mediaId,
              );
              overrideNextText = remainingText
                ? `${remainingText}\n\n${mdImage}`
                : mdImage;
              importingMedia = false;
              setSaveMessage('已导入本地截图');
              finish();
            } catch (error) {
              importingMedia = false;
              setLibraryError(
                errorMessage(error, '导入剪贴板本地截图失败，请重试。'),
              );
              finish('cancel');
            }
          })();
          return;
        }

        const plain = pasteEvent.clipboardData?.getData('text/plain') ?? '';
        const htmlSource = pasteEvent.clipboardData?.getData('text/html');
        const hasRawGfmTable = /^\s*\|.+\|\s*\r?\n\s*\|[\s:|-]+\|/m.test(plain);
        const htmlMd =
          !hasRawGfmTable && htmlSource && /<table\b/i.test(htmlSource)
            ? htmlToKnowledgeMarkdown(
                new DOMParser().parseFromString(htmlSource, 'text/html'),
              )
            : undefined;
        const candidate = htmlMd?.trim() ? htmlMd : plain;
        const tableInput = parseNodeTableInput(candidate);
        if (!tableInput) return;
        pasteEvent.preventDefault();
        pasteEvent.stopPropagation();
        overrideNextText = [
          tableInput.prefixText,
          tableInput.tableMarkdown,
          tableInput.suffixText,
        ]
          .filter(Boolean)
          .join('\n\n');
        finish();
      };
      const handleBlur = () => {
        if (importingMedia) return;
        finish();
      };
      editor.addEventListener('keydown', handleKeyDown);
      editor.addEventListener('paste', handlePaste);
      editor.addEventListener('blur', handleBlur);
      editor.focus();
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    };

    const handleHtmlCardClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const exitButton = target.closest<HTMLElement>(
        '[data-seamind-html-exit="true"]',
      );
      if (exitButton) {
        event.preventDefault();
        event.stopPropagation();
        setHtmlCanvasEmbed(null);
        return;
      }
      const cardElement = target.closest<HTMLElement>(
        'button[data-seamind-html-card="true"]',
      );
      if (!cardElement) return;
      event.preventDefault();
      event.stopPropagation();
      const card = parseHtmlCardDefinition({
        assetId: cardElement.dataset.seamindAssetId,
        entryPath: cardElement.dataset.seamindEntryPath,
        title: cardElement.dataset.seamindTitle,
        width: cardElement.dataset.seamindWidth,
        height: cardElement.dataset.seamindHeight,
      });
      const documentRelativePath = draftRef.current.relativePath;
      if (!card || !documentRelativePath) {
        setLibraryError('卡片信息无效，请重新导入 HTML 文件。');
        return;
      }
      setHtmlPreviewError('');
      setHtmlPreviewSrc('');
      setHtmlPreview({ ...card, documentRelativePath });
    };

    const handleMapNodeClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          'button, input, textarea, select, .cm-editor, [contenteditable="true"]',
        )
      )
        return;
      if (
        target.closest('.seamind-mm-table-card, .seamind-node-note') &&
        window.getSelection()?.toString().trim()
      )
        return;
      if (
        markdownNodeSourcesMarkdownRef.current !== draftRef.current.markdown
      ) {
        syncMarkdownNodeSourcesImmediate(draftRef.current.markdown);
      }
      const nodeGroup = target.closest<SVGGElement>('g.markmap-node');
      const path = nodeGroup?.getAttribute('data-path');
      if (!nodeGroup || !path) return;
      if (target.closest('.markmap-node-add-sibling')) return;
      setCanvasNodeContextMenu(null);
      setActiveMapPath(path);
      const source = markdownNodeSourcesRef.current.get(path);
      if (source && event.detail <= 1) {
        const selectSource = () =>
          markdownEditorRef.current?.selectLines(
            source.lineIndex,
            source.endLineIndex,
            false,
          );
        if (markdownPaneModeRef.current === 'preview') {
          setMarkdownPaneMode('edit');
          window.requestAnimationFrame(selectSource);
        } else {
          selectSource();
        }
      }
      const reader = epubReaderRef.current;
      if (readerSplitActiveRef.current && reader) {
        const label =
          source?.label ||
          normalizeMindmapText(
            nodeGroup.querySelector('foreignObject')?.textContent || '',
          );
        if (label || source?.epubHref) {
          setEpubChapterNavigation({
            id: ++epubChapterNavigationIdRef.current,
            progressKey: reader.progressKey,
            href: source?.epubHref,
            label,
          });
        }
      }
    };

    const handleMapNodeContextMenu = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const nodeGroup = target.closest<SVGGElement>('g.markmap-node');
      const path = nodeGroup?.getAttribute('data-path');
      if (!nodeGroup || !path || path.split('.').length < 2) return;
      event.preventDefault();
      setActiveMapPath(path);
      const menuWidth = 228;
      const menuHeight = 112;
      setCanvasNodeContextMenu({
        path,
        left: Math.min(event.clientX, window.innerWidth - menuWidth - 8),
        top: Math.min(event.clientY, window.innerHeight - menuHeight - 8),
      });
    };

    const handleYouTubeCardClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const card = target.closest<HTMLButtonElement>(
        'button[data-seamind-youtube-card="true"]',
      );
      if (!card) return;
      event.preventDefault();
      event.stopPropagation();
      const id = card.dataset.seamindYoutubeId || '';
      const startSeconds = Number(card.dataset.seamindYoutubeStart || '0');
      if (!buildYouTubeEmbedUrl(id, startSeconds)) return;
      setYoutubePreview({
        id,
        title: card.dataset.seamindYoutubeTitle || 'YouTube 视频',
        startSeconds: Number.isSafeInteger(startSeconds) ? startSeconds : 0,
      });
    };

    const handleYouTubeThumbnailError = (event: Event) => {
      const image = event.target;
      if (
        !(image instanceof HTMLImageElement) ||
        image.dataset.seamindYoutubeThumbnail !== 'true'
      )
        return;
      const videoId = image.dataset.seamindYoutubeId || '';
      const currentQuality = Number(image.dataset.seamindYoutubeQuality || '0');
      const fallback = nextYouTubeThumbnail(videoId, currentQuality);
      if (fallback) {
        image.dataset.seamindYoutubeQuality = String(fallback.quality);
        image.src = fallback.src;
        return;
      }
      const placeholder = document.createElement('div');
      placeholder.className = 'seamind-youtube-thumbnail-fallback';
      placeholder.textContent = '封面暂不可用';
      image.replaceWith(placeholder);
    };

    svg.addEventListener('click', handleMapNodeClick, true);
    svg.addEventListener('contextmenu', handleMapNodeContextMenu, true);
    svg.addEventListener('click', handleHtmlCardClick, true);
    svg.addEventListener('click', handleYouTubeCardClick, true);
    svg.addEventListener('error', handleYouTubeThumbnailError, true);
    svg.addEventListener('dblclick', handleCanvasDoubleClick, true);
    return () => {
      svg.removeEventListener('click', handleMapNodeClick, true);
      svg.removeEventListener('contextmenu', handleMapNodeContextMenu, true);
      svg.removeEventListener('click', handleHtmlCardClick, true);
      svg.removeEventListener('click', handleYouTubeCardClick, true);
      svg.removeEventListener('error', handleYouTubeThumbnailError, true);
      svg.removeEventListener('dblclick', handleCanvasDoubleClick, true);
      map.destroy();
      markmapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = markmapRef.current as StylableMarkmap | null;
    if (!map) return;
    void map
      .setData(undefined, {
        direction:
          mindmapStyles.find((s) => s.id === mindmapStyle)?.direction || 'both',
        linkShape: 'orthogonal',
        linkRadius: 0,
        color: (node) =>
          mapNodeColor(
            mindmapStyle,
            node.state.depth,
            node.state.path || '',
            theme,
          ),
        lineWidth: (node) => mapNodeLineWidth(node.state.depth),
        linkAnchor: (node) => mapNodeLinkAnchor(mindmapStyle, node.state.depth),
      })
      .then(() => setSourceMapVersion((version) => version + 1));
  }, [mindmapStyle, theme]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    svg
      .querySelectorAll<SVGGElement>('g.markmap-node[data-path]')
      .forEach((nodeGroup) => {
        if (nodeGroup.getAttribute('data-path') === activeMapPath) {
          nodeGroup.setAttribute('data-active', 'true');
        } else {
          nodeGroup.removeAttribute('data-active');
        }
      });
  }, [activeMapPath, sourceMapVersion]);

  useEffect(() => {
    if (!htmlPreview) return;
    let active = true;
    setHtmlPreviewSrc('');
    setHtmlPreviewError('');
    void libraryApi
      .resolveHtmlAsset({
        documentRelativePath: htmlPreview.documentRelativePath,
        assetId: htmlPreview.assetId,
        entryPath: htmlPreview.entryPath,
      })
      .then((path) => {
        if (active) setHtmlPreviewSrc(convertFileSrc(path));
      })
      .catch((error) => {
        if (active)
          setHtmlPreviewError(errorMessage(error, '无法打开 HTML 组件。'));
      });
    return () => {
      active = false;
    };
  }, [htmlPreview]);

  useEffect(() => {
    if (
      htmlCanvasEmbed &&
      htmlCanvasEmbed.documentRelativePath !== editorDraft.relativePath
    ) {
      setHtmlCanvasEmbed(null);
    }
  }, [editorDraft.relativePath, htmlCanvasEmbed]);

  useEffect(() => {
    if (!htmlPreview) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeHtmlPreview();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [htmlPreview]);

  useEffect(() => {
    if (activeWorkspace !== 'mindmap' && !readerSplitActive) return;
    let visibilityRecoveryTimer = 0;
    const timer = window.setTimeout(async () => {
      const map = markmapRef.current;
      const svg = svgRef.current;
      if (!map || !svg) return;
      codeBlocksAbortRef.current?.abort();
      codeBlocksCleanupRef.current?.();
      codeBlocksCleanupRef.current = null;
      const codeBlocksAbort = new AbortController();
      codeBlocksAbortRef.current = codeBlocksAbort;
      const { root } = transformer.transform(
        normalizeKatexDelimiters(markdownForMindmap(editorDraft.markdown)),
        htmlCardParserOptions,
      );
      const embedding =
        htmlCanvasEmbed?.documentRelativePath === editorDraft.relativePath
          ? htmlCanvasEmbed
          : undefined;
      const embeddingApplied = { value: false };
      const safeRoot = normalizeMindmapPureTree(
        prepareHtmlCardNodes(
          prepareYouTubeCards(
            sanitizeNode(root, { allowMarkdownImages: true }),
          ),
          embedding,
          embeddingApplied,
        ),
      );
      const displayRoot = addFallbackMindmapTitle(
        safeRoot,
        editorDraft.markdown,
        editorDraft.title,
      );
      const nextMarkdownNodeSources = buildMarkdownNodeSourceMap(
        editorDraft.markdown,
        safeRoot,
      );
      const rootWithNoteCards = addMarkdownNodeNoteCards(
        displayRoot,
        nextMarkdownNodeSources,
        editorDraft.markdown,
        transformer.md,
      );
      const prepared = prepareMindmapTree(
        rootWithNoteCards,
        nextMarkdownNodeSources,
      );
      fullMindmapRootRef.current = prepared.root;
      setMindmapNavigationTree(prepared.navigation);
      let visibleRoot = prepared.root;
      if (focusedMapPath) {
        const branch = findPureNodeBySourcePath(prepared.root, focusedMapPath);
        if (branch) visibleRoot = branch;
        else setFocusedMapPath(null);
      }
      const bookMapSplit =
        readerSplitActive && editorDraft.mapType === '电子书导图';
      const renderedRoot = clonePureNode(visibleRoot);
      if (bookMapSplit && !focusedMapPath) {
        const activeChapter = normalizeMindmapText(
          currentEpubChapter?.chapterHierarchy[0] ||
            currentEpubChapter?.chapterLabel ||
            '',
        );
        const activeIndex = prepared.navigation.children.findIndex(
          (chapter) =>
            activeChapter &&
            normalizeMindmapText(chapter.label) === activeChapter,
        );
        renderedRoot.children.forEach((chapter, index) => {
          chapter.payload = {
            ...chapter.payload,
            fold: index === activeIndex ? 0 : 1,
          };
          if (index === activeIndex) {
            chapter.children.forEach((section) => {
              section.payload = { ...section.payload, fold: 1 };
            });
          }
        });
      }
      await map.setData(renderedRoot, {
        initialExpandLevel: bookMapSplit && focusedMapPath ? 2 : -1,
      });
      if (codeBlocksAbort.signal.aborted) return;
      markdownNodeSourcesMarkdownRef.current = editorDraft.markdown;
      markdownNodeSourcesRef.current = nextMarkdownNodeSources;
      const selection = markdownEditorRef.current?.getSelection();
      const pendingCenterPath = pendingMindmapCenterPathRef.current;
      if (pendingCenterPath) {
        pendingMindmapCenterPathRef.current = null;
        setActiveMapPath(pendingCenterPath);
        window.requestAnimationFrame(() => {
          const nodeGroup = [
            ...svg.querySelectorAll<SVGGElement>('g.markmap-node[data-path]'),
          ].find(
            (item) => item.getAttribute('data-path') === pendingCenterPath,
          );
          const datum = (
            nodeGroup as (SVGGElement & { __data__?: unknown }) | undefined
          )?.__data__;
          if (datum) void (map as CenterableMarkmap).centerNode(datum);
        });
      } else if (selection && !focusedMapPath)
        setActiveMapPath(
          findSourcePathForLine(
            selection.lineIndex,
            markdownNodeSourcesRef.current,
          ),
        );
      setSourceMapVersion((version) => version + 1);
      const cleanupCodeBlocks = await hydrateCodeBlocks(
        svg,
        theme,
        codeBlocksAbort.signal,
        {
          onCodeChange: (language, previous, next, sourceRange) =>
            codeBlockEditHandlerRef.current(
              language,
              previous,
              next,
              sourceRange,
            ),
          onOpenPlantUmlEditor: (source, language, onSave) =>
            openPlantUmlWorkspace({ source, language, onSave }),
          onMathVisualizationChange: (language, previous, next, nodePath) =>
            handleMathVisualizationChange(language, previous, next, nodePath),
          onTerminalCommand: (language, source, onResult) => {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            terminalCommandResultsRef.current.set(id, onResult);
            setTerminalCommandConfirmation({ id, language, source });
          },
          onRunInTerminal: handleRunCodeInTerminal,
          onOpenInCodeLab: (language, source) =>
            handleOpenCodeInCodeLab(language, source),
          onOpenCodeFullscreen: (req) => setCodeWorkbenchModal(req),
          onAskAgentAboutCode: handleAskAgentAboutMindmapCode,
          onZoomImage: (dataUrl) => setCodeZoomImageSrc(dataUrl),
          onEditNodeNote: (nodePath) => openSelectedNodeNote(nodePath),
        },
        {
          mode: 'mindmap',
          cwd: librarySnapshotRef.current?.rootPath ?? null,
          documentRelativePath: editorDraft.relativePath ?? undefined,
        },
      );
      if (codeBlocksAbort.signal.aborted) cleanupCodeBlocks();
      else codeBlocksCleanupRef.current = cleanupCodeBlocks;
      if (embedding && !embeddingApplied.value) setHtmlCanvasEmbed(null);
      if (pendingInitialFitRef.current) {
        // Let the debounced ResizeObserver measure hydrated node content first.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        if (!codeBlocksAbort.signal.aborted && pendingInitialFitRef.current) {
          pendingInitialFitRef.current = false;
          await map.fit();
        }
      }
      visibilityRecoveryTimer = window.setTimeout(() => {
        if (codeBlocksAbort.signal.aborted) return;
        const viewport = svg.getBoundingClientRect();
        if (viewport.width < 10 || viewport.height < 10) return;
        const nodes = [...svg.querySelectorAll<SVGGElement>('g.markmap-node')];
        const hasVisibleNode = nodes.some((node) => {
          const bounds = node.getBoundingClientRect();
          return (
            bounds.width > 0 &&
            bounds.height > 0 &&
            bounds.right > viewport.left &&
            bounds.left < viewport.right &&
            bounds.bottom > viewport.top &&
            bounds.top < viewport.bottom
          );
        });
        if (!nodes.length) {
          void map.setData(clonePureNode(renderedRoot)).then(() => map.fit());
        } else if (!hasVisibleNode) {
          void map.fit();
        }
      }, 260);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(visibilityRecoveryTimer);
      codeBlocksAbortRef.current?.abort();
      codeBlocksCleanupRef.current?.();
      codeBlocksAbortRef.current = null;
      codeBlocksCleanupRef.current = null;
    };
  }, [
    activeWorkspace,
    editorDraft.markdown,
    editorDraft.mapType,
    editorDraft.relativePath,
    focusedMapPath,
    htmlCanvasEmbed,
    readerSplitActive,
    theme,
    transformer,
  ]);

  useEffect(() => {
    const map = markmapRef.current;
    if (!map) return;

    const spacingHorizontal = activeNodeSpacing.horizontal;
    const spacingVertical = activeNodeSpacing.vertical;
    if (
      map.options.spacingHorizontal === spacingHorizontal &&
      map.options.spacingVertical === spacingVertical
    )
      return;

    const timer = window.setTimeout(() => {
      if (markmapRef.current !== map) return;
      const previousAutoFit = map.options.autoFit;
      const previousDuration = map.options.duration;
      void map
        .setData(undefined, {
          autoFit: false,
          duration: 0,
          spacingHorizontal,
          spacingVertical,
        })
        .catch((error) => {
          console.error('Failed to update mindmap spacing', error);
        })
        .finally(() => {
          if (markmapRef.current === map)
            map.setOptions({
              autoFit: previousAutoFit,
              duration: previousDuration,
            });
        });
    }, 80);

    return () => window.clearTimeout(timer);
  }, [nodeSpacing]);

  const handleZoom = (factor: number) => {
    void markmapRef.current?.rescale(factor);
  };

  const centerMapNodePath = (path: string) => {
    const svg = svgRef.current;
    const map = markmapRef.current;
    if (!svg || !map) return;
    const nodeGroup = [
      ...svg.querySelectorAll<SVGGElement>('g.markmap-node[data-path]'),
    ].find((item) => item.getAttribute('data-path') === path);
    const datum = (
      nodeGroup as (SVGGElement & { __data__?: unknown }) | undefined
    )?.__data__;
    if (datum) void (map as CenterableMarkmap).centerNode(datum);
  };

  const requestEpubChapterNavigation = (path: string) => {
    if (!readerSplitActive || !epubReader) return;
    const source = markdownNodeSourcesRef.current.get(path);
    const navigationPath = findNavigationPath(mindmapNavigationTree, path);
    const navigationNode = navigationPath[navigationPath.length - 1];
    const label = source?.label || navigationNode?.label || '';
    if (!source?.epubHref && !label) return;
    setEpubChapterNavigation({
      id: ++epubChapterNavigationIdRef.current,
      progressKey: epubReader.progressKey,
      href: source?.epubHref,
      label,
    });
  };

  const selectMindmapNode = (path: string) => {
    const focusPath = focusedMapPath;
    const visibleInFocusedBranch =
      !focusPath || path === focusPath || path.startsWith(`${focusPath}.`);
    if (!visibleInFocusedBranch) {
      pendingMindmapCenterPathRef.current = path;
      setFocusedMapPath(null);
    } else {
      centerMapNodePath(path);
    }
    setCanvasNodeContextMenu(null);
    setActiveMapPath(path);
    const source = markdownNodeSourcesRef.current.get(path);
    if (source) {
      const selectSource = () =>
        markdownEditorRef.current?.selectLines(
          source.lineIndex,
          source.endLineIndex,
          true,
        );
      if (markdownPaneModeRef.current === 'preview') {
        setMarkdownPaneMode('edit');
        window.requestAnimationFrame(selectSource);
      } else {
        selectSource();
      }
    }
    requestEpubChapterNavigation(path);
  };

  const focusMapBranch = (path: string) => {
    setCanvasNodeContextMenu(null);
    setActiveMapPath(path);
    pendingInitialFitRef.current = true;
    setFocusedMapPath(path);
    const source = markdownNodeSourcesRef.current.get(path);
    if (source) {
      const selectSource = () =>
        markdownEditorRef.current?.selectLines(
          source.lineIndex,
          source.endLineIndex,
          true,
        );
      if (markdownPaneModeRef.current === 'preview') {
        setMarkdownPaneMode('edit');
        window.requestAnimationFrame(selectSource);
      } else {
        selectSource();
      }
    }
  };

  const restoreFullMindmap = () => {
    if (focusedMapPath) pendingMindmapCenterPathRef.current = focusedMapPath;
    pendingInitialFitRef.current = true;
    setFocusedMapPath(null);
    setCanvasNodeContextMenu(null);
  };

  const [isSplitDragging, setIsSplitDragging] = useState(false);
  const [readerKnowledgeRatio, setReaderKnowledgeRatio] = useState<number>(
    () => {
      try {
        const raw = Number(
          localStorage.getItem('seamind:reader-knowledge-ratio:v1'),
        );
        if (Number.isFinite(raw) && raw >= 0.22 && raw <= 0.74) return raw;
      } catch {
        // ignore storage errors
      }
      return 0.5;
    },
  );
  const [readerGalaxyRatio, setReaderGalaxyRatio] = useState<number>(() => {
    try {
      const raw = Number(
        localStorage.getItem('seamind:reader-galaxy-ratio:v1'),
      );
      if (Number.isFinite(raw) && raw >= 0.2 && raw <= 0.74) return raw;
    } catch {
      // ignore storage errors
    }
    return 0.34;
  });
  const knowledgeSplitDragRef = useRef<boolean>(false);

  const persistKnowledgeSplitRatio = (isGalaxy: boolean, ratio: number) => {
    try {
      localStorage.setItem(
        isGalaxy
          ? 'seamind:reader-galaxy-ratio:v1'
          : 'seamind:reader-knowledge-ratio:v1',
        String(ratio),
      );
    } catch {
      // ignore storage errors
    }
  };

  const onReaderKnowledgePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    knowledgeSplitDragRef.current = true;
    setIsSplitDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onReaderKnowledgePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!knowledgeSplitDragRef.current) return;
    const bounds = appShellRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const availableWidth = Math.max(
      1,
      bounds.width - (terminalRightActive ? terminalSideWidth + 6 : 3),
    );
    const minRatio = galaxyViewActive ? 0.2 : 0.22;
    const maxRatio = readerSplitActive ? 0.56 : 0.74;
    const nextRatio = Math.min(
      maxRatio,
      Math.max(minRatio, (event.clientX - bounds.left) / availableWidth),
    );
    if (galaxyViewActive) {
      setReaderGalaxyRatio(nextRatio);
    } else {
      setReaderKnowledgeRatio(nextRatio);
    }
  };

  const onReaderKnowledgePointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!knowledgeSplitDragRef.current) return;
    knowledgeSplitDragRef.current = false;
    setIsSplitDragging(false);
    persistKnowledgeSplitRatio(
      galaxyViewActive,
      galaxyViewActive ? readerGalaxyRatio : readerKnowledgeRatio,
    );
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resetReaderKnowledgeSplitRatio = () => {
    if (galaxyViewActive) {
      setReaderGalaxyRatio(0.34);
      persistKnowledgeSplitRatio(true, 0.34);
    } else {
      setReaderKnowledgeRatio(0.5);
      persistKnowledgeSplitRatio(false, 0.5);
    }
  };

  const onReaderKnowledgeKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const key = event.key;
    if (key !== 'Home' && key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    event.preventDefault();
    if (key === 'Home') {
      resetReaderKnowledgeSplitRatio();
      return;
    }
    const delta = key === 'ArrowRight' ? 0.02 : -0.02;
    const minRatio = galaxyViewActive ? 0.2 : 0.22;
    const maxRatio = readerSplitActive ? 0.56 : 0.74;
    if (galaxyViewActive) {
      const next = Math.min(
        maxRatio,
        Math.max(minRatio, readerGalaxyRatio + delta),
      );
      setReaderGalaxyRatio(next);
      persistKnowledgeSplitRatio(true, next);
    } else {
      const next = Math.min(
        maxRatio,
        Math.max(minRatio, readerKnowledgeRatio + delta),
      );
      setReaderKnowledgeRatio(next);
      persistKnowledgeSplitRatio(false, next);
    }
  };

  const onReaderSplitPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    splitLayoutDragRef.current = window.innerWidth > 1100 ? 'wide' : 'narrow';
    setIsSplitDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onReaderSplitPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const mode = splitLayoutDragRef.current;
    const bounds = appShellRef.current?.getBoundingClientRect();
    if (!mode || !bounds) return;
    if (mode === 'wide') {
      const availableWidth = Math.max(
        1,
        bounds.width - (terminalRightActive ? terminalSideWidth + 16 : 8),
      );
      const ratio = Math.min(
        0.65,
        Math.max(0.32, (event.clientX - bounds.left) / availableWidth),
      );
      setReaderSplitLayout((current) => ({ ...current, wideRatio: ratio }));
      return;
    }
    const available = Math.max(1, bounds.height - 36 - 29 - 8);
    const ratio = Math.min(
      0.65,
      Math.max(0.25, (event.clientY - bounds.top - 36) / available),
    );
    setReaderSplitLayout((current) => ({ ...current, narrowRatio: ratio }));
  };

  const onReaderSplitPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    splitLayoutDragRef.current = null;
    setIsSplitDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const onReaderSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const isWide = window.innerWidth > 1100;
    const key = event.key;
    const allowedArrows = isWide
      ? ['ArrowLeft', 'ArrowRight']
      : ['ArrowUp', 'ArrowDown'];
    if (key !== 'Home' && !allowedArrows.includes(key)) return;
    event.preventDefault();
    if (key === 'Home') {
      setReaderSplitLayout(DEFAULT_READER_SPLIT_LAYOUT);
      return;
    }
    const increase = isWide ? key === 'ArrowRight' : key === 'ArrowDown';
    const delta = increase ? 0.02 : -0.02;
    setReaderSplitLayout((current) =>
      isWide
        ? {
            ...current,
            wideRatio: Math.min(
              0.65,
              Math.max(0.32, current.wideRatio + delta),
            ),
          }
        : {
            ...current,
            narrowRatio: Math.min(
              0.65,
              Math.max(0.25, current.narrowRatio + delta),
            ),
          },
    );
  };

  const persistUniversalSplitRatio = (ratio: number) => {
    try {
      localStorage.setItem('seamind:universal-split-ratio:v1', String(ratio));
    } catch {
      // ignore storage errors
    }
  };

  const onUniversalSplitPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    universalSplitDragRef.current = true;
    setIsSplitDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onUniversalSplitPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!universalSplitDragRef.current) return;
    const bounds = appShellRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const availableWidth = Math.max(1, bounds.width - 4);
    const nextRatio = Math.min(
      0.8,
      Math.max(0.2, (event.clientX - bounds.left) / availableWidth),
    );
    setUniversalSplitRatio(nextRatio);
  };

  const onUniversalSplitPointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!universalSplitDragRef.current) return;
    universalSplitDragRef.current = false;
    setIsSplitDragging(false);
    persistUniversalSplitRatio(universalSplitRatio);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resetUniversalSplitRatio = () => {
    setUniversalSplitRatio(0.5);
    persistUniversalSplitRatio(0.5);
  };

  const onUniversalSplitKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const key = event.key;
    if (key !== 'Home' && key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    event.preventDefault();
    if (key === 'Home') {
      resetUniversalSplitRatio();
      return;
    }
    const delta = key === 'ArrowRight' ? 0.02 : -0.02;
    const next = Math.min(0.8, Math.max(0.2, universalSplitRatio + delta));
    setUniversalSplitRatio(next);
    persistUniversalSplitRatio(next);
  };

  const readerSplitStyle = {
    '--reader-split-wide-ratio': String(readerSplitLayout.wideRatio),
    '--reader-split-narrow-size': `${readerSplitLayout.narrowRatio * 100}%`,
    '--reader-knowledge-wide-ratio': String(readerKnowledgeRatio),
    '--reader-galaxy-wide-ratio': String(readerGalaxyRatio),
    '--universal-split-ratio': String(universalSplitRatio),
  } as CSSProperties;

  useEffect(() => {
    markmapRef.current?.setViewAnchorPath(activeMapPath || undefined);
  }, [activeMapPath]);

  const selectedNodeSource = activeMapPath
    ? markdownNodeSourcesRef.current.get(activeMapPath)
    : undefined;
  const sourceMapIsCurrent =
    markdownNodeSourcesMarkdownRef.current === editorDraft.markdown;
  const canAddSelectedNode = Boolean(
    sourceMapIsCurrent &&
    selectedNodeSource &&
    selectedNodeSource.kind !== 'block',
  );
  const canDeleteSelectedNode = Boolean(
    sourceMapIsCurrent && selectedNodeSource,
  );
  const canEditSelectedNodeNote = Boolean(
    sourceMapIsCurrent && selectedNodeSource,
  );
  const selectedAiTarget =
    sourceMapIsCurrent &&
    activeMapPath &&
    selectedNodeSource &&
    selectedNodeSource.kind !== 'block'
      ? {
          nodeId: selectedNodeSource.id || null,
          nodePath: activeMapPath,
          label: selectedNodeSource.label,
        }
      : null;
  const isHtmlInteractiveCanvas =
    htmlCanvasEmbed?.documentRelativePath === editorDraft.relativePath;
  const activeBookMindmapTarget =
    epubReader && librarySnapshot?.rootPath
      ? resolveBookMindmapTarget(librarySnapshot, {
          relativePath: epubReader.relativePath,
          title: epubReader.title,
        })
      : null;
  const activeBookKnowledgeTarget =
    epubReader && librarySnapshot?.rootPath
      ? resolveBookKnowledgeTarget(librarySnapshot, {
          relativePath: epubReader.relativePath,
          title: epubReader.title,
        })
      : null;
  const clampTerminalHeight = (height: number) =>
    Math.round(Math.max(160, Math.min(window.innerHeight * 0.72, height)));
  const onTerminalResizePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    terminalResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: terminalHeight,
    };
  };
  const onTerminalResizePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = terminalResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setTerminalHeight(
      clampTerminalHeight(drag.startHeight + drag.startY - event.clientY),
    );
  };
  const onTerminalResizePointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (terminalResizeRef.current?.pointerId !== event.pointerId) return;
    terminalResizeRef.current = null;
    const height = clampTerminalHeight(terminalHeight);
    setTerminalHeight(height);
    try {
      localStorage.setItem(TERMINAL_HEIGHT_KEY, String(height));
    } catch {
      // Keep the resized height in memory for this session.
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const onTerminalResizeKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const change =
      event.key === 'ArrowUp' ? 24 : event.key === 'ArrowDown' ? -24 : 0;
    if (event.key === 'Home') {
      event.preventDefault();
      setTerminalHeight(280);
      try {
        localStorage.setItem(TERMINAL_HEIGHT_KEY, '280');
      } catch {
        // Keep the default height in memory for this session.
      }
    } else if (change !== 0) {
      event.preventDefault();
      const height = clampTerminalHeight(terminalHeight + change);
      setTerminalHeight(height);
      try {
        localStorage.setItem(TERMINAL_HEIGHT_KEY, String(height));
      } catch {
        // Keep the resized height in memory for this session.
      }
    }
  };
  const setTerminalDockAndStore = (dock: 'bottom' | 'right') => {
    setTerminalDock(dock);
    try {
      localStorage.setItem('seamind:terminal-dock:v1', dock);
    } catch {
      /* Keep the preference in memory. */
    }
  };
  const clampTerminalWidth = (width: number) => {
    const viewportMax = window.innerWidth * 0.62;
    const splitMax = readerSplitActive
      ? Math.min(viewportMax, window.innerWidth - 900)
      : isKnowledgeSurface
        ? Math.min(viewportMax, Math.max(360, window.innerWidth - 680))
        : viewportMax;
    return Math.round(Math.max(320, Math.min(splitMax, width)));
  };
  const onTerminalWidthPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    terminalWidthDragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      width: terminalSideWidth,
    };
  };
  const onTerminalWidthPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = terminalWidthDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setTerminalWidth(clampTerminalWidth(drag.width + drag.x - event.clientX));
  };
  const onTerminalWidthPointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (terminalWidthDragRef.current?.pointerId !== event.pointerId) return;
    terminalWidthDragRef.current = null;
    try {
      localStorage.setItem('seamind:terminal-width:v1', String(terminalWidth));
    } catch {
      /* Keep the width in memory. */
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const onTerminalWidthKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const delta =
      event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0;
    if (event.key !== 'Home' && !delta) return;
    event.preventDefault();
    const width = clampTerminalWidth(
      event.key === 'Home' ? 440 : terminalWidth + delta,
    );
    setTerminalWidth(width);
    try {
      localStorage.setItem('seamind:terminal-width:v1', String(width));
    } catch {
      /* Keep the width in memory. */
    }
  };
  const focusedMindmapPath = focusedMapPath
    ? findNavigationPath(mindmapNavigationTree, focusedMapPath)
    : [];

  const isDocumentMapPreview =
    previewDocumentPath !== null &&
    previewDocumentPath === editorDraft.relativePath;

  const agentWorkspaceContext: AgentWorkspaceContextSnapshot = (() => {
    const visibleNonAgentWorkspaces: ActiveWorkspace[] = [];
    if (activeWorkspace !== 'agent') {
      visibleNonAgentWorkspaces.push(activeWorkspace);
    }
    if (
      effectiveSecondaryWorkspace &&
      effectiveSecondaryWorkspace !== 'agent' &&
      effectiveSecondaryWorkspace !== activeWorkspace
    ) {
      visibleNonAgentWorkspaces.push(effectiveSecondaryWorkspace);
    }
    const targetWorkspace: ActiveWorkspace | null = universalSplitActive
      ? activeWorkspace !== 'agent'
        ? activeWorkspace
        : effectiveSecondaryWorkspace && effectiveSecondaryWorkspace !== 'agent'
          ? effectiveSecondaryWorkspace
          : null
      : activeWorkspace !== 'agent'
        ? activeWorkspace
        : null;
    const targetPosition: AgentWorkspaceContextSnapshot['targetPosition'] =
      !targetWorkspace
        ? 'none'
        : !universalSplitActive
          ? 'main'
          : targetWorkspace === activeWorkspace
            ? 'left'
            : 'right';

    const focusedKnowledgeDoc = knowledgeSplit.focusedDocument;
    const activeKnowledgeDocInfo = focusedKnowledgeDoc
      ? {
          title: focusedKnowledgeDoc.title,
          relativePath: focusedKnowledgeDoc.relativePath ?? null,
          category: focusedKnowledgeDoc.category || '我的笔记',
          charCount: focusedKnowledgeDoc.source.length,
          lineCount: focusedKnowledgeDoc.source
            ? focusedKnowledgeDoc.source.split(/\r?\n/).length
            : 0,
          openTabs: knowledgeSplit.splitState.tabs.map((tab) => ({
            title: tab.title,
            relativePath: tab.path,
            active: tab.path === focusedKnowledgeDoc.relativePath,
          })),
        }
      : null;

    const targetSubView: AgentWorkspaceSubView = (() => {
      if (targetWorkspace === 'knowledge') {
        return focusedKnowledgeDoc &&
          !knowledgeSplit.splitState.showHomeOverview
          ? 'doc'
          : 'overview';
      }
      if (targetWorkspace === 'mindmap') return 'mindmap';
      if (targetWorkspace === 'lab') {
        return activeLabTabSnapshot?.mode === 'er' ? 'er' : 'notebook';
      }
      if (targetWorkspace === 'reader') {
        if (pdfBookReader) return 'pdf';
        if (epubReader) return 'epub';
        return 'shelf';
      }
      if (targetWorkspace === 'terminal') return 'shell';
      return 'default';
    })();

    return {
      primaryWorkspace: activeWorkspace,
      secondaryWorkspace: effectiveSecondaryWorkspace,
      splitActive: universalSplitActive,
      visibleWorkspaces: visibleNonAgentWorkspaces,
      targetWorkspace,
      targetPosition,
      targetSubView,
      activeKnowledgeDoc:
        targetWorkspace === 'knowledge' && targetSubView === 'overview'
          ? null
          : activeKnowledgeDocInfo,
      activeMindmap: editorDraft.title
        ? {
            title: editorDraft.title,
            relativePath: editorDraft.relativePath ?? null,
          }
        : null,
      activeLab: activeLabTabSnapshot
        ? {
            mode: activeLabTabSnapshot.mode,
            title: activeLabTabSnapshot.title,
            erConnectionId: activeLabTabSnapshot.erConnectionId ?? null,
          }
        : null,
      activeBook: epubReader
        ? {
            title: epubReader.title,
            kind: 'epub',
            chapterLabel: currentEpubChapter?.chapterLabel ?? null,
          }
        : pdfBookReader
          ? {
              title: pdfBookReader.title,
              kind: 'pdf',
              chapterLabel: null,
            }
          : null,
    };
  })();

  const catPetSceneSignature = `${activeWorkspace}|${effectiveSecondaryWorkspace ?? ''}|${universalSplitActive ? 1 : 0}|${agentWorkspaceContext.targetSubView}|${knowledgeSidebarCollapsed ? 1 : 0}|${knowledgeSidebarWidth}|${libraryCollapsed ? 1 : 0}|${terminalOpen ? 1 : 0}`;

  const sharedTerminalBridge: TerminalWorkspaceBridge = {
    provider: providerSettings,
    capabilities: agentCapabilities,
    books: librarySnapshot?.books ?? [],
    documents: librarySnapshot?.documents ?? [],
    renderMarkdownPreview: renderDocumentPreview,
    activeDocument: effectiveActiveDoc
      ? {
          title: effectiveActiveDoc.title,
          relativePath: effectiveActiveDoc.relativePath ?? null,
          kind: effectiveActiveDoc.kind,
        }
      : null,
    activeMindmapTitle: editorDraft.title,
    workspaceContext: agentWorkspaceContext,
    onNavigateWorkspace: (ws) => setActiveWorkspace(ws),
    onOpenBook: (book) => void openLibraryEpub(book),
    onOpenYouTubeVideo: (videoId, startSeconds, title) =>
      openYouTubeVideoInPlayer(videoId, startSeconds ?? 0, title),
    onApplyKnowledgeDocumentProposal: async (proposal) => {
      try {
        const ks = knowledgeSplitRef.current;
        if (proposal.mode === 'create_copy') {
          const title =
            proposal.newTitle?.trim() || `${proposal.targetTitle}（副本）`;
          const created = await ks.createNote({
            category: proposal.targetCategory || '我的笔记',
            title,
            source: proposal.content,
            split: false,
          });
          if (!created) {
            return { ok: false, message: '创建知识库副本失败。' };
          }
          await loadLibrary(false);
          setSaveMessage(`已在知识库新建文档「${created.title}」`);
          return {
            ok: true,
            message: `已创建并打开新文档「${created.title}」（${created.relativePath}）`,
            savedPath: created.relativePath,
          };
        }

        const targetPath = proposal.targetRelativePath ?? ks.focusedPath;
        if (targetPath && ks.documentsByPath[targetPath]) {
          const existing = ks.documentsByPath[targetPath];
          const nextSource =
            proposal.mode === 'append'
              ? `${existing.source.trimEnd()}\n\n${proposal.content.trimStart()}`
              : proposal.content;
          ks.editDoc(targetPath, nextSource);
          const saved = await ks.saveDoc(targetPath, true);
          await loadLibrary(false);
          setSaveMessage(
            saved
              ? `已更新知识库文档「${proposal.targetTitle}」`
              : `已写入缓冲区「${proposal.targetTitle}」`,
          );
          return {
            ok: true,
            message:
              proposal.mode === 'append'
                ? `已将内容追加并保存到「${proposal.targetTitle}」`
                : `已替换并保存「${proposal.targetTitle}」正文`,
            savedPath: targetPath,
          };
        }

        const wb = workbench.controller.getState();
        if (wb && wb.kind === 'doc') {
          const nextSource =
            proposal.mode === 'append'
              ? `${wb.source.trimEnd()}\n\n${proposal.content.trimStart()}`
              : proposal.content;
          workbench.controller.edit(nextSource);
          await workbench.controller.save({ manual: true });
          await loadLibrary(false);
          return {
            ok: true,
            message: `已保存对「${wb.title}」的修改`,
            savedPath: wb.relativePath ?? undefined,
          };
        }
        return {
          ok: false,
          message: '未找到目标知识库文档，请先在左侧打开对应文档。',
        };
      } catch (error) {
        return {
          ok: false,
          message: errorMessage(error, '写入知识库文档失败'),
        };
      }
    },
    onSaveMarkdownNote: async ({ title, category, source }) => {
      try {
        await libraryApi.createTextDocument({
          kind: 'doc',
          category: category || '代码实验',
          title,
          source,
        });
        await loadLibrary(false);
        setSaveMessage(`已将「${title}」保存到知识库`);
        return true;
      } catch {
        return false;
      }
    },
    onAppendToMindmap: ({ title, markdown }) => {
      try {
        const currentMd = draftRef.current.markdown.trimEnd();
        const branchLines = markdown
          .trim()
          .split(/\r?\n/)
          .map((line) =>
            line.startsWith('## ') ? `## ${title || line.slice(3)}` : line,
          );
        const hasH2 = branchLines.some((line) => line.startsWith('## '));
        const appendedBlock = hasH2
          ? branchLines.join('\n')
          : `## ${title || '代码实验结论'}\n\n${branchLines.join('\n')}`;
        const nextMd = `${currentMd}\n\n${appendedBlock}\n`;
        applyMarkdownFromCanvas(nextMd, { focus: false });
        setSaveMessage(`已将「${title}」追加到当前思维导图`);
        return true;
      } catch {
        return false;
      }
    },
  };

  const labUniversalSplitRight =
    universalSplitActive && activeWorkspace === 'lab';
  const showAppSecondaryLogicDock =
    logicGraphDock.open && labUniversalSplitRight;
  const browserOccluded = Boolean(
    settingsOpen ||
    generationDialogOpen ||
    categoryDialogOpen ||
    nodeNoteDialog ||
    videoEmbedDialog ||
    codeBlockInsertDialog ||
    excelImportDialog ||
    htmlExportDialog ||
    codeWorkbenchModal ||
    codeZoomImageSrc ||
    pendingCliProposal ||
    terminalCommandConfirmation,
  );

  return (
    <main
      ref={appShellRef}
      className={`app-shell${isWorkspaceVisible('lab') || isWorkspaceVisible('agent') || isWorkspaceVisible('terminal') ? ' is-terminal-workspace' : ''}${universalSplitActive ? ' is-universal-split' : ''}${showAppSecondaryLogicDock ? ' is-lg-secondary-bottom' : ''}${readerSplitActive ? ' is-reader-split' : ''}${readerKnowledgeActive ? ' is-reader-knowledge' : ''}${readerKnowledgeActive && galaxyViewActive ? ' is-reader-knowledge-wide' : ''}${isSplitDragging ? ' is-split-dragging' : ''}${isTerminalDrawerOpen ? ' is-terminal-open' : ''}${terminalRightActive ? ' is-terminal-right' : ''}${isKnowledgeSurface ? ' is-knowledge-surface' : ''}`}
      data-theme={theme}
      data-map-style={mindmapStyle}
      data-sync-preview-media={
        mindmapMediaBounds.syncToPreview ? 'true' : undefined
      }
      style={
        {
          ...readerSplitStyle,
          '--lg-app-bottom-pct': `${logicGraphDock.splitBottomPct}%`,
          '--terminal-height': `${terminalHeight}px`,
          '--terminal-width': `${terminalWidth}px`,
          '--terminal-side-width': `${terminalSideWidth}px`,
          '--knowledge-sidebar-column': `${activeWorkspace === 'mindmap' ? (libraryCollapsed ? 42 : knowledgeSidebarWidth) : knowledgeSidebarCollapsed ? 42 : knowledgeSidebarWidth}px`,
          '--seamind-media-min-w': `${mindmapMediaBounds.minWidth}px`,
          '--seamind-media-max-w': `${mindmapMediaBounds.maxWidth}px`,
          '--seamind-media-max-h': `${mindmapMediaBounds.maxHeight}px`,
        } as CSSProperties
      }
    >
      <InstallerComponentSetup />
      {agentBridgeError ? (
        <p className="agent-bridge-error" role="alert">
          {agentBridgeError}
        </p>
      ) : null}
      <header className="topbar">
        <nav className="workspace-switcher" aria-label="工作区">
          <button
            type="button"
            className={
              activeWorkspace === 'reader'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'reader'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('reader')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'reader',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('reader', true);
            }}
          >
            电子书
            {universalSplitActive && activeWorkspace === 'reader' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'reader' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'exams'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'exams'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('exams')}
            onClick={(event) => {
              setExamBookFilter('');
              selectWorkspaceFromTopbar(
                'exams',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              );
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              setExamBookFilter('');
              selectWorkspaceFromTopbar('exams', true);
            }}
          >
            试卷
            {dueExamCount > 0 && (
              <span
                className="workspace-due-count"
                aria-label={`${dueExamCount} 份试卷待复习`}
              >
                {dueExamCount}
              </span>
            )}
            {universalSplitActive && activeWorkspace === 'exams' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'exams' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'player'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'player'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('player')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'player',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('player', true);
            }}
          >
            播放器
            {universalSplitActive && activeWorkspace === 'player' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'player' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'knowledge' || activeWorkspace === 'mindmap'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'knowledge' ||
                    effectiveSecondaryWorkspace === 'mindmap'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={
              isWorkspaceVisible('knowledge') || isWorkspaceVisible('mindmap')
            }
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                lastKnowledgePageRef.current,
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar(lastKnowledgePageRef.current, true);
            }}
          >
            知识库
            {universalSplitActive &&
              (activeWorkspace === 'knowledge' ||
                activeWorkspace === 'mindmap') && (
                <span className="workspace-split-tag is-left">左</span>
              )}
            {universalSplitActive &&
              (effectiveSecondaryWorkspace === 'knowledge' ||
                effectiveSecondaryWorkspace === 'mindmap') && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'lab'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'lab'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('lab')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'lab',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('lab', true);
            }}
          >
            编辑器
            {universalSplitActive && activeWorkspace === 'lab' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive && effectiveSecondaryWorkspace === 'lab' && (
              <span className="workspace-split-tag is-right">右</span>
            )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'agent'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'agent'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('agent')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'agent',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('agent', true);
            }}
          >
            Agent
            {universalSplitActive && activeWorkspace === 'agent' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'agent' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'terminal'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'terminal'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('terminal')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'terminal',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('terminal', true);
            }}
          >
            终端
            {universalSplitActive && activeWorkspace === 'terminal' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'terminal' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'tasks'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'tasks'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('tasks')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'tasks',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('tasks', true);
            }}
            title={
              pendingHabitCount > 0
                ? `今日还有 ${pendingHabitCount} 个习惯未打卡`
                : undefined
            }
          >
            任务
            {pendingHabitCount > 0 && (
              <span
                className="workspace-due-count"
                aria-label={`今日还有 ${pendingHabitCount} 个习惯未打卡`}
              >
                {formatBadgeCount(pendingHabitCount)}
              </span>
            )}
            {universalSplitActive && activeWorkspace === 'tasks' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'tasks' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'literature'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'literature'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('literature')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'literature',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('literature', true);
            }}
          >
            论文
            {universalSplitActive && activeWorkspace === 'literature' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'literature' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'feed'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'feed'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('feed')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'feed',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('feed', true);
            }}
          >
            订阅
            {universalSplitActive && activeWorkspace === 'feed' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive && effectiveSecondaryWorkspace === 'feed' && (
              <span className="workspace-split-tag is-right">右</span>
            )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'browser'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'browser'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('browser')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'browser',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('browser', true);
            }}
          >
            浏览器
            {universalSplitActive && activeWorkspace === 'browser' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'browser' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>
          <button
            type="button"
            className={
              activeWorkspace === 'whiteboard'
                ? 'is-active'
                : effectiveSecondaryWorkspace === 'whiteboard'
                  ? 'is-split-secondary'
                  : ''
            }
            aria-pressed={isWorkspaceVisible('whiteboard')}
            onClick={(event) =>
              selectWorkspaceFromTopbar(
                'whiteboard',
                event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey,
              )
            }
            onContextMenu={(event) => {
              event.preventDefault();
              selectWorkspaceFromTopbar('whiteboard', true);
            }}
          >
            白板
            {universalSplitActive && activeWorkspace === 'whiteboard' && (
              <span className="workspace-split-tag is-left">左</span>
            )}
            {universalSplitActive &&
              effectiveSecondaryWorkspace === 'whiteboard' && (
                <span className="workspace-split-tag is-right">右</span>
              )}
          </button>

          <div
            className="topbar-split-controls"
            role="group"
            aria-label="双栏分页与分屏控制"
          >
            <button
              type="button"
              className={`topbar-split-toggle-btn${universalSplitActive ? ' is-active' : ''}`}
              aria-pressed={universalSplitActive}
              onClick={toggleUniversalSplit}
              title="开启/关闭左右双栏分页（也可右键或按住 Ctrl/Shift 点击任意标签在右栏打开）"
            >
              分屏
            </button>
            {universalSplitActive && effectiveSecondaryWorkspace && (
              <div className="topbar-split-bar">
                <div
                  className={`topbar-split-slot is-left${focusedSplitSlot === 'primary' ? ' is-focused' : ''}`}
                >
                  <button
                    type="button"
                    className="topbar-split-slot-label"
                    onClick={() => setFocusedSplitSlot('primary')}
                    title="点击将顶栏标签切换目标设为左栏"
                  >
                    左
                  </button>
                  <select
                    className="topbar-split-select"
                    aria-label="左分屏页面"
                    value={activeWorkspace}
                    onChange={(event) => {
                      const nextWs = event.target.value as ActiveWorkspace;
                      setFocusedSplitSlot('primary');
                      if (nextWs === effectiveSecondaryWorkspace) {
                        swapUniversalSplitPanes();
                      } else {
                        setActiveWorkspace(nextWs);
                      }
                    }}
                  >
                    <option value="reader">电子书</option>
                    <option value="exams">试卷</option>
                    <option value="player">播放器</option>
                    <option value="knowledge">知识库·文档</option>
                    <option value="mindmap">知识库·导图</option>
                    <option value="lab">编辑器</option>
                    <option value="agent">Agent</option>
                    <option value="terminal">终端</option>
                    <option value="tasks">任务</option>
                    <option value="literature">论文</option>
                    <option value="feed">订阅</option>
                    <option value="browser">浏览器</option>
                    <option value="whiteboard">白板</option>
                  </select>
                </div>

                <button
                  type="button"
                  className="topbar-split-action-btn"
                  onClick={swapUniversalSplitPanes}
                  title="互换左右分屏页面"
                  aria-label="互换左右分屏页面"
                >
                  ⇄
                </button>

                <div
                  className={`topbar-split-slot is-right${focusedSplitSlot === 'secondary' ? ' is-focused' : ''}`}
                >
                  <button
                    type="button"
                    className="topbar-split-slot-label"
                    onClick={() => setFocusedSplitSlot('secondary')}
                    title="点击将顶栏标签切换目标设为右栏"
                  >
                    右
                  </button>
                  <select
                    className="topbar-split-select"
                    aria-label="右分屏页面"
                    value={effectiveSecondaryWorkspace}
                    onChange={(event) => {
                      const nextWs = event.target.value as ActiveWorkspace;
                      setFocusedSplitSlot('secondary');
                      if (nextWs === activeWorkspace) {
                        swapUniversalSplitPanes();
                      } else {
                        setSecondaryWorkspaceAndStore(nextWs);
                      }
                    }}
                  >
                    <option value="reader">电子书</option>
                    <option value="exams">试卷</option>
                    <option value="player">播放器</option>
                    <option value="knowledge">知识库·文档</option>
                    <option value="mindmap">知识库·导图</option>
                    <option value="lab">编辑器</option>
                    <option value="agent">Agent</option>
                    <option value="terminal">终端</option>
                    <option value="tasks">任务</option>
                    <option value="literature">论文</option>
                    <option value="feed">订阅</option>
                    <option value="browser">浏览器</option>
                    <option value="whiteboard">白板</option>
                  </select>
                </div>

                <button
                  type="button"
                  className="topbar-split-action-btn"
                  onClick={() => setUniversalSplitOpenAndStore(false)}
                  title="退出分屏"
                  aria-label="退出分屏"
                >
                  ×
                </button>
              </div>
            )}
          </div>
        </nav>
        <div className="topbar-media-slot">
          <TopbarMiniPlayer
            onJumpToSource={(kind) => {
              if (kind === 'video') {
                setPlayerOpened(true);
                setActiveWorkspace('player');
                return;
              }
              setFeedOpened(true);
              if (activePodcastArticle) {
                feedFocusRequestIdRef.current += 1;
                setFeedFocusArticleRequest({
                  id: feedFocusRequestIdRef.current,
                  article: activePodcastArticle,
                });
              }
              setActiveWorkspace('feed');
            }}
          />
        </div>
        <div className="topbar-actions">
          <PetTopbarMenu
            catPrefs={catPetPrefs}
            dogPrefs={dogPetPrefs}
            onUpdateCatPrefs={updateCatPetPrefs}
            onUpdateDogPrefs={updateDogPetPrefs}
            onTriggerChase={() => setPetChaseSignal((n) => n + 1)}
            hasDogAlert={hasDogAlert}
          />
          <button
            type="button"
            className="theme-toggle-button"
            data-active-theme={theme}
            title={THEME_OPTIONS[theme]?.title ?? '切换主题'}
            aria-label={THEME_OPTIONS[theme]?.title ?? '切换主题'}
            onClick={() =>
              setTheme((current) => THEME_OPTIONS[current]?.next ?? 'dark')
            }
          >
            <Icon name={THEME_OPTIONS[theme]?.icon ?? 'moon'} />
          </button>
          {isWorkspaceVisible('mindmap') && !plantUmlSession && (
            <button
              type="button"
              className="save-document-button"
              onClick={() => {
                if (activeDocument)
                  void workbench.controller.save({ manual: true });
                else void saveDraft(true);
              }}
              disabled={saveMessage === '正在保存…' || isDocumentMapPreview}
            >
              保存
            </button>
          )}
          <div className="terminal-topbar-group">
            <button
              type="button"
              className={`terminal-toggle-button${terminalOpen ? ' is-active' : ''}`}
              aria-expanded={terminalOpen}
              aria-controls="seamind-terminal-panel"
              title="打开或收起侧边/底部 CLI 终端抽屉"
              onClick={() => {
                if (
                  !terminalOpen &&
                  ((activeWorkspace === 'player' && viewportWidth >= 1400) ||
                    (isKnowledgeSurface && viewportWidth >= 1080))
                ) {
                  setTerminalDockAndStore('right');
                }
                setTerminalOpen((open) => !open);
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width="13"
                height="13"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                aria-hidden="true"
              >
                <rect x="1.5" y="2.5" width="13" height="11" />
                <line x1="10.2" y1="2.5" x2="10.2" y2="13.5" />
              </svg>
              <span>终端</span>
            </button>
            <button
              type="button"
              className="terminal-popout-topbar-button"
              aria-label="多开独立终端窗口"
              title="新开一个独立桌面终端窗口（可多开用于运行 CLI 模型与对照学习）"
              onClick={() => {
                void openStandaloneTerminalWindow({
                  cwd: librarySnapshot?.rootPath ?? '',
                  shell: 'powershell',
                  theme,
                });
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.35"
                aria-hidden="true"
              >
                <rect x="2" y="5" width="8.5" height="8.5" />
                <polyline points="8.5 2 14 2 14 7.5" />
                <line x1="7" y1="9" x2="13.8" y2="2.2" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="settings-button"
            onClick={openSettings}
          >
            模型设置
          </button>
        </div>
      </header>

      <section
        className={`workspace${sourceCollapsed ? ' is-source-collapsed' : ''}${libraryCollapsed ? ' is-library-collapsed' : ''}${aiCollapsed ? ' is-ai-collapsed' : ''}${markdownFullscreen ? ' is-markdown-fullscreen' : ''}${activeDocument?.kind === 'mermaid' ? ' is-document-open' : ''}${isWorkspaceVisible('mindmap') ? ' is-knowledge-map' : ''}${getWorkspaceSplitSlotClass('mindmap')}${!isWorkspaceVisible('mindmap') && !readerSplitActive ? ' is-workspace-hidden' : ''}`}
        aria-label="Markdown 思维导图编辑器"
        aria-hidden={!isWorkspaceVisible('mindmap') && !readerSplitActive}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('mindmap')}
      >
        <LibraryPanel
          snapshot={librarySnapshot}
          documents={mindmapDocuments}
          docCount={
            catalogDocuments.filter((item) => item.kind === 'doc').length
          }
          onSwitchToDocuments={() => void showKnowledgeDocuments()}
          currentMarkdown={editorDraft.markdown}
          selectedPath={
            activeDocument?.kind === 'mermaid' || openPlantUmlPath
              ? null
              : editorDraft.relativePath
          }
          selectedPlantUmlPath={openPlantUmlPath}
          selectedTextPath={
            activeDocument?.kind === 'mermaid'
              ? activeDocument.relativePath
              : null
          }
          collapsed={libraryCollapsed}
          sidebarWidth={knowledgeSidebarWidth}
          onSidebarWidthChange={(width) => {
            setKnowledgeSidebarWidth(width);
            try {
              localStorage.setItem(
                'seamind.knowledge.sidebarWidth',
                String(width),
              );
            } catch {
              /* Ignore storage errors */
            }
          }}
          shortcutActive={
            activeWorkspace === 'mindmap' &&
            !readerSplitActive &&
            !htmlPreview &&
            !plantUmlSession
          }
          categoryFilter={categoryFilter}
          query={libraryQuery}
          busy={libraryBusy}
          showBooks={false}
          showDocumentCreation={false}
          summarizeEpubOnImport={summarizeEpubOnImport}
          onSearch={setLibraryQuery}
          onChooseRoot={() => void chooseLibraryRoot()}
          onRefresh={() => void loadLibrary(false)}
          onCreateDocument={createNewDocument}
          onCreateWithAi={() => {
            setPrompt('');
            setGenerationError('');
            setGenerationDialogOpen(true);
          }}
          onImportEpub={() => void importEpub()}
          onToggleEpubSummary={setSummarizeEpubOnImport}
          onCreateCategory={() => {
            setCategoryDraft('');
            setLibraryError('');
            setCategoryDialogOpen(true);
          }}
          onRenameFolder={renameLibraryFolder}
          onSelectCategory={setCategoryFilter}
          onOpenDocument={(document) => void openMap(document)}
          onDeleteDocument={(document) => void deleteMap(document)}
          onOpenBook={(book) => void openLibraryEpub(book)}
          onOpenPlantUmlFile={(file) => void openLibraryPlantUml(file)}
          onDeletePlantUmlFile={(file) => void deleteLibraryPlantUmlFile(file)}
          onOpenTextDocument={(file) => void openLibraryTextDocument(file)}
          onDeleteTextDocument={(file) => void deleteLibraryTextDocument(file)}
          onCreateOfKind={(kind) => void createFileOfKind(kind)}
          onToggleCollapse={() =>
            setLibraryCollapsed((collapsed) => !collapsed)
          }
          onNavigateToLine={(lineIndex) => {
            const selectLine = () =>
              markdownEditorRef.current?.selectLine(lineIndex, true);
            if (markdownPaneModeRef.current === 'preview') {
              setMarkdownPaneMode('edit');
              window.requestAnimationFrame(selectLine);
            } else {
              selectLine();
            }
          }}
        />

        {isWorkspaceVisible('mindmap') &&
          activeDocument?.kind !== 'mermaid' && (
            <div className="knowledge-file-header" aria-label="当前导图文件">
              <span className="knowledge-file-kind">
                {isStandalonePlantUml
                  ? 'PUML'
                  : isDocumentMapPreview
                    ? 'DOC'
                    : 'MAP'}
              </span>
              <input
                className="knowledge-file-title"
                value={
                  isStandalonePlantUml
                    ? (plantUmlSession?.request.documentTitle ?? 'PlantUML')
                    : editorDraft.title
                }
                onChange={(event) => patchDraft({ title: event.target.value })}
                disabled={isStandalonePlantUml || isDocumentMapPreview}
                aria-label="当前导图标题"
                maxLength={120}
              />
              <span
                className="knowledge-file-path"
                title={
                  isStandalonePlantUml
                    ? (openPlantUmlPath ?? '')
                    : (editorDraft.relativePath ?? '')
                }
              >
                {isStandalonePlantUml
                  ? (openPlantUmlPath ?? '独立图表')
                  : (editorDraft.relativePath ?? '未保存草稿')}
              </span>
              <span className="knowledge-file-save-state" role="status">
                {saveMessage}
              </span>
            </div>
          )}

        {activeDocument?.kind === 'mermaid' &&
          activeWorkspace !== 'knowledge' &&
          activeWorkspace !== 'reader' && (
            <DocumentWorkbench
              document={activeDocument}
              dirty={workbench.dirty}
              statusText={saveMessage}
              theme={theme}
              documents={catalogDocuments}
              categories={librarySnapshot?.documentCategories ?? []}
              renderMarkdownPreview={renderDocumentPreview}
              onSourceChange={(source) => workbench.controller.edit(source)}
              onSave={() => void workbench.controller.save({ manual: true })}
              onRename={(title) => workbench.controller.rename(title)}
              onChangeCategory={(category) =>
                workbench.controller.setCategory(category)
              }
              onChangeTags={(tags) => workbench.controller.setTags(tags)}
              onOpenWikilink={(target) => void openWikilinkTarget(target)}
              onOpenYouTubeLink={openYouTubeVideoInPlayer}
              onRunInTerminal={handleRunCodeInTerminal}
              onOpenAsMindmap={() => void openActiveDocumentAsMindmap()}
              onConvertToMindmap={() => void convertActiveDocumentToMindmap()}
            />
          )}

        <section
          className={`editor-pane${sourceCollapsed ? ' is-collapsed' : ''}${isStandalonePlantUml ? ' is-plantuml-file' : ''}`}
        >
          <div className="pane-heading">
            <div>
              <span className="pane-kicker">01 / SOURCE</span>
              <h1>{isStandalonePlantUml ? 'PUML' : 'Markdown'}</h1>
              {isStandalonePlantUml && (
                <span className="plantuml-source-format">.puml</span>
              )}
            </div>
            {!sourceCollapsed && (
              <div className="source-header-actions">
                <div
                  className="markdown-mode-switch"
                  role="group"
                  aria-label="Markdown 查看模式"
                >
                  <button
                    type="button"
                    className={markdownPaneMode === 'edit' ? 'is-active' : ''}
                    aria-pressed={markdownPaneMode === 'edit'}
                    onClick={() => setMarkdownPaneMode('edit')}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={
                      markdownPaneMode === 'preview' ? 'is-active' : ''
                    }
                    aria-pressed={markdownPaneMode === 'preview'}
                    onClick={() => setMarkdownPaneMode('preview')}
                  >
                    预览
                  </button>
                </div>
                <button
                  type="button"
                  className="source-history-button"
                  title="查看并恢复历史版本"
                  aria-label="查看历史版本"
                  disabled={
                    !editorDraft.id ||
                    !editorDraft.relativePath ||
                    isDocumentMapPreview
                  }
                  onClick={() => void openDocumentHistory()}
                >
                  历史
                </button>
                <span className="format-badge">.md</span>
                <div className="source-insert-tools" aria-label="插入节点">
                  <button
                    type="button"
                    aria-label="插入 SVG 模板"
                    title="在 Markdown 末尾插入 SVG 模板"
                    disabled={isDocumentMapPreview}
                    onClick={insertSvgTemplate}
                  >
                    SVG
                  </button>
                  <button
                    type="button"
                    aria-label="导入 HTML 文件"
                    title="导入 HTML 文件并插入本地交互卡片"
                    disabled={htmlImportBusy || isDocumentMapPreview}
                    onClick={() => void importHtmlAsset()}
                  >
                    {htmlImportBusy ? '…' : 'HTML'}
                  </button>
                </div>
                <button
                  type="button"
                  className="markdown-fullscreen-button"
                  aria-label={
                    markdownFullscreen ? '退出 Markdown 全屏' : 'Markdown 全屏'
                  }
                  title={
                    markdownFullscreen ? '退出全屏（Esc）' : 'Markdown 全屏'
                  }
                  aria-pressed={markdownFullscreen}
                  onClick={() =>
                    setMarkdownFullscreen((fullscreen) => !fullscreen)
                  }
                >
                  {markdownFullscreen ? '退出' : '全屏'}
                </button>
              </div>
            )}
            <button
              type="button"
              className="pane-collapse-button"
              title={
                sourceCollapsed
                  ? '展开 Markdown 源文本栏'
                  : '收起 Markdown 源文本栏'
              }
              aria-label={
                sourceCollapsed
                  ? '展开 Markdown 源文本栏'
                  : '收起 Markdown 源文本栏'
              }
              aria-expanded={!sourceCollapsed}
              aria-controls="markdown-pane-content"
              onClick={() => setSourceCollapsed((collapsed) => !collapsed)}
            >
              <Icon name={sourceCollapsed ? 'expand' : 'collapse'} />
            </button>
          </div>
          <div className="document-metadata" hidden={isStandalonePlantUml}>
            {isDocumentMapPreview && (
              <div className="document-map-preview-notice" role="status">
                文档导图预览 · 只读
                <button
                  type="button"
                  onClick={() =>
                    void openMap({
                      relativePath: editorDraft.relativePath!,
                      kind: 'doc',
                    })
                  }
                >
                  返回文档
                </button>
              </div>
            )}
            <label className="metadata-title-field">
              标题
              <input
                value={editorDraft.title}
                disabled={isDocumentMapPreview}
                onChange={(event) => patchDraft({ title: event.target.value })}
                aria-label="思维导图标题"
                maxLength={120}
              />
            </label>
            <div className="metadata-grid">
              <label>
                分类文件夹
                <input
                  list="library-category-options"
                  value={editorDraft.category}
                  disabled={isDocumentMapPreview}
                  onChange={(event) =>
                    patchDraft({ category: event.target.value })
                  }
                  placeholder="例如：学习/AI"
                  aria-label="思维导图分类文件夹"
                />
                <datalist id="library-category-options">
                  {librarySnapshot?.mindmapCategories.map((category) => (
                    <option value={category} key={category} />
                  ))}
                </datalist>
              </label>
              <label>
                类型
                <input
                  value={editorDraft.mapType}
                  disabled={isDocumentMapPreview}
                  onChange={(event) =>
                    patchDraft({ mapType: event.target.value })
                  }
                  placeholder="例如：读书笔记"
                  aria-label="思维导图类型"
                  maxLength={40}
                />
              </label>
            </div>
            <label className="metadata-tags-field">
              标签
              <input
                value={editorDraft.tags}
                disabled={isDocumentMapPreview}
                onChange={(event) => patchDraft({ tags: event.target.value })}
                placeholder="用逗号分隔，例如：AI, 入门"
                aria-label="思维导图标签"
              />
            </label>
          </div>
          {isStandalonePlantUml && (
            <div className="plantuml-source-editor-pane">
              <label htmlFor="plantuml-source-editor">PUML 源码</label>
              <textarea
                id="plantuml-source-editor"
                value={plantUmlSession?.source ?? ''}
                onChange={(event) => {
                  const source = event.target.value;
                  setPlantUmlSession((current) =>
                    current ? { ...current, source } : current,
                  );
                }}
                spellCheck={false}
                aria-label="PUML 源码编辑器"
              />
            </div>
          )}
          <div
            id="markdown-pane-content"
            className="markdown-pane-content"
            hidden={isStandalonePlantUml}
          >
            <label
              className="editor-label"
              htmlFor="markdown-editor"
              hidden={markdownPaneMode !== 'edit'}
            >
              编辑源文本
            </label>
            <div
              className="markdown-editor-frame"
              hidden={markdownPaneMode !== 'edit'}
            >
              <MarkdownEditor
                key={markdownEditorSession}
                ref={markdownEditorRef}
                id="markdown-editor"
                value={editorDraft.markdown}
                readOnly={isDocumentMapPreview}
                onChange={handleMarkdownEditorChange}
                onSelectionChange={handleMarkdownSelectionChange}
                onPaste={(pasteEvent, editorView) => {
                  const plain =
                    pasteEvent.clipboardData?.getData('text/plain') ?? '';
                  const htmlSource =
                    pasteEvent.clipboardData?.getData('text/html');
                  const hasRawGfmTable =
                    /^\s*\|.+\|\s*\r?\n\s*\|[\s:|-]+\|/m.test(plain);
                  const htmlMd =
                    !hasRawGfmTable &&
                    htmlSource &&
                    /<table\b/i.test(htmlSource)
                      ? htmlToKnowledgeMarkdown(
                          new DOMParser().parseFromString(
                            htmlSource,
                            'text/html',
                          ),
                        )
                      : undefined;
                  const sel = editorView.state.selection.main;
                  const tablePaste = formatTablePasteForMarkdownEditor(
                    editorView.state.doc.toString(),
                    sel.from,
                    sel.to,
                    plain,
                    htmlMd,
                  );
                  if (tablePaste) {
                    pasteEvent.preventDefault();
                    editorView.dispatch(
                      createPasteTransaction(
                        editorView.state,
                        tablePaste.replaceFrom,
                        tablePaste.replaceTo,
                        tablePaste.text,
                      ),
                    );
                    return true;
                  }
                  const imageCandidate = extractClipboardImageCandidate(
                    pasteEvent.clipboardData,
                  );
                  if (!imageCandidate) return false;
                  pasteEvent.preventDefault();
                  if ('error' in imageCandidate) {
                    setLibraryError(imageCandidate.error);
                    return true;
                  }
                  setSaveMessage('正在导入本地截图…');
                  void (async () => {
                    try {
                      let targetRelativePath = draftRef.current.relativePath;
                      if (!targetRelativePath) {
                        const saved = await saveDraftRef.current();
                        targetRelativePath = draftRef.current.relativePath;
                        if (!saved || !targetRelativePath) {
                          throw new Error('请先选择文件库后再粘贴本地截图。');
                        }
                      }
                      const imported = await importDocumentMedia(
                        targetRelativePath,
                        imageCandidate,
                      );
                      if (!editorView.dom.isConnected) return;
                      const currentSel = editorView.state.selection.main;
                      const mdImage = imageMarkdown(
                        imageCandidate.label,
                        imported.mediaId,
                      );
                      const imageEdit = formatImagePasteForMarkdownEditor(
                        editorView.state.doc.toString(),
                        currentSel.from,
                        currentSel.to,
                        mdImage,
                      );
                      editorView.dispatch(
                        createPasteTransaction(
                          editorView.state,
                          imageEdit.replaceFrom,
                          imageEdit.replaceTo,
                          imageEdit.text,
                        ),
                      );
                      setSaveMessage('已导入本地截图');
                    } catch (error) {
                      setLibraryError(
                        errorMessage(error, '导入剪贴板本地截图失败，请重试。'),
                      );
                    }
                  })();
                  return true;
                }}
              />
            </div>
            {markdownPaneMode === 'preview' && (
              <MarkdownPreview
                html={markdownPreviewHtml}
                source={markdownPreviewSource}
                theme={theme}
                onCodeChange={(language, previous, next, sourceRange) =>
                  codeBlockEditHandlerRef.current(
                    language,
                    previous,
                    next,
                    sourceRange,
                  )
                }
                onOpenPlantUmlEditor={(source, language, onSave) =>
                  openPlantUmlWorkspace({ source, language, onSave })
                }
                onRunInTerminal={handleRunCodeInTerminal}
              />
            )}
          </div>
          <div className="editor-footer">
            {isStandalonePlantUml ? (
              <>
                <span>PUML 源码</span>
                <span>{plantUmlSession?.source.length ?? 0} 字符</span>
              </>
            ) : (
              <>
                <span>{saveMessage}</span>
                <span>{editorDraft.markdown.length} 字符</span>
              </>
            )}
          </div>
        </section>

        <section className="preview-pane">
          <div className="pane-heading preview-heading">
            <div className="preview-title">
              <span className="pane-kicker">02 / CANVAS</span>
              <h1>
                {plantUmlSession
                  ? (plantUmlSession.request.documentTitle ?? 'PlantUML')
                  : '思维导图'}
              </h1>
            </div>
            {!plantUmlSession && (
              <div
                className="canvas-tools"
                role="toolbar"
                aria-label="画布工具"
              >
                <div className="canvas-tool-actions">
                  {isHtmlInteractiveCanvas && (
                    <button
                      type="button"
                      className="html-canvas-mode-button"
                      onClick={() => setHtmlCanvasEmbed(null)}
                    >
                      退出 HTML 交互
                    </button>
                  )}
                  <span
                    className={`canvas-active-node-pill${selectedNodeSource ? ' is-selected' : ''}`}
                    title={
                      selectedNodeSource
                        ? `当前操作目标节点：${selectedNodeSource.label}`
                        : '点击导图中的任意节点以选中并操作'
                    }
                  >
                    {selectedNodeSource
                      ? `目标：${selectedNodeSource.label || '未命名节点'}`
                      : '未选节点'}
                  </span>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="添加子节点"
                    aria-label="添加子节点"
                    disabled={!canAddSelectedNode}
                    onClick={() => applySelectedNodeOperation('child')}
                  >
                    子级＋
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="添加同级节点"
                    aria-label="添加同级节点"
                    disabled={!canAddSelectedNode}
                    onClick={() => applySelectedNodeOperation('sibling')}
                  >
                    同级＋
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="删除所选节点及其子节点，可用撤销恢复"
                    aria-label="删除所选节点"
                    disabled={!canDeleteSelectedNode}
                    onClick={() => applySelectedNodeOperation('delete')}
                  >
                    删除
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="编辑所选节点的 Markdown 备注"
                    aria-label="编辑节点备注"
                    disabled={!canEditSelectedNodeNote}
                    onClick={() => openSelectedNodeNote()}
                  >
                    备注
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="打开系统文件管理器选择本地图片插入到所选节点（支持多选）"
                    aria-label="插入本地图片"
                    disabled={!canAddSelectedNode || imageImportLoading}
                    onClick={() => void openImageInsertFlow()}
                  >
                    {imageImportLoading ? '导入中…' : '图片'}
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="粘贴 YouTube 链接或 iframe，并添加为所选节点的子节点"
                    aria-label="为所选节点嵌入 YouTube 视频"
                    disabled={!canAddSelectedNode}
                    onClick={openVideoEmbedDialog}
                  >
                    视频
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="为所选节点插入可滚动、可全屏、可运行的代码块"
                    aria-label="为所选节点插入代码块"
                    disabled={!canAddSelectedNode}
                    onClick={() => openCodeBlockInsertDialog()}
                  >
                    代码块
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="导入本地 Excel 或 CSV 表格 (.xlsx/.xlsm/.csv/.tsv) 到所选节点"
                    aria-label="导入 Excel 表格"
                    disabled={!canAddSelectedNode || excelImportLoading}
                    onClick={() => void openExcelImportFlow()}
                  >
                    {excelImportLoading ? '读取中…' : 'Excel'}
                  </button>
                  <span className="tool-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="撤销"
                    aria-label="撤销"
                    onClick={() => markdownEditorRef.current?.undo()}
                  >
                    撤销
                  </button>
                  <button
                    type="button"
                    className="canvas-node-action"
                    title="重做"
                    aria-label="重做"
                    onClick={() => markdownEditorRef.current?.redo()}
                  >
                    重做
                  </button>
                </div>
                <div className="canvas-tool-view">
                  <details className="canvas-help">
                    <summary
                      title="查看画布操作说明"
                      aria-label={
                        isHtmlInteractiveCanvas
                          ? '查看 HTML 交互模式说明'
                          : '查看画布操作说明'
                      }
                    >
                      <span
                        className={`hint-dot${isHtmlInteractiveCanvas ? ' is-active' : ''}`}
                        aria-hidden="true"
                      />
                      {isHtmlInteractiveCanvas ? 'HTML 交互' : '帮助'}
                    </summary>
                    <div
                      className="canvas-help-popover"
                      role="group"
                      aria-label="画布操作说明"
                    >
                      <p>
                        <strong>画布</strong>拖动平移 · 滚轮缩放 · 实时预览
                      </p>
                      <p>
                        <strong>节点</strong>
                        双击编辑 · Enter 换行 · Ctrl+Enter 添加同级 · Tab
                        添加子级
                      </p>
                      <p>
                        <strong>自动换行</strong>约 20
                        个汉字；短文本按内容宽度显示
                      </p>
                      <p>
                        <strong>内容</strong>支持
                        Markdown、数学公式、Mermaid、ECharts 和 Python 代码围栏
                      </p>
                      {isHtmlInteractiveCanvas && (
                        <p className="canvas-help-active">
                          <strong>HTML 交互</strong>
                          组件区域接收鼠标操作；点击节点顶部或工具栏中的退出按钮可恢复画布操作。
                        </p>
                      )}
                    </div>
                  </details>
                  <div
                    className="canvas-spacing-control"
                    role="group"
                    aria-label="节点水平和垂直间距"
                    title="分别调整水平和垂直间距；默认值为 56 和 14"
                  >
                    <label className="canvas-spacing-axis" title="水平节点间距">
                      <span>横</span>
                      <input
                        type="range"
                        min={28}
                        max={112}
                        step={4}
                        value={activeNodeSpacing.horizontal}
                        aria-label="水平节点距离"
                        aria-valuetext={`${activeNodeSpacing.horizontal}`}
                        onChange={(event) =>
                          setNodeSpacing({
                            ...activeNodeSpacing,
                            horizontal: Number(event.target.value),
                          })
                        }
                      />
                      <output>{activeNodeSpacing.horizontal}</output>
                    </label>
                    <label className="canvas-spacing-axis" title="垂直节点间距">
                      <span>竖</span>
                      <input
                        type="range"
                        min={7}
                        max={28}
                        step={1}
                        value={activeNodeSpacing.vertical}
                        aria-label="垂直节点距离"
                        aria-valuetext={`${activeNodeSpacing.vertical}`}
                        onChange={(event) =>
                          setNodeSpacing({
                            ...activeNodeSpacing,
                            vertical: Number(event.target.value),
                          })
                        }
                      />
                      <output>{activeNodeSpacing.vertical}</output>
                    </label>
                  </div>
                  <span className="tool-divider" aria-hidden="true" />
                  <button
                    type="button"
                    title="缩小"
                    aria-label="缩小"
                    onClick={() => handleZoom(0.82)}
                  >
                    <Icon name="minus" />
                  </button>
                  <button
                    type="button"
                    title="放大"
                    aria-label="放大"
                    onClick={() => handleZoom(1.22)}
                  >
                    <Icon name="plus" />
                  </button>
                  <span className="tool-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="fit-button"
                    title="适应画布"
                    aria-label="适应画布"
                    onClick={() => {
                      pendingInitialFitRef.current = false;
                      void markmapRef.current?.fit();
                    }}
                  >
                    <Icon name="fit" />
                    <span>适应画布</span>
                  </button>
                  {readerSplitActive &&
                    activeBookMindmapTarget &&
                    normalizeLibraryPath(editorDraft.relativePath ?? '') ===
                      normalizeLibraryPath(
                        activeBookMindmapTarget.relativePath,
                      ) && (
                      <button
                        type="button"
                        className="fit-button"
                        title="重新读取 EPUB 目录并更新这份书籍导图"
                        aria-label="重读 EPUB 目录"
                        disabled={bookMindmapBusy}
                        onClick={() => void refreshBookMindmap()}
                      >
                        <span>{bookMindmapBusy ? '解析中…' : '重读目录'}</span>
                      </button>
                    )}
                  <div className="map-style-picker" ref={mindmapStylePickerRef}>
                    <button
                      type="button"
                      className="map-style-trigger"
                      aria-haspopup="menu"
                      aria-expanded={mindmapStyleMenuOpen}
                      aria-label={`思维导图样式：${mindmapStyles.find((style) => style.id === mindmapStyle)?.label}，点击切换`}
                      onClick={() => setMindmapStyleMenuOpen((open) => !open)}
                    >
                      <span
                        className={`map-style-trigger-swatch is-${mindmapStyle}`}
                        aria-hidden="true"
                      >
                        <i />
                        <i />
                        <i />
                      </span>
                      <span>样式</span>
                      <span className="map-style-current">
                        {
                          mindmapStyles.find(
                            (style) => style.id === mindmapStyle,
                          )?.label
                        }
                      </span>
                      <span className="map-style-caret" aria-hidden="true">
                        ⌄
                      </span>
                    </button>
                    {mindmapStyleMenuOpen && (
                      <div
                        className="map-style-menu"
                        role="menu"
                        aria-label="选择思维导图样式"
                      >
                        {mindmapStyles.map((style) => (
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={mindmapStyle === style.id}
                            className={`map-style-option${mindmapStyle === style.id ? ' is-selected' : ''}`}
                            key={style.id}
                            onClick={() => {
                              setMindmapStyle(style.id);
                              setMindmapStyleMenuOpen(false);
                            }}
                          >
                            <span
                              className={`map-style-preview is-${style.id}`}
                              aria-hidden="true"
                            >
                              <i />
                              <i />
                              <i />
                            </span>
                            <span className="map-style-option-copy">
                              <span className="map-style-title-row">
                                <strong>{style.label}</strong>
                                <span className="map-style-badge">
                                  {style.badge}
                                </span>
                              </span>
                              <span className="map-style-summary">
                                {style.summary}
                              </span>
                              <span className="map-style-best-for">
                                <em>适用：</em>
                                {style.bestFor}
                              </span>
                            </span>
                            <span
                              className="map-style-check"
                              aria-hidden="true"
                            >
                              {mindmapStyle === style.id ? '✓' : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div
                    className="canvas-media-picker"
                    ref={mediaBoundsPickerRef}
                  >
                    <button
                      type="button"
                      className={`canvas-media-trigger${mediaBoundsMenuOpen ? ' is-open' : ''}`}
                      aria-haspopup="dialog"
                      aria-expanded={mediaBoundsMenuOpen}
                      aria-label={`导入图片大小范围：宽 ${mindmapMediaBounds.minWidth} 至 ${mindmapMediaBounds.maxWidth} 像素`}
                      title="自由设定导图与文档中导入图片的宽高范围"
                      onClick={() => setMediaBoundsMenuOpen((open) => !open)}
                    >
                      <span>图片大小</span>
                      <span className="canvas-media-pill">
                        {mindmapMediaBounds.minWidth}–
                        {mindmapMediaBounds.maxWidth}
                      </span>
                    </button>
                    {mediaBoundsMenuOpen && (
                      <div
                        className="canvas-media-popover"
                        role="dialog"
                        aria-label="自定义导入图片大小范围"
                      >
                        <div className="canvas-media-popover-head">
                          <strong>图片尺寸范围</strong>
                          <button
                            type="button"
                            className="canvas-media-reset-btn"
                            onClick={() =>
                              setMindmapMediaBounds(defaultMindmapMediaBounds)
                            }
                          >
                            恢复默认
                          </button>
                        </div>
                        <div
                          className="canvas-media-presets"
                          role="group"
                          aria-label="快捷尺寸档位"
                        >
                          {mindmapMediaPresets.map((preset) => {
                            const active =
                              mindmapMediaBounds.minWidth === preset.minWidth &&
                              mindmapMediaBounds.maxWidth === preset.maxWidth &&
                              mindmapMediaBounds.maxHeight === preset.maxHeight;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className={`canvas-media-preset-btn${active ? ' is-active' : ''}`}
                                onClick={() =>
                                  setMindmapMediaBounds((curr) => ({
                                    ...curr,
                                    minWidth: preset.minWidth,
                                    maxWidth: preset.maxWidth,
                                    maxHeight: preset.maxHeight,
                                  }))
                                }
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                        <label className="canvas-media-row">
                          <span>最小宽度</span>
                          <input
                            type="range"
                            min={80}
                            max={480}
                            step={10}
                            value={mindmapMediaBounds.minWidth}
                            onChange={(event) => {
                              const nextMin = Number(event.target.value);
                              setMindmapMediaBounds((curr) =>
                                normalizeMindmapMediaBounds({
                                  ...curr,
                                  minWidth: nextMin,
                                  maxWidth: Math.max(curr.maxWidth, nextMin),
                                }),
                              );
                            }}
                          />
                          <input
                            type="number"
                            min={80}
                            max={480}
                            step={10}
                            aria-label="最小宽度像素"
                            value={mindmapMediaBounds.minWidth}
                            onChange={(event) => {
                              const nextMin = Number(event.target.value);
                              if (!Number.isFinite(nextMin)) return;
                              setMindmapMediaBounds((curr) =>
                                normalizeMindmapMediaBounds({
                                  ...curr,
                                  minWidth: nextMin,
                                  maxWidth: Math.max(curr.maxWidth, nextMin),
                                }),
                              );
                            }}
                          />
                          <em>px</em>
                        </label>
                        <label className="canvas-media-row">
                          <span>最大宽度</span>
                          <input
                            type="range"
                            min={160}
                            max={1200}
                            step={10}
                            value={mindmapMediaBounds.maxWidth}
                            onChange={(event) => {
                              const nextMax = Number(event.target.value);
                              setMindmapMediaBounds((curr) =>
                                normalizeMindmapMediaBounds({
                                  ...curr,
                                  minWidth: Math.min(curr.minWidth, nextMax),
                                  maxWidth: nextMax,
                                }),
                              );
                            }}
                          />
                          <input
                            type="number"
                            min={160}
                            max={1200}
                            step={10}
                            aria-label="最大宽度像素"
                            value={mindmapMediaBounds.maxWidth}
                            onChange={(event) => {
                              const nextMax = Number(event.target.value);
                              if (!Number.isFinite(nextMax)) return;
                              setMindmapMediaBounds((curr) =>
                                normalizeMindmapMediaBounds({
                                  ...curr,
                                  minWidth: Math.min(curr.minWidth, nextMax),
                                  maxWidth: nextMax,
                                }),
                              );
                            }}
                          />
                          <em>px</em>
                        </label>
                        <label className="canvas-media-row">
                          <span>最大高度</span>
                          <input
                            type="range"
                            min={120}
                            max={900}
                            step={10}
                            value={mindmapMediaBounds.maxHeight}
                            onChange={(event) => {
                              const nextHeight = Number(event.target.value);
                              setMindmapMediaBounds((curr) =>
                                normalizeMindmapMediaBounds({
                                  ...curr,
                                  maxHeight: nextHeight,
                                }),
                              );
                            }}
                          />
                          <input
                            type="number"
                            min={120}
                            max={900}
                            step={10}
                            aria-label="最大高度像素"
                            value={mindmapMediaBounds.maxHeight}
                            onChange={(event) => {
                              const nextHeight = Number(event.target.value);
                              if (!Number.isFinite(nextHeight)) return;
                              setMindmapMediaBounds((curr) =>
                                normalizeMindmapMediaBounds({
                                  ...curr,
                                  maxHeight: nextHeight,
                                }),
                              );
                            }}
                          />
                          <em>px</em>
                        </label>
                        <label className="canvas-media-sync-row">
                          <input
                            type="checkbox"
                            checked={mindmapMediaBounds.syncToPreview}
                            onChange={(event) =>
                              setMindmapMediaBounds((curr) => ({
                                ...curr,
                                syncToPreview: event.target.checked,
                              }))
                            }
                          />
                          <span>同步约束 Markdown 预览区图片</span>
                        </label>
                        <p className="canvas-media-hint">
                          鼠标悬停导图内单张图片并拖动右下角，可单独微调尺寸；点击右上角「重置」恢复遵循范围。
                        </p>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="canvas-export-trigger"
                    title="导出可离线分享的交互式 HTML 网页（保留折叠状态、备注、图片与 Excel 数据）"
                    aria-label="导出离线 HTML"
                    onClick={openHtmlExportDialog}
                  >
                    <span>导出 HTML</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          {focusedMapPath && !plantUmlSession && (
            <div className="mindmap-focus-banner" aria-label="当前分支路径">
              <div className="mindmap-focus-breadcrumb">
                {focusedMindmapPath.map((node, index) => (
                  <span key={node.path}>
                    {index > 0 && <i aria-hidden="true">/</i>}
                    {node.label || '（无标题）'}
                  </span>
                ))}
              </div>
              <button type="button" onClick={restoreFullMindmap}>
                返回完整图
              </button>
            </div>
          )}
          <div className="canvas-wrap">
            <svg
              ref={svgRef}
              className="mindmap-canvas"
              aria-label="Markdown 思维导图预览"
              style={{ display: plantUmlSession ? 'none' : 'block' }}
            />
            {!plantUmlSession && (
              <MindmapMiniTree
                root={mindmapNavigationTree}
                selectedPath={activeMapPath}
                onSelect={selectMindmapNode}
              />
            )}
            {!plantUmlSession && canvasNodeContextMenu && (
              <div
                className="canvas-node-context-menu"
                role="menu"
                aria-label="节点操作"
                style={{
                  left: canvasNodeContextMenu.left,
                  top: canvasNodeContextMenu.top,
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => focusMapBranch(canvasNodeContextMenu.path)}
                >
                  以此节点聚焦
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    openSelectedNodeNote(canvasNodeContextMenu.path)
                  }
                >
                  编辑备注
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    void openImageInsertFlow(canvasNodeContextMenu.path)
                  }
                >
                  插入本地图片
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    openCodeBlockInsertDialog(canvasNodeContextMenu.path)
                  }
                >
                  插入子代码块
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    void openExcelImportFlow(canvasNodeContextMenu.path)
                  }
                >
                  导入 Excel
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    handleConvertNodeToCodeBlock(canvasNodeContextMenu.path)
                  }
                >
                  转为代码块
                </button>
              </div>
            )}
            {plantUmlSession ? (
              <PlantUmlWorkspace
                request={plantUmlSession.request}
                source={plantUmlSession.source}
                theme={theme}
                onSourceChange={(source) => {
                  const current = plantUmlSessionRef.current;
                  if (!current) return;
                  const nextSession = { ...current, source };
                  plantUmlSessionRef.current = nextSession;
                  setPlantUmlSession(nextSession);
                }}
                onSourceSaved={(savedSource) => {
                  const current = plantUmlSessionRef.current;
                  if (!current) return;
                  const nextSession = {
                    ...current,
                    source: savedSource,
                    savedSource,
                    request: { ...current.request, source: savedSource },
                  };
                  plantUmlSessionRef.current = nextSession;
                  setPlantUmlSession(nextSession);
                }}
                onClose={() => {
                  plantUmlSessionRef.current = null;
                  setPlantUmlSession(null);
                }}
              />
            ) : (
              <div className="canvas-corner">
                MARKMAP <span>0.18</span>
              </div>
            )}
          </div>
        </section>

        <aside
          id="ai-sidebar"
          className={`ai-sidebar${aiCollapsed ? ' is-collapsed' : ''}`}
          aria-label="LLM 面板"
        >
          <div className="pane-heading">
            <div>
              <span className="pane-kicker">03 / CO-PILOT</span>
              <h1>LLM</h1>
            </div>
            {!aiCollapsed && (
              <div className="ai-model-picker" ref={modelPickerRef}>
                <button
                  type="button"
                  className="ai-model-badge ai-model-picker-trigger"
                  aria-haspopup="dialog"
                  aria-expanded={modelPickerOpen}
                  aria-label={'选择 API 模型，当前为 ' + providerSettings.model}
                  title="选择当前 API 提供的模型"
                  onClick={toggleModelPicker}
                >
                  <span className="model-dot" />
                  <span>API · {providerLabel(providerSettings.baseUrl)}</span>
                  <strong>{providerSettings.model || '未配置'}</strong>
                  <span className="ai-model-chevron" aria-hidden="true">
                    ⌄
                  </span>
                </button>
                {modelPickerOpen && (
                  <div
                    className="ai-model-menu"
                    role="dialog"
                    aria-label="选择 API 模型"
                  >
                    <div className="ai-model-menu-heading">
                      <strong>选择 API 模型</strong>
                      <button
                        type="button"
                        className="ai-model-refresh"
                        disabled={providerModelsLoading}
                        onClick={() => void loadProviderModels()}
                      >
                        {providerModelsLoading ? '读取中…' : '刷新列表'}
                      </button>
                    </div>
                    <small className="ai-model-menu-endpoint">
                      {providerSettings.baseUrl}
                    </small>
                    <input
                      className="ai-model-search"
                      type="search"
                      value={providerModelQuery}
                      onChange={(event) =>
                        setProviderModelQuery(event.target.value)
                      }
                      placeholder="筛选模型"
                      aria-label="筛选模型"
                    />
                    {providerModelsLoading && (
                      <div className="ai-model-menu-status">
                        正在读取 API 模型…
                      </div>
                    )}
                    {!providerModelsLoading && providerModelsError && (
                      <div className="ai-model-menu-error" role="status">
                        {providerModelsError}
                      </div>
                    )}
                    {!providerModelsLoading &&
                      providerModels.length === 0 &&
                      !providerModelsError && (
                        <div className="ai-model-menu-status">
                          API 尚未返回模型列表，可在下方手动输入。
                        </div>
                      )}
                    <div
                      className="ai-model-options"
                      role="listbox"
                      aria-label="API 可用模型"
                    >
                      {providerModels
                        .filter((model) =>
                          model
                            .toLowerCase()
                            .includes(providerModelQuery.trim().toLowerCase()),
                        )
                        .map((model) => (
                          <button
                            key={model}
                            type="button"
                            role="option"
                            aria-selected={providerSettings.model === model}
                            className={
                              providerSettings.model === model
                                ? 'is-selected'
                                : ''
                            }
                            onClick={() => chooseProviderModel(model)}
                          >
                            {model}
                          </button>
                        ))}
                    </div>
                    {!providerModelsLoading &&
                      providerModels.length > 0 &&
                      !providerModels.some((model) =>
                        model
                          .toLowerCase()
                          .includes(providerModelQuery.trim().toLowerCase()),
                      ) && (
                        <div className="ai-model-menu-status">
                          没有匹配的模型。
                        </div>
                      )}
                    <form
                      className="ai-model-manual"
                      onSubmit={(event) => {
                        event.preventDefault();
                        chooseProviderModel(manualProviderModel);
                      }}
                    >
                      <label htmlFor="manual-api-model">手动输入模型 ID</label>
                      <div>
                        <input
                          id="manual-api-model"
                          value={manualProviderModel}
                          onChange={(event) =>
                            setManualProviderModel(event.target.value)
                          }
                          maxLength={200}
                          placeholder="例如 deepseek-chat"
                        />
                        <button
                          type="submit"
                          disabled={!manualProviderModel.trim()}
                        >
                          使用
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              className="pane-collapse-button"
              title={aiCollapsed ? '展开 LLM 栏' : '收起 LLM 栏'}
              aria-label={aiCollapsed ? '展开 LLM 栏' : '收起 LLM 栏'}
              aria-expanded={!aiCollapsed}
              aria-controls="ai-sidebar"
              onClick={() => setAiCollapsed((collapsed) => !collapsed)}
            >
              <Icon name={aiCollapsed ? 'expand' : 'collapse'} />
            </button>
          </div>
          <div className="ai-content">
            <div
              className="ai-mode-switch"
              role="tablist"
              aria-label="LLM 分析模式"
            >
              <button
                type="button"
                role="tab"
                aria-selected={aiMode === 'drilldown'}
                className={aiMode === 'drilldown' ? 'is-active' : ''}
                onClick={() => setAiMode('drilldown')}
              >
                节点下探
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={aiMode === 'visualization'}
                className={aiMode === 'visualization' ? 'is-active' : ''}
                onClick={() => setAiMode('visualization')}
              >
                可视化分析
              </button>
            </div>
            <div
              className="ai-mode-content ai-agent-mode"
              hidden={aiMode !== 'drilldown'}
            >
              <AgentPanel
                mode="drilldown"
                provider={providerSettings}
                providerLabel={providerLabel(providerSettings.baseUrl)}
                capabilities={agentCapabilities}
                target={selectedAiTarget}
                mapBrief={mindmapTurnBrief}
                mapMarkdown={editorDraft.markdown}
                currentRevision={editorDraft.revision}
                externalPromptRequest={
                  externalAgentPrompt?.mode === 'drilldown'
                    ? externalAgentPrompt
                    : null
                }
                onExternalPromptConsumed={(id) =>
                  setExternalAgentPrompt((curr) =>
                    curr?.id === id ? null : curr,
                  )
                }
                onApplyProposal={applyAgentProposal}
                onUndoProposal={undoAgentProposal}
              />
            </div>
            <div
              className="ai-mode-content ai-agent-mode"
              hidden={aiMode !== 'visualization'}
            >
              <AgentPanel
                mode="visualization"
                provider={providerSettings}
                providerLabel={providerLabel(providerSettings.baseUrl)}
                capabilities={agentCapabilities}
                target={selectedAiTarget}
                mapBrief={mindmapTurnBrief}
                mapMarkdown={editorDraft.markdown}
                currentRevision={editorDraft.revision}
                externalPromptRequest={
                  externalAgentPrompt?.mode === 'visualization'
                    ? externalAgentPrompt
                    : null
                }
                onExternalPromptConsumed={(id) =>
                  setExternalAgentPrompt((curr) =>
                    curr?.id === id ? null : curr,
                  )
                }
                onApplyProposal={applyAgentProposal}
                onUndoProposal={undoAgentProposal}
              />
            </div>
          </div>
        </aside>
      </section>

      <section
        className={`ebook-workspace-stage${getWorkspaceSplitSlotClass('reader')}${!isWorkspaceVisible('reader') ? ' is-workspace-hidden' : ''}`}
        aria-label="电子书工作区"
        aria-hidden={!isWorkspaceVisible('reader')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('reader')}
      >
        {readerOpened && (
          <Suspense
            fallback={<div className="ebook-loading">正在载入电子书…</div>}
          >
            {epubReader ? (
              <EpubReader
                key={epubReader.progressKey}
                selection={epubReader}
                theme={theme}
                provider={providerSettings}
                embedded
                knowledgeOpen={readerKnowledgeActive}
                knowledgeExists={Boolean(activeBookKnowledgeTarget?.document)}
                knowledgeBusy={bookKnowledgeBusy}
                mindmapOpen={readerSplitActive}
                mindmapExists={Boolean(activeBookMindmapTarget?.document)}
                mindmapBusy={bookMindmapBusy}
                chapterNavigationRequest={epubChapterNavigation}
                onOpenTask={openLinkedTask}
                onCreateTask={(chapter) => {
                  const book = librarySnapshot?.books.find(
                    (item) => item.relativePath === epubReader.relativePath,
                  );
                  if (book) createBookTask(book, chapter);
                  else setLibraryError('找不到当前电子书，请刷新文件库。');
                }}
                onToggleKnowledge={() => void toggleBookKnowledge()}
                onToggleMindmap={() => void toggleBookMindmap()}
                onWakeAi={() => {
                  setTerminalDockAndStore('right');
                  setTerminalOpen(true);
                }}
                onAgentBridgeChange={(bridge) => {
                  readerAgentBridgeRef.current = bridge;
                }}
                onChapterChange={(info) => {
                  setCurrentEpubChapter(info);
                }}
                onAnnotationsChange={(annotations) => {
                  setEpubAnnotations(annotations);
                }}
                onWriteFootnoteToNote={(payload) => {
                  void handleWriteEpubFootnoteToNote(payload);
                }}
                onSendSelectionToCodeLab={handleOpenCodeInCodeLab}
                onClose={() => {
                  setReaderKnowledgeOpen(false);
                  setReaderSplitOpen(false);
                  setEpubChapterNavigation(null);
                  setEpubReader(null);
                }}
              />
            ) : pdfBookReader && librarySnapshot?.rootPath ? (
              <BookPdfReader
                key={`${librarySnapshot.rootPath}:${pdfBookReader.relativePath}`}
                book={pdfBookReader}
                rootPath={librarySnapshot.rootPath}
                onSendSelectionToCodeLab={handleOpenCodeInCodeLab}
                onClose={() => setPdfBookReader(null)}
              />
            ) : (
              <EbookWorkspace
                active={isWorkspaceVisible('reader')}
                snapshot={librarySnapshot}
                busy={libraryBusy}
                onImport={() => void importBook()}
                bookImportResetPending={bookImportResetPending}
                onBookImportShown={() => setBookImportResetPending(false)}
                onRefresh={() => void loadLibrary(false)}
                onChooseRoot={() => void chooseLibraryRoot()}
                onOpenBook={(book) => void openLibraryEpub(book)}
                onOpenPdfBook={openLibraryPdfBook}
                onCreateTask={(book) => createBookTask(book)}
                onDeleteBook={deleteLibraryEpubBook}
                onDeletePdfBook={deleteLibraryPdfBook}
                onOpenExams={(bookKey) => {
                  setExamBookFilter(bookKey);
                  setActiveWorkspace('exams');
                }}
              />
            )}
          </Suspense>
        )}
      </section>

      <section
        className={`exam-workspace-stage${getWorkspaceSplitSlotClass('exams')}${!isWorkspaceVisible('exams') ? ' is-workspace-hidden' : ''}`}
        aria-label="试卷工作区"
        aria-hidden={!isWorkspaceVisible('exams')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('exams')}
      >
        <ExamCenterWorkspace
          active={isWorkspaceVisible('exams')}
          provider={providerSettings}
          books={librarySnapshot?.books ?? []}
          libraryRoot={librarySnapshot?.rootPath ?? ''}
          bookFilter={examBookFilter}
          onBookFilterChange={setExamBookFilter}
          onOpenShelf={() => setActiveWorkspace('reader')}
          onOpenBook={(book) => void openLibraryEpub(book)}
          onDueCountChange={setDueExamCount}
        />
      </section>

      <section
        className={`player-workspace-stage${getWorkspaceSplitSlotClass('player')}${
          !isWorkspaceVisible('player')
            ? isVideoStageOffscreen
              ? ' is-workspace-hidden-offscreen'
              : ' is-workspace-hidden'
            : ''
        }`}
        aria-label="播放器工作区"
        aria-hidden={!isWorkspaceVisible('player')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('player')}
      >
        {playerOpened && (
          <Suspense
            fallback={<div className="player-loading">正在载入播放器…</div>}
          >
            <PlayerWorkspace
              active={isWorkspaceVisible('player')}
              provider={providerSettings}
              capabilities={agentCapabilities}
              openLearningPathRequest={playerOpenLearningPathRequest}
              openTaskVideoRequest={playerOpenTaskVideoRequest}
              onOpenTaskVideoRequestHandled={(id) =>
                setPlayerOpenTaskVideoRequest((request) =>
                  request?.id === id ? null : request,
                )
              }
              onCreateVideoTask={(item, startSeconds) =>
                createResourceTask({
                  kind: 'youtube',
                  resourceId: item.videoId,
                  title: item.title,
                  startSeconds: Math.floor(startSeconds),
                })
              }
              onOpenTask={openLinkedTask}
              onOpenLearningPathRequestHandled={(id) =>
                setPlayerOpenLearningPathRequest((request) =>
                  request?.id === id ? null : request,
                )
              }
              openFavoritesRequestId={playerOpenFavoritesRequestId}
              onOpenFavoritesRequestHandled={(id) =>
                setPlayerOpenFavoritesRequestId((current) =>
                  current === id ? null : current,
                )
              }
              onSendTerminalCommand={(text, execute = false) => {
                setTerminalOpen(true);
                if (text) {
                  setPendingTerminalRawInput({
                    id: `raw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    text,
                    execute,
                  });
                }
              }}
              onExportMarkdownToMindmap={(title, md) => {
                void (async () => {
                  if (!leavePlantUmlSession()) return;
                  if (!(await workbench.controller.leave())) return;
                  if (draftRef.current.dirty && !(await saveDraft())) return;
                  const revision = draftRef.current.revision + 1;
                  const category = categoryFilter || '未分类';
                  installDraft(
                    createDraft({
                      title: title.trim() || '学习路径',
                      category,
                      mapType: '学习路径',
                      tags: '学习路径, 视频',
                      markdown: md,
                      dirty: true,
                      revision,
                    }),
                  );
                  setSaveMessage('已从学习路径导出为思维导图草稿');
                  setActiveWorkspace('mindmap');
                })();
              }}
              onExportTranscriptToKnowledge={exportTranscriptToKnowledge}
              onSaveVideoNoteToKnowledge={saveVideoNoteToKnowledge}
              onFindVideoKnowledgeDocument={findVideoKnowledgeDocument}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`knowledge-workspace-stage${getWorkspaceSplitSlotClass('knowledge')}${!isWorkspaceVisible('knowledge') ? ' is-workspace-hidden' : ''}`}
        aria-label="知识库工作区"
        aria-hidden={!isWorkspaceVisible('knowledge')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('knowledge')}
      >
        {knowledgeWorkspaceOpened && (
          <KnowledgeWorkspace
            active={isWorkspaceVisible('knowledge')}
            rootPath={librarySnapshot?.rootPath ?? null}
            documents={catalogDocuments}
            mindmapCount={
              catalogDocuments.filter((item) => item.kind === 'mindmap').length
            }
            onSwitchToMindmap={() => {
              if (
                universalSplitActive &&
                effectiveSecondaryWorkspace === 'knowledge' &&
                activeWorkspace !== 'knowledge'
              ) {
                if (activeWorkspace === 'mindmap') {
                  swapUniversalSplitPanes();
                } else {
                  setSecondaryWorkspaceAndStore('mindmap');
                }
              } else if (
                universalSplitActive &&
                effectiveSecondaryWorkspace === 'mindmap'
              ) {
                swapUniversalSplitPanes();
              } else {
                setActiveWorkspace('mindmap');
              }
            }}
            categories={librarySnapshot?.documentCategories ?? []}
            activeDocument={
              knowledgeSplit.focusedDocument?.kind === 'doc'
                ? knowledgeSplit.focusedDocument
                : null
            }
            split={knowledgeSplit}
            errorMessage={libraryError}
            busy={libraryBusy}
            onChooseRoot={() => void chooseLibraryRoot()}
            onRefresh={() => void loadLibrary(false)}
            onCreateCategory={(category) => createKnowledgeCategory(category)}
            onRenameFolder={(path, newName) =>
              renameLibraryFolder(path, newName, 'knowledge')
            }
            onOpenNote={(note, options) =>
              void openKnowledgeWorkspaceNote(note, options)
            }
            onCreateNote={(folder, template, targetPaneIndex) =>
              void createKnowledgeNote(folder, template, targetPaneIndex)
            }
            onDeleteNote={(note) => void deleteMap(note, { skipConfirm: true })}
            onSidebarLayoutChange={onKnowledgeSidebarLayoutChange}
            workbench={{
              statusText: saveMessage,
              theme,
              renderMarkdownPreview: renderDocumentPreview,
              onOpenWikilink: (target, options) =>
                void openWikilinkTarget(target, options),
              onOpenWhiteboardBacklink: openWhiteboardBacklink,
              onOpenYouTubeLink: openYouTubeVideoInPlayer,
              onRunInTerminal: handleRunCodeInTerminal,
              onOpenAsMindmap: (path) => void openKnowledgeNoteAsMindmap(path),
              onConvertToMindmap: (path) =>
                void convertActiveDocumentToMindmap(path),
            }}
          />
        )}
      </section>

      {(() => {
        const commonProps = {
          cwd: librarySnapshot?.rootPath ?? '',
          theme,
          books: librarySnapshot?.books ?? [],
          onOpenBook: (book: EpubBookDocument) => void openLibraryEpub(book),
          bridge: sharedTerminalBridge,
        };
        return (
          <>
            <section
              className={`lab-workspace-stage${getWorkspaceSplitSlotClass('lab')}${!isWorkspaceVisible('lab') ? ' is-workspace-hidden' : ''}`}
              aria-label="代码与数据编辑器工作区"
              aria-hidden={!isWorkspaceVisible('lab')}
              onPointerDownCapture={() => focusSplitSlotForWorkspace('lab')}
            >
              {labWorkspaceOpened && (
                <Suspense
                  fallback={
                    <div className="terminal-workspace-loading">
                      正在载入编辑器…
                    </div>
                  }
                >
                  <LabWorkspace
                    {...commonProps}
                    active={isWorkspaceVisible('lab')}
                    hideSidebar={
                      universalSplitActive &&
                      effectiveSecondaryWorkspace === 'lab'
                    }
                    universalSplitWithLabPrimary={labUniversalSplitRight}
                    externalCodeLabPush={externalCodeLabPush}
                    onExternalCodeLabPushConsumed={(id) =>
                      setExternalCodeLabPush((curr) =>
                        curr?.id === id ? null : curr,
                      )
                    }
                  />
                </Suspense>
              )}
            </section>

            <section
              className={`agent-workspace-stage${getWorkspaceSplitSlotClass('agent')}${!isWorkspaceVisible('agent') ? ' is-workspace-hidden' : ''}`}
              aria-label="Agent 协同中枢工作区"
              aria-hidden={!isWorkspaceVisible('agent')}
              onPointerDownCapture={() => focusSplitSlotForWorkspace('agent')}
            >
              {agentWorkspaceOpened && (
                <Suspense
                  fallback={
                    <div className="terminal-workspace-loading">
                      正在载入 Seamind Agent…
                    </div>
                  }
                >
                  <AgentWorkspace
                    {...commonProps}
                    active={isWorkspaceVisible('agent')}
                    hideSidebar={
                      universalSplitActive &&
                      effectiveSecondaryWorkspace === 'agent'
                    }
                  />
                </Suspense>
              )}
            </section>

            <section
              className={`terminal-workspace-stage${getWorkspaceSplitSlotClass('terminal')}${!isWorkspaceVisible('terminal') ? ' is-workspace-hidden' : ''}`}
              aria-label="系统终端工作区"
              aria-hidden={!isWorkspaceVisible('terminal')}
              onPointerDownCapture={() =>
                focusSplitSlotForWorkspace('terminal')
              }
            >
              {terminalWorkspaceOpened && (
                <Suspense
                  fallback={
                    <div className="terminal-workspace-loading">
                      正在载入系统终端…
                    </div>
                  }
                >
                  <ShellWorkspace
                    {...commonProps}
                    active={isWorkspaceVisible('terminal')}
                    hideSidebar={
                      universalSplitActive &&
                      effectiveSecondaryWorkspace === 'terminal'
                    }
                  />
                </Suspense>
              )}
            </section>
          </>
        );
      })()}

      <section
        className={`task-workspace-stage${getWorkspaceSplitSlotClass('tasks')}${!isWorkspaceVisible('tasks') ? ' is-workspace-hidden' : ''}`}
        aria-label="任务工作区"
        aria-hidden={!isWorkspaceVisible('tasks')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('tasks')}
      >
        {tasksOpened && (
          <Suspense
            fallback={<div className="player-loading">正在载入任务工作台…</div>}
          >
            <TaskWorkspace
              library={librarySnapshot}
              active={isWorkspaceVisible('tasks')}
              pendingHabitCount={pendingHabitCount}
              createRequest={taskCreateRequest}
              openTaskId={taskOpenId}
              onOpenTaskHandled={() => setTaskOpenId(null)}
              onCreateRequestHandled={(id) =>
                setTaskCreateRequest((request) =>
                  request?.id === id ? null : request,
                )
              }
              onOpenResource={openTaskResource}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`literature-workspace-stage${getWorkspaceSplitSlotClass('literature')}${!isWorkspaceVisible('literature') ? ' is-workspace-hidden' : ''}`}
        aria-label="论文工作区"
        aria-hidden={!isWorkspaceVisible('literature')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('literature')}
      >
        {literatureOpened && (
          <Suspense
            fallback={
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: '100%',
                  width: '100%',
                  color: '#94a3b8',
                }}
              >
                正在载入论文工作台…
              </div>
            }
          >
            <LiteratureWorkspace
              onOpenMindmap={(md, title) => {
                void (async () => {
                  if (!leavePlantUmlSession()) return;
                  if (!(await workbench.controller.leave())) return;
                  if (draftRef.current.dirty && !(await saveDraft())) return;
                  const revision = draftRef.current.revision + 1;
                  const category = categoryFilter || '未分类';
                  installDraft(
                    createDraft({
                      title: title.trim() || '文献思维导图',
                      category,
                      mapType: '文献导图',
                      tags: '论文, 导图',
                      markdown: md,
                      dirty: true,
                      revision,
                    }),
                  );
                  setSaveMessage('已从文献解构为思维导图草稿');
                  setActiveWorkspace('mindmap');
                })();
              }}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`feed-workspace-stage${getWorkspaceSplitSlotClass('feed')}${!isWorkspaceVisible('feed') ? ' is-workspace-hidden' : ''}`}
        aria-label="博客与 RSS 订阅工作区"
        aria-hidden={!isWorkspaceVisible('feed')}
        onPointerDownCapture={() => focusSplitSlotForWorkspace('feed')}
      >
        {feedOpened && (
          <Suspense
            fallback={
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: '100%',
                  color: 'var(--muted)',
                  fontSize: '14px',
                }}
              >
                正在载入订阅工作区…
              </div>
            }
          >
            <FeedWorkspace
              active={isWorkspaceVisible('feed')}
              provider={providerSettings}
              externalRevision={feedExternalRevision}
              focusArticleRequest={feedFocusArticleRequest}
              onFocusArticleRequestHandled={(id) =>
                setFeedFocusArticleRequest((current) =>
                  current?.id === id ? null : current,
                )
              }
              onSelectedArticleChange={(id, title) => {
                feedSelectedArticleIdRef.current = id;
                setTerminalFeedArticleTitle(title);
              }}
              onAnalyzeArticle={(id) => {
                feedSelectedArticleIdRef.current = id;
                setTerminalDock('right');
                setTerminalOpen(true);
              }}
              onOpenMindmap={(md, title) => {
                void (async () => {
                  if (!leavePlantUmlSession()) return;
                  if (!(await workbench.controller.leave())) return;
                  if (draftRef.current.dirty && !(await saveDraft())) return;
                  const revision = draftRef.current.revision + 1;
                  const category = categoryFilter || '未分类';
                  installDraft(
                    createDraft({
                      title: title.trim() || '博客导图',
                      category,
                      mapType: '博客导图',
                      tags: 'RSS, 博客, 导图',
                      markdown: md,
                      dirty: true,
                      revision,
                    }),
                  );
                  setSaveMessage('已从博客文章生成思维导图草稿');
                  setActiveWorkspace('mindmap');
                })();
              }}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`browser-workspace-stage${getWorkspaceSplitSlotClass('browser')}${!isWorkspaceVisible('browser') ? ' is-workspace-hidden' : ''}`}
        aria-label="内置研究浏览器工作区"
      >
        {browserOpened && (
          <Suspense
            fallback={
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: '100%',
                  color: 'var(--muted)',
                  fontSize: '14px',
                }}
              >
                正在载入内置浏览器工作区…
              </div>
            }
          >
            <BrowserWorkspace
              active={isWorkspaceVisible('browser')}
              occluded={browserOccluded}
              theme={theme}
              onSaveToKnowledge={async (title, markdown, category) => {
                try {
                  await libraryApi.createTextDocument({
                    kind: 'doc',
                    category: category || '网页剪藏',
                    title: title.trim() || '网页剪藏',
                    source: markdown,
                  });
                  await loadLibrary(false);
                  setSaveMessage(`已将网页剪藏「${title}」保存到知识库`);
                  return true;
                } catch {
                  return false;
                }
              }}
              onAppendToCurrentNote={async (markdown) => {
                try {
                  const ks = knowledgeSplitRef.current;
                  const targetPath = ks.focusedPath;
                  if (targetPath && ks.documentsByPath[targetPath]) {
                    const existing = ks.documentsByPath[targetPath];
                    const nextSource = `${existing.source.trimEnd()}\n\n${markdown.trimStart()}`;
                    ks.editDoc(targetPath, nextSource);
                    await ks.saveDoc(targetPath, true);
                    await loadLibrary(false);
                    setSaveMessage(`已追加网页内容到「${existing.title}」`);
                    return true;
                  }
                  const wb = workbench.controller.getState();
                  if (wb && wb.kind === 'doc') {
                    const nextSource = `${wb.source.trimEnd()}\n\n${markdown.trimStart()}`;
                    workbench.controller.edit(nextSource);
                    await workbench.controller.save({ manual: true });
                    await loadLibrary(false);
                    setSaveMessage(`已追加网页内容到「${wb.title}」`);
                    return true;
                  }
                  return false;
                } catch {
                  return false;
                }
              }}
              onOpenMindmap={(md, title) => {
                void (async () => {
                  if (!leavePlantUmlSession()) return;
                  if (!(await workbench.controller.leave())) return;
                  if (draftRef.current.dirty && !(await saveDraft())) return;
                  const revision = draftRef.current.revision + 1;
                  const category = categoryFilter || '网页剪藏';
                  installDraft(
                    createDraft({
                      title: title.trim() || '网页导图',
                      category,
                      mapType: '网页剪藏',
                      tags: '网页剪藏, 导图',
                      markdown: md,
                      dirty: true,
                      revision,
                    }),
                  );
                  setSaveMessage('已从抓取网页生成思维导图草稿');
                  setActiveWorkspace('mindmap');
                })();
              }}
              onPushToCodeLab={(code, language, title) => {
                const norm = language.trim().toLowerCase();
                const labLang: TerminalCodeLabLanguage =
                  norm === 'sql' ||
                  norm === 'postgresql' ||
                  norm === 'mysql' ||
                  norm === 'sqlite'
                    ? 'sql'
                    : norm === 'r' || norm === 'rlang'
                      ? 'r'
                      : norm === 'c'
                        ? 'c'
                        : norm === 'cpp' || norm === 'c++' || norm === 'cxx'
                          ? 'cpp'
                          : 'python';
                dispatchCrossPushToLab(labLang, code, false);
                setSaveMessage(`已将「${title}」推送至代码实验室`);
              }}
              onSendToAgent={(prompt, title) => {
                dispatchCrossSendToAgent(prompt);
                setSaveMessage(`已将「${title}」发送给 Agent 分析`);
              }}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`whiteboard-workspace-stage${getWorkspaceSplitSlotClass('whiteboard')}${!isWorkspaceVisible('whiteboard') ? ' is-workspace-hidden' : ''}`}
        aria-label="无限白板工作区"
        onPointerDownCapture={() => focusSplitSlotForWorkspace('whiteboard')}
      >
        {whiteboardOpened && (
          <Suspense
            fallback={
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: '100%',
                  color: 'var(--muted)',
                  fontSize: '14px',
                }}
              >
                正在载入白板工作区…
              </div>
            }
          >
            <WhiteboardWorkspace
              active={isWorkspaceVisible('whiteboard')}
              theme={theme}
              documents={librarySnapshot?.documents ?? []}
              books={librarySnapshot?.books ?? []}
              pdfBooks={librarySnapshot?.pdfBooks ?? []}
              focusRequest={whiteboardFocusRequest}
              onFocusRequestHandled={(reqId) => {
                setWhiteboardFocusRequest((curr) =>
                  curr && curr.id === reqId ? null : curr,
                );
              }}
              onOpenEntityRef={(ref, options) => {
                void openWhiteboardEntityRef(ref, options);
              }}
              onExportMindmap={(md, title) => {
                void (async () => {
                  if (!leavePlantUmlSession()) return;
                  if (!(await workbench.controller.leave())) return;
                  if (draftRef.current.dirty && !(await saveDraft())) return;
                  const revision = draftRef.current.revision + 1;
                  const category = categoryFilter || '白板导图';
                  installDraft(
                    createDraft({
                      title: title.trim() || '白板思维导图',
                      category,
                      mapType: '白板导图',
                      tags: '白板, 导图',
                      markdown: md,
                      dirty: true,
                      revision,
                    }),
                  );
                  setSaveMessage('已从白板生成思维导图草稿');
                  setActiveWorkspace('mindmap');
                })();
              }}
            />
          </Suspense>
        )}
      </section>

      {universalSplitActive && (
        <div
          className={`reader-split-divider universal-split-divider${isSplitDragging ? ' is-dragging' : ''}`}
          role="separator"
          aria-label="拖动调整左右双栏分屏工作区宽度比例"
          aria-orientation="vertical"
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(universalSplitRatio * 100)}
          tabIndex={0}
          title="左右拖动调整分屏宽度比例；双击恢复 50:50；左右方向键微调"
          onPointerDown={onUniversalSplitPointerDown}
          onPointerMove={onUniversalSplitPointerMove}
          onPointerUp={onUniversalSplitPointerUp}
          onPointerCancel={onUniversalSplitPointerUp}
          onKeyDown={onUniversalSplitKeyDown}
          onDoubleClick={resetUniversalSplitRatio}
        />
      )}

      {isTerminalDrawerOpen && (
        <section
          className={`seamind-terminal-drawer${terminalRightActive ? ' is-right' : ''}`}
          aria-label="全局终端抽屉"
        >
          <div
            className="terminal-drawer-resize-handle"
            role="separator"
            aria-label={terminalRightActive ? '调整终端宽度' : '调整终端高度'}
            aria-orientation={terminalRightActive ? 'vertical' : 'horizontal'}
            aria-valuemin={terminalRightActive ? 320 : 160}
            aria-valuemax={
              terminalRightActive
                ? Math.round(window.innerWidth * 0.62)
                : Math.round(window.innerHeight * 0.72)
            }
            aria-valuenow={terminalRightActive ? terminalWidth : terminalHeight}
            aria-controls="seamind-terminal-panel"
            tabIndex={0}
            onPointerDown={
              terminalRightActive
                ? onTerminalWidthPointerDown
                : onTerminalResizePointerDown
            }
            onPointerMove={
              terminalRightActive
                ? onTerminalWidthPointerMove
                : onTerminalResizePointerMove
            }
            onPointerUp={
              terminalRightActive
                ? onTerminalWidthPointerUp
                : onTerminalResizePointerUp
            }
            onPointerCancel={
              terminalRightActive
                ? onTerminalWidthPointerUp
                : onTerminalResizePointerUp
            }
            onKeyDown={
              terminalRightActive
                ? onTerminalWidthKeyDown
                : onTerminalResizeKeyDown
            }
            title={
              terminalRightActive
                ? '拖动调整宽度；方向键微调；Home 恢复默认宽度'
                : '拖动调整高度；方向键微调；Home 恢复默认高度'
            }
          />
          <div id="seamind-terminal-panel" className="terminal-global-panel">
            <Suspense
              fallback={
                <div className="seamind-terminal-loading">正在加载终端…</div>
              }
            >
              {terminalOpen && runnerTerminalOpen ? (
                <div className="terminal-split-container">
                  <div
                    className="terminal-split-pane terminal-split-pane-top"
                    style={{ height: `${terminalSplitRatio * 100}%` }}
                  >
                    <TerminalPanel
                      key={`ai-terminal-${librarySnapshot?.rootPath ?? 'default'}`}
                      title="AI · 终端"
                      noteText={
                        activeWorkspace === 'feed'
                          ? `当前文章：${terminalFeedArticleTitle || '请在左侧选择文章'}。启动 AI CLI 后，可调用 rss_get_current_article 读取订阅源正文并分析，也可调用 rss_add_subscription 添加订阅。`
                          : undefined
                      }
                      cwd={librarySnapshot?.rootPath ?? ''}
                      theme={theme}
                      dock={terminalRightActive ? 'right' : 'bottom'}
                      canDockRight={canDockTerminalRight}
                      onToggleDock={() =>
                        setTerminalDockAndStore(
                          terminalRightActive ? 'bottom' : 'right',
                        )
                      }
                      pendingCommand={pendingTerminalCommand}
                      pendingRawInput={pendingTerminalRawInput}
                      onCommandSubmitted={(id) =>
                        setPendingTerminalCommand((current) =>
                          current?.id === id ? null : current,
                        )
                      }
                      onRawInputSent={(id) =>
                        setPendingTerminalRawInput((current) =>
                          current?.id === id ? null : current,
                        )
                      }
                      onCommandOutput={(id, output) => {
                        const callback =
                          terminalCommandResultsRef.current.get(id);
                        if (!callback) return;
                        terminalCommandResultsRef.current.delete(id);
                        callback(output);
                      }}
                      onClose={() => {
                        const request = pendingTerminalCommand;
                        if (request) {
                          const callback =
                            terminalCommandResultsRef.current.get(request.id);
                          terminalCommandResultsRef.current.delete(request.id);
                          callback?.('终端已关闭，命令未执行。');
                        }
                        setPendingTerminalCommand(null);
                        setTerminalOpen(false);
                      }}
                    />
                  </div>
                  <div
                    className="terminal-split-horizontal-divider"
                    role="separator"
                    aria-orientation="horizontal"
                    onPointerDown={onSplitDividerPointerDown}
                    title="上下拖动调整 AI 终端与代码运行终端的高度比例"
                  >
                    <div className="terminal-split-divider-handle" />
                  </div>
                  <div
                    className="terminal-split-pane terminal-split-pane-bottom"
                    style={{ height: `${(1 - terminalSplitRatio) * 100}%` }}
                  >
                    <TerminalPanel
                      key={`runner-terminal-${librarySnapshot?.rootPath ?? 'default'}`}
                      title="代码运行 · C/C++"
                      badge="C RUNNER"
                      hideCliButtons
                      hideDockButton
                      noteText="已就绪 C/C++ 运行环境。支持实时交互、scanf 输入与单步执行。"
                      cwd={librarySnapshot?.rootPath ?? ''}
                      theme={theme}
                      dock={terminalRightActive ? 'right' : 'bottom'}
                      canDockRight={canDockTerminalRight}
                      onToggleDock={() => {}}
                      pendingCommand={pendingRunnerCommand}
                      pendingRawInput={pendingRunnerRawInput}
                      onCommandSubmitted={(id) =>
                        setPendingRunnerCommand((current) =>
                          current?.id === id ? null : current,
                        )
                      }
                      onRawInputSent={(id) =>
                        setPendingRunnerRawInput((current) =>
                          current?.id === id ? null : current,
                        )
                      }
                      onCommandOutput={() => {}}
                      onClose={() => {
                        setPendingRunnerCommand(null);
                        setPendingRunnerRawInput(null);
                        setRunnerTerminalOpen(false);
                      }}
                    />
                  </div>
                </div>
              ) : terminalOpen ? (
                <TerminalPanel
                  key={
                    librarySnapshot?.rootPath ?? 'default-terminal-directory'
                  }
                  noteText={
                    activeWorkspace === 'feed'
                      ? `当前文章：${terminalFeedArticleTitle || '请在左侧选择文章'}。启动 AI CLI 后，可调用 rss_get_current_article 读取订阅源正文并分析，也可调用 rss_add_subscription 添加订阅。`
                      : undefined
                  }
                  cwd={librarySnapshot?.rootPath ?? ''}
                  theme={theme}
                  dock={terminalRightActive ? 'right' : 'bottom'}
                  canDockRight={canDockTerminalRight}
                  onToggleDock={() =>
                    setTerminalDockAndStore(
                      terminalRightActive ? 'bottom' : 'right',
                    )
                  }
                  pendingCommand={pendingTerminalCommand}
                  pendingRawInput={pendingTerminalRawInput}
                  onCommandSubmitted={(id) =>
                    setPendingTerminalCommand((current) =>
                      current?.id === id ? null : current,
                    )
                  }
                  onRawInputSent={(id) =>
                    setPendingTerminalRawInput((current) =>
                      current?.id === id ? null : current,
                    )
                  }
                  onCommandOutput={(id, output) => {
                    const callback = terminalCommandResultsRef.current.get(id);
                    if (!callback) return;
                    terminalCommandResultsRef.current.delete(id);
                    callback(output);
                  }}
                  onClose={() => {
                    const request = pendingTerminalCommand;
                    if (request) {
                      const callback = terminalCommandResultsRef.current.get(
                        request.id,
                      );
                      terminalCommandResultsRef.current.delete(request.id);
                      callback?.('终端已关闭，命令未执行。');
                    }
                    setPendingTerminalCommand(null);
                    setTerminalOpen(false);
                  }}
                />
              ) : runnerTerminalOpen ? (
                <TerminalPanel
                  key={`runner-terminal-${librarySnapshot?.rootPath ?? 'default'}`}
                  title="代码运行 · C/C++"
                  badge="C RUNNER"
                  hideCliButtons
                  hideDockButton
                  noteText="已就绪 C/C++ 运行环境。支持实时交互、scanf 输入与单步执行。"
                  cwd={librarySnapshot?.rootPath ?? ''}
                  theme={theme}
                  dock={terminalRightActive ? 'right' : 'bottom'}
                  canDockRight={canDockTerminalRight}
                  onToggleDock={() =>
                    setTerminalDockAndStore(
                      terminalRightActive ? 'bottom' : 'right',
                    )
                  }
                  pendingCommand={pendingRunnerCommand}
                  pendingRawInput={pendingRunnerRawInput}
                  onCommandSubmitted={(id) =>
                    setPendingRunnerCommand((current) =>
                      current?.id === id ? null : current,
                    )
                  }
                  onRawInputSent={(id) =>
                    setPendingRunnerRawInput((current) =>
                      current?.id === id ? null : current,
                    )
                  }
                  onCommandOutput={() => {}}
                  onClose={() => {
                    setPendingRunnerCommand(null);
                    setPendingRunnerRawInput(null);
                    setRunnerTerminalOpen(false);
                  }}
                />
              ) : null}
            </Suspense>
          </div>
        </section>
      )}

      {readerKnowledgeActive && (
        <div
          className={`reader-split-divider reader-knowledge-divider${isSplitDragging ? ' is-dragging' : ''}`}
          role="separator"
          aria-label="调整电子书与知识星系图或笔记的分栏比例"
          aria-orientation="vertical"
          aria-valuemin={galaxyViewActive ? 20 : 22}
          aria-valuemax={readerSplitActive ? 56 : 74}
          aria-valuenow={Math.round(
            (galaxyViewActive ? readerGalaxyRatio : readerKnowledgeRatio) * 100,
          )}
          tabIndex={0}
          title="拖动调整电子书与右侧星系图/笔记的分栏比例；双击恢复默认比例；左右方向键微调，Home 恢复默认"
          onPointerDown={onReaderKnowledgePointerDown}
          onPointerMove={onReaderKnowledgePointerMove}
          onPointerUp={onReaderKnowledgePointerUp}
          onPointerCancel={onReaderKnowledgePointerUp}
          onKeyDown={onReaderKnowledgeKeyDown}
          onDoubleClick={resetReaderKnowledgeSplitRatio}
        />
      )}

      {readerKnowledgeActive && (
        <section
          className="reader-knowledge-dock"
          aria-label="电子书知识库笔记"
        >
          {epubReader && (
            <div className="reader-chapter-dock-bar">
              <div className="reader-chapter-breadcrumbs">
                <button
                  type="button"
                  className="reader-chapter-crumb-book"
                  onClick={() => setGalaxyViewActive((v) => !v)}
                  title="点击切换全书拓扑星系图"
                >
                  《{epubReader.title}》
                </button>
                {currentEpubChapter?.chapterHierarchy &&
                  currentEpubChapter.chapterHierarchy.length > 0 &&
                  currentEpubChapter.chapterHierarchy.map((crumb, idx) => (
                    <span key={idx} className="reader-chapter-crumb-item">
                      <span className="reader-chapter-crumb-sep">/</span>
                      <span className="reader-chapter-crumb-label">
                        {crumb}
                      </span>
                    </span>
                  ))}
              </div>
              <div className="reader-chapter-actions">
                <button
                  type="button"
                  className={`reader-chapter-btn ${galaxyViewActive ? 'is-active' : ''}`}
                  onClick={() => setGalaxyViewActive((v) => !v)}
                  title="切换拓扑星系图与章节笔记"
                >
                  {galaxyViewActive ? '返回笔记' : '拓扑星系图'}
                </button>
              </div>
            </div>
          )}

          {galaxyViewActive &&
          epubReader &&
          librarySnapshot &&
          bookGalaxyGraph ? (
            <BookGalaxyGraphView
              graph={bookGalaxyGraph}
              currentChapterHref={currentEpubChapter?.chapterHref}
              theme={theme}
              onSelectNode={(node) => {
                void handleGalaxySelectNode(node);
              }}
              onSwitchToEditor={() => setGalaxyViewActive(false)}
            />
          ) : activeDocument ? (
            <DocumentWorkbench
              document={activeDocument}
              dirty={workbench.dirty}
              statusText={saveMessage}
              theme={theme}
              documents={catalogDocuments}
              categories={librarySnapshot?.documentCategories ?? []}
              scrollToFootnoteRequest={
                docFootnoteJump &&
                activeDocument.relativePath &&
                normalizeLibraryPath(docFootnoteJump.relativePath) ===
                  normalizeLibraryPath(activeDocument.relativePath)
                  ? { id: docFootnoteJump.id, nonce: docFootnoteJump.nonce }
                  : null
              }
              renderMarkdownPreview={renderDocumentPreview}
              onSourceChange={(source) => workbench.controller.edit(source)}
              onSave={() => void workbench.controller.save({ manual: true })}
              onRename={(title) => workbench.controller.rename(title)}
              onChangeCategory={(category) =>
                workbench.controller.setCategory(category)
              }
              onChangeTags={(tags) => workbench.controller.setTags(tags)}
              onOpenWikilink={(target) => void openWikilinkTarget(target)}
              onOpenYouTubeLink={openYouTubeVideoInPlayer}
              onRunInTerminal={handleRunCodeInTerminal}
              onOpenAsMindmap={() => void openActiveDocumentAsMindmap()}
              onConvertToMindmap={() => void convertActiveDocumentToMindmap()}
            />
          ) : (
            <div className="reader-knowledge-empty">正在打开知识库笔记…</div>
          )}
        </section>
      )}

      {readerSplitActive && (
        <div
          className="reader-split-divider reader-mindmap-divider"
          role="separator"
          aria-label="调整电子书与思维导图的分栏比例"
          aria-orientation={
            window.innerWidth > 1100 ? 'vertical' : 'horizontal'
          }
          aria-valuemin={Math.round(
            (window.innerWidth > 1100 ? 0.32 : 0.25) * 100,
          )}
          aria-valuemax={65}
          aria-valuenow={Math.round(
            (window.innerWidth > 1100
              ? readerSplitLayout.wideRatio
              : readerSplitLayout.narrowRatio) * 100,
          )}
          tabIndex={0}
          title="拖动调整分栏；双击恢复默认比例；方向键微调，Home 恢复默认"
          onPointerDown={onReaderSplitPointerDown}
          onPointerMove={onReaderSplitPointerMove}
          onPointerUp={onReaderSplitPointerUp}
          onPointerCancel={onReaderSplitPointerUp}
          onKeyDown={onReaderSplitKeyDown}
          onDoubleClick={() =>
            setReaderSplitLayout(DEFAULT_READER_SPLIT_LAYOUT)
          }
        />
      )}

      <footer className="statusbar">
        <span>
          <i className="status-indicator" />
          阶段 4 · 本地文件库
        </span>
        {recoverableDraft && (
          <button
            type="button"
            className="status-recover-draft"
            title={recoverableDraft.draft.title}
            onClick={() => void restoreRecoverableDraft()}
          >
            恢复草稿：{recoverableDraft.draft.title}
          </button>
        )}
        <span
          className="status-library-path"
          title={librarySnapshot?.rootPath ?? ''}
        >
          {librarySnapshot?.rootPath ?? '文件库目录尚未设置'}
        </span>
      </footer>

      {bookDropKind && (
        <div className="epub-drop-overlay" role="status" aria-live="polite">
          <div>
            <strong>
              {bookDropKind === 'books' ? '添加电子书到书架' : '导入 EPUB 目录'}
            </strong>
            <span>
              {bookDropKind === 'books'
                ? '松开鼠标，将 EPUB 或 PDF 保存到当前书架'
                : '松开鼠标，解析目录并生成 Markdown 草稿'}
            </span>
          </div>
        </div>
      )}

      {libraryError && (
        <div className="library-error" role="alert">
          <span>{libraryError}</span>
          <button
            type="button"
            onClick={() => setLibraryError('')}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}

      {historyOpen && (
        <div
          className="settings-backdrop history-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !historyBusy)
              closeDocumentHistory();
          }}
        >
          <section
            className="settings-dialog history-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="document-history-title"
          >
            <div className="settings-heading history-heading">
              <div>
                <span className="pane-kicker">DOCUMENT HISTORY</span>
                <h2 id="document-history-title">版本回溯</h2>
                <p>{editorDraft.title}</p>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="关闭版本历史"
                disabled={historyBusy}
                onClick={closeDocumentHistory}
              >
                ×
              </button>
            </div>
            <div className="history-layout">
              <div className="history-version-list" aria-label="历史版本列表">
                {historyVersions.length === 0 && !historyLoading && (
                  <div className="history-empty">
                    暂无历史版本。文件打开后会建立初始快照。
                  </div>
                )}
                {historyVersions.map((version) => (
                  <button
                    type="button"
                    key={version.versionId}
                    className={`history-version-item${historyPreview?.versionId === version.versionId ? ' is-selected' : ''}`}
                    aria-pressed={
                      historyPreview?.versionId === version.versionId
                    }
                    onClick={() => void loadHistoryVersion(version.versionId)}
                  >
                    <strong>{formatHistoryTimestamp(version.createdAt)}</strong>
                    <span>
                      {historySourceLabel(version.source)} ·{' '}
                      {formatHistoryBytes(version.markdownBytes)}
                    </span>
                    <small>{version.title}</small>
                  </button>
                ))}
              </div>
              <div className="history-preview-column">
                <div className="history-preview-heading">
                  <strong>
                    {historyPreview
                      ? `${historyPreview.title} · ${historySourceLabel(historyPreview.source)}`
                      : '版本内容预览'}
                  </strong>
                  {historyPreview && (
                    <span>
                      {formatHistoryTimestamp(historyPreview.createdAt)}
                    </span>
                  )}
                </div>
                {historyLoading ? (
                  <div className="history-preview-message" role="status">
                    正在读取版本…
                  </div>
                ) : historyPreview ? (
                  <div className="history-markdown-preview">
                    <MarkdownPreview
                      html={historyPreviewHtml}
                      source={historyPreview.markdown}
                      theme={theme}
                    />
                  </div>
                ) : (
                  <div className="history-preview-message">
                    选择左侧版本查看当时保存的 Markdown。
                  </div>
                )}
              </div>
            </div>
            {historyError && (
              <div className="history-error" role="alert">
                {historyError}
              </div>
            )}
            <div className="settings-footer history-footer">
              <span>恢复会保留当前版本，并新增一条恢复记录。</span>
              <button
                type="button"
                className="text-button"
                disabled={historyBusy}
                onClick={closeDocumentHistory}
              >
                关闭
              </button>
              <button
                type="button"
                className="done-button"
                disabled={!historyPreview || historyBusy || historyLoading}
                onClick={() => void restoreHistoryVersion()}
              >
                {historyBusy ? '正在恢复…' : '恢复到此版本'}
              </button>
            </div>
          </section>
        </div>
      )}

      {htmlPreview && (
        <div
          className="html-preview-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeHtmlPreview();
          }}
        >
          <section
            className="html-preview-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="html-preview-title"
          >
            <div className="html-preview-heading">
              <div>
                <span className="pane-kicker">LOCAL HTML COMPONENT</span>
                <h2 id="html-preview-title">{htmlPreview.title}</h2>
              </div>
              <div className="html-preview-actions">
                <button
                  type="button"
                  className="html-preview-embed-button"
                  disabled={!htmlPreviewSrc || Boolean(htmlPreviewError)}
                  onClick={embedHtmlPreviewInCanvas}
                >
                  在画布中交互
                </button>
                <button
                  type="button"
                  className="dialog-close"
                  aria-label="关闭 HTML 预览"
                  onClick={closeHtmlPreview}
                >
                  ×
                </button>
              </div>
            </div>
            <div className="html-preview-meta">
              本地资源 · {htmlPreview.width} × {htmlPreview.height} 卡片
            </div>
            <div
              className="html-preview-content"
              aria-busy={!htmlPreviewSrc && !htmlPreviewError}
            >
              {htmlPreviewError ? (
                <div className="html-preview-message" role="alert">
                  {htmlPreviewError}
                </div>
              ) : htmlPreviewSrc ? (
                <iframe
                  className="html-preview-frame"
                  title={`${htmlPreview.title}交互预览`}
                  src={htmlPreviewSrc}
                  sandbox="allow-scripts"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="html-preview-message" role="status">
                  正在打开本地 HTML 组件…
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {youtubePreview && (
        <YouTubePlayerDialog
          selection={youtubePreview}
          onClose={closeYouTubePreview}
        />
      )}

      {generationDialogOpen && (
        <div
          className="settings-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isGenerating)
              setGenerationDialogOpen(false);
          }}
        >
          <form
            className="settings-dialog ai-create-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-create-title"
            onSubmit={(event) => {
              event.preventDefault();
              void handleGenerate();
            }}
          >
            <div className="settings-heading">
              <div>
                <span className="pane-kicker">AI · NEW MAP</span>
                <h2 id="ai-create-title">AI 新建思维导图</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="关闭 AI 新建窗口"
                disabled={isGenerating}
                onClick={() => setGenerationDialogOpen(false)}
              >
                ×
              </button>
            </div>
            <label className="settings-field" htmlFor="ai-prompt">
              构想主题或内容梗概
              <textarea
                id="ai-prompt"
                className="ai-prompt-textarea"
                value={prompt}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  setGenerationError('');
                }}
                onKeyDown={(event) => {
                  if (
                    (event.ctrlKey || event.metaKey) &&
                    event.key === 'Enter'
                  ) {
                    event.preventDefault();
                    void handleGenerate();
                  }
                }}
                rows={5}
                maxLength={4000}
                autoFocus
                placeholder="例如：梳理大语言模型的预训练、指令微调、对齐与推理优化全流程…"
              />
            </label>
            <div className="ai-suggestions">
              <span className="suggestions-title">快速灵感主题</span>
              <div className="suggestion-tags">
                {promptSuggestions.map((suggestion) => (
                  <button
                    type="button"
                    key={suggestion}
                    onClick={() => {
                      setPrompt(suggestion);
                      setGenerationError('');
                    }}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
            {generationError && (
              <p className="generation-error" role="alert">
                {generationError}
              </p>
            )}
            <div className="settings-footer">
              <span>生成结果将创建为新的思维导图文件</span>
              <button
                type="button"
                className="text-button"
                disabled={isGenerating}
                onClick={() => setGenerationDialogOpen(false)}
              >
                取消
              </button>
              <button
                className="done-button"
                type="submit"
                disabled={isGenerating || !prompt.trim()}
              >
                {isGenerating ? '正在生成…' : '生成并保存'}
              </button>
            </div>
          </form>
        </div>
      )}

      {categoryDialogOpen && (
        <div
          className="settings-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setCategoryDialogOpen(false);
          }}
        >
          <form
            className="settings-dialog category-dialog"
            onSubmit={(event) => void createCategory(event)}
          >
            <div className="settings-heading">
              <div>
                <span className="pane-kicker">FOLDER</span>
                <h2>新建分类文件夹</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="关闭"
                onClick={() => setCategoryDialogOpen(false)}
              >
                ×
              </button>
            </div>
            <label className="settings-field">
              分类名称
              <input
                autoFocus
                value={categoryDraft}
                onChange={(event) => setCategoryDraft(event.target.value)}
                placeholder="例如：学习/人工智能"
              />
            </label>
            <p className="settings-note">
              使用斜杠可以一次创建多级分类，例如“工作/产品规划”。
            </p>
            <div className="settings-footer">
              <span>分类会对应文件库中的文件夹</span>
              <button
                type="submit"
                className="done-button"
                disabled={!categoryDraft.trim()}
              >
                创建
              </button>
            </div>
          </form>
        </div>
      )}

      {settingsOpen && (
        <div
          className="settings-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSettingsOpen(false);
          }}
        >
          <section
            className="settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
          >
            <div className="settings-heading">
              <div>
                <span className="pane-kicker">PROVIDER</span>
                <h2 id="settings-title">模型连接设置</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="关闭设置"
                onClick={() => setSettingsOpen(false)}
              >
                ×
              </button>
            </div>
            <label className="settings-field">
              兼容接口地址
              <input
                value={providerSettings.baseUrl}
                onChange={(event) =>
                  setProviderSettings({
                    ...providerSettings,
                    baseUrl: event.target.value,
                  })
                }
                placeholder="https://api.openai.com/v1"
              />
            </label>
            <label className="settings-field">
              模型名称
              <input
                value={providerSettings.model}
                onChange={(event) =>
                  setProviderSettings({
                    ...providerSettings,
                    model: event.target.value,
                  })
                }
                placeholder="gpt-4o-mini"
              />
            </label>
            <div className="secret-status">
              <span className={apiKeySaved ? 'key-dot is-saved' : 'key-dot'} />
              {apiKeySaved ? 'API 密钥已安全保存' : '尚未保存 API 密钥'}
            </div>
            <form
              className="key-form"
              onSubmit={(event) => {
                void saveApiKey(event);
              }}
            >
              <label className="settings-field">
                API 密钥
                <input
                  type="password"
                  autoComplete="new-password"
                  value={apiKeyDraft}
                  onChange={(event) => setApiKeyDraft(event.target.value)}
                  placeholder={
                    apiKeySaved ? '输入新密钥以替换' : '粘贴 API 密钥'
                  }
                />
              </label>
              <div className="settings-actions">
                {apiKeySaved && (
                  <button
                    type="button"
                    className="text-button danger-text"
                    onClick={() => void removeApiKey()}
                  >
                    删除已保存密钥
                  </button>
                )}
                <button
                  type="submit"
                  className="save-key-button"
                  disabled={!apiKeyDraft.trim()}
                >
                  保存密钥
                </button>
              </div>
            </form>
            <p className="settings-note">
              密钥只交给桌面端 Rust 后端，并存入 Windows
              凭据管理器；接口地址和模型名保存在本机浏览器存储中。
            </p>
            {settingsMessage && (
              <p className="settings-message" role="status">
                {settingsMessage}
              </p>
            )}
            <UpdateManager />
            <div className="settings-footer">
              <span>支持 OpenAI Chat Completions 兼容接口</span>
              <button
                type="button"
                className="done-button"
                onClick={() => setSettingsOpen(false)}
              >
                完成
              </button>
            </div>
          </section>
        </div>
      )}
      {videoEmbedDialog && (
        <div
          className="settings-backdrop video-embed-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setVideoEmbedDialog(null);
          }}
        >
          <section
            className="settings-dialog video-embed-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="video-embed-title"
            aria-describedby="video-embed-description"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setVideoEmbedDialog(null);
              }
            }}
          >
            <div className="settings-heading">
              <div>
                <span className="pane-kicker">VIDEO · YOUTUBE</span>
                <h2 id="video-embed-title">嵌入视频到节点</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="关闭视频嵌入窗口"
                onClick={() => setVideoEmbedDialog(null)}
              >
                ×
              </button>
            </div>
            <p id="video-embed-description" className="video-embed-description">
              目标节点：{videoEmbedDialog.nodeLabel}。粘贴 YouTube 链接或完整
              iframe，确认后会在目标节点下添加可播放的视频节点。
            </p>
            <form onSubmit={insertVideoEmbedChild}>
              <label className="video-embed-field" htmlFor="video-embed-input">
                视频链接或 iframe
                <textarea
                  id="video-embed-input"
                  value={videoEmbedDialog.input}
                  maxLength={5000}
                  onChange={(event) =>
                    setVideoEmbedDialog((dialog) =>
                      dialog
                        ? { ...dialog, input: event.target.value, error: '' }
                        : dialog,
                    )
                  }
                  placeholder="https://www.youtube.com/watch?v=…\n或粘贴 YouTube iframe 代码"
                  autoFocus
                />
              </label>
              <label
                className="video-embed-field"
                htmlFor="video-embed-node-label"
              >
                节点标题（可选）
                <input
                  id="video-embed-node-label"
                  value={videoEmbedDialog.title}
                  maxLength={120}
                  onChange={(event) =>
                    setVideoEmbedDialog((dialog) =>
                      dialog
                        ? { ...dialog, title: event.target.value, error: '' }
                        : dialog,
                    )
                  }
                  placeholder="默认显示 YouTube 视频"
                />
              </label>
              {videoEmbedDialog.error && (
                <p className="video-embed-error" role="alert">
                  {videoEmbedDialog.error}
                </p>
              )}
              <div className="node-note-actions video-embed-actions">
                <span>支持 YouTube 视频链接与 embed iframe</span>
                <button
                  type="button"
                  className="agent-reject-button"
                  onClick={() => setVideoEmbedDialog(null)}
                >
                  取消
                </button>
                <button type="submit" className="agent-apply-button">
                  添加视频节点
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {nodeNoteDialog && (
        <div className="settings-backdrop node-note-backdrop">
          <section
            className="settings-dialog node-note-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="node-note-title"
          >
            <div className="settings-heading">
              <div>
                <span className="pane-kicker">NODE NOTE · MARKDOWN</span>
                <h2 id="node-note-title">{nodeNoteDialog.label} · 备注</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="关闭节点备注"
                onClick={() => setNodeNoteDialog(null)}
              >
                ×
              </button>
            </div>
            <label
              className="node-note-editor-label"
              htmlFor="node-note-editor"
            >
              支持 Markdown、代码块和数学公式；备注会保存在导图的 YAML
              frontmatter 中。
            </label>
            <textarea
              id="node-note-editor"
              className="node-note-editor"
              value={nodeNoteDialog.markdown}
              maxLength={MAX_MARKDOWN_NODE_NOTE_CHARS}
              onChange={(event) =>
                setNodeNoteDialog((dialog) =>
                  dialog
                    ? { ...dialog, markdown: event.target.value, error: '' }
                    : dialog,
                )
              }
              placeholder={'补充节点说明…\n\n例如：$E = mc^2$'}
              autoFocus
            />
            <div className="node-note-preview-wrap">
              <div className="node-note-preview-heading">预览</div>
              {nodeNotePreviewHtml ? (
                <div
                  className="node-note-preview markdown-body"
                  dangerouslySetInnerHTML={{ __html: nodeNotePreviewHtml }}
                />
              ) : (
                <div className="node-note-preview-empty">备注为空</div>
              )}
            </div>
            {nodeNoteDialog.error && (
              <p className="node-note-error" role="alert">
                {nodeNoteDialog.error}
              </p>
            )}
            <div className="node-note-actions">
              <span>
                {nodeNoteDialog.markdown.length} /{' '}
                {MAX_MARKDOWN_NODE_NOTE_CHARS.toLocaleString()}
              </span>
              <button
                type="button"
                className="agent-reject-button"
                onClick={() => setNodeNoteDialog(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="agent-apply-button"
                onClick={saveSelectedNodeNote}
              >
                保存备注
              </button>
            </div>
          </section>
        </div>
      )}
      {pendingCliProposal?.kind === 'mindmap' && (
        <div className="settings-backdrop agent-cli-approval-backdrop">
          <section
            className="settings-dialog agent-cli-approval-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-cli-approval-title"
          >
            <div className="agent-cli-approval-kicker">CLI · SEAMIND MCP</div>
            <h2 id="agent-cli-approval-title">确认导图修改</h2>
            <p>
              {pendingCliProposal.proposal.operation === 'rename'
                ? `将「${pendingCliProposal.proposal.previousLabel}」改为「${pendingCliProposal.proposal.nextLabel}」`
                : pendingCliProposal.proposal.operation === 'add_child'
                  ? `在「${pendingCliProposal.proposal.previousLabel}」下添加「${pendingCliProposal.proposal.nextLabel}」`
                  : pendingCliProposal.proposal.operation === 'add_sibling'
                    ? `在「${pendingCliProposal.proposal.previousLabel}」旁添加「${pendingCliProposal.proposal.nextLabel}」`
                    : pendingCliProposal.proposal.operation === 'add_branch'
                      ? `在「${pendingCliProposal.proposal.previousLabel}」下插入${pendingCliProposal.proposal.analysisMode === 'visualization' ? '可视化' : '下探'}分支「${pendingCliProposal.proposal.nextLabel}」`
                      : pendingCliProposal.proposal.operation === 'delete'
                        ? `删除「${pendingCliProposal.proposal.previousLabel}」及其子节点`
                        : `更新「${pendingCliProposal.proposal.previousLabel}」的备注`}
            </p>
            {pendingCliProposal.proposal.htmlAssets?.length ? (
              <p className="agent-cli-approval-rationale">
                确认后保存 {pendingCliProposal.proposal.htmlAssets.length}{' '}
                个隔离 HTML 组件。
              </p>
            ) : null}
            {pendingCliProposal.proposal.rationale && (
              <p className="agent-cli-approval-rationale">
                {pendingCliProposal.proposal.rationale}
              </p>
            )}
            <details>
              <summary>查看修改内容</summary>
              <pre>
                {pendingCliProposal.proposal.operation === 'add_branch'
                  ? pendingCliProposal.proposal.branchMarkdown || '(分支为空)'
                  : pendingCliProposal.proposal.operation === 'set_note'
                    ? `− ${pendingCliProposal.proposal.previousNote || '(空备注)'}\n+ ${pendingCliProposal.proposal.nextNote || '(空备注)'}`
                    : pendingCliProposal.proposal.operation === 'delete'
                      ? `− ${pendingCliProposal.proposal.previousLabel}（及其子节点）`
                      : `− ${pendingCliProposal.proposal.previousLabel}\n+ ${pendingCliProposal.proposal.nextLabel}`}
              </pre>
            </details>
            <p className="agent-cli-approval-note">
              确认后会更新当前编辑器草稿，并按现有设置自动保存。导图若已变化，提案将无法应用。
            </p>
            <div className="agent-cli-approval-actions">
              <button
                type="button"
                className="agent-cli-reject-button"
                onClick={() => void resolvePendingCliProposal(false)}
              >
                拒绝
              </button>
              <button
                type="button"
                className="agent-cli-apply-button"
                onClick={() => void resolvePendingCliProposal(true)}
              >
                应用并自动保存
              </button>
            </div>
          </section>
        </div>
      )}
      {pendingCliProposal?.kind === 'learning-path' && (
        <LearningPathProposalDialog
          proposal={pendingCliProposal.proposal}
          sourceLabel="cli"
          busy={pendingCliBusy}
          error={pendingCliError}
          onCancel={() => void resolvePendingCliProposal(false)}
          onConfirm={() => void resolvePendingCliProposal(true)}
        />
      )}
      {pendingCliProposal?.kind === 'reader' && (
        <ReaderActionProposalDialog
          proposal={pendingCliProposal.proposal}
          busy={pendingCliBusy}
          error={pendingCliError}
          onCancel={() => void resolvePendingCliProposal(false)}
          onConfirm={() => void resolvePendingCliProposal(true)}
        />
      )}
      {pendingCliProposal?.kind === 'favorites' && (
        <FavoritesProposalDialog
          proposal={pendingCliProposal.proposal}
          sourceLabel="cli"
          busy={pendingCliBusy}
          error={pendingCliError}
          onCancel={() => void resolvePendingCliProposal(false)}
          onConfirm={() => void resolvePendingCliProposal(true)}
        />
      )}
      {terminalCommandConfirmation && (
        <div
          className="settings-backdrop terminal-command-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              const callback = terminalCommandResultsRef.current.get(
                terminalCommandConfirmation.id,
              );
              terminalCommandResultsRef.current.delete(
                terminalCommandConfirmation.id,
              );
              callback?.('已取消执行。');
              setTerminalCommandConfirmation(null);
            }
          }}
        >
          <section
            className="settings-dialog terminal-command-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="terminal-command-title"
          >
            <div className="settings-heading">
              <div>
                <span className="pane-kicker">LOCAL TERMINAL</span>
                <h2 id="terminal-command-title">运行本机命令？</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="取消运行"
                onClick={() => {
                  const callback = terminalCommandResultsRef.current.get(
                    terminalCommandConfirmation.id,
                  );
                  terminalCommandResultsRef.current.delete(
                    terminalCommandConfirmation.id,
                  );
                  callback?.('已取消执行。');
                  setTerminalCommandConfirmation(null);
                }}
              >
                ×
              </button>
            </div>
            <p className="terminal-command-warning">
              这段 {terminalCommandConfirmation.language} 代码将在{' '}
              {librarySnapshot?.rootPath || '当前工作目录'} 中，以当前 Windows
              用户权限执行。请先检查完整命令。
            </p>
            <pre className="terminal-command-preview">
              <code>{terminalCommandConfirmation.source}</code>
            </pre>
            <div className="settings-footer">
              <button
                type="button"
                className="done-button"
                onClick={() => {
                  const callback = terminalCommandResultsRef.current.get(
                    terminalCommandConfirmation.id,
                  );
                  terminalCommandResultsRef.current.delete(
                    terminalCommandConfirmation.id,
                  );
                  callback?.('已取消执行。');
                  setTerminalCommandConfirmation(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="save-key-button"
                onClick={() => {
                  setPendingTerminalCommand(terminalCommandConfirmation);
                  setTerminalOpen(true);
                  setTerminalCommandConfirmation(null);
                }}
              >
                确认并运行
              </button>
            </div>
          </section>
        </div>
      )}

      {codeBlockInsertDialog && (
        <MindmapCodeInsertDialog
          nodeLabel={codeBlockInsertDialog.nodeLabel}
          theme={theme}
          error={codeBlockInsertDialog.error}
          onCancel={() => setCodeBlockInsertDialog(null)}
          onConfirm={handleConfirmInsertCodeBlock}
        />
      )}

      {excelImportDialog && (
        <MindmapExcelImportDialog
          workbook={excelImportDialog.workbook}
          nodeLabel={excelImportDialog.nodeLabel}
          theme={theme}
          busy={excelImportSubmitting}
          error={excelImportDialog.error}
          onChooseAnotherFile={() => {
            const targetPath = excelImportDialog.nodePath;
            void openExcelImportFlow(targetPath);
          }}
          onCancel={() => {
            if (!excelImportSubmitting) setExcelImportDialog(null);
          }}
          onConfirm={(payload) => void handleConfirmExcelImport(payload)}
        />
      )}

      {htmlExportDialog && (
        <MindmapExportHtmlDialog
          title={
            markdownTitle(draftRef.current.markdown) ||
            draftRef.current.title ||
            '思维导图'
          }
          fullRoot={fullMindmapRootRef.current}
          focusedRoot={
            focusedMapPath && fullMindmapRootRef.current
              ? findPureNodeBySourcePath(
                  fullMindmapRootRef.current,
                  focusedMapPath,
                )
              : null
          }
          hasFocusedBranch={Boolean(focusedMapPath)}
          theme={theme}
          busy={htmlExportDialog.busy}
          error={htmlExportDialog.error}
          exportedPath={htmlExportDialog.exportedPath}
          exportedBytes={htmlExportDialog.exportedBytes}
          onCancel={() => {
            if (!htmlExportDialog.busy) setHtmlExportDialog(null);
          }}
          onOpenInBrowser={(filePath) => {
            void libraryApi
              .openExportedHtmlInBrowser({ filePath })
              .catch((error) =>
                setHtmlExportDialog((curr) =>
                  curr
                    ? {
                        ...curr,
                        error: errorMessage(
                          error,
                          '无法在浏览器中打开该文件。',
                        ),
                      }
                    : curr,
                ),
              );
          }}
          onConfirm={(opts) => void handleConfirmHtmlExport(opts)}
        />
      )}

      {codeWorkbenchModal && (
        <MindmapCodeWorkbenchModal
          request={codeWorkbenchModal}
          theme={theme}
          cwd={librarySnapshot?.rootPath ?? null}
          onClose={() => setCodeWorkbenchModal(null)}
          onSaveCode={(nextLang, nextCode) => {
            const currentMd = draftRef.current.markdown;
            try {
              if (codeWorkbenchModal.sourceRange) {
                const replaced = applyReplaceCodeBlockCommand(currentMd, {
                  language: nextLang,
                  code: nextCode,
                  startLine: codeWorkbenchModal.sourceRange.lineIndex,
                  endLine: codeWorkbenchModal.sourceRange.endLineIndex,
                });
                if (replaced.markdown !== currentMd) {
                  applyMarkdownFromCanvas(replaced.markdown, {
                    lineIndex: replaced.lineIndex,
                    endLineIndex: replaced.endLineIndex,
                    focus: false,
                  });
                  setCodeWorkbenchModal((curr) =>
                    curr
                      ? {
                          ...curr,
                          language: nextLang,
                          rawLanguage: nextLang,
                          source: nextCode,
                          sourceRange: {
                            lineIndex: replaced.lineIndex,
                            endLineIndex: replaced.endLineIndex,
                          },
                        }
                      : curr,
                  );
                  return true;
                }
              }
            } catch {
              // fallback to content match below
            }
            const updated = codeBlockEditHandlerRef.current(
              codeWorkbenchModal.rawLanguage || codeWorkbenchModal.language,
              codeWorkbenchModal.source,
              nextCode,
              codeWorkbenchModal.sourceRange,
            );
            if (updated) {
              setCodeWorkbenchModal((curr) =>
                curr ? { ...curr, source: nextCode } : curr,
              );
            }
            return Boolean(updated);
          }}
          onOpenInCodeLab={handleOpenCodeInCodeLab}
          onTerminalCommand={(language, source, onResult) => {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            terminalCommandResultsRef.current.set(id, onResult);
            setTerminalCommandConfirmation({ id, language, source });
          }}
          onAskAgent={handleAskAgentAboutMindmapCode}
        />
      )}

      {codeZoomImageSrc && (
        <div
          className="mm-code-lightbox"
          onClick={() => setCodeZoomImageSrc(null)}
          role="dialog"
          aria-modal="true"
          aria-label="代码块图表放大预览"
        >
          <img src={codeZoomImageSrc} alt="代码块运行图表放大预览" />
        </div>
      )}
      {showAppSecondaryLogicDock && (
        <div
          className="lg-app-secondary-dock"
          aria-label="右侧下窗口 · 代码逻辑交互图"
        >
          <div
            className="lg-split-resizer-h"
            role="separator"
            aria-orientation="horizontal"
            aria-label="拖动调整右侧上下窗口高度"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              event.preventDefault();
            }}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId))
                return;
              const rect = appShellRef.current?.getBoundingClientRect();
              if (rect && rect.height > 80) {
                const bodyBottom = rect.bottom - 29;
                const bodyHeight = Math.max(200, bodyBottom - (rect.top + 36));
                setLogicGraphSplitBottomPct(
                  ((bodyBottom - event.clientY) / bodyHeight) * 100,
                );
              }
            }}
          />
          <CodeLogicDockPanel
            theme={theme}
            hostSlot="app-secondary-bottom"
            provider={sharedTerminalBridge.provider}
          />
        </div>
      )}

      {(catPetPrefs.enabled || dogPetPrefs.enabled) && (
        <PetStageOverlay
          rootRef={appShellRef}
          catPrefs={catPetPrefs}
          dogPrefs={dogPetPrefs}
          onUpdateCatPrefs={updateCatPetPrefs}
          onUpdateDogPrefs={updateDogPetPrefs}
          workspaceContext={agentWorkspaceContext}
          bridge={sharedTerminalBridge}
          sceneSignature={catPetSceneSignature}
          chaseSignal={petChaseSignal}
          onOpenTask={openLinkedTask}
          onOpenTaskResource={openTaskResource}
          onDogAlertPresenceChange={setHasDogAlert}
        />
      )}
    </main>
  );
}
