import { assertBridgeAccess, bridgeToolNames } from '../agent/cli-scope';
import { resourceReadTool } from '../agent/mcp-resources';
import { resolveWorkspaceToolNames } from '../agent/tools/workspace-routing';
import { catalogEntriesNamed } from '../agent/tools/registry';
import {
  resolveAgentFocus,
  type ReaderCompanion,
} from '../agent/workspace-focus';
import { readAgentEditorFile, useActiveAgentPage } from '../agent/active-page';
import { mapLimited } from '../performance/scheduler/map-limited';
import {
  useLayoutPreview,
  latestFrame,
  watchInteractions,
} from '../performance/scheduler/interaction-scheduler';
import { useWorkspaceRuntime } from '../performance/lifecycle/use-workspace-runtime';
import { stripDeletedNoteWikilinks } from '../knowledge/document-backlinks';
import { mindmapBranchOptions } from '../mindmap/map-style-colors';
import {
  observeMindmapViewport,
  openMindmapViewport,
  previewMindmapSpacing,
} from '../mindmap/mindmap-viewport';
import {
  publicDevelopmentContext,
  readDevelopmentContext,
  subscribeDevelopmentContext,
} from '../development/development-context';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
import { useShellResizeControls } from './useShellResizeControls';
import type { OpenGeneratedMindmapInput } from './WorkspaceStagesSection';
import type { BookReaderSectionProps } from '../ebook/BookReaderSection';
import { registerNavigationHandlers } from '../stores/navigation-bus';
import {
  closeDetachedWorkspaceWindow,
  subscribeWorkspaceDetachEvents,
  type DetachedWorkspaceEntry,
  type StandaloneWorkspaceTarget,
} from './workspace-window';
import { SEAMIND_MATH_STUDIO_CHANGED_EVENT } from '../math/domain/math-studio-types';
import { useLibraryStore } from '../stores/use-library-store';
import { useModalStore } from '../stores/use-modal-store';
import { usePreferencesStore } from '../stores/use-preferences-store';
import { useTerminalDockStore } from '../stores/use-terminal-dock-store';
import {
  selectEffectiveSecondaryWorkspace,
  useWorkspaceStore,
} from '../stores/use-workspace-store';
import katex from 'katex';
import markdownItKatex from '@vscode/markdown-it-katex';
import { paperMarkdownFormatting } from '../literature/paper-markdown';
import { Transformer } from 'markmap-lib';
import { pluginFrontmatter, pluginSourceLines } from 'markmap-lib/plugins';
import type { PureNode } from 'markmap-lib';
import { Markmap } from 'markmap-view';
import type { Markmap as MarkmapInstance } from 'markmap-view';
import {
  hydrateCodeBlocks,
  updateMarkdownCodeFence,
  updateMarkdownCodeFenceAtRange,
} from '../workbench/code-blocks';
import type {
  CodeBlockSourceRange,
  MindmapCodeBlockAgentRequest,
  MindmapCodeBlockFullscreenRequest,
} from '../workbench/code-blocks';
import {
  computeCodeBlockResultKey,
  detectMindmapPythonEnvs,
  executeMindmapCCode,
  executeMindmapPythonCode,
  normalizeCodeBlockLanguage,
  setCachedCodeBlockResult,
} from '../workbench/code-execution-service';
import type { ExcelImportConfirmPayload } from '../mindmap/MindmapExcelImportDialog';
import type { OfflineExportOptions } from '../mindmap/offline-export-types';
import type {
  AgentWorkspaceContextSnapshot,
  AgentWorkspaceSubView,
  TerminalCodeLabLanguage,
} from '../terminal/terminal-types';
import {
  getActiveLabTabSnapshot,
  subscribeActiveLabTabSnapshot,
} from '../terminal/codelab-live-bridge';
import { useLogicGraphDockState } from '../terminal/logic-graph/application/logic-graph-bus';
import type { CodeLabSourceOrigin } from '../terminal/terminal-codelab-model';
import type {
  MarkdownEditorHandle,
  MarkdownSelection,
} from '../workbench/MarkdownEditor';
import type { PreviewFootnoteJumpRequest } from '../workbench/MarkdownPreview';
import {
  appendEpubFootnoteToMarkdown,
  enhanceMarkdownFootnotesHtml,
  parseMarkdownFootnotes,
} from '../workbench/markdown-footnotes';
import {
  readKnowledgeSidebarCollapsed,
  readKnowledgeSidebarWidth,
} from '../knowledge/knowledge-sidebar-storage';
import {
  normalizeKnowledgeFolderPath,
  UNFILED_FOLDER,
} from '../knowledge/knowledge-notes';
import { normalizeKnowledgePath } from '../knowledge/knowledge-split-model';
import {
  useKnowledgeSplitWorkspace,
  type OpenKnowledgeNoteOptions,
} from '../knowledge/use-knowledge-split';
import { isDirty as isActiveDocDirty } from '../workbench/active-document';
import {
  findWikilinkTarget,
  parseWikilinkTarget,
  type KnowledgeNoteTemplate,
} from '../knowledge/knowledge-markdown';
import {
  openPlantUmlWorkspace,
  plantUmlWorkspaceEventName,
} from '../mindmap/PlantUmlWorkspace';
import type { PlantUmlEditorRequest } from '../mindmap/PlantUmlWorkspace';
import { useActiveDocument } from '../workbench/use-active-document';
import { NEW_FILE_TEMPLATES } from '../workbench/templates';
import type { NewFileKind } from '../workbench/templates';
import {
  buildYouTubeEmbedUrl,
  nextYouTubeThumbnail,
  parseYouTubeEmbedInput,
  prepareYouTubeCards,
} from '../player/youtube';
import type { YouTubePreviewSelection } from '../player/YouTubePlayerDialog';
import { installYouTubeDebugHook } from '../player/youtube-debug';
import { libraryApi } from '../library/library-api';
import { epubApi } from '../ebook/epub-api';
import { terminalApi } from '../terminal/terminal-api';
import type { MindmapMiniTreeNode } from '../mindmap/MindmapMiniTree';
import type {
  EpubChapterChangeInfo,
  EpubChapterNavigationRequest,
  EpubReaderAgentBridge,
  EpubReaderSelection,
} from '../ebook/EpubReader';
import {
  epubBookIdentity,
  epubProgressKey,
  findLibraryEpubForTask,
  findStoredCoverByBookKey,
  loadEpubAnnotations,
  loadEpubBookMetadata,
  sameEpubProgressFile,
  type EpubAnnotation,
} from '../ebook/ebook-storage';
import { agentApi } from '../agent/agent-api';
import { createAgentCapabilities } from '../agent/adapters';
import {
  applyLogicChainUpdateProposal,
  applyPublishManifestUpdateProposal,
  applyTaskUpdateProposal,
} from '../agent/mcp-proposal-applier';
import { readSeamindMcpResource } from '../agent/mcp-resources';
import {
  normalizeProposalPath,
  resolveInlineKnowledgeProposalPath,
} from '../workbench/mcp-inline-proposal';
import { createMarkdownPreviewCache } from '../workbench/markdown-preview-cache';
import { visibleKnowledgePaneCount } from '../knowledge/knowledge-split-model';
import { executeAgentTool, mcpToolSpecs } from '../agent/capabilities';
import type { PendingCliProposal } from '../agent/pending-proposal';
import type {
  AgentCapabilities,
  ProposeCodeBlockInput,
  ProposeLearningPathInput,
  ProposeNodeEditInput,
  RunMindmapCodeBlockInput,
} from '../agent/capabilities';
import type {
  ActiveKnowledgeDocumentSnapshot,
  ActiveMindmapSnapshot,
  AgentAnalysisMode,
  KnowledgeDocumentEditProposal,
  NodeEditProposal,
  LearningPathProposal,
} from '../agent/types';
import {
  buildAgentCodeBlockProposal,
  buildAgentNodeBranchProposal,
  buildAgentNodeEditProposal,
  buildLearningPathProposal,
  readAgentMindmap,
} from '../agent/proposals';
import { applyFavoritesCategorizationProposal } from '../player/FavoritesProposalDialog';
import { playerApi } from '../player/player-api';
import type { VideoInput } from '../player/types';
import type { PlayerExportedDocument } from '../player/PlayerNotePanel';
import {
  sanitizeTranscriptNoteTitle,
  type TranscriptKnowledgeExportPayload,
  type TranscriptKnowledgeExportResult,
} from '../player/transcript/export';

import {
  applyConvertNodeToCodeBlockCommand,
  applyInsertCodeBlockCommand,
  applyInsertExcelTableCommand,
  applyInsertImagesCommand,
  applyMarkdownNodeBranch,
  applyMarkdownNodeCommand,
  buildMarkdownNodeSourceMap,
  extractMarkdownCodeFences,
  findSourcePathForLine,
  getMarkdownNodeNote,
  markdownBody,
  markdownForMindmap,
  markdownForMindmapPreview,
  normalizeMindmapText,
  type MarkdownNodeSource,
} from '../mindmap/commands';
import {
  buildExcelTreeBranchMarkdown,
  buildExternalExcelFence,
  isExcelFilePath,
  shouldExternalizeExcelTable,
  type ParsedExcelWorkbook,
  type StoredExcelTablePayload,
} from '../mindmap/mindmap-excel';
import { parseNodeTableInput } from '../mindmap/mindmap-table-paste';
import { extractClipboardImageCandidate } from '../mindmap/mindmap-image-paste';
import {
  htmlToKnowledgeMarkdown,
  imageMarkdown,
} from '../knowledge/knowledge-paste';
import {
  importDocumentMedia,
  importDocumentMediaFromFile,
} from '../knowledge/document-media';
import { collectMarkdownMediaReferences } from '../knowledge/markdown-media';
import type {
  DocumentVideo,
  PlayerVideoRequest,
} from '../knowledge/document-video';
import { renderMappedMarkdown } from '../workbench/markdown-preview-source';
import { clearPdfBookData } from '../ebook/pdf-book-store';
import { clearPdfBookCover } from '../ebook/pdf-book-cover';
import { deleteEpubReadingPlan, pdfProgressKey } from '../ebook/ebook-storage';
import type { TaskCreateRequest } from '../tasks/TaskWorkspace';
import type { TaskResource } from '../tasks/types';
import { usePendingHabitCount } from '../tasks/usePendingHabitCount';
import type {
  WhiteboardEntityRef,
  WhiteboardFocusRequest,
} from '../whiteboard/whiteboard-types';
import { useFeedAudio } from '../feed/FeedAudioEngine';
import type { FeedArticle } from '../feed/types';
import {
  useGlobalMedia,
  useIsVideoStageOffscreen,
  useMiniPlayerState,
} from '../media/global-media-store';
import { readShellPane } from '../agent/page-capabilities';
import { registerWorkspaceSplitCoordinator } from '../terminal/workspace-cross-bus';
import type { TerminalWorkspaceBridge } from '../terminal/terminal-types';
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
} from '../library/library';

import {
  LAST_READER_BOOK_KEY,
  RECOVERABLE_DRAFT_KEY,
  DEFAULT_READER_SPLIT_LAYOUT,
  mindmapStyles,
  readerSplitLayoutKey,
  readReaderSplitLayout,
  readRecoverableDraft,
  readNodeSpacing,
  isEpubPath,
  isXmindPath,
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
  type ReaderSplitLayout,
  type RecoverableDraft,
} from './app-storage';
import {
  clonePureNode,
  findNavigationPath,
  findPureNodeBySourcePath,
  normalizeMindmapPureTree,
  prepareMindmapTree,
} from '../library/app-tree-utils';
import {
  matchMindmapPaths,
  readMindmapFolds,
  restoreMindmapFolds,
  revealMindmapPath,
} from '../mindmap/mindmap-view-state';
import {
  createBookKnowledgeStarter,
  createChapterKnowledgeStarter,
  resolveBookChapterKnowledgeTarget,
} from '../ebook/book-knowledge-target';
import {
  bookMindmapTitle,
  isLegacyLandmarksOnlyMindmap,
} from '../ebook/book-mindmap-target';
import {
  buildBookGalaxyGraph,
  type GalaxyNode,
} from '../ebook/book-galaxy-model';
import {
  addMarkdownNodeNoteCards,
  escapeHtmlText,
  htmlCardParserOptions,
  parseHtmlCardDefinition,
  prepareHtmlCardNodes,
  renderMarkdownToHtml,
  sanitizeNode,
  sanitizeSvgMarkup,
  type HtmlCanvasEmbedding,
  type HtmlCardDefinition,
  type HtmlPreviewSelection,
} from './app-style-utils';
import {
  addFallbackMindmapTitle,
  countKatexRenderErrors,
  errorMessage,
  findMathInNodeLabelLines,
  markdownTitle,
  markdownTitleLineIndex,
  normalizeKatexDelimiters,
} from '../mindmap/app-mindmap-utils';

import type {
  MindmapOverlaysSectionProps,
  MindmapWorkspaceSectionProps,
  PlantUmlCanvasSession,
} from '../mindmap/MindmapWorkspaceSection';
import type { WorkspaceStagesSectionProps } from './WorkspaceStagesSection';
import type { PrimaryNavRailProps } from './PrimaryNavRail';
import type { SlimUtilityBarProps } from './SlimUtilityBar';
import type { TerminalDockHostProps } from '../system/TerminalDockHost';
import type { AppStatusBarProps } from './AppStatusBar';

type CenterableMarkmap = MarkmapInstance & {
  centerNode(node: unknown): Promise<void>;
};

interface CliAgentToolRequest {
  runId?: string | null;
  requestId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export function useAppController(options?: {
  standaloneWorkspace?: StandaloneWorkspaceTarget | null;
}) {
  const standaloneWorkspace = options?.standaloneWorkspace ?? null;
  const media = useGlobalMedia();
  const miniPlayerState = useMiniPlayerState();
  const isVideoStageOffscreen = useIsVideoStageOffscreen();
  const { article: activePodcastArticle } = useFeedAudio();
  const [editorDraft, setEditorDraft] = useState<EditorDraft>(() =>
    createDraft(),
  );
  const activeWorkspace = useWorkspaceStore((s) => s.activeWorkspace);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const openedWorkspaces = useWorkspaceStore((s) => s.opened);
  const markOpened = useWorkspaceStore((s) => s.markOpened);
  const universalSplitOpen = useWorkspaceStore((s) => s.universalSplitOpen);
  const setUniversalSplitOpenAndStore = useWorkspaceStore(
    (s) => s.setUniversalSplitOpen,
  );
  const secondaryWorkspace = useWorkspaceStore((s) => s.secondaryWorkspace);
  const setSecondaryWorkspaceAndStore = useWorkspaceStore(
    (s) => s.setSecondaryWorkspace,
  );
  const universalSplitRatio = useWorkspaceStore((s) => s.universalSplitRatio);
  const focusedSplitSlot = useWorkspaceStore((s) => s.focusedSplitSlot);
  const setFocusedSplitSlot = useWorkspaceStore((s) => s.setFocusedSplitSlot);
  const navRailExpanded = useWorkspaceStore((s) => s.navRailExpanded);
  const pendingHabitCount = usePendingHabitCount();

  const readerOpened = Boolean(openedWorkspaces.reader);
  const setPlayerOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('player');
    },
    [markOpened],
  );
  const setFeedOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('feed');
    },
    [markOpened],
  );
  const setWhiteboardOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('whiteboard');
    },
    [markOpened],
  );
  const setReaderOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('reader');
    },
    [markOpened],
  );
  const setLabWorkspaceOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('lab');
    },
    [markOpened],
  );
  const setKnowledgeWorkspaceOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('knowledge');
    },
    [markOpened],
  );
  const setLiteratureOpened = useCallback(
    (v: boolean) => {
      if (v) markOpened('literature');
    },
    [markOpened],
  );

  const [whiteboardFocusRequest, setWhiteboardFocusRequest] =
    useState<WhiteboardFocusRequest | null>(null);
  const whiteboardFocusRequestIdRef = useRef(0);
  const [feedFocusArticleRequest, setFeedFocusArticleRequest] = useState<{
    id: number;
    article: FeedArticle;
  } | null>(null);
  const feedFocusRequestIdRef = useRef(0);

  const theme = usePreferencesStore((s) => s.theme);
  const mindmapStyle = usePreferencesStore((s) => s.mindmapStyle);
  const setMindmapStyle = usePreferencesStore((s) => s.setMindmapStyle);
  const nodeSpacing = usePreferencesStore((s) => s.nodeSpacing);
  const setNodeSpacing = usePreferencesStore((s) => s.setNodeSpacing);
  const activeNodeSpacing =
    nodeSpacing && typeof nodeSpacing === 'object'
      ? nodeSpacing
      : readNodeSpacing();
  const mindmapMediaBounds = usePreferencesStore((s) => s.mindmapMediaBounds);
  const setMindmapMediaBounds = usePreferencesStore(
    (s) => s.setMindmapMediaBounds,
  );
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
  const catPetPrefs = usePreferencesStore((s) => s.catPetPrefs);
  const dogPetPrefs = usePreferencesStore((s) => s.dogPetPrefs);
  const petChaseSignal = usePreferencesStore((s) => s.petChaseSignal);
  const setHasDogAlert = usePreferencesStore((s) => s.setHasDogAlert);
  const updateCatPetPrefs = usePreferencesStore((s) => s.updateCatPetPrefs);
  const updateDogPetPrefs = usePreferencesStore((s) => s.updateDogPetPrefs);
  const logicGraphDock = useLogicGraphDockState();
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
  const terminalOpen = useTerminalDockStore((s) => s.terminalOpen);
  const setTerminalOpen = useTerminalDockStore((s) => s.setTerminalOpen);
  const feedSelectedArticleIdRef = useRef<string | null>(null);
  const [feedExternalRevision, setFeedExternalRevision] = useState(0);
  const terminalFeedArticleTitle = useTerminalDockStore(
    (s) => s.terminalFeedArticleTitle,
  );
  const terminalHeight = useTerminalDockStore((s) => s.terminalHeight);
  useEffect(watchInteractions, []);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const resize = latestFrame<number>(setViewportWidth);
    // Native CSS handles continuous sizing. Re-render the shell only at a
    // docking breakpoint or once the burst settles for gesture hit testing.
    const tier = (w: number) =>
      w >= 1400 ? 3 : w >= 1250 ? 2 : w >= 1080 ? 1 : 0;
    let previous = tier(window.innerWidth);
    let timer: number | undefined;
    const onResize = () => {
      const next = tier(window.innerWidth);
      window.clearTimeout(timer);
      if (next !== previous) resize.update(window.innerWidth);
      previous = next;
      timer = window.setTimeout(() => resize.update(window.innerWidth), 140);
    };
    window.addEventListener('resize', onResize);
    return () => {
      resize.cancel();
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  const terminalDock = useTerminalDockStore((s) => s.terminalDock);
  const setTerminalDock = useTerminalDockStore((s) => s.setTerminalDock);
  useEffect(() => {
    // 订阅页与知识库/思维导图页默认把终端停靠到右侧（与 LLM 并行）；用户仍可在终端中手动移回底部。
    if (
      activeWorkspace === 'feed' ||
      activeWorkspace === 'mindmap' ||
      activeWorkspace === 'knowledge'
    ) {
      setTerminalDock('right', false);
    }
  }, [activeWorkspace, setTerminalDock]);
  const terminalWidth = useTerminalDockStore((s) => s.terminalWidth);
  const terminalCommandConfirmation = useTerminalDockStore(
    (s) => s.terminalCommandConfirmation,
  );
  const setTerminalCommandConfirmation = useTerminalDockStore(
    (s) => s.setTerminalCommandConfirmation,
  );
  const pendingTerminalCommand = useTerminalDockStore(
    (s) => s.pendingTerminalCommand,
  );
  const setPendingTerminalCommand = useTerminalDockStore(
    (s) => s.setPendingTerminalCommand,
  );
  const pendingTerminalRawInput = useTerminalDockStore(
    (s) => s.pendingTerminalRawInput,
  );
  const setPendingTerminalRawInput = useTerminalDockStore(
    (s) => s.setPendingTerminalRawInput,
  );
  const runnerTerminalOpen = useTerminalDockStore((s) => s.runnerTerminalOpen);
  const setRunnerTerminalOpen = useTerminalDockStore(
    (s) => s.setRunnerTerminalOpen,
  );
  const pendingRunnerCommand = useTerminalDockStore(
    (s) => s.pendingRunnerCommand,
  );
  const setPendingRunnerCommand = useTerminalDockStore(
    (s) => s.setPendingRunnerCommand,
  );
  const pendingRunnerRawInput = useTerminalDockStore(
    (s) => s.pendingRunnerRawInput,
  );
  const setPendingRunnerRawInput = useTerminalDockStore(
    (s) => s.setPendingRunnerRawInput,
  );
  const terminalSplitRatio = useTerminalDockStore((s) => s.terminalSplitRatio);
  const setTerminalSplitRatio = useTerminalDockStore(
    (s) => s.setTerminalSplitRatio,
  );
  const terminalCommandResultsRef = useRef(
    new Map<string, (output: string) => void>(),
  );
  const aiCollapsed = usePreferencesStore((s) => s.aiCollapsed);
  const setAiCollapsed = usePreferencesStore((s) => s.setAiCollapsed);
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
  const [pdfBookReader, setPdfBookReader] = useState<
    (PdfBookDocument & { examPage?: number; requestId?: number }) | null
  >(null);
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
  const knowledgeGraphOpen = useWorkspaceStore((s) => s.knowledgeGraphOpen);
  const feedSection = useWorkspaceStore((s) => s.feedSection);
  const detachedWorkspaces = useWorkspaceStore((s) => s.detachedWorkspaces);
  const clearWorkspaceDetached = useWorkspaceStore(
    (s) => s.clearWorkspaceDetached,
  );
  const isWorkspaceDetached = useCallback(
    (ws: ActiveWorkspace) => {
      if (standaloneWorkspace) return false;
      if (ws === 'knowledge') {
        return Boolean(
          knowledgeGraphOpen
            ? detachedWorkspaces.relations
            : detachedWorkspaces.knowledge,
        );
      }
      if (ws === 'feed') {
        return Boolean(
          feedSection === 'podcasts'
            ? detachedWorkspaces.podcasts
            : detachedWorkspaces.feed,
        );
      }
      return Boolean(detachedWorkspaces[ws]);
    },
    [detachedWorkspaces, feedSection, knowledgeGraphOpen, standaloneWorkspace],
  );
  const effectiveSecondaryWorkspace: ActiveWorkspace | null =
    standaloneWorkspace
      ? null
      : selectEffectiveSecondaryWorkspace({
          universalSplitOpen,
          activeWorkspace,
          secondaryWorkspace,
        });
  const universalSplitActive = Boolean(effectiveSecondaryWorkspace);
  const isWorkspaceVisible = useCallback(
    (ws: ActiveWorkspace) =>
      !isWorkspaceDetached(ws) &&
      (activeWorkspace === ws || effectiveSecondaryWorkspace === ws),
    [activeWorkspace, effectiveSecondaryWorkspace, isWorkspaceDetached],
  );
  useWorkspaceRuntime(
    isWorkspaceVisible(activeWorkspace) ? activeWorkspace : null,
    effectiveSecondaryWorkspace &&
      isWorkspaceVisible(effectiveSecondaryWorkspace)
      ? effectiveSecondaryWorkspace
      : null,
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

  useEffect(() => {
    if (standaloneWorkspace) return;
    return registerWorkspaceSplitCoordinator({
      openSplitPair: (primary, secondary) => {
        useWorkspaceStore.getState().openSplitPair(primary, secondary);
      },
      openInSecondaryPane: (target) => {
        useWorkspaceStore.getState().openInSecondaryPane(target);
      },
    });
  }, [standaloneWorkspace]);
  const readerSplitActive =
    !universalSplitActive &&
    activeWorkspace === 'reader' &&
    readerSplitOpen &&
    Boolean(epubReader);
  const mindmapVisible = isWorkspaceVisible('mindmap') || readerSplitActive;
  const [readerFocus, setReaderFocus] = useState<'reader' | ReaderCompanion>(
    'reader',
  );
  const readerKnowledgeActive =
    !universalSplitActive &&
    activeWorkspace === 'reader' &&
    readerKnowledgeOpen &&
    Boolean(epubReader);
  useEffect(() => {
    if (!readerSplitActive && !readerKnowledgeActive) setReaderFocus('reader');
  }, [readerSplitActive, readerKnowledgeActive]);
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
  const renderedMindmapRef = useRef<{
    markdown: string;
    sources: Map<string, MarkdownNodeSource>;
    folds: Map<string, number>;
    data: PureNode;
    focusPath: string | null;
  } | null>(null);
  const pendingMindmapRevealRef = useRef<{
    markdown: string;
    lineIndex: number;
  } | null>(null);
  const pendingMindmapCenterPathRef = useRef<string | null>(null);
  const splitLayoutDragRef = useRef<'wide' | 'narrow' | null>(null);
  const appShellRef = useRef<HTMLDivElement>(null);
  const epubRestoreAttemptedRef = useRef(false);
  const bookDropKind = useModalStore((s) => s.bookDropKind);
  const setBookDropKind = useModalStore((s) => s.setBookDropKind);
  const [bookImportResetPending, setBookImportResetPending] = useState(false);
  const [libraryError, setLibraryError] = useState('');
  // Write save status directly into Zustand without subscribing useAppController
  // so 80+ status updates never trigger root-level cascade re-renders.
  const setSaveMessage = useCallback(
    (next: string | ((prev: string) => string)) => {
      const store = useLibraryStore.getState();
      const resolved =
        typeof next === 'function' ? next(store.saveMessage) : next;
      if (resolved !== store.saveMessage) {
        store.setSaveMessage(resolved);
      }
    },
    [],
  );
  const saveMessage = '';
  const [recoverableDraft, setRecoverableDraft] =
    useState<RecoverableDraft | null>(readRecoverableDraft);
  const historyOpen = useModalStore((s) => s.historyOpen);
  const setHistoryOpen = useModalStore((s) => s.setHistoryOpen);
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
  const categoryDialogOpen = useModalStore((s) => s.categoryDialogOpen);
  const setCategoryDialogOpen = useModalStore((s) => s.setCategoryDialogOpen);
  const categoryDraft = useModalStore((s) => s.categoryDraft);
  const setCategoryDraft = useModalStore((s) => s.setCategoryDraft);
  const providerSettings = usePreferencesStore((s) => s.providerSettings);
  const setProviderSettings = usePreferencesStore((s) => s.setProviderSettings);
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
  const generationDialogOpen = useModalStore((s) => s.generationDialogOpen);
  const setGenerationDialogOpen = useModalStore(
    (s) => s.setGenerationDialogOpen,
  );
  const settingsOpen = useModalStore((s) => s.settingsOpen);
  const setSettingsOpen = useModalStore((s) => s.setSettingsOpen);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const apiKeySaved = usePreferencesStore((s) => s.apiKeySaved);
  const setApiKeySaved = usePreferencesStore((s) => s.setApiKeySaved);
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
  const [playerOpenTaskVideoRequest, setPlayerOpenTaskVideoRequest] =
    useState<PlayerVideoRequest | null>(null);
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
  const effectiveSecondaryWorkspaceRef = useRef(effectiveSecondaryWorkspace);
  effectiveSecondaryWorkspaceRef.current = effectiveSecondaryWorkspace;
  const applyKnowledgeDocumentProposalRef = useRef<
    | ((
        proposal: KnowledgeDocumentEditProposal,
      ) => Promise<{ ok: boolean; message: string; savedPath?: string }>)
    | null
  >(null);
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
  const developmentContext = useSyncExternalStore(
    subscribeDevelopmentContext,
    readDevelopmentContext,
    () => null,
  );
  const knowledgeSplitRef = useRef(knowledgeSplit);
  knowledgeSplitRef.current = knowledgeSplit;
  const activeDocument = workbench.active;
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
    if (
      !isWorkspaceVisible('reader') ||
      !galaxyViewActive ||
      !epubReader ||
      !librarySnapshot
    )
      return;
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
      const entries = await mapLimited(
        bookDocs,
        4,
        async (doc) => {
          try {
            const opened = await libraryApi.openDocument({
              relativePath: doc.relativePath,
            });
            return [doc.relativePath, opened.markdown] as const;
          } catch {
            return null;
          }
        },
        () => cancelled,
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
  }, [galaxyViewActive, epubReader, librarySnapshot, isWorkspaceVisible]);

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

  useLayoutEffect(() => {
    media.setWorkspace(activeWorkspace, effectiveSecondaryWorkspace);
    media.setPodcastSectionVisible(feedSection === 'podcasts');
  }, [media, activeWorkspace, effectiveSecondaryWorkspace, feedSection]);

  useEffect(() => {
    if (isWorkspaceVisible('player')) markOpened('player');
    if (isWorkspaceVisible('feed')) markOpened('feed');
    if (isWorkspaceVisible('browser')) markOpened('browser');
    if (isWorkspaceVisible('whiteboard')) markOpened('whiteboard');
    if (isWorkspaceVisible('reader')) markOpened('reader');
    if (isWorkspaceVisible('knowledge')) markOpened('knowledge');
    if (isWorkspaceVisible('editor')) markOpened('editor');
    if (isWorkspaceVisible('lab')) markOpened('lab');
    if (isWorkspaceVisible('agent')) markOpened('agent');
    if (isWorkspaceVisible('terminal')) markOpened('terminal');
    if (isWorkspaceVisible('tasks')) markOpened('tasks');
    if (isWorkspaceVisible('literature')) markOpened('literature');
  }, [isWorkspaceVisible, markOpened]);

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
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeWorkspace,
    effectiveSecondaryWorkspace,
    universalSplitActive,
    navRailExpanded,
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
    instance.md.use(paperMarkdownFormatting);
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
        const sourceLinesAttr = token.map
          ? ` data-seamind-source-lines="${token.map[0]}:${token.map[1]}"`
          : '';
        return `<h6 data-seamind-card="html" data-seamind-asset-id="${escapeHtmlText(card.assetId)}" data-seamind-entry-path="${escapeHtmlText(card.entryPath)}" data-seamind-title="${escapeHtmlText(card.title)}" data-seamind-width="${card.width}" data-seamind-height="${card.height}"${sourceLinesAttr}>${escapeHtmlText(card.title)}</h6>\n`;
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
    () =>
      normalizeKatexDelimiters(markdownForMindmapPreview(editorDraft.markdown)),
    [editorDraft.markdown],
  );
  const mindmapPreviewVisible =
    isWorkspaceVisible('mindmap') || readerSplitActive;
  const markdownPreviewHtml = useMemo(() => {
    if (!mindmapPreviewVisible) return '';
    const source = markdownPreviewSource;
    if (!source.trim()) return '<p>暂无 Markdown 内容</p>';
    const rendered = renderMarkdownToHtml(transformer.md, source);
    return sanitizeNode(
      { content: rendered, children: [] },
      { allowMarkdownImages: true },
    ).content;
  }, [markdownPreviewSource, mindmapPreviewVisible, transformer]);
  const renderDocumentPreview = useMemo(() => {
    const cache = createMarkdownPreviewCache((markdown: string) => {
      const source = normalizeKatexDelimiters(markdownBody(markdown));
      const { footnotes, bodyWithoutDefinitions } = parseMarkdownFootnotes(
        source,
        { preserveBodyLines: true },
      );
      if (!bodyWithoutDefinitions.trim() && footnotes.length === 0) {
        return { html: '<p>暂无 Markdown 内容</p>', source };
      }
      const renderedBody = bodyWithoutDefinitions.trim()
        ? renderMappedMarkdown(transformer.md, bodyWithoutDefinitions)
        : '';
      const paperBody = /^> 本地 MinerU 结构化解析/m.test(
        bodyWithoutDefinitions,
      )
        ? renderedBody.replace(
            /<table(?=[\s>])/g,
            '<table class="paper-article-table"',
          )
        : renderedBody;
      const sanitizedBody = sanitizeNode(
        { content: paperBody, children: [] },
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
    });
    return cache.render;
  }, [transformer]);
  const historyPreviewHtml = useMemo(() => {
    if (!historyPreview?.markdown.trim())
      return '<p>此版本没有 Markdown 内容。</p>';
    const rendered = renderMarkdownToHtml(
      transformer.md,
      normalizeKatexDelimiters(
        markdownForMindmapPreview(historyPreview.markdown),
      ),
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
    if (!next.relativePath || current.relativePath !== next.relativePath) {
      renderedMindmapRef.current = null;
    }
    pendingMindmapRevealRef.current = null;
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
      revealNode?: boolean;
      title?: string;
    } = {},
  ) => {
    if (markdown === draftRef.current.markdown) return;
    pendingMindmapRevealRef.current =
      options.revealNode && options.lineIndex !== undefined
        ? { markdown, lineIndex: options.lineIndex }
        : null;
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
      setCanvasNodeContextMenu(null);
      if (operation === 'delete') setActiveMapPath(null);
      applyMarkdownFromCanvas(command.markdown, {
        lineIndex: command.lineIndex,
        focus: false,
        revealNode: operation !== 'delete',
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
        revealNode: true,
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
      const { generateOfflineMindmapHtml } =
        await import('../mindmap/offline-export');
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

  const focus = resolveAgentFocus({
    primary: activeWorkspace,
    secondary: effectiveSecondaryWorkspace,
    focusedSlot: focusedSplitSlot,
    isVisible: isWorkspaceVisible,
    readerFocus,
    readerCompanions: [
      ...(readerKnowledgeActive ? ['knowledge' as const] : []),
      ...(readerSplitActive ? ['mindmap' as const] : []),
    ],
  });
  const { targetWorkspace, visibleWorkspaces } = focus;
  const primaryPage = useActiveAgentPage(
    isWorkspaceVisible(activeWorkspace) ? activeWorkspace : null,
  );
  const secondaryPage = useActiveAgentPage(
    effectiveSecondaryWorkspace &&
      isWorkspaceVisible(effectiveSecondaryWorkspace)
      ? effectiveSecondaryWorkspace
      : null,
  );
  const pageFor = (ws: ActiveWorkspace) => {
    if (ws === 'reader' && (epubReader || pdfBookReader)) return null;
    if (ws === 'knowledge' && readerKnowledgeActive && galaxyViewActive)
      return { label: '全书星系', subView: 'graph' as const };
    return ws === activeWorkspace
      ? primaryPage
      : ws === effectiveSecondaryWorkspace
        ? secondaryPage
        : null;
  };
  const agentDoc = readerKnowledgeActive
    ? activeDocument?.kind === 'doc' && !galaxyViewActive
      ? activeDocument
      : null
    : isWorkspaceVisible('knowledge') &&
        !knowledgeSplit.splitState.showHomeOverview &&
        !pageFor('knowledge')?.subView
      ? knowledgeSplit.focusedDocument
      : null;
  const subViewFor = (ws: ActiveWorkspace): AgentWorkspaceSubView => {
    const page = pageFor(ws);
    if (page?.subView) return page.subView;
    if (ws === 'knowledge') return agentDoc ? 'doc' : 'overview';
    if (ws === 'mindmap') return 'mindmap';
    if (ws === 'lab')
      return activeLabTabSnapshot?.mode === 'er' ? 'er' : 'notebook';
    if (ws === 'reader')
      return pdfBookReader ? 'pdf' : epubReader ? 'epub' : 'shelf';
    return ws === 'terminal' ? 'shell' : 'default';
  };
  const focusedDoc = targetWorkspace === 'knowledge' ? agentDoc : null;
  const docLineCount = useMemo(() => {
    if (!focusedDoc?.source) return 0;
    const source = focusedDoc.source;
    let count = 1;
    for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1))
      count++;
    return count;
  }, [focusedDoc?.source]);
  const agentWorkspaceContext: AgentWorkspaceContextSnapshot = {
    ...focus,
    targetSubView: targetWorkspace ? subViewFor(targetWorkspace) : 'default',
    visibleSubViews: Object.fromEntries(
      visibleWorkspaces.map((ws) => [ws, subViewFor(ws)]),
    ),
    activePage: targetWorkspace ? pageFor(targetWorkspace) : null,
    activeDevelopment:
      targetWorkspace === 'development'
        ? publicDevelopmentContext(developmentContext)
        : null,
    activeKnowledgeDoc: focusedDoc
      ? {
          title: focusedDoc.title,
          relativePath: focusedDoc.relativePath ?? null,
          category: focusedDoc.category || '我的笔记',
          charCount: focusedDoc.source.length,
          lineCount: docLineCount,
          openTabs: readerKnowledgeActive
            ? []
            : knowledgeSplit.splitState.tabs.map((tab) => ({
                title: tab.title,
                relativePath: tab.path,
                active: tab.path === focusedDoc.relativePath,
              })),
        }
      : null,
    activeMindmap:
      targetWorkspace === 'mindmap' && editorDraft.title
        ? {
            title: editorDraft.title,
            relativePath: editorDraft.relativePath ?? null,
          }
        : null,
    activeLab: targetWorkspace === 'lab' ? activeLabTabSnapshot : null,
    activeBook:
      targetWorkspace !== 'reader'
        ? null
        : pdfBookReader
          ? {
              title: pdfBookReader.title,
              relativePath: pdfBookReader.relativePath,
              kind: 'pdf',
            }
          : epubReader
            ? {
                title: epubReader.title,
                relativePath: epubReader.relativePath,
                kind: 'epub',
                chapterLabel: currentEpubChapter?.chapterLabel,
              }
            : null,
  };
  const agentWorkspaceContextRef = useRef(agentWorkspaceContext);
  agentWorkspaceContextRef.current = agentWorkspaceContext;
  const agentDocRef = useRef(agentDoc);
  agentDocRef.current = agentDoc;

  const agentCapabilities: AgentCapabilities = createAgentCapabilities({
    feed: {
      getWorkspace: () =>
        agentWorkspaceContextRef.current.visibleWorkspaces.includes('feed')
          ? 'feed'
          : 'agent',
      getSelectedArticleId: () => feedSelectedArticleIdRef.current,
      notifySubscriptionsChanged: () =>
        setFeedExternalRevision((revision) => revision + 1),
    },
    reader: {
      getWorkspace: () =>
        agentWorkspaceContextRef.current.visibleWorkspaces.includes('reader')
          ? 'reader'
          : 'agent',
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
      getLibrarySnapshot: () => librarySnapshotRef.current,
      getWorkspaceState: () => ({
        activeWorkspace: activeWorkspaceRef.current,
        ...agentWorkspaceContextRef.current,
      }),
      readCurrentKnowledgeDocument:
        (): ActiveKnowledgeDocumentSnapshot | null => {
          const ks = knowledgeSplitRef.current;
          const doc = agentDocRef.current;
          if (!doc) return null;
          return {
            title: doc.title,
            relativePath: doc.relativePath ?? null,
            category: doc.category || '我的笔记',
            kind: 'doc',
            markdown: doc.source,
            dirty: doc.revision !== doc.savedRevision,
            openTabs: readerKnowledgeActive
              ? []
              : ks.splitState.tabs.map((tab) => ({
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
  agentCapabilities.readTerminalPane = readShellPane;
  agentCapabilities.readCurrentEditorFile = readAgentEditorFile;
  agentCapabilitiesRef.current = agentCapabilities;

  const currentSubView = agentWorkspaceContext.targetSubView;
  const bridgeNames = useMemo(
    () =>
      new Set(
        bridgeToolNames(
          resolveWorkspaceToolNames(targetWorkspace ?? 'agent', currentSubView),
        ),
      ),
    [targetWorkspace, currentSubView],
  );
  const bridgeNamesRef = useRef(bridgeNames);
  bridgeNamesRef.current = bridgeNames;
  useEffect(() => {
    if (standaloneWorkspace) return;
    let cancelled = false;
    const specs = mcpToolSpecs(catalogEntriesNamed([...bridgeNames]));
    mcpToolChain.current = mcpToolChain.current
      .catch(() => undefined)
      .then(() =>
        cancelled ? undefined : agentApi.setBridgeTools({ tools: specs }),
      )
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
  }, [bridgeNames, standaloneWorkspace]);

  useEffect(() => {
    if (standaloneWorkspace) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    let unlistenResource: (() => void) | undefined;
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
          assertBridgeAccess(
            name,
            event.payload.runId,
            bridgeNamesRef.current,
            capabilities.getWorkspaceState?.(),
          );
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
              execution.readerChapterProposal ||
              execution.knowledgeDocumentProposal ||
              execution.logicChainProposal ||
              execution.publishManifestProposal ||
              execution.taskUpdateProposal ||
              execution.terminalCommandProposal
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
          if (execution.knowledgeDocumentProposal) {
            const docProposal = execution.knowledgeDocumentProposal;
            if (
              docProposal.mode !== 'create_copy' &&
              (activeWorkspaceRef.current === 'knowledge' ||
                effectiveSecondaryWorkspaceRef.current === 'knowledge') &&
              docProposal.targetRelativePath
            ) {
              const ks = knowledgeSplitRef.current;
              const targetNorm = normalizeProposalPath(
                docProposal.targetRelativePath,
              );
              const visibleCount = visibleKnowledgePaneCount(
                ks.splitState.splitMode,
              );
              const visiblePaths = ks.splitState.panePaths.slice(
                0,
                visibleCount,
              );
              const alreadyVisible = visiblePaths.some(
                (p) =>
                  Boolean(p && ks.documentsByPath[p]) &&
                  normalizeProposalPath(p) === targetNorm,
              );
              if (!alreadyVisible) {
                const matchedDoc = librarySnapshotRef.current?.documents.find(
                  (doc) =>
                    doc.kind !== 'mindmap' &&
                    normalizeProposalPath(doc.relativePath) === targetNorm,
                );
                if (matchedDoc) {
                  void ks.openNote(matchedDoc, { focusExistingPane: true });
                }
              }
            }
            const pending: PendingCliProposal = {
              kind: 'knowledge-document',
              requestId,
              proposal: docProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            return;
          }
          if (execution.logicChainProposal) {
            const pending: PendingCliProposal = {
              kind: 'logic-chain',
              requestId,
              proposal: execution.logicChainProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            return;
          }
          if (execution.publishManifestProposal) {
            const pending: PendingCliProposal = {
              kind: 'publish-manifest',
              requestId,
              proposal: execution.publishManifestProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            return;
          }
          if (execution.taskUpdateProposal) {
            const pending: PendingCliProposal = {
              kind: 'task-update',
              requestId,
              proposal: execution.taskUpdateProposal,
            };
            pendingCliProposalRef.current = pending;
            setPendingCliProposal(pending);
            setPendingCliError('');
            return;
          }
          if (execution.terminalCommandProposal) {
            const pending: PendingCliProposal = {
              kind: 'terminal-command',
              requestId,
              proposal: execution.terminalCommandProposal,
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

    void listen<{ requestId: string; uri: string; runId?: string | null }>(
      'seamind-cli-resource-request',
      async (event) => {
        const { requestId, uri } = event.payload;
        const capabilities = agentCapabilitiesRef.current;
        if (!capabilities) {
          await agentApi
            .resolveBridgeResource({
              requestId,
              result: {},
              error: 'Seamind 能力尚未初始化。',
            })
            .catch(() => undefined);
          return;
        }
        try {
          assertBridgeAccess(
            resourceReadTool(uri),
            event.payload.runId,
            bridgeNamesRef.current,
            capabilities.getWorkspaceState?.(),
          );
          const result = await readSeamindMcpResource(uri, capabilities);
          await agentApi.resolveBridgeResource({
            requestId,
            result: result as unknown as Record<string, unknown>,
            error: null,
          });
        } catch (caught) {
          await agentApi
            .resolveBridgeResource({
              requestId,
              result: {},
              error:
                caught instanceof Error
                  ? caught.message
                  : '读取 MCP 资源失败。',
            })
            .catch(() => undefined);
        }
      },
    )
      .then((stop) => {
        if (alive) unlistenResource = stop;
        else stop();
      })
      .catch((error: unknown) => {
        console.error(
          'Unable to listen for Seamind MCP resource requests',
          error,
        );
      });

    return () => {
      alive = false;
      unlisten?.();
      unlistenResource?.();
    };
  }, [standaloneWorkspace]);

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
              : pending.kind === 'knowledge-document'
                ? '用户取消了知识库文档修改提案；文档没有变化。'
                : pending.kind === 'logic-chain'
                  ? '用户取消了文档逻辑导图变更提案；逻辑链没有变化。'
                  : pending.kind === 'publish-manifest'
                    ? '用户取消了知识发布清单变更提案；未做任何改动。'
                    : pending.kind === 'task-update'
                      ? '用户取消了任务中心变更提案；任务没有变化。'
                      : pending.kind === 'terminal-command'
                        ? '用户取消了终端命令执行提案。'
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

      if (pending.kind === 'knowledge-document') {
        const applyDoc = applyKnowledgeDocumentProposalRef.current;
        if (!applyDoc) {
          throw new Error('知识库文档写入通道尚未就绪。');
        }
        const outcome = await applyDoc(pending.proposal);
        if (!outcome.ok) {
          throw new Error(outcome.message || '写入知识库文档失败。');
        }
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [{ type: 'text', text: outcome.message }],
              structuredContent: {
                status: 'applied',
                permission: 'user_approval',
                mode: pending.proposal.mode,
                targetTitle: pending.proposal.targetTitle,
                savedPath:
                  outcome.savedPath ?? pending.proposal.targetRelativePath,
              },
            },
            error: null,
          })
          .catch(() => undefined);
        return;
      }

      if (pending.kind === 'logic-chain') {
        const outcome = applyLogicChainUpdateProposal(pending.proposal);
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        setSaveMessage(outcome.text);
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [{ type: 'text', text: outcome.text }],
              structuredContent: {
                permission: 'user_approval',
                ...outcome.structuredContent,
              },
            },
            error: null,
          })
          .catch(() => undefined);
        return;
      }

      if (pending.kind === 'publish-manifest') {
        const outcome = applyPublishManifestUpdateProposal(pending.proposal);
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        setSaveMessage(outcome.text);
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [{ type: 'text', text: outcome.text }],
              structuredContent: {
                permission: 'user_approval',
                ...outcome.structuredContent,
              },
            },
            error: null,
          })
          .catch(() => undefined);
        return;
      }

      if (pending.kind === 'task-update') {
        const outcome = await applyTaskUpdateProposal(pending.proposal);
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        setSaveMessage(outcome.text);
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [{ type: 'text', text: outcome.text }],
              structuredContent: {
                permission: 'user_approval',
                ...outcome.structuredContent,
              },
            },
            error: null,
          })
          .catch(() => undefined);
        return;
      }

      if (pending.kind === 'terminal-command') {
        const cmd = pending.proposal.command;
        const paneIndex = pending.proposal.paneIndex;
        pendingCliProposalRef.current = null;
        setPendingCliProposal(null);
        await agentApi
          .resolveBridge({
            requestId: pending.requestId,
            result: {
              content: [
                {
                  type: 'text',
                  text: `用户已确认终端命令（窗格 #${paneIndex}）：${cmd}`,
                },
              ],
              structuredContent: {
                status: 'approved',
                permission: 'user_approval',
                paneIndex,
                command: cmd,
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

  const createNewDocument = async (targetFolder?: string) => {
    if (!leavePlantUmlSession()) return;
    if (!(await workbench.controller.leave())) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    const revision = draftRef.current.revision + 1;
    const explicitFolder =
      typeof targetFolder === 'string' ? targetFolder.trim() : '';
    const category = explicitFolder || categoryFilter || '未分类';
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

  const importXmindPaths = async (paths: string[], targetFolder?: string) => {
    const xmindPaths = paths.filter(isXmindPath);
    if (xmindPaths.length === 0) {
      setLibraryError('请选择至少一个 .xmind 思维导图文件。');
      return;
    }
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再导入 XMind 文件。');
      return;
    }
    if (libraryBusy || epubImportInFlightRef.current) {
      setLibraryError('文件库正在处理其他操作，请稍后再导入 XMind。');
      return;
    }
    if (!(await prepareForEpubImport())) return;

    const category =
      (typeof targetFolder === 'string' && targetFolder.trim()) ||
      categoryFilter ||
      '未分类';

    setLibraryBusy(true);
    setLibraryError('');
    setSaveMessage(`正在解析 ${xmindPaths.length} 个 XMind 文件…`);
    try {
      const result = await libraryApi.importXmindFiles({
        filePaths: xmindPaths,
        category,
      });
      await loadLibrary(false);
      if (result.importedDocuments[0]) {
        await openMap(result.importedDocuments[0]);
      }
      setActiveWorkspace('mindmap');
      const warnSuffix = result.warnings[0]
        ? `（提示：${result.warnings[0]}）`
        : '';
      setSaveMessage(
        `已从 ${result.fileCount} 个 XMind 文件导入 ${result.sheetCount} 份导图到「${category}」${warnSuffix}`,
      );
    } catch (error) {
      setLibraryError(errorMessage(error, '导入 XMind 文件失败'));
      setSaveMessage('XMind 导入失败');
    } finally {
      setLibraryBusy(false);
    }
  };

  const importXmind = async (targetFolder?: string) => {
    try {
      const selected = await openDialog({
        multiple: true,
        title: '导入 XMind 思维导图（支持多选）',
        filters: [{ name: 'XMind 思维导图', extensions: ['xmind'] }],
      });
      const paths = Array.isArray(selected)
        ? selected.filter((p): p is string => typeof p === 'string')
        : typeof selected === 'string'
          ? [selected]
          : [];
      if (paths.length === 0) return;
      await importXmindPaths(paths, targetFolder);
    } catch (error) {
      setLibraryError(errorMessage(error, '选择 XMind 文件失败'));
    }
  };

  epubDropHandlerRef.current = (paths) => {
    if (classifyBookDrop(paths, activeWorkspace === 'reader') === 'books') {
      bookShelfDropHandlerRef.current(paths);
      return;
    }
    const xmindPaths = paths.filter(isXmindPath);
    if (xmindPaths.length > 0 && !paths.some(isEpubPath)) {
      void importXmindPaths(xmindPaths);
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
    if (resource.kind === 'doc') {
      const targetPath = resource.relativePath || resource.resourceId;
      const openedDoc = await libraryApi.openDocument({
        relativePath: targetPath,
      });
      openKnowledgeWorkspaceNote(openedDoc.document);
      return true;
    }
    if (resource.kind === 'mindmap') {
      const targetPath = resource.relativePath || resource.resourceId;
      const opened = await openMap(
        { relativePath: targetPath, kind: 'doc' },
        { asMindmap: true },
      );
      if (opened) setActiveWorkspace('mindmap');
      return opened;
    }
    if (resource.kind === 'math') {
      setActiveWorkspace('math');
      return true;
    }
    if (resource.kind === 'literature') {
      setActiveWorkspace('literature');
      return true;
    }
    if (resource.kind === 'codelab') {
      setActiveWorkspace('terminal');
      return true;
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

  const openDocumentVideoInPlayer = (
    workspace: ActiveWorkspace,
    video: DocumentVideo,
    title: string,
  ) => {
    taskRequestIdRef.current += 1;
    setPlayerOpenTaskVideoRequest({
      id: taskRequestIdRef.current,
      video,
      title,
    });
    useWorkspaceStore.getState().openSplitPair(workspace, 'player');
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

  const createMindmapCategory = async (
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
        kind: 'mindmap',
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
    const { noteTarget, headingTarget } = parseWikilinkTarget(cleanTarget);
    const documents = librarySnapshotRef.current?.documents ?? [];
    const found = findWikilinkTarget(
      noteTarget || options?.sourcePath || '',
      documents,
    );
    const location =
      options?.location ??
      (headingTarget
        ? { kind: 'anchor' as const, anchor: headingTarget }
        : undefined);
    const inKnowledge =
      activeWorkspace === 'knowledge' ||
      Boolean(
        options?.sourcePath &&
        knowledgeSplit.documentsByPath[
          normalizeKnowledgePath(options.sourcePath)
        ],
      );
    if (found?.kind === 'doc') {
      if (inKnowledge) {
        await openKnowledgeWorkspaceNote(found, {
          ...options,
          location,
          focusExistingPane: true,
        });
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
    if (!noteTarget || options?.allowCreate === false) {
      setLibraryError(
        noteTarget
          ? `未找到「${noteTarget}」，可在双链面板选择新建或修改目标路径。`
          : '请先打开锚点所属文档。',
      );
      return;
    }
    const normalizedTargetPath = noteTarget.replaceAll('\\', '/').trim();
    const targetSegments = normalizedTargetPath.split('/').filter(Boolean);
    const rawTargetLeaf = targetSegments.at(-1) ?? normalizedTargetPath;
    const targetFolder =
      targetSegments.length > 1 ? targetSegments.slice(0, -1).join('/') : '';
    const newTitle = rawTargetLeaf.replace(/\.md$/i, '').trim();
    const normalizedTitle = newTitle.toLowerCase();
    if (
      !newTitle ||
      /[<>:"/\\|?*#[\]]/.test(newTitle) ||
      documents.some(
        (doc) =>
          (!targetFolder ||
            (doc.category || '').trim().toLowerCase() ===
              targetFolder.toLowerCase()) &&
          (doc.title.trim().toLowerCase() === normalizedTitle ||
            doc.relativePath
              .split(/[/\\]/)
              .at(-1)
              ?.replace(/\.md$/i, '')
              .toLowerCase() === normalizedTitle),
      )
    ) {
      setLibraryError('请用文件完整路径指定已有笔记，或从正文选区新建笔记。');
      return;
    }
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再创建双链笔记。');
      return;
    }
    if (!leavePlantUmlSession()) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    if (inKnowledge) {
      const currentCategory =
        targetFolder ||
        knowledgeSplit.focusedDocument?.category ||
        categoryFilter ||
        '未分类';
      await knowledgeSplit.createNote({
        category: currentCategory,
        title: newTitle,
        source: `# ${newTitle}\n\n`,
        split: options?.split,
      });
      return;
    }
    const currentCategory =
      targetFolder ||
      workbench.controller.getState()?.category ||
      categoryFilter ||
      '未分类';
    await workbench.controller.createCustomDocument({
      kind: 'doc',
      category: currentCategory,
      title: newTitle,
      source: `# ${newTitle}\n\n`,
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
  const createFileOfKind = async (kind: NewFileKind, targetFolder?: string) => {
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再新建文件。');
      return;
    }
    if (!leavePlantUmlSession()) return;
    if (draftRef.current.dirty && !(await saveDraft())) return;
    const explicitFolder =
      typeof targetFolder === 'string' ? targetFolder.trim() : '';
    const category = explicitFolder || categoryFilter || '未分类';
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

  const openLibraryPdfBook = (book: PdfBookDocument, examPage?: number) => {
    if (!leavePlantUmlSession()) return;
    readerOpenSequenceRef.current += 1;
    epubRestoreAttemptedRef.current = true;
    setEpubReader(null);
    setPdfBookReader(
      examPage
        ? { ...book, examPage, requestId: readerOpenSequenceRef.current }
        : book,
    );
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
        deleteEpubReadingPlan(pdfProgressKey(book));
        void clearPdfBookCover(snapshot.rootPath, book.relativePath);
      }
    }
    if (pdfBookReader?.relativePath === book.relativePath) {
      setPdfBookReader(null);
    }
  };

  const importBookPaths = async (paths: string[], forExams = false) => {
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
        if (!forExams && imported.length === 1 && !failed.length) {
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
      return { imported, failed };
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

  const importExamBook = async () => {
    if (!librarySnapshot?.rootPath) throw new Error('请先选择文件库位置。');
    const selected = await openDialog({
      multiple: false,
      title: '添加书籍到试卷书库',
      filters: [{ name: '电子书', extensions: ['epub', 'pdf'] }],
    });
    if (!selected) return null;
    const result = await importBookPaths(
      typeof selected === 'string' ? [selected] : selected,
      true,
    );
    const entry = result?.imported[0];
    if (!entry)
      throw new Error(
        result?.failed[0] || '书籍未导入，请检查文件或稍后重试。',
      );
    return { ...entry.book, kind: entry.kind };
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

  const moveKnowledgeNoteToFolder = async (
    note: MapDocument,
    targetFolder: string,
  ): Promise<boolean> => {
    if (!librarySnapshotRef.current?.rootPath) {
      setLibraryError('请先选择文件库目录，再移动笔记。');
      return false;
    }
    const sourceCategory =
      normalizeKnowledgeFolderPath(note.category) || UNFILED_FOLDER;
    const targetCategory =
      normalizeKnowledgeFolderPath(targetFolder) || UNFILED_FOLDER;
    if (sourceCategory === targetCategory) return false;

    const normOld = normalizeKnowledgePath(note.relativePath);
    const openInSplit = knowledgeSplit.documentsByPath[normOld];
    if (openInSplit && isActiveDocDirty(openInSplit)) {
      const ok = await knowledgeSplit.saveDoc(normOld, true);
      if (!ok) {
        setLibraryError('当前笔记有未保存修改且保存失败，请先保存后再移动。');
        return false;
      }
    }
    const wbState = workbench.controller.getState();
    if (
      wbState &&
      wbState.relativePath &&
      normalizeKnowledgePath(wbState.relativePath) === normOld &&
      isActiveDocDirty(wbState)
    ) {
      const ok = await workbench.controller.save({ manual: true });
      if (!ok) {
        setLibraryError('当前笔记有未保存修改且保存失败，请先保存后再移动。');
        return false;
      }
    }

    try {
      const opened = await libraryApi.openDocument({
        relativePath: note.relativePath,
      });
      const fallbackMarkdown = `# ${opened.document.title || note.title}`;
      const saved = await libraryApi.saveDocument({
        input: {
          id: opened.document.id,
          relativePath: opened.document.relativePath,
          title: opened.document.title,
          category: targetCategory,
          mapType: opened.document.mapType,
          tags: opened.document.tags,
          markdown: opened.markdown.trim() ? opened.markdown : fallbackMarkdown,
          kind: opened.document.kind,
          origin: opened.document.origin,
          sourceRef: opened.document.sourceRef,
          historySource: 'manual',
        },
      });
      workbench.controller.remapDocumentLocation(
        note.relativePath,
        saved.relativePath,
        saved.category,
      );
      knowledgeSplit.remapDocumentLocation(
        note.relativePath,
        saved.relativePath,
        saved.category,
      );
      upsertSavedInLibrary(saved);
      void loadLibrary(false);
      setLibraryError('');
      setSaveMessage(`已将「${saved.title}」移入「${saved.category}」`);
      return true;
    } catch (error) {
      const message = errorMessage(error, '移动笔记失败');
      setLibraryError(message);
      return false;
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
      const allDocsBeforeDelete = librarySnapshotRef.current?.documents ?? [];
      const rootPathBeforeDelete = librarySnapshotRef.current?.rootPath ?? '';
      if (
        workbench.controller.getState()?.relativePath === document.relativePath
      )
        await workbench.controller.discard();
      knowledgeSplit.discardDoc(document.relativePath);
      await libraryApi.deleteDocument({ relativePath: document.relativePath });

      // Restore wikilinks pointing to the deleted document back to plain text
      // across both open knowledge tabs and closed files on disk.
      const handledPaths = new Set<string>([document.relativePath]);
      for (const [openPath, openDoc] of Object.entries(
        knowledgeSplit.documentsByPath,
      )) {
        if (handledPaths.has(openPath) || !openDoc) continue;
        const restored = stripDeletedNoteWikilinks(
          openDoc.source,
          document,
          allDocsBeforeDelete,
        );
        handledPaths.add(openPath);
        if (restored.changed) {
          knowledgeSplit.editDoc(openPath, restored.source);
          await knowledgeSplit.saveDoc(openPath, false);
        }
      }
      const wbDoc = workbench.controller.getState();
      if (
        wbDoc?.relativePath &&
        !handledPaths.has(wbDoc.relativePath) &&
        wbDoc.kind === 'doc'
      ) {
        const restored = stripDeletedNoteWikilinks(
          wbDoc.source,
          document,
          allDocsBeforeDelete,
        );
        handledPaths.add(wbDoc.relativePath);
        if (restored.changed) {
          workbench.controller.edit(restored.source);
          await workbench.controller.save({ manual: false });
        }
      }
      if (rootPathBeforeDelete) {
        const closedCandidates = allDocsBeforeDelete.filter(
          (item) => item.kind === 'doc' && !handledPaths.has(item.relativePath),
        );
        if (closedCandidates.length > 0) {
          try {
            const diskSources = await libraryApi.readGraphMarkdown({
              rootPath: rootPathBeforeDelete,
              relativePaths: closedCandidates.map((item) => item.relativePath),
            });
            for (const candidate of closedCandidates) {
              const raw = diskSources[candidate.relativePath];
              if (!raw || !raw.includes('[[')) continue;
              const restored = stripDeletedNoteWikilinks(
                raw,
                document,
                allDocsBeforeDelete,
              );
              if (!restored.changed) continue;
              await libraryApi.saveDocument({
                input: {
                  id: candidate.id || null,
                  relativePath: candidate.relativePath,
                  title: candidate.title,
                  category: candidate.category,
                  mapType: candidate.mapType,
                  tags: candidate.tags,
                  markdown: restored.source,
                  kind: candidate.kind,
                  historySource: 'autosave',
                },
              });
            }
          } catch {
            /* best-effort cleanup of closed documents */
          }
        }
      }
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
        if (payload.type === 'enter' || payload.type === 'drop') {
          const { x, y } = payload.position;
          const dpi = window.devicePixelRatio;
          const target = document.elementFromPoint(x / dpi, y / dpi);
          if (target?.closest('[data-whiteboard-drop-zone]')) {
            setBookDropKind(null);
            return;
          }
        }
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
      ...mindmapBranchOptions(mindmapStyle, theme),
      maxWidth: 380,
      spacingHorizontal: activeNodeSpacing.horizontal,
      spacingVertical: activeNodeSpacing.vertical,
      fitRatio: 0.9,
      pan: true,
      zoom: true,
    });
    markmapRef.current = map;
    const stopObservingViewport = observeMindmapViewport(map, svg);

    const handleCanvasDoubleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          '.seamind-code-panel, .seamind-mm-table-card, .seamind-mm-media-card, .markmap-node-fold-toggle, button, input, textarea, .cm-editor',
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
        if (action === 'child' || action === 'sibling') {
          editor.innerHTML = originalHtml;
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
              revealNode: action === 'child' || action === 'sibling',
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
      if (
        target.closest('.markmap-node-add-sibling, .markmap-node-fold-toggle')
      )
        return;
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
      const menuHeight = 234;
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
      stopObservingViewport();
      map.destroy();
      markmapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = markmapRef.current;
    if (!map) return;
    void map
      .setData(undefined, {
        direction:
          mindmapStyles.find((s) => s.id === mindmapStyle)?.direction || 'both',
        ...mindmapBranchOptions(mindmapStyle, theme),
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
    if (!mindmapVisible) return;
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
      const previous = renderedMindmapRef.current;
      const paths = previous
        ? matchMindmapPaths(
            previous.markdown,
            previous.sources,
            editorDraft.markdown,
            nextMarkdownNodeSources,
          )
        : new Map<string, string>();
      // Some documents have a generated title without a Markdown source line.
      if (
        previous &&
        !previous.sources.has('1') &&
        !nextMarkdownNodeSources.has('1')
      ) {
        paths.set('1', '1');
      }
      const focusPath =
        focusedMapPath && previous && previous.markdown !== editorDraft.markdown
          ? (paths.get(focusedMapPath) ?? null)
          : focusedMapPath;
      if (previous) {
        readMindmapFolds(previous.data, previous.folds);
        restoreMindmapFolds(prepared.root, previous.folds, paths);
      }
      const pendingReveal = pendingMindmapRevealRef.current;
      const revealPath =
        pendingReveal?.markdown === editorDraft.markdown
          ? (findSourcePathForLine(
              pendingReveal.lineIndex,
              nextMarkdownNodeSources,
            ) ?? undefined)
          : undefined;
      fullMindmapRootRef.current = prepared.root;
      setMindmapNavigationTree(prepared.navigation);
      const branch =
        focusPath && findPureNodeBySourcePath(prepared.root, focusPath);
      const resolvedFocusPath = branch ? focusPath : null;
      const bookMapSplit =
        readerSplitActive && editorDraft.mapType === '电子书导图';
      if (bookMapSplit && !previous && !resolvedFocusPath) {
        const activeChapter = normalizeMindmapText(
          currentEpubChapter?.chapterHierarchy[0] ||
            currentEpubChapter?.chapterLabel ||
            '',
        );
        const chapterIndex = prepared.navigation.children.findIndex(
          (chapter) =>
            activeChapter &&
            normalizeMindmapText(chapter.label) === activeChapter,
        );
        const activeIndex = Math.max(0, chapterIndex);
        prepared.root.children.forEach((chapter, index) => {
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
      if (revealPath) revealMindmapPath(prepared.root, revealPath);
      const renderedRoot = clonePureNode(branch || prepared.root);
      if (
        branch &&
        resolvedFocusPath !== (paths.get(previous?.focusPath ?? '') ?? null)
      ) {
        renderedRoot.payload = { ...renderedRoot.payload, fold: 0 };
      }
      const oldPaths = new Map([...paths].map(([from, to]) => [to, from]));
      let anchorTo = revealPath
        ? revealPath.slice(0, revealPath.lastIndexOf('.'))
        : (activeMapPath ?? '');
      while (anchorTo && !oldPaths.has(anchorTo)) {
        anchorTo = anchorTo.slice(0, Math.max(0, anchorTo.lastIndexOf('.')));
      }
      const anchorFrom = oldPaths.get(anchorTo);
      const dataUpdate = map.setData(
        renderedRoot,
        { initialExpandLevel: -1 },
        previous && !pendingInitialFitRef.current
          ? {
              anchor: anchorFrom
                ? { from: anchorFrom, to: anchorTo }
                : undefined,
              revealPath,
            }
          : undefined,
      );
      renderedMindmapRef.current = {
        markdown: editorDraft.markdown,
        sources: nextMarkdownNodeSources,
        folds: readMindmapFolds(prepared.root),
        data: map.state?.data ?? renderedRoot,
        focusPath: resolvedFocusPath,
      };
      await dataUpdate;
      if (codeBlocksAbort.signal.aborted) return;
      markdownNodeSourcesMarkdownRef.current = editorDraft.markdown;
      markdownNodeSourcesRef.current = nextMarkdownNodeSources;
      const selection = markdownEditorRef.current?.getSelection();
      const pendingCenterPath = pendingMindmapCenterPathRef.current;
      if (revealPath && pendingMindmapRevealRef.current === pendingReveal) {
        pendingMindmapRevealRef.current = null;
        pendingMindmapCenterPathRef.current = null;
        setActiveMapPath(revealPath);
      } else if (pendingCenterPath) {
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
      } else if (selection && !resolvedFocusPath)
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
      if (codeBlocksAbort.signal.aborted) {
        cleanupCodeBlocks();
        return;
      }
      codeBlocksCleanupRef.current = cleanupCodeBlocks;
      if (embedding && !embeddingApplied.value) setHtmlCanvasEmbed(null);
      if (resolvedFocusPath !== focusedMapPath) {
        setFocusedMapPath(resolvedFocusPath);
      }
      if (pendingInitialFitRef.current) {
        // Let the debounced ResizeObserver measure hydrated node content first.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        if (!codeBlocksAbort.signal.aborted && pendingInitialFitRef.current) {
          pendingInitialFitRef.current = false;
          // The previous render may have measured the canvas before the
          // reader split made it visible.
          await map.setData(undefined, undefined, {});
          if (!codeBlocksAbort.signal.aborted) openMindmapViewport(map, svg);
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
          void map.setData();
        } else if (!hasVisibleNode && !previous) {
          openMindmapViewport(map, svg);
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
    editorDraft.markdown,
    editorDraft.mapType,
    editorDraft.relativePath,
    focusedMapPath,
    htmlCanvasEmbed,
    mindmapVisible,
    readerSplitActive,
    theme,
    transformer,
  ]);

  useEffect(() => {
    const map = markmapRef.current;
    if (!map) return;

    void previewMindmapSpacing(map, activeNodeSpacing).catch((error) => {
      console.error('Failed to update mindmap spacing', error);
    });
  }, [activeNodeSpacing]);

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
  const knowledgeSplitDragRef = useRef<DOMRect | undefined>(undefined);
  const readerDragBounds = useRef<DOMRect | undefined>(undefined);
  const drawerHeight = useRef(0);
  const knowledgePreview = useLayoutPreview(appShellRef);
  const readerPreview = useLayoutPreview(appShellRef);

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
    knowledgeSplitDragRef.current =
      appShellRef.current?.getBoundingClientRect();
    setIsSplitDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onReaderKnowledgePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!knowledgeSplitDragRef.current) return;
    const bounds = knowledgeSplitDragRef.current;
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
    knowledgePreview.update({
      key: galaxyViewActive
        ? '--reader-galaxy-wide-ratio'
        : '--reader-knowledge-wide-ratio',
      value: nextRatio,
    });
  };

  const onReaderKnowledgePointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!knowledgeSplitDragRef.current) return;
    knowledgeSplitDragRef.current = undefined;
    setIsSplitDragging(false);
    const next = knowledgePreview.finish();
    if (next) {
      const galaxy = next.key === '--reader-galaxy-wide-ratio';
      if (galaxy) setReaderGalaxyRatio(next.value);
      else setReaderKnowledgeRatio(next.value);
      persistKnowledgeSplitRatio(galaxy, next.value);
    }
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
    readerDragBounds.current = appShellRef.current?.getBoundingClientRect();
    drawerHeight.current =
      appShellRef.current
        ?.querySelector(':scope > .seamind-terminal-drawer')
        ?.getBoundingClientRect().height ?? 0;
    splitLayoutDragRef.current = window.innerWidth > 1100 ? 'wide' : 'narrow';
    setIsSplitDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onReaderSplitPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const mode = splitLayoutDragRef.current;
    const bounds = readerDragBounds.current;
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
      readerPreview.update({ key: '--reader-split-wide-ratio', value: ratio });
      return;
    }
    const terminalHeight = drawerHeight.current;
    const available = Math.max(1, bounds.height - 52 - 29 - 8 - terminalHeight);
    const ratio = Math.min(
      0.65,
      Math.max(0.25, (event.clientY - bounds.top - 52) / available),
    );
    readerPreview.update({ key: '--reader-split-narrow-ratio', value: ratio });
  };

  const onReaderSplitPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const mode = splitLayoutDragRef.current;
    const next = readerPreview.finish();
    if (next && mode)
      setReaderSplitLayout((current) => ({
        ...current,
        [mode === 'wide' ? 'wideRatio' : 'narrowRatio']: next.value,
      }));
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

  const {
    onUniversalSplitPointerDown,
    onUniversalSplitPointerMove,
    onUniversalSplitPointerUp,
    resetUniversalSplitRatio,
    onUniversalSplitKeyDown,
    onTerminalResizePointerDown,
    onTerminalResizePointerMove,
    onTerminalResizePointerUp,
    onTerminalResizeKeyDown,
    onTerminalWidthPointerDown,
    onTerminalWidthPointerMove,
    onTerminalWidthPointerUp,
    onTerminalWidthKeyDown,
  } = useShellResizeControls({
    appShellRef,
    readerSplitActive,
    isKnowledgeSurface,
    terminalSideWidth,
    setIsSplitDragging,
  });

  const readerSplitStyle = {
    '--reader-split-wide-ratio': String(readerSplitLayout.wideRatio),
    '--reader-split-narrow-ratio': String(readerSplitLayout.narrowRatio),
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
  const setTerminalDockAndStore = (dock: 'bottom' | 'right') => {
    setTerminalDock(dock, true);
  };
  const openGeneratedMindmapDraft = ({
    title,
    markdown,
    categoryFallback,
    mapType,
    tags,
    statusMessage,
  }: OpenGeneratedMindmapInput) => {
    void (async () => {
      if (!leavePlantUmlSession()) return;
      if (!(await workbench.controller.leave())) return;
      if (draftRef.current.dirty && !(await saveDraft())) return;
      const revision = draftRef.current.revision + 1;
      const category = categoryFilter || categoryFallback;
      installDraft(
        createDraft({
          title,
          category,
          mapType,
          tags,
          markdown,
          dirty: true,
          revision,
        }),
      );
      setSaveMessage(statusMessage);
      setActiveWorkspace('mindmap');
    })();
  };
  const focusedMindmapPath = focusedMapPath
    ? findNavigationPath(mindmapNavigationTree, focusedMapPath)
    : [];

  const isDocumentMapPreview =
    previewDocumentPath !== null &&
    previewDocumentPath === editorDraft.relativePath;

  const catPetSceneSignature = `${activeWorkspace}|${effectiveSecondaryWorkspace ?? ''}|${universalSplitActive ? 1 : 0}|${agentWorkspaceContext.targetSubView}|${knowledgeSidebarCollapsed ? 1 : 0}|${knowledgeSidebarWidth}|${libraryCollapsed ? 1 : 0}|${terminalOpen ? 1 : 0}`;

  const sharedTerminalBridge: TerminalWorkspaceBridge = {
    provider: providerSettings,
    capabilities: agentCapabilities,
    books: librarySnapshot?.books ?? [],
    documents: librarySnapshot?.documents ?? [],
    renderMarkdownPreview: renderDocumentPreview,
    activeDocument: focusedDoc
      ? {
          title: focusedDoc.title,
          relativePath: focusedDoc.relativePath ?? null,
          kind: focusedDoc.kind,
        }
      : null,
    activeMindmapTitle: agentWorkspaceContext.activeMindmap?.title,
    workspaceContext: agentWorkspaceContext,
    onNavigateWorkspace: (ws) => setActiveWorkspace(ws),
    onOpenBook: (book) => void openLibraryEpub(book),
    onOpenDocument: (note) => void openMap(note),
    onOpenYouTubeVideo: (videoId, startSeconds, title) =>
      openYouTubeVideoInPlayer(videoId, startSeconds ?? 0, title),
    onApplyKnowledgeDocumentProposal:
      (applyKnowledgeDocumentProposalRef.current = async (proposal) => {
        try {
          const ks = knowledgeSplitRef.current;
          if (proposal.mode === 'create_copy') {
            const title =
              proposal.newTitle?.trim() || `${proposal.targetTitle}（副本）`;
            const category = proposal.targetCategory || '我的笔记';
            const references = collectMarkdownMediaReferences(proposal.content);
            if (references.length > 0) {
              if (!proposal.targetRelativePath) {
                return {
                  ok: false,
                  message: '请打开已保存的源文档后重新生成译文提案。',
                };
              }
              const created = await libraryApi.saveDocument({
                input: {
                  id: null,
                  relativePath: null,
                  title,
                  category,
                  mapType: '文档',
                  tags: [],
                  markdown: proposal.content,
                  historySource: 'manual',
                  kind: 'doc',
                  mediaCopy: {
                    sourceRelativePath: proposal.targetRelativePath,
                    references,
                  },
                },
              });
              const opened = await ks.openNote(created);
              const count = new Set(references.map(({ mediaId }) => mediaId))
                .size;
              const detail = `已保存「${created.title}」和 ${count} 个原始图片附件`;
              await loadLibrary(false);
              setSaveMessage(detail);
              return {
                ok: true,
                message: opened ? detail : `${detail}，可从知识库列表打开。`,
                savedPath: created.relativePath,
              };
            }
            const created = await ks.createNote({
              category,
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
      }),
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
  const hasActiveMiniMedia = Boolean(miniPlayerState?.meta);
  useEffect(() => {
    if (standaloneWorkspace) return;
    return subscribeWorkspaceDetachEvents((msg) => {
      if (msg.type === 'reattach') {
        void closeDetachedWorkspaceWindow(msg.key);
        clearWorkspaceDetached(msg.key, { restoreActive: true });
        void loadLibrary(false);
        if (msg.workspace === 'feed') {
          setFeedExternalRevision((r) => r + 1);
        }
        if (msg.workspace === 'math') {
          window.dispatchEvent(
            new CustomEvent(SEAMIND_MATH_STUDIO_CHANGED_EVENT),
          );
        }
      } else if (msg.type === 'state-sync') {
        if (msg.workspace === 'math') {
          window.dispatchEvent(
            new CustomEvent(SEAMIND_MATH_STUDIO_CHANGED_EVENT),
          );
        }
      }
    });
  }, [clearWorkspaceDetached, loadLibrary, standaloneWorkspace]);

  const activeDetachedOverlay: DetachedWorkspaceEntry | null =
    standaloneWorkspace
      ? null
      : activeWorkspace === 'knowledge'
        ? ((knowledgeGraphOpen
            ? detachedWorkspaces.relations
            : detachedWorkspaces.knowledge) ?? null)
        : activeWorkspace === 'feed'
          ? ((feedSection === 'podcasts'
              ? detachedWorkspaces.podcasts
              : detachedWorkspaces.feed) ?? null)
          : (detachedWorkspaces[activeWorkspace] ?? null);

  const slimUtilityBarVisible = Boolean(
    !standaloneWorkspace && (universalSplitActive || hasActiveMiniMedia),
  );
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

  useEffect(() => {
    if (standaloneWorkspace) return;
    return registerNavigationHandlers({
      openWhiteboardEntityRef: (ref, options) => {
        void openWhiteboardEntityRef(ref, options);
      },
      openWhiteboardBacklink: (boardId, nodeId) => {
        openWhiteboardBacklink(boardId, nodeId);
      },
      openTaskResource: (resource) => openTaskResource(resource),
      createResourceTask: (resource, title) => {
        createResourceTask(resource, title);
      },
      openYouTubeVideoInPlayer: (videoId, startSeconds, fallbackTitle) => {
        openYouTubeVideoInPlayer(videoId, startSeconds, fallbackTitle);
      },
      openWikilinkTarget: (target) => openWikilinkTarget(target),
    });
  });

  const bookReaderSectionProps: BookReaderSectionProps = {
    visible: isWorkspaceVisible('reader'),
    splitSlotClass: getWorkspaceSplitSlotClass('reader'),
    readerOpened,
    epubReader,
    pdfBookReader,
    librarySnapshot,
    catalogDocuments,
    libraryBusy,
    bookImportResetPending,
    readerSplitActive,
    readerKnowledgeActive,
    readerSplitLayout,
    readerKnowledgeRatio,
    readerGalaxyRatio,
    isSplitDragging,
    galaxyViewActive,
    bookGalaxyGraph,
    currentEpubChapter,
    epubChapterNavigation,
    activeBookKnowledgeExists: Boolean(activeBookKnowledgeTarget?.document),
    bookKnowledgeBusy,
    activeBookMindmapExists: Boolean(activeBookMindmapTarget?.document),
    bookMindmapBusy,
    activeDocument,
    workbenchDirty: workbench.dirty,
    workbenchController: workbench.controller,
    saveMessage,
    docFootnoteJump,
    readerAgentBridgeRef,
    onFocusSlot: () => {
      focusSplitSlotForWorkspace('reader');
      if (readerSplitActive || readerKnowledgeActive) setReaderFocus('reader');
    },
    onFocusNote: () => setReaderFocus('knowledge'),
    onBookImportShown: () => setBookImportResetPending(false),
    onImportBook: () => void importBook(),
    onRefreshLibrary: () => void loadLibrary(false),
    onChooseRoot: () => void chooseLibraryRoot(),
    onOpenEpub: (book) => void openLibraryEpub(book),
    onOpenPdfBook: openLibraryPdfBook,
    onCreateBookTask: createBookTask,
    onDeleteEpubBook: deleteLibraryEpubBook,
    onDeletePdfBook: deleteLibraryPdfBook,
    onOpenLinkedTask: openLinkedTask,
    onToggleBookKnowledge: () => void toggleBookKnowledge(),
    onToggleBookMindmap: () => void toggleBookMindmap(),
    onChapterChange: setCurrentEpubChapter,
    onAnnotationsChange: setEpubAnnotations,
    onWriteFootnoteToNote: (payload) =>
      void handleWriteEpubFootnoteToNote(payload),
    onSendSelectionToCodeLab: handleOpenCodeInCodeLab,
    onCloseEpub: () => {
      setReaderKnowledgeOpen(false);
      setReaderSplitOpen(false);
      setEpubChapterNavigation(null);
      setEpubReader(null);
    },
    onClosePdf: () => setPdfBookReader(null),
    onSetLibraryError: setLibraryError,
    onToggleGalaxyView: () => setGalaxyViewActive((v) => !v),
    onSelectGalaxyNode: (node) => void handleGalaxySelectNode(node),
    onCloseGalaxyView: () => setGalaxyViewActive(false),
    renderDocumentPreview,
    onOpenWikilink: (target) => void openWikilinkTarget(target),
    onOpenYouTubeLink: openYouTubeVideoInPlayer,
    onRunInTerminal: handleRunCodeInTerminal,
    onOpenActiveDocAsMindmap: () => void openActiveDocumentAsMindmap(),
    onConvertActiveDocToMindmap: () => void convertActiveDocumentToMindmap(),
    onOpenDocumentVideo: (video, title) =>
      openDocumentVideoInPlayer('reader', video, title),
    onReaderKnowledgePointerDown,
    onReaderKnowledgePointerMove,
    onReaderKnowledgePointerUp,
    onReaderKnowledgeKeyDown,
    onResetReaderKnowledgeSplit: resetReaderKnowledgeSplitRatio,
    onReaderSplitPointerDown,
    onReaderSplitPointerMove,
    onReaderSplitPointerUp,
    onReaderSplitKeyDown,
    onResetReaderSplit: setReaderSplitLayout,
  };

  const shellClassName = `app-shell${slimUtilityBarVisible ? ' is-slim-bar-visible' : ' is-slim-bar-hidden'}${isWorkspaceVisible('editor') || isWorkspaceVisible('lab') || isWorkspaceVisible('agent') || isWorkspaceVisible('terminal') ? ' is-terminal-workspace' : ''}${universalSplitActive ? ' is-universal-split' : ''}${showAppSecondaryLogicDock ? ' is-lg-secondary-bottom' : ''}${readerSplitActive ? ' is-reader-split' : ''}${readerKnowledgeActive ? ' is-reader-knowledge' : ''}${readerKnowledgeActive && galaxyViewActive ? ' is-reader-knowledge-wide' : ''}${isSplitDragging ? ' is-split-dragging' : ''}${isTerminalDrawerOpen ? ' is-terminal-open' : ''}${terminalRightActive ? ' is-terminal-right' : ''}${isKnowledgeSurface ? ' is-knowledge-surface' : ''}`;

  const shellStyle: CSSProperties = {
    ...readerSplitStyle,
    '--lg-app-bottom-pct': `${logicGraphDock.splitBottomPct}%`,
    '--terminal-height': `${terminalHeight}px`,
    '--terminal-width': `${terminalWidth}px`,
    '--terminal-side-width':
      readerSplitActive || readerKnowledgeActive
        ? 'min(var(--terminal-width), max(300px, 100vw - 880px))'
        : isKnowledgeSurface
          ? 'min(var(--terminal-width), max(320px, 100vw - 680px))'
          : 'var(--terminal-width)',
    '--knowledge-sidebar-column': `var(--sidebar-preview, ${activeWorkspace === 'mindmap' ? (libraryCollapsed ? 42 : knowledgeSidebarWidth) : knowledgeSidebarCollapsed ? 42 : knowledgeSidebarWidth}px)`,
    '--seamind-media-min-w': `${mindmapMediaBounds.minWidth}px`,
    '--seamind-media-max-w': `${mindmapMediaBounds.maxWidth}px`,
    '--seamind-media-max-h': `${mindmapMediaBounds.maxHeight}px`,
  } as CSSProperties;

  const toggleGlobalTerminalDrawer = () => {
    if (
      !terminalOpen &&
      ((activeWorkspace === 'player' && viewportWidth >= 1400) ||
        (isKnowledgeSurface && viewportWidth >= 1080))
    ) {
      setTerminalDockAndStore('right');
    }
    setTerminalOpen((open) => !open);
  };

  const navRailProps: PrimaryNavRailProps = {
    pendingHabitCount,
    onOpenSettings: openSettings,
  };

  const slimBarProps: SlimUtilityBarProps = {
    hasActiveMedia: hasActiveMiniMedia,
    onJumpToMediaSource: (kind) => {
      const { selectWorkspace, setFeedSection } = useWorkspaceStore.getState();
      if (kind === 'video') {
        setPlayerOpened(true);
        selectWorkspace('player');
        return;
      }
      setFeedOpened(true);
      setFeedSection('podcasts');
      if (activePodcastArticle) {
        feedFocusRequestIdRef.current += 1;
        setFeedFocusArticleRequest({
          id: feedFocusRequestIdRef.current,
          article: activePodcastArticle,
        });
      }
      selectWorkspace('feed');
    },
  };

  const mindmapProps: MindmapWorkspaceSectionProps = {
    visible: isWorkspaceVisible('mindmap'),
    splitSlotClass: getWorkspaceSplitSlotClass('mindmap'),
    activeWorkspace,
    readerSplitActive,
    theme,
    sourceCollapsed,
    setSourceCollapsed,
    libraryCollapsed,
    setLibraryCollapsed,
    aiCollapsed,
    setAiCollapsed,
    markdownFullscreen,
    setMarkdownFullscreen,
    markdownPaneMode,
    setMarkdownPaneMode,
    markdownPaneModeRef,
    markdownEditorSession,
    markdownEditorRef,
    markdownPreviewHtml,
    markdownPreviewSource,
    codeBlockEditHandlerRef,
    editorDraft,
    draftRef,
    saveDraftRef,
    patchDraft,
    saveMessage,
    setSaveMessage,
    setLibraryError,
    librarySnapshot,
    mindmapDocuments,
    catalogDocuments,
    libraryQuery,
    setLibraryQuery,
    categoryFilter,
    setCategoryFilter,
    libraryBusy,
    summarizeEpubOnImport,
    setSummarizeEpubOnImport,
    knowledgeSidebarWidth,
    setKnowledgeSidebarWidth,
    htmlPreviewActive: Boolean(htmlPreview),
    htmlImportBusy,
    isHtmlInteractiveCanvas,
    onExitHtmlInteractiveCanvas: () => setHtmlCanvasEmbed(null),
    activeDocument,
    workbenchDirty: workbench.dirty,
    workbenchController: workbench.controller,
    isDocumentMapPreview,
    plantUmlSession,
    setPlantUmlSession,
    plantUmlSessionRef,
    isStandalonePlantUml,
    openPlantUmlPath,
    selectedNodeSource,
    canAddSelectedNode,
    canDeleteSelectedNode,
    canEditSelectedNodeNote,
    imageImportLoading,
    excelImportLoading,
    activeNodeSpacing,
    setNodeSpacing,
    mindmapStyle,
    setMindmapStyle,
    mindmapMediaBounds,
    setMindmapMediaBounds,
    activeBookMindmapTargetRelativePath:
      activeBookMindmapTarget?.relativePath ?? null,
    bookMindmapBusy,
    focusedMapPath,
    focusedMindmapPath,
    mindmapNavigationTree,
    activeMapPath,
    canvasNodeContextMenu,
    svgRef,
    markmapRef,
    pendingInitialFitRef,
    providerSettings,
    modelPickerRef,
    modelPickerOpen,
    providerModels,
    providerModelsLoading,
    providerModelsError,
    providerModelQuery,
    setProviderModelQuery,
    manualProviderModel,
    setManualProviderModel,
    aiMode,
    setAiMode,
    agentCapabilities,
    selectedAiTarget,
    mindmapTurnBrief,
    externalAgentPrompt,
    onClearExternalAgentPrompt: (id) =>
      setExternalAgentPrompt((curr) => (curr?.id === id ? null : curr)),
    onFocusSlot: () => {
      focusSplitSlotForWorkspace('mindmap');
      if (readerSplitActive) setReaderFocus('mindmap');
    },
    onSwitchToDocuments: () => void showKnowledgeDocuments(),
    saveDisabled: isDocumentMapPreview,
    onSaveMindmap: () => {
      if (activeDocument) void workbench.controller.save({ manual: true });
      else void saveDraft(true);
    },
    onChooseRoot: () => void chooseLibraryRoot(),
    onRefreshLibrary: () => void loadLibrary(false),
    onCreateDocument: (folder) => void createNewDocument(folder),
    onCreateWithAi: () => {
      setPrompt('');
      setGenerationError('');
      setGenerationDialogOpen(true);
    },
    onImportEpub: () => void importEpub(),
    onImportXmind: (folder) => void importXmind(folder),
    onCreateCategory: createMindmapCategory,
    onRenameFolder: renameLibraryFolder,
    onOpenDocument: (document) => void openMap(document),
    onDeleteDocument: (document) => void deleteMap(document),
    onOpenBook: (book) => void openLibraryEpub(book),
    onOpenPlantUmlFile: (file) => void openLibraryPlantUml(file),
    onDeletePlantUmlFile: (file) => void deleteLibraryPlantUmlFile(file),
    onOpenTextDocument: (file) => void openLibraryTextDocument(file),
    onDeleteTextDocument: (file) => void deleteLibraryTextDocument(file),
    onCreateOfKind: (kind, folder) => void createFileOfKind(kind, folder),
    renderDocumentPreview,
    onOpenWikilink: (target) => void openWikilinkTarget(target),
    onOpenYouTubeLink: openYouTubeVideoInPlayer,
    onRunInTerminal: handleRunCodeInTerminal,
    onOpenActiveDocAsMindmap: () => void openActiveDocumentAsMindmap(),
    onConvertActiveDocToMindmap: () => void convertActiveDocumentToMindmap(),
    onOpenDocumentHistory: () => void openDocumentHistory(),
    onOpenDocumentVideo: (video, title) =>
      openDocumentVideoInPlayer('mindmap', video, title),
    onInsertSvgTemplate: insertSvgTemplate,
    onImportHtmlAsset: () => void importHtmlAsset(),
    onMarkdownEditorChange: handleMarkdownEditorChange,
    onMarkdownSelectionChange: handleMarkdownSelectionChange,
    onApplySelectedNodeOperation: applySelectedNodeOperation,
    onOpenSelectedNodeNote: openSelectedNodeNote,
    onOpenImageInsertFlow: (nodePath) => void openImageInsertFlow(nodePath),
    onOpenVideoEmbedDialog: openVideoEmbedDialog,
    onOpenCodeBlockInsertDialog: openCodeBlockInsertDialog,
    onOpenExcelImportFlow: (nodePath) => void openExcelImportFlow(nodePath),
    onZoom: handleZoom,
    onRefreshBookMindmap: () => void refreshBookMindmap(),
    onOpenHtmlExportDialog: openHtmlExportDialog,
    onRestoreFullMindmap: restoreFullMindmap,
    onSelectMindmapNode: selectMindmapNode,
    onFocusMapBranch: focusMapBranch,
    onConvertNodeToCodeBlock: handleConvertNodeToCodeBlock,
    onToggleModelPicker: toggleModelPicker,
    onLoadProviderModels: () => void loadProviderModels(),
    onChooseProviderModel: chooseProviderModel,
    onApplyAgentProposal: applyAgentProposal,
    onUndoAgentProposal: undoAgentProposal,
  };

  const visibleKnowledgeDocPaths = knowledgeSplit.splitState.panePaths
    .slice(0, visibleKnowledgePaneCount(knowledgeSplit.splitState.splitMode))
    .filter((p): p is string =>
      Boolean(p && knowledgeSplit.documentsByPath[p]),
    );

  const inlineKnowledgeProposalTargetPath = resolveInlineKnowledgeProposalPath(
    pendingCliProposal,
    isWorkspaceVisible('knowledge'),
    visibleKnowledgeDocPaths,
    knowledgeSplit.focusedPath,
  );
  const inlineKnowledgeProposal =
    inlineKnowledgeProposalTargetPath &&
    pendingCliProposal?.kind === 'knowledge-document'
      ? {
          targetPath: inlineKnowledgeProposalTargetPath,
          control: {
            proposal: pendingCliProposal.proposal,
            busy: pendingCliBusy,
            error: pendingCliError,
            onResolve: resolvePendingCliProposal,
          },
        }
      : null;

  const workspaceStagesProps: WorkspaceStagesSectionProps = {
    isVisible: isWorkspaceVisible,
    effectiveSecondary: effectiveSecondaryWorkspace,
    inlineKnowledgeProposal,
    librarySnapshot,
    catalogDocuments,
    libraryError,
    libraryBusy,
    saveMessage,
    pendingHabitCount,
    isVideoStageOffscreen,
    browserOccluded,
    isSplitDragging,
    agentCapabilities,
    knowledgeSplit,
    knowledgeSplitRef,
    workbenchController: workbench.controller,
    sharedTerminalBridge,
    externalCodeLabPush,
    feedExternalRevision,
    feedFocusArticleRequest,
    feedSelectedArticleIdRef,
    whiteboardFocusRequest,
    playerOpenLearningPathRequest,
    playerOpenTaskVideoRequest,
    playerOpenFavoritesRequestId,
    taskCreateRequest,
    taskOpenId,
    onClearExternalCodeLabPush: (id) =>
      setExternalCodeLabPush((curr) => (curr?.id === id ? null : curr)),
    onClearFeedFocusArticle: (id) =>
      setFeedFocusArticleRequest((curr) => (curr?.id === id ? null : curr)),
    onClearWhiteboardFocus: (id) =>
      setWhiteboardFocusRequest((curr) => (curr?.id === id ? null : curr)),
    onClearPlayerLearningPath: (id) =>
      setPlayerOpenLearningPathRequest((curr) =>
        curr?.id === id ? null : curr,
      ),
    onClearPlayerTaskVideo: (id) =>
      setPlayerOpenTaskVideoRequest((curr) => (curr?.id === id ? null : curr)),
    onClearPlayerFavorites: (id) =>
      setPlayerOpenFavoritesRequestId((curr) => (curr === id ? null : curr)),
    onClearTaskCreateRequest: (id) =>
      setTaskCreateRequest((curr) => (curr?.id === id ? null : curr)),
    onClearTaskOpenId: () => setTaskOpenId(null),
    onOpenLibraryEpub: (book) => void openLibraryEpub(book),
    onImportExamBook: importExamBook,
    onOpenExamBook: async (book, href) => {
      if (book.kind === 'pdf') {
        const match = href?.match(/^#page=(\d+)$/);
        openLibraryPdfBook(book, match ? Number(match[1]) : undefined);
        return;
      }
      if ((await openLibraryEpub(book)) && href && href !== 'manual') {
        setEpubChapterNavigation({
          id: ++epubChapterNavigationIdRef.current,
          progressKey: epubProgressKey(book),
          href,
          label: book.title,
        });
      }
    },
    onCreateResourceTask: createResourceTask,
    onOpenLinkedTask: openLinkedTask,
    onOpenTaskResource: openTaskResource,
    onOpenGeneratedMindmap: openGeneratedMindmapDraft,
    onExportTranscriptToKnowledge: exportTranscriptToKnowledge,
    onSaveVideoNoteToKnowledge: saveVideoNoteToKnowledge,
    onFindVideoKnowledgeDocument: findVideoKnowledgeDocument,
    onChooseRoot: () => void chooseLibraryRoot(),
    onRefreshLibrary: () => void loadLibrary(false),
    onCreateKnowledgeCategory: createKnowledgeCategory,
    onRenameKnowledgeFolder: (path, newName) =>
      renameLibraryFolder(path, newName, 'knowledge'),
    onMoveKnowledgeNote: moveKnowledgeNoteToFolder,
    onOpenKnowledgeWorkspaceNote: (note, options) =>
      void openKnowledgeWorkspaceNote(note, options),
    onCreateKnowledgeNote: (folder, template, targetPaneIndex) =>
      void createKnowledgeNote(folder, template, targetPaneIndex),
    onDeleteKnowledgeNote: (note) =>
      void deleteMap(note, { skipConfirm: true }),
    onKnowledgeSidebarLayoutChange,
    renderDocumentPreview,
    onOpenWikilink: (target, options) =>
      void openWikilinkTarget(target, options),
    onOpenWhiteboardBacklink: openWhiteboardBacklink,
    onOpenWhiteboardEntityRef: (ref, options) =>
      void openWhiteboardEntityRef(ref, options),
    onOpenYouTubeLink: openYouTubeVideoInPlayer,
    onRunCodeInTerminal: handleRunCodeInTerminal,
    onOpenDocumentVideo: (video, title) =>
      openDocumentVideoInPlayer('knowledge', video, title),
    onOpenKnowledgeNoteAsMindmap: (path) =>
      void openKnowledgeNoteAsMindmap(path),
    onConvertActiveDocumentToMindmap: (path) =>
      void convertActiveDocumentToMindmap(path),
    onSetSaveMessage: setSaveMessage,
    onUniversalSplitPointerDown,
    onUniversalSplitPointerMove,
    onUniversalSplitPointerUp,
    onUniversalSplitKeyDown,
    onResetUniversalSplitRatio: resetUniversalSplitRatio,
  };

  const terminalDockProps: TerminalDockHostProps = {
    terminalOpen,
    runnerTerminalOpen,
    terminalRightActive,
    canDockTerminalRight,
    terminalWidth,
    terminalHeight,
    terminalSplitRatio,
    activeWorkspace,
    terminalFeedArticleTitle,
    libraryRootPath: librarySnapshot?.rootPath ?? '',
    theme,
    pendingTerminalCommand,
    pendingTerminalRawInput,
    pendingRunnerCommand,
    pendingRunnerRawInput,
    terminalCommandResultsRef,
    onToggleDock: setTerminalDockAndStore,
    onTerminalWidthPointerDown,
    onTerminalWidthPointerMove,
    onTerminalWidthPointerUp,
    onTerminalWidthKeyDown,
    onTerminalResizePointerDown,
    onTerminalResizePointerMove,
    onTerminalResizePointerUp,
    onTerminalResizeKeyDown,
    onSplitDividerPointerDown,
    onCommandSubmitted: (id) =>
      setPendingTerminalCommand(
        pendingTerminalCommand?.id === id ? null : pendingTerminalCommand,
      ),
    onRawInputSent: (id) =>
      setPendingTerminalRawInput(
        pendingTerminalRawInput?.id === id ? null : pendingTerminalRawInput,
      ),
    onCloseTerminal: () => {
      const request = pendingTerminalCommand;
      if (request) {
        const callback = terminalCommandResultsRef.current.get(request.id);
        terminalCommandResultsRef.current.delete(request.id);
        callback?.('终端已关闭，命令未执行。');
      }
      setPendingTerminalCommand(null);
      setTerminalOpen(false);
    },
    onRunnerCommandSubmitted: (id) =>
      setPendingRunnerCommand(
        pendingRunnerCommand?.id === id ? null : pendingRunnerCommand,
      ),
    onRunnerRawInputSent: (id) =>
      setPendingRunnerRawInput(
        pendingRunnerRawInput?.id === id ? null : pendingRunnerRawInput,
      ),
    onCloseRunner: () => {
      setPendingRunnerCommand(null);
      setPendingRunnerRawInput(null);
      setRunnerTerminalOpen(false);
    },
  };

  const statusBarProps: AppStatusBarProps = {
    recoverableDraft,
    libraryRootPath: librarySnapshot?.rootPath,
    onRestoreRecoverableDraft: () => void restoreRecoverableDraft(),
  };

  const mindmapOverlaysProps: MindmapOverlaysSectionProps = {
    theme,
    libraryRootPath: librarySnapshot?.rootPath ?? null,
    draftRef,
    fullMindmapRootRef,
    focusedMapPath,
    codeBlockInsertDialog,
    setCodeBlockInsertDialog,
    excelImportDialog,
    setExcelImportDialog,
    excelImportSubmitting,
    htmlExportDialog,
    setHtmlExportDialog,
    codeWorkbenchModal,
    setCodeWorkbenchModal,
    codeZoomImageSrc,
    setCodeZoomImageSrc,
    codeBlockEditHandlerRef,
    terminalCommandResultsRef,
    setTerminalCommandConfirmation,
    applyMarkdownFromCanvas,
    onConfirmInsertCodeBlock: handleConfirmInsertCodeBlock,
    onOpenExcelImportFlow: (nodePath) => void openExcelImportFlow(nodePath),
    onConfirmExcelImport: (payload) => void handleConfirmExcelImport(payload),
    onConfirmHtmlExport: (opts) => void handleConfirmHtmlExport(opts),
    onOpenCodeInCodeLab: handleOpenCodeInCodeLab,
    onAskAgentAboutMindmapCode: handleAskAgentAboutMindmapCode,
  };

  return {
    shell: {
      appShellRef,
      theme,
      mindmapStyle,
      syncPreviewMedia: mindmapMediaBounds.syncToPreview,
      shellClassName,
      shellStyle,
      agentBridgeError,
      activeDetachedOverlay,
      onRefreshLibraryForDockReturn: () => {
        void loadLibrary(false);
        setFeedExternalRevision((r) => r + 1);
        window.dispatchEvent(
          new CustomEvent(SEAMIND_MATH_STUDIO_CHANGED_EVENT),
        );
      },
    },
    navRail: navRailProps,
    slimBar: slimBarProps,
    mindmap: mindmapProps,
    bookReader: bookReaderSectionProps,
    workspaceStages: workspaceStagesProps,
    terminalDock: terminalDockProps,
    statusBar: statusBarProps,
    mindmapOverlays: mindmapOverlaysProps,
    overlays: {
      bookDropKind,
      libraryError,
      clearLibraryError: () => setLibraryError(''),
      history: {
        open: historyOpen,
        documentTitle: editorDraft.title,
        versions: historyVersions,
        preview: historyPreview,
        previewHtml: historyPreviewHtml,
        loading: historyLoading,
        busy: historyBusy,
        error: historyError,
        theme,
        onClose: closeDocumentHistory,
        onLoadVersion: (versionId: string) =>
          void loadHistoryVersion(versionId),
        onRestoreVersion: () => void restoreHistoryVersion(),
      },
      htmlPreview: {
        preview: htmlPreview,
        src: htmlPreviewSrc,
        error: htmlPreviewError,
        onClose: closeHtmlPreview,
        onEmbedInCanvas: embedHtmlPreviewInCanvas,
      },
      youtubePreview,
      closeYouTubePreview,
      aiCreateMap: {
        open: generationDialogOpen,
        prompt,
        isGenerating,
        error: generationError,
        onChangePrompt: (next: string) => {
          setPrompt(next);
          setGenerationError('');
        },
        onClose: () => setGenerationDialogOpen(false),
        onGenerate: handleGenerate,
      },
      categoryDialog: {
        open: categoryDialogOpen,
        value: categoryDraft,
        onChange: setCategoryDraft,
        onClose: () => setCategoryDialogOpen(false),
        onSubmit: createCategory,
      },
      settingsModal: {
        open: settingsOpen,
        providerSettings,
        apiKeySaved,
        apiKeyDraft,
        settingsMessage,
        terminalOpen,
        libraryRootPath: librarySnapshot?.rootPath ?? '',
        onToggleTerminal: toggleGlobalTerminalDrawer,
        onClose: () => setSettingsOpen(false),
        onChangeProviderSettings: setProviderSettings,
        onChangeApiKeyDraft: setApiKeyDraft,
        onSaveApiKey: saveApiKey,
        onRemoveApiKey: removeApiKey,
      },
      videoEmbed: {
        dialog: videoEmbedDialog,
        onChange: setVideoEmbedDialog,
        onSubmit: insertVideoEmbedChild,
      },
      nodeNote: {
        dialog: nodeNoteDialog,
        previewHtml: nodeNotePreviewHtml,
        onChange: setNodeNoteDialog,
        onSave: saveSelectedNodeNote,
      },
      cliProposal: {
        pendingCliProposal: inlineKnowledgeProposal ? null : pendingCliProposal,
        busy: pendingCliBusy,
        error: pendingCliError,
        onResolve: resolvePendingCliProposal,
      },
      notebookLm: {
        onRefreshLibrary: () => loadLibrary(false),
        onOpenMindmap: (markdown: string, title: string) =>
          openGeneratedMindmapDraft({
            title: title.trim() || 'NotebookLM 导图',
            markdown,
            categoryFallback: 'NotebookLM',
            mapType: 'NotebookLM 导图',
            tags: 'NotebookLM, 导图',
            statusMessage: '已从 NotebookLM 导入思维导图草稿',
          }),
        onNotify: setSaveMessage,
      },
      terminalCommandConfirm: {
        command: terminalCommandConfirmation,
        cwdLabel: librarySnapshot?.rootPath || '当前工作目录',
        onCancel: () => {
          if (!terminalCommandConfirmation) return;
          const callback = terminalCommandResultsRef.current.get(
            terminalCommandConfirmation.id,
          );
          terminalCommandResultsRef.current.delete(
            terminalCommandConfirmation.id,
          );
          callback?.('已取消执行。');
          setTerminalCommandConfirmation(null);
        },
        onConfirm: () => {
          if (!terminalCommandConfirmation) return;
          setPendingTerminalCommand(terminalCommandConfirmation);
          setTerminalOpen(true);
          setTerminalCommandConfirmation(null);
        },
      },
    },
    logicDock: {
      visible: showAppSecondaryLogicDock,
      theme,
      provider: sharedTerminalBridge.provider,
    },
    petOverlay: {
      visible: catPetPrefs.enabled || dogPetPrefs.enabled,
      rootRef: appShellRef,
      catPrefs: catPetPrefs,
      dogPrefs: dogPetPrefs,
      onUpdateCatPrefs: updateCatPetPrefs,
      onUpdateDogPrefs: updateDogPetPrefs,
      workspaceContext: agentWorkspaceContext,
      bridge: sharedTerminalBridge,
      sceneSignature: catPetSceneSignature,
      chaseSignal: petChaseSignal,
      onOpenTask: openLinkedTask,
      onOpenTaskResource: openTaskResource,
      onDogAlertPresenceChange: setHasDogAlert,
    },
  };
}
