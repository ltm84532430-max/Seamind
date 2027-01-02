import { useAgentPage, useAgentEditorFile } from '../../agent/active-page';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import type { ProviderSettings, Theme } from '../../app/app-storage';
import type { LibrarySnapshot, MapDocument } from '../../library/library';
import { libraryApi } from '../../library/library-api';
import { useWorkspaceStore } from '../../stores/use-workspace-store';
import { SEAMIND_OPEN_NETTRACE_HOST_EVENT } from '../../development/development-context';
import { publishApi } from '../../publish/publish-api';
import {
  buildPublishExportPayloads,
  countAllPendingPublishItems,
  formatPublishCommitMessage,
  loadPublishStore,
  PUBLISH_MANIFEST_CHANGED_EVENT,
  savePublishStore,
} from '../../publish/publish-model';
import { CodeLabAppearancePanel } from '../CodeLabAppearancePanel';
import {
  patchCodeLabAppearance,
  useCodeLabAppearance,
} from '../codelab-appearance';
import {
  TerminalSessionView,
  type TerminalSessionViewHandle,
} from '../TerminalSessionView';
import { terminalApi, type PythonEnvInfo } from '../terminal-api';
import type { TerminalTab } from '../terminal-types';
import { ideApi } from './ide-api';
import {
  buildIdeTerminalRunCommand,
  detectIdeLanguage,
  detectInteractiveCells,
  ensureIdeTerminalSession,
  extractInteractiveCellAtLine,
  fuzzyFilterPaths,
  ideLanguageLabel,
  isRunnableIdeLanguage,
  loadIdeTerminalDrawerPrefs,
  loadRecentIdeProjects,
  ML_TENSOR_PROBE_PYTHON,
  normalizeIdeTerminalProjectKey,
  parseTensorProbeStdout,
  projectFolderName,
  removeRecentIdeProject,
  replaceRecentIdeProjects,
  resolveActiveSymbolChain,
  restartIdeTerminalSession,
  saveIdeTerminalDrawerPrefs,
  saveRecentIdeProject,
  type IdeBottomPanelTab,
  type IdeTerminalSessionEntry,
} from './ide-model';
import { IdeCodeEditor, type IdeJumpRequest } from './IdeCodeEditor';
import type { CanvasMode, StudioHost } from '../engineering-studio/bridge';
import {
  SEAMIND_OPEN_ENGINEERING_STUDIO_EVENT,
  type OpenEngineeringStudioEventDetail,
} from '../engineering-studio/studio-runtime';
import { IdeExplorerTree, type IdeExplorerFilter } from './IdeExplorerTree';
import { IdeMarkdownPreview } from './IdeMarkdownPreview';
import {
  isIdeMarkdownFile,
  toggleIdeMarkdownViewMode,
  type IdeMarkdownViewMode,
} from './ide-markdown-model';
import { IdeNotebookEditor } from './IdeNotebookEditor';
import {
  createStarterIdeNotebookJson,
  isIpynbPath,
} from './ide-notebook-model';
import {
  IdeArchitectureNavIcon,
  IdeBackChevronGlyph,
  IdeCloseGlyph,
  IdeCollapseSidebarGlyph,
  IdeExplorerNavIcon,
  IdeFileIcon,
  IdeFlaskNavIcon,
  IdeFolderPlusGlyph,
  IdeGitHubNavIcon,
  IdeGitNavIcon,
  IdeGpuNavIcon,
  IdeImportFolderGlyph,
  IdeLogicGraphNavIcon,
  IdePlusGlyph,
  IdePublishNavIcon,
  IdeRefreshIcon,
  IdeSearchNavIcon,
  IdeSettingsGearGlyph,
  IdeSymbolGlyph,
  IdeTerminalNavIcon,
  IdeTestNavIcon,
  IdeTreeCollapseGlyph,
  IdeTreeSearchGlyph,
} from './IdeFileIcons';
import {
  appendIdeCodeRunRecord,
  formatTestDuration,
  IDE_TEST_RECORDS_CHANGED_EVENT,
  isTestableIdeLanguage,
  loadIdeTestRecords,
  SEAMIND_OPEN_IDE_TESTING_EVENT,
} from './ide-testing-model';
import type { IdeTestingRecord } from './ide-testing-types';
import {
  closeLogicGraphDock,
  openLogicGraphDock,
  reportCodeCursorPosition,
  setLogicGraphDockPanelMode,
  subscribeLocateCodeAnchor,
  syncLogicGraphLiveCells,
  useLogicGraphDockState,
} from '../logic-graph';
import { IdeLogicFlowDock } from './logic-flow/IdeLogicFlowDock';
import type { IdeLogicCodeHighlight } from './logic-flow/IdeLogicFlowCanvas';
import { IdeKnowledgeSplitPicker } from './knowledge-split/IdeKnowledgeSplitPicker';
import { IdeKnowledgeSplitDock } from './knowledge-split/IdeKnowledgeSplitDock';
import type { IdeKnowledgeKind } from './knowledge-split/ide-knowledge-split-model';
import {
  buildIdeLogicGraphCells,
  IDE_LOGIC_CELL_ID,
  isIdeLogicOwnerId,
  makeIdeLogicOwnerId,
} from './ide-logic-graph-bridge';
import { IdeInteractivePanel } from './IdeInteractivePanel';
import { DataPanel, DataTools } from '../data-lab/DataTools';
import { IdeGpuSidebar, type HostHistorySample } from './IdeGpuSidebar';
import { IdeGitHubView } from './IdeGitHubView';
import {
  buildCudaPythonEnvSnippet,
  buildCudaShellExportCommand,
  classifyGpuLoadTier,
  formatGpuBytes,
  loadSavedCudaSelection,
  saveCudaSelection,
  type GpuHistorySample,
  type IdeCudaSelection,
} from './ide-gpu-model';
import { IdeGitConflictResolver } from './git/IdeGitConflictResolver';
import { IdeGitDiffViewer } from './git/IdeGitDiffViewer';
import { IdeGitGraphView } from './git/IdeGitGraphView';
import { IdeGitSidebar } from './git/IdeGitSidebar';
import type {
  IdeActivityPanel,
  IdeDefinitionLocation,
  IdeDirEntry,
  IdeGitBlameLine,
  IdeGitBranchItem,
  IdeGitCommitDetail,
  IdeGitCommitItem,
  IdeGitParsedDiff,
  IdeGitStashItem,
  IdeGitStatus,
  IdeGitUndoInfo,
  IdeGitWorktreeItem,
  IdeGpuSnapshot,
  IdeInteractiveRunEntry,
  IdeLspDetection,
  IdeOpenFileBuffer,
  IdeSearchResponse,
  IdeTensorInspectItem,
  IdeWorkspaceSymbol,
} from './ide-types';
import {
  SEAMIND_OPEN_CS408_LAB_EVENT,
  type Cs408LabId,
  type Cs408SubjectId,
  type OpenCs408LabEventDetail,
} from '../../cs408/cs408-types';
import './project-ide.css';
import './git/ide-git.css';
import './ide-gpu.css';
import './ide-github.css';

const EngineeringStudio = lazy(
  () => import('../engineering-studio/EngineeringStudio'),
);
const Cs408LabWorkspace = lazy(() => import('../../cs408/Cs408LabWorkspace'));
const PublishWorkspace = lazy(() =>
  import('../../publish/PublishWorkspace').then((m) => ({
    default: m.PublishWorkspace,
  })),
);
const IdeTestingWorkspace = lazy(() =>
  import('./IdeTestingWorkspace').then((m) => ({
    default: m.IdeTestingWorkspace,
  })),
);
const IdeArchitectureWorkspace = lazy(() =>
  import('./IdeArchitectureWorkspace').then((m) => ({
    default: m.IdeArchitectureWorkspace,
  })),
);

function defaultPublishPreviewRenderer(markdown: string): {
  html: string;
  source: string;
} {
  const escaped = markdown
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return { html: `<pre>${escaped}</pre>`, source: markdown };
}

export interface ProjectIdeWorkspaceProps {
  saveNote?: import('../data-lab/DataTools').ExplorerProps['saveNote'];
  active: boolean;
  theme: Theme;
  initialRoot?: string;
  librarySnapshot?: LibrarySnapshot | null;
  provider?: ProviderSettings;
  renderDocumentPreview?: (markdown: string) => {
    html: string;
    source: string;
  };
}

export function ProjectIdeWorkspace({
  saveNote,
  active,
  theme,
  initialRoot,
  librarySnapshot,
  provider,
  renderDocumentPreview,
}: ProjectIdeWorkspaceProps) {
  const [recentProjects, setRecentProjects] = useState<string[]>(() =>
    loadRecentIdeProjects(),
  );
  const [projectRoot, setProjectRoot] = useState<string>(() => {
    const saved = loadRecentIdeProjects();
    if (saved.length > 0) return saved[0];
    return initialRoot?.trim() || '';
  });
  const [projectRootMissing, setProjectRootMissing] = useState(false);

  // Activity bar & resizable side panel
  const [activityPanel, setActivityPanel] =
    useState<IdeActivityPanel>('explorer');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(216);
  const sidebarHostRef = useRef<HTMLElement | null>(null);
  const sidebarDragRef = useRef<{
    startX: number;
    startW: number;
    latestW: number;
  } | null>(null);

  // Explorer directory tree state (Obsidian / Jupyter unified sidebar UI)
  const [dirEntries, setDirEntries] = useState<Record<string, IdeDirEntry[]>>(
    {},
  );
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [explorerFilter, setExplorerFilter] =
    useState<IdeExplorerFilter>('all');
  const [explorerSearchOpen, setExplorerSearchOpen] = useState(false);
  const [explorerSearchQuery, setExplorerSearchQuery] = useState('');
  const [explorerNewMenuOpen, setExplorerNewMenuOpen] = useState(false);
  const [explorerProjectMenuOpen, setExplorerProjectMenuOpen] = useState(false);
  const [topbarMenuOpen, setTopbarMenuOpen] = useState<
    'file' | 'view' | 'run' | 'terminal' | null
  >(null);
  const topbarMenuRef = useRef<HTMLDivElement | null>(null);
  const editorAppearance = useCodeLabAppearance();
  const [explorerSettingsOpen, setExplorerSettingsOpen] = useState(false);
  const [explorerSettingsTab, setExplorerSettingsTab] = useState<
    'outline' | 'open' | 'workspace' | 'style'
  >('outline');
  const explorerNewMenuRef = useRef<HTMLDivElement | null>(null);
  const explorerProjectMenuRef = useRef<HTMLDivElement | null>(null);
  const explorerSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [creatingItem, setCreatingItem] = useState<{
    parentDir: string;
    isDir: boolean;
    draft: string;
  } | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Indexed paths for Ctrl+P Quick Open & cross-file workspace symbols for autocompletion
  const [indexedFiles, setIndexedFiles] = useState<string[]>([]);
  const [workspaceSymbols, setWorkspaceSymbols] = useState<
    IdeWorkspaceSymbol[]
  >([]);
  const [lspPopoverOpen, setLspPopoverOpen] = useState(false);

  // Open file buffers + isolated cursor coordinates (prevents buffers cloning on cursor moves)
  const [buffers, setBuffers] = useState<Record<string, IdeOpenFileBuffer>>({});
  const [cursorMap, setCursorMap] = useState<
    Record<string, { line: number; col: number; selected?: number }>
  >({});
  const [openOrder, setOpenOrder] = useState<string[]>([]);
  const [primaryPath, setPrimaryPath] = useState<string | null>(null);
  const [secondaryPath, setSecondaryPath] = useState<string | null>(null);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [dualPageOpen, setDualPageOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('seamind.ide.dualPage') === '1';
    } catch {
      return false;
    }
  });
  const [focusedPane, setFocusedPane] = useState<'primary' | 'secondary'>(
    'primary',
  );
  const [showMinimap, setShowMinimap] = useState(true);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'seamind.ide.dualPage',
        dualPageOpen ? '1' : '0',
      );
    } catch {
      // ignore storage quota errors
    }
  }, [dualPageOpen]);
  const [rawJsonNotebookPaths, setRawJsonNotebookPaths] = useState<
    Record<string, boolean>
  >({});
  const [mdViewModes, setMdViewModes] = useState<
    Record<string, IdeMarkdownViewMode>
  >({});
  const [mdSplitRatio, setMdSplitRatio] = useState(0.5);
  const mdSplitDragRef = useRef<{
    startX: number;
    startRatio: number;
    latestRatio: number;
    width: number;
    slotEl: HTMLElement | null;
  } | null>(null);
  const [mdFocusNonce, setMdFocusNonce] = useState<{
    path: string;
    nonce: number;
  } | null>(null);
  const [jumpRequest, setJumpRequest] = useState<{
    path: string;
    req: IdeJumpRequest;
  } | null>(null);

  // Search panel state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchInclude, setSearchInclude] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchResult, setSearchResult] = useState<IdeSearchResponse | null>(
    null,
  );
  const [searchError, setSearchError] = useState<string | null>(null);

  // Gitilla-aligned Git Studio state
  const [gitStatus, setGitStatus] = useState<IdeGitStatus | null>(null);
  const [gitBranches, setGitBranches] = useState<IdeGitBranchItem[]>([]);
  const [gitStashes, setGitStashes] = useState<IdeGitStashItem[]>([]);
  const [gitWorktrees, setGitWorktrees] = useState<IdeGitWorktreeItem[]>([]);
  const [gitUndoInfo, setGitUndoInfo] = useState<IdeGitUndoInfo | null>(null);
  const [gitBusyAction, setGitBusyAction] = useState<string | null>(null);

  // Center-stage mode: code editor vs standalone Gitilla Commit Graph / Diff / Conflict / Full-Stage GPU / GitHub / Publish / Testing / 408 Lab
  const [centerMode, setCenterMode] = useState<
    | 'editor'
    | 'git-graph'
    | 'git-diff'
    | 'git-conflict'
    | 'gpu'
    | 'github'
    | 'publish'
    | 'testing'
    | 'architecture'
    | 'cs408'
  >('editor');
  const [cs408Target, setCs408Target] = useState<{
    labId?: Cs408LabId;
    subject?: Cs408SubjectId;
  }>({});
  const [dataTab, setDataTab] = useState<'active' | 'background' | null>(null);
  const dataActive = centerMode === 'editor' && dataTab === 'active';
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioUsed, setStudioUsed] = useState(false);
  const [canvasMode, setCanvasMode] = useState<CanvasMode>('closed');
  const [canvasHost, setCanvasHost] = useState<HTMLDivElement | null>(null);
  const [studioViews] = useState<StudioHost['views']>(() => new Map());
  const studioVisible = studioOpen && centerMode === 'editor' && !dataActive;
  const canvasVisible =
    studioVisible && (canvasMode === 'full' || canvasMode === 'split');
  const canvasOnly = canvasVisible && canvasMode === 'full';
  const toolTabOpen = dataTab || canvasMode !== 'closed';
  const rootRef = useRef(projectRoot);
  rootRef.current = projectRoot;
  const [latestTestRecord, setLatestTestRecord] =
    useState<IdeTestingRecord | null>(() => loadIdeTestRecords()[0] ?? null);
  const [timedRunBusy, setTimedRunBusy] = useState(false);
  const [pendingPublishCount, setPendingPublishCount] = useState(() =>
    countAllPendingPublishItems(loadPublishStore()),
  );
  const [publishManifestVersion, setPublishManifestVersion] = useState(0);
  const autoSyncRunningRef = useRef(false);
  const autoSyncDirtySinceRef = useRef<Map<string, number>>(new Map());
  const autoSyncLastSigRef = useRef<Map<string, string>>(new Map());
  const autoSyncSecretNotifiedRef = useRef<Map<string, string>>(new Map());
  const [gitDiffTarget, setGitDiffTarget] = useState<{
    relativePath: string;
    staged: boolean;
    commitHash?: string | null;
    commitSubject?: string | null;
  } | null>(null);
  const [gitParsedDiff, setGitParsedDiff] = useState<IdeGitParsedDiff | null>(
    null,
  );
  const [gitDiffLoading, setGitDiffLoading] = useState(false);

  const [gitGraphCommits, setGitGraphCommits] = useState<IdeGitCommitItem[]>(
    [],
  );
  const [gitGraphHasMore, setGitGraphHasMore] = useState(false);
  const [gitGraphLoading, setGitGraphLoading] = useState(false);

  // nvitop-inspired Full-Stage GPU / Hardware Monitor state
  const [gpuSnapshot, setGpuSnapshot] = useState<IdeGpuSnapshot | null>(null);
  const [gpuHistoryByIdx, setGpuHistoryByIdx] = useState<
    Record<number, GpuHistorySample[]>
  >({});
  const [hostHistory, setHostHistory] = useState<HostHistorySample[]>([]);
  const [gpuRefreshMs, setGpuRefreshMs] = useState(1500);
  const [gpuPaused, setGpuPaused] = useState(false);
  const [gpuLoading, setGpuLoading] = useState(false);
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [cudaSelection, setCudaSelection] = useState<IdeCudaSelection>(
    loadSavedCudaSelection,
  );
  const [gitBranchFilter, setGitBranchFilter] = useState('');
  const [gitGraphSearch, setGitGraphSearch] = useState('');
  const [gitSelectedHash, setGitSelectedHash] = useState<string | null>(null);
  const [gitCommitDetail, setGitCommitDetail] =
    useState<IdeGitCommitDetail | null>(null);
  const [gitDetailLoading, setGitDetailLoading] = useState(false);

  const [gitConflictTarget, setGitConflictTarget] = useState<{
    relativePath: string;
    rawContent: string;
    loading: boolean;
  } | null>(null);

  // Lazy per-file Git Blame cache for status-bar line attribution
  const [blameEnabled, setBlameEnabled] = useState(true);
  const [blameCache, setBlameCache] = useState<
    Record<string, IdeGitBlameLine[]>
  >({});

  // Quick Open (Ctrl+P) & Symbol Jump (Ctrl+Shift+O) modal
  const [paletteMode, setPaletteMode] = useState<'files' | 'symbols' | null>(
    null,
  );
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIdx, setPaletteIdx] = useState(0);

  // Bottom real PTY terminal, Output log & Problems drawer (VS Code-aligned)
  // Once booted on first launch, PTY sessions stay mounted & alive across drawer hide/show and tab switches.
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<IdeBottomPanelTab>(
    () => loadIdeTerminalDrawerPrefs().bottomTab,
  );
  const [terminalHeight, setTerminalHeight] = useState<number>(
    () => loadIdeTerminalDrawerPrefs().height,
  );
  const [terminalMaximized, setTerminalMaximized] = useState(false);
  const [terminalSessions, setTerminalSessions] = useState<
    IdeTerminalSessionEntry[]
  >([]);
  const [terminalStatusById, setTerminalStatusById] = useState<
    Record<string, TerminalTab['status']>
  >({});
  const terminalNonceRef = useRef(1);
  const [outputLogs, setOutputLogs] = useState<
    Array<{
      id: string;
      timestamp: number;
      title: string;
      command: string;
      status: 'passed' | 'failed';
      durationText: string;
      stdout: string;
      stderr: string;
    }>
  >([]);
  const terminalHandlesRef = useRef<Map<string, TerminalSessionViewHandle>>(
    new Map(),
  );
  const terminalDrawerRef = useRef<HTMLDivElement | null>(null);
  const pendingTerminalCmdRef = useRef<string | null>(null);
  const prevTerminalVisibleRef = useRef(false);
  const terminalDragRef = useRef<{
    startY: number;
    startH: number;
    latestH: number;
  } | null>(null);

  useEffect(() => {
    saveIdeTerminalDrawerPrefs({ height: terminalHeight, bottomTab });
  }, [bottomTab, terminalHeight]);

  // LSP status & active servers
  const [lspDetection, setLspDetection] = useState<IdeLspDetection | null>(
    null,
  );
  const [activeLspName, setActiveLspName] = useState<string | null>(null);
  const diagTimersRef = useRef<Map<string, number>>(new Map());

  // Right-side Interactive Execution & ML Tensor Microscope
  const [interactiveOpen, setInteractiveOpen] = useState(false);
  // Shared Jupyter Logic Graph & Step-Through right-side dock
  const logicDock = useLogicGraphDockState();
  const [logicGraphOpen, setLogicGraphOpen] = useState(false);
  const [logicGraphWidth, setLogicGraphWidth] = useState(420);
  function showStudio(mode?: CanvasMode) {
    setStudioUsed(true);
    setCenterMode('editor');
    setDataTab((t) => t && 'background');
    setLogicGraphOpen(false);
    setKnowledgeSplitDoc(null);
    setInteractiveOpen(false);
    setStudioOpen(true);
    if (mode) setCanvasMode(mode);
  }
  function toggleStudio() {
    if (studioVisible) setStudioOpen(false);
    else showStudio();
  }
  const showStudioRef = useRef(showStudio);
  showStudioRef.current = showStudio;
  useEffect(() => {
    const onOpenStudio = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenEngineeringStudioEventDetail>)
        .detail;
      if (!detail) return;
      if (detail.mode === 'closed') {
        setCanvasMode('closed');
        return;
      }
      showStudioRef.current(detail.mode === 'panel' ? undefined : detail.mode);
    };
    window.addEventListener(
      SEAMIND_OPEN_ENGINEERING_STUDIO_EVENT,
      onOpenStudio,
    );
    return () => {
      window.removeEventListener(
        SEAMIND_OPEN_ENGINEERING_STUDIO_EVENT,
        onOpenStudio,
      );
    };
  }, []);
  useEffect(() => {
    const onOpenCs408 = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenCs408LabEventDetail>).detail ?? {};
      setCs408Target({ labId: detail.labId, subject: detail.subject });
      setStudioOpen(false);
      setLogicGraphOpen(false);
      setKnowledgeSplitDoc(null);
      setInteractiveOpen(false);
      setCenterMode('cs408');
    };
    window.addEventListener(SEAMIND_OPEN_CS408_LAB_EVENT, onOpenCs408);
    return () => {
      window.removeEventListener(SEAMIND_OPEN_CS408_LAB_EVENT, onOpenCs408);
    };
  }, []);
  const logicDragRef = useRef<{
    startX: number;
    startW: number;
    latestW: number;
  } | null>(null);
  const logicHostRef = useRef<HTMLDivElement | null>(null);
  const [ideLogicHighlight, setIdeLogicHighlight] = useState<{
    path: string;
    hl: IdeLogicCodeHighlight;
  } | null>(null);

  // Right-side Knowledge Base Document / Mindmap Split Dock
  const [fallbackLibrarySnapshot, setFallbackLibrarySnapshot] =
    useState<LibrarySnapshot | null>(null);
  const [loadingLibrarySnapshot, setLoadingLibrarySnapshot] = useState(false);
  const effectiveLibrarySnapshot =
    librarySnapshot && librarySnapshot.documents.length > 0
      ? librarySnapshot
      : (fallbackLibrarySnapshot ?? librarySnapshot ?? null);
  const [knowledgeSplitDoc, setKnowledgeSplitDoc] =
    useState<MapDocument | null>(null);
  const [knowledgeSplitViewMode, setKnowledgeSplitViewMode] =
    useState<IdeKnowledgeKind>('doc');
  const [knowledgeSplitWidth, setKnowledgeSplitWidth] = useState(460);
  const knowledgeSplitHostRef = useRef<HTMLDivElement | null>(null);
  const knowledgeSplitDragRef = useRef<{
    startX: number;
    startW: number;
    latestW: number;
  } | null>(null);

  const requestRefreshLibrarySnapshot = useCallback(() => {
    if (!isTauri() || loadingLibrarySnapshot) return;
    setLoadingLibrarySnapshot(true);
    void libraryApi
      .status()
      .then((snap) => setFallbackLibrarySnapshot(snap))
      .catch(() => {})
      .finally(() => setLoadingLibrarySnapshot(false));
  }, [loadingLibrarySnapshot]);

  // Proactively warm library snapshot when entering IDE if parent snapshot isn't populated yet
  const warmedLibraryRef = useRef(false);
  useEffect(() => {
    if (!active || warmedLibraryRef.current) return;
    if (
      effectiveLibrarySnapshot &&
      effectiveLibrarySnapshot.documents.length > 0
    ) {
      warmedLibraryRef.current = true;
      return;
    }
    warmedLibraryRef.current = true;
    requestRefreshLibrarySnapshot();
  }, [active, effectiveLibrarySnapshot, requestRefreshLibrarySnapshot]);

  const activeKnowledgeSplitDoc = useMemo(() => {
    if (!knowledgeSplitDoc) return null;
    const fresh = effectiveLibrarySnapshot?.documents.find(
      (d) => d.relativePath === knowledgeSplitDoc.relativePath,
    );
    return fresh ?? knowledgeSplitDoc;
  }, [effectiveLibrarySnapshot, knowledgeSplitDoc]);

  const handleSelectKnowledgeSplitDoc = useCallback(
    (doc: MapDocument, initialView: IdeKnowledgeKind) => {
      setCenterMode('editor');
      setInteractiveOpen(false);
      setStudioOpen(false);
      setLogicGraphOpen(false);
      setIdeLogicHighlight(null);
      setKnowledgeSplitDoc(doc);
      setKnowledgeSplitViewMode(initialView);
    },
    [],
  );

  const handleCloseKnowledgeSplit = useCallback(() => {
    setKnowledgeSplitDoc(null);
  }, []);

  const handleKnowledgeSplitResizerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const startW = Math.round(
        knowledgeSplitHostRef.current?.getBoundingClientRect().width ||
          knowledgeSplitWidth,
      );
      knowledgeSplitDragRef.current = {
        startX: e.clientX,
        startW,
        latestW: startW,
      };
      document.body.style.cursor = 'col-resize';
    },
    [knowledgeSplitWidth],
  );

  const handleKnowledgeSplitResizerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = knowledgeSplitDragRef.current;
      if (!drag) return;
      const next = Math.round(
        Math.max(320, Math.min(860, drag.startW + (drag.startX - e.clientX))),
      );
      drag.latestW = next;
      if (knowledgeSplitHostRef.current) {
        knowledgeSplitHostRef.current.style.width = `${next}px`;
      }
    },
    [],
  );

  const handleKnowledgeSplitResizerUp = useCallback(() => {
    const drag = knowledgeSplitDragRef.current;
    knowledgeSplitDragRef.current = null;
    document.body.style.cursor = '';
    if (drag && drag.latestW !== knowledgeSplitWidth) {
      setKnowledgeSplitWidth(drag.latestW);
    }
  }, [knowledgeSplitWidth]);
  const [pythonEnvs, setPythonEnvs] = useState<PythonEnvInfo[]>([]);
  const [selectedPythonPath, setSelectedPythonPath] = useState('');
  const [kernelState, setKernelState] = useState<
    'idle' | 'starting' | 'ready' | 'running' | 'error'
  >('idle');
  const kernelIdRef = useRef<string | null>(null);
  const runCounterRef = useRef(0);
  const [interactiveRuns, setInteractiveRuns] = useState<
    IdeInteractiveRunEntry[]
  >([]);
  const [inspectedVars, setInspectedVars] = useState<IdeTensorInspectItem[]>(
    [],
  );

  // Notice toast
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      if (kernelIdRef.current && isTauri()) {
        void terminalApi
          .closePythonKernel({ kernelId: kernelIdRef.current })
          .catch(() => {});
        kernelIdRef.current = null;
      }
    };
  }, []);

  const scheduleLspSyncAndLint = useCallback(
    (relativePath: string, language: string, content: string) => {
      if (!projectRoot || !isTauri()) return;
      const prev = diagTimersRef.current.get(relativePath);
      if (prev !== undefined) window.clearTimeout(prev);
      const timer = window.setTimeout(() => {
        diagTimersRef.current.delete(relativePath);
        void ideApi
          .lspSyncDocument({
            root: projectRoot,
            relativePath,
            language,
            content,
          })
          .then((serverName) => {
            if (serverName) setActiveLspName(serverName);
          })
          .catch(() => {})
          .finally(() => {
            void ideApi
              .lspDiagnostics({
                root: projectRoot,
                relativePath,
                language,
                content,
              })
              .then((diagnostics) => {
                setBuffers((curr) => {
                  const target = curr[relativePath];
                  if (!target) return curr;
                  return {
                    ...curr,
                    [relativePath]: { ...target, diagnostics },
                  };
                });
              })
              .catch(() => {});
          });
      }, 340);
      diagTimersRef.current.set(relativePath, timer);
    },
    [projectRoot],
  );

  const symbolTimersRef = useRef<Map<string, number>>(new Map());
  const scheduleSymbolRefresh = useCallback(
    (relativePath: string, content: string) => {
      if (!isTauri()) return;
      const prev = symbolTimersRef.current.get(relativePath);
      if (prev !== undefined) window.clearTimeout(prev);
      const timer = window.setTimeout(() => {
        symbolTimersRef.current.delete(relativePath);
        void ideApi
          .extractSymbols(relativePath, content)
          .then((symbols) => {
            setBuffers((curr) => {
              const target = curr[relativePath];
              if (!target) return curr;
              return { ...curr, [relativePath]: { ...target, symbols } };
            });
          })
          .catch(() => {
            // ignore unsupported language symbol extraction errors
          });
      }, 260);
      symbolTimersRef.current.set(relativePath, timer);
    },
    [],
  );

  // Load directory entries, file index, and Git status whenever projectRoot changes
  const refreshDirectory = useCallback(
    async (root: string, relativeDir = '') => {
      if (!root || !isTauri()) return;
      try {
        const entries = await ideApi.listDir(root, relativeDir || undefined);
        if (!relativeDir) setProjectRootMissing(false);
        setDirEntries((prev) => ({ ...prev, [relativeDir]: entries }));
      } catch (err) {
        if (!relativeDir) {
          setProjectRootMissing(true);
          setDirEntries({});
          setIndexedFiles([]);
          setRecentProjects(removeRecentIdeProject(root));
        }
        flashNotice(
          err instanceof Error
            ? err.message
            : '项目目录不存在或已被外部重命名，请重新选择目录',
        );
      }
    },
    [flashNotice],
  );

  // Lightweight status-only Git refresh (1 async command) for file saves & fast project open
  const refreshGitStatusLight = useCallback(async (root: string) => {
    if (!root || !isTauri()) return;
    try {
      const status = await ideApi.gitStatus(root);
      setGitStatus(status);
    } catch {
      setGitStatus(null);
    }
  }, []);

  const refreshGitStatus = useCallback(async (root: string) => {
    if (!root || !isTauri()) return;
    const [statusRes, branchRes, stashRes, wtRes, undoRes] =
      await Promise.allSettled([
        ideApi.gitStatus(root),
        ideApi.gitBranches(root),
        ideApi.gitStashes(root),
        ideApi.gitWorktrees(root),
        ideApi.gitSessionUndoInfo(root),
      ]);
    if (statusRes.status === 'fulfilled') {
      setGitStatus(statusRes.value);
    } else {
      setGitStatus(null);
    }
    setGitBranches(branchRes.status === 'fulfilled' ? branchRes.value : []);
    setGitStashes(stashRes.status === 'fulfilled' ? stashRes.value : []);
    setGitWorktrees(wtRes.status === 'fulfilled' ? wtRes.value : []);
    setGitUndoInfo(undoRes.status === 'fulfilled' ? undoRes.value : null);
    setBlameCache({});
  }, []);

  const loadGitGraph = useCallback(
    async (
      root: string,
      opts?: {
        skip?: number;
        append?: boolean;
        branchFilter?: string;
        searchQuery?: string;
      },
    ) => {
      if (!root || !isTauri()) return;
      const skip = opts?.skip ?? 0;
      const bf = opts?.branchFilter ?? gitBranchFilter;
      const sq = opts?.searchQuery ?? gitGraphSearch;
      setGitGraphLoading(true);
      try {
        const page = await ideApi.gitGraph({
          root,
          limit: 100,
          skip,
          branchFilter: bf || null,
          searchQuery: sq.trim() || null,
        });
        setGitGraphCommits((prev) =>
          opts?.append ? [...prev, ...page.commits] : page.commits,
        );
        setGitGraphHasMore(page.hasMore);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '加载提交图失败');
      } finally {
        setGitGraphLoading(false);
      }
    },
    [flashNotice, gitBranchFilter, gitGraphSearch],
  );

  const handleSelectCommit = useCallback(
    async (hash: string) => {
      if (!projectRoot || !isTauri()) return;
      setGitSelectedHash(hash);
      setGitDetailLoading(true);
      try {
        const detail = await ideApi.gitCommitDetail(projectRoot, hash);
        setGitCommitDetail(detail);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '加载提交详情失败');
        setGitCommitDetail(null);
      } finally {
        setGitDetailLoading(false);
      }
    },
    [flashNotice, projectRoot],
  );

  const openGitGraph = useCallback(
    (focusHash?: string) => {
      if (!projectRoot) return;
      setCenterMode('git-graph');
      void loadGitGraph(projectRoot, { skip: 0, append: false });
      if (focusHash) {
        void handleSelectCommit(focusHash);
      }
    },
    [handleSelectCommit, loadGitGraph, projectRoot],
  );

  const openWorkingDiff = useCallback(
    async (relativePath: string, staged: boolean) => {
      if (!projectRoot || !isTauri()) return;
      setCenterMode('git-diff');
      setGitDiffTarget({
        relativePath,
        staged,
        commitHash: null,
        commitSubject: null,
      });
      setGitDiffLoading(true);
      try {
        const parsed = await ideApi.gitDiffParsed(
          projectRoot,
          relativePath,
          staged,
        );
        setGitParsedDiff(parsed);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '加载 Diff 失败');
        setGitParsedDiff(null);
      } finally {
        setGitDiffLoading(false);
      }
    },
    [flashNotice, projectRoot],
  );

  const openCommitFileDiff = useCallback(
    async (hash: string, relativePath: string, subject: string) => {
      if (!projectRoot || !isTauri()) return;
      setCenterMode('git-diff');
      setGitDiffTarget({
        relativePath,
        staged: false,
        commitHash: hash,
        commitSubject: subject,
      });
      setGitDiffLoading(true);
      try {
        const parsed = await ideApi.gitCommitFileDiff(
          projectRoot,
          hash,
          relativePath,
        );
        setGitParsedDiff(parsed);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '加载提交差异失败');
        setGitParsedDiff(null);
      } finally {
        setGitDiffLoading(false);
      }
    },
    [flashNotice, projectRoot],
  );

  const openConflictResolver = useCallback(
    async (relativePath: string) => {
      if (!projectRoot || !isTauri()) return;
      setCenterMode('git-conflict');
      setGitConflictTarget({ relativePath, rawContent: '', loading: true });
      try {
        const file = await ideApi.readFile(projectRoot, relativePath);
        setGitConflictTarget({
          relativePath,
          rawContent: file.content,
          loading: false,
        });
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '读取冲突文件失败');
        setGitConflictTarget(null);
        setCenterMode('editor');
      }
    },
    [flashNotice, projectRoot],
  );

  const reloadCleanOpenBuffers = useCallback(async () => {
    if (!projectRoot || !isTauri()) return;
    const cleanPaths = Object.values(buffers)
      .filter((b) => !b.isBinary && b.content === b.savedContent)
      .map((b) => b.relativePath);
    if (cleanPaths.length === 0) return;
    const loaded = await Promise.allSettled(
      cleanPaths.map((p) => ideApi.readFile(projectRoot, p)),
    );
    setBuffers((prev) => {
      const next = { ...prev };
      loaded.forEach((res, idx) => {
        if (res.status !== 'fulfilled') return;
        const p = cleanPaths[idx];
        const cur = next[p];
        if (!cur || cur.content !== cur.savedContent) return;
        next[p] = {
          ...cur,
          content: res.value.content,
          savedContent: res.value.content,
          size: res.value.size,
        };
      });
      return next;
    });
  }, [buffers, projectRoot]);

  const syncAfterGitMutation = useCallback(
    async (opts?: { reloadFiles?: boolean }) => {
      if (!projectRoot) return;
      await refreshGitStatus(projectRoot);
      if (opts?.reloadFiles) {
        await reloadCleanOpenBuffers();
        void refreshDirectory(projectRoot, '');
      }
      if (centerMode === 'git-graph') {
        void loadGitGraph(projectRoot, { skip: 0, append: false });
      }
      if (
        centerMode === 'git-diff' &&
        gitDiffTarget &&
        !gitDiffTarget.commitHash
      ) {
        void openWorkingDiff(gitDiffTarget.relativePath, gitDiffTarget.staged);
      }
    },
    [
      centerMode,
      gitDiffTarget,
      loadGitGraph,
      openWorkingDiff,
      projectRoot,
      refreshDirectory,
      refreshGitStatus,
      reloadCleanOpenBuffers,
    ],
  );

  const runGitOp = useCallback(
    async (
      tag: string,
      fn: () => Promise<string | void>,
      opts?: { reloadFiles?: boolean; successMsg?: string },
    ): Promise<boolean> => {
      setGitBusyAction(tag);
      try {
        const res = await fn();
        await syncAfterGitMutation({ reloadFiles: opts?.reloadFiles });
        const text =
          opts?.successMsg ??
          (typeof res === 'string' && res.trim() ? res.trim() : null);
        if (text) flashNotice(text);
        return true;
      } catch (err) {
        flashNotice(
          err instanceof Error ? err.message : `Git 操作失败 (${tag})`,
        );
        return false;
      } finally {
        setGitBusyAction(null);
      }
    },
    [flashNotice, syncAfterGitMutation],
  );

  const refreshProjectIndex = useCallback(async (root: string) => {
    if (!root || !isTauri()) return;
    const [filesRes, symbolsRes] = await Promise.allSettled([
      ideApi.listAllFiles(root, 8000),
      ideApi.indexProjectSymbols(root, 1500),
    ]);
    setIndexedFiles(
      filesRes.status === 'fulfilled' ? filesRes.value.files : [],
    );
    setWorkspaceSymbols(
      symbolsRes.status === 'fulfilled' ? symbolsRes.value : [],
    );
  }, []);

  const openProjectRoot = useCallback((nextRoot: string) => {
    const clean = nextRoot.trim();
    if (!clean) return;
    setProjectRoot(clean);
    setProjectRootMissing(false);
    setRecentProjects(saveRecentIdeProject(clean));
    setDirEntries({});
    setIndexedFiles([]);
    setExpandedDirs({});
    setWorkspaceSymbols([]);
    setBuffers({});
    setCursorMap({});
    setOpenOrder([]);
    setDataTab(null);
    setCanvasMode('closed');
    setPrimaryPath(null);
    setSecondaryPath(null);
    setSplitEditorOpen(false);
    setCenterMode('editor');
    setGitDiffTarget(null);
    setGitParsedDiff(null);
    setGitConflictTarget(null);
    setGitGraphCommits([]);
    setGitSelectedHash(null);
    setGitCommitDetail(null);
    setBlameCache({});
    setSearchResult(null);
  }, []);

  useEffect(() => {
    if (!projectRoot || !isTauri()) return;
    // Phase 1 (instant): root folder listing + lightweight git status
    void refreshDirectory(projectRoot, '');
    void refreshGitStatusLight(projectRoot);

    // Phase 2 (deferred 120ms): background index, LSP detection, Python envs, secondary Git refs
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void refreshProjectIndex(projectRoot);
      void ideApi
        .lspDetect(projectRoot)
        .then((res) => {
          if (!cancelled) setLspDetection(res);
        })
        .catch(() => {
          if (!cancelled) setLspDetection(null);
        });
      void terminalApi
        .detectPythonEnvs({ cwd: projectRoot })
        .then((envs) => {
          if (!cancelled) setPythonEnvs(envs);
        })
        .catch(() => {
          if (!cancelled) setPythonEnvs([]);
        });
      void Promise.allSettled([
        ideApi.gitBranches(projectRoot),
        ideApi.gitStashes(projectRoot),
        ideApi.gitWorktrees(projectRoot),
        ideApi.gitSessionUndoInfo(projectRoot),
      ]).then(([bRes, sRes, wRes, uRes]) => {
        if (cancelled) return;
        setGitBranches(bRes.status === 'fulfilled' ? bRes.value : []);
        setGitStashes(sRes.status === 'fulfilled' ? sRes.value : []);
        setGitWorktrees(wRes.status === 'fulfilled' ? wRes.value : []);
        setGitUndoInfo(uRes.status === 'fulfilled' ? uRes.value : null);
      });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    projectRoot,
    refreshDirectory,
    refreshGitStatusLight,
    refreshProjectIndex,
  ]);

  const handleChooseProjectFolder = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const picked = await openFileDialog({
        directory: true,
        multiple: false,
        title: '选择本地代码工程目录',
        defaultPath: projectRoot || undefined,
      });
      if (typeof picked === 'string' && picked.trim()) {
        openProjectRoot(picked);
      }
    } catch {
      // user cancelled
    }
  }, [openProjectRoot, projectRoot]);

  const toggleExpandDir = useCallback(
    (relDir: string) => {
      setExpandedDirs((prev) => {
        const nextOpen = !prev[relDir];
        if (nextOpen && !dirEntries[relDir] && projectRoot) {
          void refreshDirectory(projectRoot, relDir);
        }
        return { ...prev, [relDir]: nextOpen };
      });
    },
    [dirEntries, projectRoot, refreshDirectory],
  );

  const openFile = useCallback(
    async (
      relativePath: string,
      options?: {
        targetPane?: 'primary' | 'secondary';
        line?: number;
        column?: number;
      },
    ) => {
      if (!projectRoot || !isTauri()) return;
      const pane = options?.targetPane ?? focusedPane;
      setCanvasMode((m) => (m === 'full' ? 'background' : m));
      setDataTab((tab) => tab && 'background');
      setCenterMode('editor');

      if (!buffers[relativePath]) {
        try {
          const loaded = await ideApi.readFile(projectRoot, relativePath);
          const name = relativePath.split('/').pop() ?? relativePath;
          const language = detectIdeLanguage(relativePath);
          const buf: IdeOpenFileBuffer = {
            relativePath: loaded.relativePath,
            name,
            language,
            content: loaded.content,
            savedContent: loaded.content,
            size: loaded.size,
            isBinary: loaded.isBinary,
            truncated: loaded.truncated,
            symbols: [],
            diagnostics: [],
            cursorLine: options?.line ?? 1,
            cursorCol: options?.column ?? 1,
          };
          setBuffers((prev) => ({ ...prev, [loaded.relativePath]: buf }));
          setOpenOrder((prev) =>
            prev.includes(loaded.relativePath)
              ? prev
              : [...prev, loaded.relativePath],
          );
          if (!loaded.isBinary) {
            scheduleSymbolRefresh(loaded.relativePath, loaded.content);
            scheduleLspSyncAndLint(
              loaded.relativePath,
              language,
              loaded.content,
            );
          }
          if (
            options?.targetPane === 'secondary' ||
            (pane === 'secondary' && splitEditorOpen)
          ) {
            if (options?.targetPane === 'secondary' && !splitEditorOpen) {
              setSplitEditorOpen(true);
            }
            setSecondaryPath(loaded.relativePath);
          } else {
            setPrimaryPath(loaded.relativePath);
          }
          if (options?.line) {
            setJumpRequest({
              path: loaded.relativePath,
              req: {
                line: options.line,
                column: options.column ?? 1,
                nonce: Date.now(),
              },
            });
          }
        } catch (err) {
          flashNotice(
            err instanceof Error ? err.message : `无法打开 ${relativePath}`,
          );
        }
        return;
      }

      if (
        options?.targetPane === 'secondary' ||
        (pane === 'secondary' && splitEditorOpen)
      ) {
        if (options?.targetPane === 'secondary' && !splitEditorOpen) {
          setSplitEditorOpen(true);
        }
        setSecondaryPath(relativePath);
      } else {
        setPrimaryPath(relativePath);
      }
      if (options?.line) {
        setJumpRequest({
          path: relativePath,
          req: {
            line: options.line,
            column: options.column ?? 1,
            nonce: Date.now(),
          },
        });
      }
    },
    [
      buffers,
      flashNotice,
      focusedPane,
      projectRoot,
      scheduleLspSyncAndLint,
      scheduleSymbolRefresh,
      splitEditorOpen,
    ],
  );

  const handleSaveFile = useCallback(
    async (relativePath: string, overrideContent?: string) => {
      if (!projectRoot || !isTauri()) return;
      const buf = buffers[relativePath];
      if (!buf || buf.isBinary) return;
      const nextContent = overrideContent ?? buf.content;
      try {
        await ideApi.writeFile(projectRoot, relativePath, nextContent);
        setBuffers((prev) => {
          const cur = prev[relativePath];
          if (!cur) return prev;
          return {
            ...prev,
            [relativePath]: {
              ...cur,
              content: nextContent,
              savedContent: nextContent,
            },
          };
        });
        // Invalidate only this file's blame cache & run lightweight status check
        const blameKey = `${projectRoot}::${relativePath}`;
        setBlameCache((prev) => {
          if (!(blameKey in prev)) return prev;
          const next = { ...prev };
          delete next[blameKey];
          return next;
        });
        flashNotice(`已保存 ${buf.name}`);
        void refreshGitStatusLight(projectRoot);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '保存失败');
      }
    },
    [buffers, flashNotice, projectRoot, refreshGitStatusLight],
  );

  const handleCloseTab = useCallback(
    (relativePath: string) => {
      setOpenOrder((prev) => {
        const next = prev.filter((p) => p !== relativePath);
        if (primaryPath === relativePath) {
          setPrimaryPath(next[next.length - 1] ?? null);
        }
        if (secondaryPath === relativePath) {
          setSecondaryPath(next.find((p) => p !== primaryPath) ?? null);
        }
        return next;
      });
      setBuffers((prev) => {
        const next = { ...prev };
        delete next[relativePath];
        return next;
      });
      setMdViewModes((prev) => {
        if (!(relativePath in prev)) return prev;
        const next = { ...prev };
        delete next[relativePath];
        return next;
      });
    },
    [primaryPath, secondaryPath],
  );

  // Create / Rename / Delete in Explorer
  const commitCreateEntry = useCallback(async () => {
    if (!creatingItem || !projectRoot || !isTauri()) return;
    const name = creatingItem.draft.trim().replace(/^[\\/]+/, '');
    if (!name) {
      setCreatingItem(null);
      return;
    }
    const rel = creatingItem.parentDir
      ? `${creatingItem.parentDir}/${name}`
      : name;
    try {
      const created = await ideApi.createEntry(
        projectRoot,
        rel,
        creatingItem.isDir,
      );
      if (!creatingItem.isDir && isIpynbPath(created)) {
        const starterJson = createStarterIdeNotebookJson(created);
        await ideApi
          .writeFile(projectRoot, created, starterJson)
          .catch(() => undefined);
      }
      setCreatingItem(null);
      await refreshDirectory(projectRoot, creatingItem.parentDir);
      void refreshProjectIndex(projectRoot);
      void refreshGitStatus(projectRoot);
      if (!creatingItem.isDir) {
        void openFile(created);
      }
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : '创建失败');
    }
  }, [
    creatingItem,
    flashNotice,
    openFile,
    projectRoot,
    refreshDirectory,
    refreshGitStatus,
    refreshProjectIndex,
  ]);

  const commitRenameEntry = useCallback(async () => {
    if (!renamingPath || !projectRoot || !isTauri()) return;
    const nextName = renameDraft.trim();
    const oldName = renamingPath.split('/').pop() ?? '';
    if (!nextName || nextName === oldName) {
      setRenamingPath(null);
      return;
    }
    const parent = renamingPath.includes('/')
      ? renamingPath.slice(0, renamingPath.lastIndexOf('/'))
      : '';
    const toRel = parent ? `${parent}/${nextName}` : nextName;
    try {
      const moved = await ideApi.renameEntry(projectRoot, renamingPath, toRel);
      setRenamingPath(null);
      await refreshDirectory(projectRoot, parent);
      void refreshProjectIndex(projectRoot);
      void refreshGitStatus(projectRoot);
      if (buffers[renamingPath]) {
        const oldBuf = buffers[renamingPath];
        setBuffers((prev) => {
          const next = { ...prev };
          delete next[renamingPath];
          next[moved] = {
            ...oldBuf,
            relativePath: moved,
            name: nextName,
            language: detectIdeLanguage(moved),
          };
          return next;
        });
        setOpenOrder((prev) =>
          prev.map((p) => (p === renamingPath ? moved : p)),
        );
        setMdViewModes((prev) => {
          if (!(renamingPath in prev)) return prev;
          const next = { ...prev };
          next[moved] = next[renamingPath];
          delete next[renamingPath];
          return next;
        });
        if (primaryPath === renamingPath) setPrimaryPath(moved);
        if (secondaryPath === renamingPath) setSecondaryPath(moved);
      }
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : '重命名失败');
    }
  }, [
    buffers,
    flashNotice,
    primaryPath,
    projectRoot,
    refreshDirectory,
    refreshGitStatus,
    refreshProjectIndex,
    renameDraft,
    renamingPath,
    secondaryPath,
  ]);

  const handleDeleteEntry = useCallback(
    async (entry: IdeDirEntry) => {
      if (!projectRoot || !isTauri()) return;
      const parent = entry.relativePath.includes('/')
        ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf('/'))
        : '';
      try {
        await ideApi.deleteEntry(projectRoot, entry.relativePath);
        handleCloseTab(entry.relativePath);
        await refreshDirectory(projectRoot, parent);
        void refreshProjectIndex(projectRoot);
        void refreshGitStatus(projectRoot);
        flashNotice(`已删除 ${entry.name}`);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '删除失败');
      }
    },
    [
      flashNotice,
      handleCloseTab,
      projectRoot,
      refreshDirectory,
      refreshGitStatus,
      refreshProjectIndex,
    ],
  );

  // Keep refs of live explorer & buffer maps so external fs sync runs without recreating timers
  const expandedDirsRef = useRef(expandedDirs);
  expandedDirsRef.current = expandedDirs;
  const dirEntriesRef = useRef(dirEntries);
  dirEntriesRef.current = dirEntries;
  const buffersRef = useRef(buffers);
  buffersRef.current = buffers;
  const openOrderRef = useRef(openOrder);
  openOrderRef.current = openOrder;
  const fsSyncRunningRef = useRef(false);

  // Prune vanished / renamed folders from recent projects (works immediately + upgrades via Rust IPC)
  const pruneStaleRecentProjects = useCallback(async () => {
    if (!isTauri()) return;
    const stored = loadRecentIdeProjects();
    if (stored.length === 0) return;
    let alive: string[] | null = null;
    try {
      alive = await ideApi.pruneExistingDirs(stored);
    } catch {
      const checks = await Promise.allSettled(
        stored.map((dir) => ideApi.listDir(dir)),
      );
      alive = stored.filter((_, idx) => checks[idx]?.status === 'fulfilled');
    }
    if (!alive) return;
    const same =
      alive.length === stored.length &&
      alive.every((p, idx) => p.toLowerCase() === stored[idx]?.toLowerCase());
    if (!same) {
      setRecentProjects(replaceRecentIdeProjects(alive));
    }
  }, []);

  // Reconcile Explorer tree, expanded subfolders, file index & open tabs with real disk state
  const syncWorkspaceFromDisk = useCallback(
    async (root: string, opts?: { force?: boolean; silent?: boolean }) => {
      if (!root || !isTauri() || fsSyncRunningRef.current) return;
      fsSyncRunningRef.current = true;
      try {
        let rootEntries: IdeDirEntry[];
        try {
          rootEntries = await ideApi.listDir(root);
        } catch {
          setProjectRootMissing(true);
          setDirEntries({});
          setIndexedFiles([]);
          setRecentProjects(removeRecentIdeProject(root));
          if (!opts?.silent) {
            flashNotice(
              `目录「${projectFolderName(root)}」已在外部重命名或移动，请重新选择目录`,
            );
          }
          return;
        }

        setProjectRootMissing(false);
        const expandedKeys = Object.entries(expandedDirsRef.current)
          .filter(([, isOpen]) => Boolean(isOpen))
          .map(([k]) => k)
          .filter((k) => k.length > 0);

        const nextMap: Record<string, IdeDirEntry[]> = { '': rootEntries };
        const vanishedExpanded = new Set<string>();

        if (expandedKeys.length > 0) {
          const subResults = await Promise.allSettled(
            expandedKeys.map((rel) => ideApi.listDir(root, rel)),
          );
          expandedKeys.forEach((rel, idx) => {
            const r = subResults[idx];
            if (r && r.status === 'fulfilled') {
              nextMap[rel] = r.value;
            } else {
              vanishedExpanded.add(rel);
            }
          });
        }

        const sigOf = (list?: IdeDirEntry[]) =>
          (list ?? [])
            .map((e) => `${e.relativePath}|${e.isDir ? 1 : 0}|${e.size}`)
            .join('\n');

        const prevMap = dirEntriesRef.current;
        const nextKeys = Object.keys(nextMap);
        let treeChanged =
          Boolean(opts?.force) ||
          vanishedExpanded.size > 0 ||
          sigOf(prevMap['']) !== sigOf(nextMap['']);

        if (!treeChanged) {
          for (const k of nextKeys) {
            if (sigOf(prevMap[k]) !== sigOf(nextMap[k])) {
              treeChanged = true;
              break;
            }
          }
        }

        if (vanishedExpanded.size > 0) {
          setExpandedDirs((prev) => {
            const next = { ...prev };
            for (const k of vanishedExpanded) delete next[k];
            return next;
          });
        }

        if (treeChanged) {
          setDirEntries((prev) => {
            const merged: Record<string, IdeDirEntry[]> = {
              ...prev,
              ...nextMap,
            };
            for (const k of vanishedExpanded) delete merged[k];
            return merged;
          });
          void refreshProjectIndex(root);
          void refreshGitStatusLight(root);
        }

        // Reconcile open tabs: close vanished clean ghost tabs & reload externally edited clean tabs
        const openPaths = openOrderRef.current;
        if (openPaths.length > 0 && (treeChanged || opts?.force)) {
          const checks = await Promise.allSettled(
            openPaths.map((rel) => ideApi.readFile(root, rel)),
          );
          const vanishedClean: string[] = [];
          const reloaded: Array<{
            rel: string;
            content: string;
            size: number;
          }> = [];
          checks.forEach((res, idx) => {
            const rel = openPaths[idx];
            const buf = buffersRef.current[rel];
            if (!buf) return;
            const isClean = buf.content === buf.savedContent;
            if (res.status === 'rejected') {
              if (isClean) {
                vanishedClean.push(rel);
              }
            } else if (
              isClean &&
              !buf.isBinary &&
              res.value.content !== buf.savedContent
            ) {
              reloaded.push({
                rel,
                content: res.value.content,
                size: res.value.size,
              });
            }
          });

          if (reloaded.length > 0) {
            setBuffers((prev) => {
              const next = { ...prev };
              for (const item of reloaded) {
                const cur = next[item.rel];
                if (!cur || cur.content !== cur.savedContent) continue;
                next[item.rel] = {
                  ...cur,
                  content: item.content,
                  savedContent: item.content,
                  size: item.size,
                };
              }
              return next;
            });
          }

          for (const rel of vanishedClean) {
            handleCloseTab(rel);
          }
        }
      } finally {
        fsSyncRunningRef.current = false;
      }
    },
    [flashNotice, handleCloseTab, refreshGitStatusLight, refreshProjectIndex],
  );

  // Prune dead/renamed recent project folders on mount & when Editor becomes active
  useEffect(() => {
    if (!active || !isTauri()) return;
    void pruneStaleRecentProjects();
  }, [active, pruneStaleRecentProjects]);

  // Real-time Desktop / External FS sync: Rust notify push + window focus + lightweight active check
  useEffect(() => {
    if (!active || !projectRoot || !isTauri()) return;
    let disposed = false;
    let unlistenFs: (() => void) | null = null;

    // 1) Native OS-level notify watcher (active once Rust binary includes ide_watch_workspace)
    void ideApi.watchWorkspace(projectRoot).catch(() => {});
    void listen<{ root: string; exists: boolean }>(
      'ide-workspace-fs-changed',
      (ev) => {
        if (disposed) return;
        if (
          ev.payload.root.toLowerCase() === projectRoot.trim().toLowerCase()
        ) {
          void syncWorkspaceFromDisk(projectRoot, {
            force: true,
            silent: true,
          });
          if (!ev.payload.exists) {
            void pruneStaleRecentProjects();
          }
        }
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unlistenFs = fn;
      })
      .catch(() => {});

    // 2) Instant reconciliation when returning from Windows Desktop / Explorer
    const onFocusOrVisible = () => {
      if (document.hidden) return;
      void syncWorkspaceFromDisk(projectRoot, { silent: true });
      void pruneStaleRecentProjects();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    // 3) Lightweight 2.5s disk check while visible (handles side-by-side Explorer renames immediately via HMR)
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void syncWorkspaceFromDisk(projectRoot, { silent: true });
    }, 2500);

    return () => {
      disposed = true;
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(timer);
      unlistenFs?.();
      void ideApi.unwatchWorkspace().catch(() => {});
    };
  }, [active, projectRoot, pruneStaleRecentProjects, syncWorkspaceFromDisk]);

  // Ripgrep-grade workspace search (Rust)
  const runSearch = useCallback(async () => {
    if (!projectRoot || !isTauri()) return;
    if (!searchQuery.trim()) {
      setSearchResult(null);
      setSearchError(null);
      return;
    }
    setSearchBusy(true);
    setSearchError(null);
    try {
      const res = await ideApi.searchWorkspace({
        root: projectRoot,
        query: searchQuery,
        caseSensitive: searchCaseSensitive,
        useRegex: searchRegex,
        includeFilter: searchInclude || undefined,
      });
      setSearchResult(res);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : '搜索失败');
    } finally {
      setSearchBusy(false);
    }
  }, [
    projectRoot,
    searchCaseSensitive,
    searchInclude,
    searchQuery,
    searchRegex,
  ]);

  // Active buffer & isolated cursor for status bar, breadcrumbs, and symbol jump
  const activePath =
    focusedPane === 'secondary' && splitEditorOpen && secondaryPath
      ? secondaryPath
      : primaryPath;
  const activeBuffer = activePath ? (buffers[activePath] ?? null) : null;
  const activeCursor = activePath
    ? (cursorMap[activePath] ?? {
        line: activeBuffer?.cursorLine ?? 1,
        col: activeBuffer?.cursorCol ?? 1,
        selected: 0,
      })
    : { line: 1, col: 1, selected: 0 };
  const activeIsBinary = activeBuffer?.isBinary ?? false;
  const editingFile = centerMode === 'editor' && !dataActive && !canvasOnly;
  const editorSession = useMemo(
    () => (projectRoot ? crypto.randomUUID() : ''),
    [projectRoot],
  );
  const fileId =
    editingFile && activeBuffer
      ? editorSession + '/' + activeBuffer.relativePath
      : undefined;
  const readableFile =
    active &&
    activeBuffer &&
    fileId &&
    !activeIsBinary &&
    !isIpynbPath(activeBuffer.relativePath) &&
    !/^(?:\.env(?:\..*)?|.*\.(?:pem|key|pfx)|id_(?:rsa|ed25519))$/i.test(
      activeBuffer.name,
    );
  useAgentEditorFile(
    readableFile && activeBuffer && fileId
      ? {
          id: fileId,
          relativePath: activeBuffer.relativePath,
          language: activeBuffer.language,
          content: activeBuffer.content,
          dirty: activeBuffer.content !== activeBuffer.savedContent,
          cursorLine: activeCursor.line,
        }
      : null,
  );
  useAgentPage(
    'editor',
    active
      ? {
          subView: dataActive
            ? 'data'
            : readableFile
              ? 'code'
              : centerMode === 'publish' || centerMode === 'testing'
                ? centerMode
                : 'default',
          label: dataActive
            ? '数据探索'
            : canvasOnly
              ? '工程画布'
              : {
                  editor: '代码编辑器',
                  'git-graph': '提交图',
                  'git-diff': '代码差异',
                  'git-conflict': '冲突处理',
                  gpu: 'GPU 监控',
                  github: 'GitHub',
                  publish: '发布',
                  testing: '测试',
                  architecture: '项目架构',
                  cs408: '408 动手实验室',
                }[centerMode],
          title: editingFile ? activeBuffer?.name : undefined,
          id: fileId,
          detail: [
            projectRoot.split(/[/\\]/).pop(),
            editingFile &&
              splitEditorOpen &&
              (focusedPane === 'secondary' && secondaryPath
                ? '右编辑区'
                : '左编辑区'),
            editingFile && activeBuffer?.relativePath,
            editingFile && activeBuffer?.language,
          ]
            .filter(Boolean)
            .join(' · '),
        }
      : null,
  );
  const ideLogicOwnerId =
    activeBuffer && !activeIsBinary
      ? makeIdeLogicOwnerId(projectRoot, activeBuffer.relativePath)
      : '';
  const ideLogicDockActive =
    logicGraphOpen &&
    centerMode === 'editor' &&
    logicDock.open &&
    isIdeLogicOwnerId(logicDock.ownerId);

  const openIdeLogicGraph = useCallback(
    (panelMode: 'logic-graph' | 'step-through' = 'logic-graph') => {
      if (!activeBuffer || activeBuffer.isBinary) {
        flashNotice('请先打开一个代码文件以查看逻辑图');
        return;
      }
      const ownerId = makeIdeLogicOwnerId(
        projectRoot,
        activeBuffer.relativePath,
      );
      const cells = buildIdeLogicGraphCells(activeBuffer, {
        kernelState,
        runs: interactiveRuns,
        inspectedVars,
      });
      setCenterMode('editor');
      setInteractiveOpen(false);
      setStudioOpen(false);
      setKnowledgeSplitDoc(null);
      setLogicGraphOpen(true);
      openLogicGraphDock({
        ownerKind: 'file',
        ownerId,
        tabId: ownerId,
        title: activeBuffer.name,
        cells,
        scope: 'file',
        panelMode,
      });
    },
    [
      activeBuffer,
      flashNotice,
      inspectedVars,
      interactiveRuns,
      kernelState,
      projectRoot,
    ],
  );

  const toggleIdeLogicGraph = useCallback(() => {
    if (logicGraphOpen && centerMode === 'editor') {
      setLogicGraphOpen(false);
      return;
    }
    openIdeLogicGraph('logic-graph');
  }, [centerMode, logicGraphOpen, openIdeLogicGraph]);

  // Keep Logic Graph open state synchronized when user clicks the panel's close button
  useEffect(() => {
    if (
      logicGraphOpen &&
      !logicDock.open &&
      isIdeLogicOwnerId(logicDock.ownerId)
    ) {
      setLogicGraphOpen(false);
    }
  }, [logicDock.open, logicDock.ownerId, logicGraphOpen]);

  // Follow active file switches while the IDE Logic Graph dock is open
  useEffect(() => {
    if (!active || !logicGraphOpen || centerMode !== 'editor') return;
    if (!activeBuffer || activeBuffer.isBinary || !ideLogicOwnerId) return;
    if (logicDock.open && logicDock.ownerId === ideLogicOwnerId) return;
    const cells = buildIdeLogicGraphCells(activeBuffer, {
      kernelState,
      runs: interactiveRuns,
      inspectedVars,
    });
    openLogicGraphDock({
      ownerKind: 'file',
      ownerId: ideLogicOwnerId,
      tabId: ideLogicOwnerId,
      title: activeBuffer.name,
      cells,
      scope: 'file',
    });
  }, [
    active,
    activeBuffer,
    centerMode,
    ideLogicOwnerId,
    inspectedVars,
    interactiveRuns,
    kernelState,
    logicDock.open,
    logicDock.ownerId,
    logicGraphOpen,
  ]);

  // Digest-gated sync of source edits only when Step-Through mode is active (IDE Logic Flow reads activeBuffer directly with 0 IPC/bus overhead)
  useEffect(() => {
    if (
      !active ||
      !ideLogicDockActive ||
      logicDock.panelMode !== 'step-through' ||
      !activeBuffer ||
      !ideLogicOwnerId
    ) {
      return;
    }
    const cells = buildIdeLogicGraphCells(activeBuffer, {
      kernelState,
      runs: interactiveRuns,
      inspectedVars,
    });
    syncLogicGraphLiveCells(
      ideLogicOwnerId,
      `file:${ideLogicOwnerId}`,
      activeBuffer.name,
      cells,
    );
  }, [
    active,
    activeBuffer,
    ideLogicDockActive,
    ideLogicOwnerId,
    inspectedVars,
    interactiveRuns,
    kernelState,
    logicDock.panelMode,
  ]);

  // Keep Step-Through active-node indicator synced to editor cursor line
  useEffect(() => {
    if (
      !active ||
      !ideLogicDockActive ||
      logicDock.panelMode !== 'step-through' ||
      !ideLogicOwnerId
    ) {
      return;
    }
    reportCodeCursorPosition(
      ideLogicOwnerId,
      IDE_LOGIC_CELL_ID,
      activeCursor.line,
    );
  }, [
    active,
    activeCursor.line,
    ideLogicDockActive,
    ideLogicOwnerId,
    logicDock.panelMode,
  ]);

  // Clear bound code-line illumination when closing the dock or switching files
  useEffect(() => {
    setIdeLogicHighlight(null);
  }, [ideLogicDockActive, activeBuffer?.relativePath]);

  const handleIdeLogicHighlight = useCallback(
    (
      payload: Omit<IdeLogicCodeHighlight, 'nonce'> | null,
      scroll: boolean,
      focusEditor: boolean,
    ) => {
      if (!activeBuffer) return;
      if (!payload) {
        setIdeLogicHighlight(null);
        return;
      }
      const nonce = Date.now() + Math.random();
      setIdeLogicHighlight({
        path: activeBuffer.relativePath,
        hl: { ...payload, nonce },
      });
      if (scroll) {
        setJumpRequest({
          path: activeBuffer.relativePath,
          req: {
            line: Math.max(1, payload.startLine),
            column: 1,
            nonce,
            focus: focusEditor,
          },
        });
      }
    },
    [activeBuffer],
  );

  // Bi-directional jump & highlight from Step-Through mode
  useEffect(() => {
    if (!active || !ideLogicOwnerId || !activeBuffer) return;
    return subscribeLocateCodeAnchor((payload) => {
      if (payload.tabId !== ideLogicOwnerId) return;
      if (payload.mode === 'clear') {
        setIdeLogicHighlight(null);
        return;
      }
      const nonce = Date.now() + Math.random();
      setIdeLogicHighlight({
        path: activeBuffer.relativePath,
        hl: {
          startLine: Math.max(1, payload.startLine),
          endLine: Math.max(payload.startLine, payload.endLine),
          mode: payload.mode === 'hover' ? 'hover' : 'selected',
          label: payload.label,
          kind: payload.kind,
          nonce,
        },
      });
      if (payload.mode === 'hover' || payload.scroll === false) {
        return;
      }
      setJumpRequest({
        path: activeBuffer.relativePath,
        req: {
          line: Math.max(1, payload.startLine),
          column: 1,
          nonce,
          focus: Boolean(payload.focusEditor),
        },
      });
    });
  }, [active, activeBuffer, ideLogicOwnerId]);

  const handleCloseIdeLogicDock = useCallback(() => {
    setLogicGraphOpen(false);
    setIdeLogicHighlight(null);
    closeLogicGraphDock();
  }, []);

  const ideStepThroughProps = useMemo(
    () => ({
      tabId: logicDock.tabId,
      ownerKey: logicDock.ownerKey,
      ownerPrefix: logicDock.ownerPrefix,
      cells: logicDock.cells,
      activeCursorCellId: logicDock.activeCursorCellId,
      scopeCellId: logicDock.scopeCellId,
      maximized: logicDock.maximized,
    }),
    [
      logicDock.activeCursorCellId,
      logicDock.cells,
      logicDock.maximized,
      logicDock.ownerKey,
      logicDock.ownerPrefix,
      logicDock.scopeCellId,
      logicDock.tabId,
    ],
  );

  const handleLogicResizerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const startW = Math.round(
        logicHostRef.current?.getBoundingClientRect().width || logicGraphWidth,
      );
      logicDragRef.current = { startX: e.clientX, startW, latestW: startW };
      document.body.style.cursor = 'col-resize';
    },
    [logicGraphWidth],
  );

  const handleLogicResizerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = logicDragRef.current;
      if (!drag) return;
      const next = Math.round(
        Math.max(300, Math.min(820, drag.startW + (drag.startX - e.clientX))),
      );
      drag.latestW = next;
      if (logicHostRef.current) {
        logicHostRef.current.style.width = `${next}px`;
      }
    },
    [],
  );

  const handleLogicResizerUp = useCallback(() => {
    const drag = logicDragRef.current;
    logicDragRef.current = null;
    document.body.style.cursor = '';
    if (drag && drag.latestW !== logicGraphWidth) {
      setLogicGraphWidth(drag.latestW);
    }
  }, [logicGraphWidth]);

  const blameCacheRef = useRef(blameCache);
  blameCacheRef.current = blameCache;

  // Lazily fetch Git Blame (debounced 280ms on file switch — never re-runs on typing/cursor moves)
  useEffect(() => {
    if (
      !blameEnabled ||
      !projectRoot ||
      !gitStatus?.isRepo ||
      !activePath ||
      activeIsBinary ||
      !isTauri()
    ) {
      return;
    }
    const key = `${projectRoot}::${activePath}`;
    if (blameCacheRef.current[key]) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void ideApi
        .gitBlame(projectRoot, activePath)
        .then((lines) => {
          if (!cancelled) {
            setBlameCache((prev) => ({ ...prev, [key]: lines }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setBlameCache((prev) => ({ ...prev, [key]: [] }));
          }
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeIsBinary,
    activePath,
    blameEnabled,
    gitStatus?.isRepo,
    projectRoot,
  ]);

  const activeBlameLine = useMemo(() => {
    if (!blameEnabled || !projectRoot || !activePath) return null;
    const key = `${projectRoot}::${activePath}`;
    const lines = blameCache[key];
    if (!lines || lines.length === 0) return null;
    return lines[activeCursor.line - 1] ?? null;
  }, [activeCursor.line, activePath, blameCache, blameEnabled, projectRoot]);

  const activeSymbolChain = useMemo(
    () =>
      activeBuffer
        ? resolveActiveSymbolChain(activeBuffer.symbols, activeCursor.line)
        : [],
    [activeBuffer, activeCursor.line],
  );

  const interactiveCellCount = useMemo(
    () =>
      activeBuffer && activeBuffer.language === 'python'
        ? detectInteractiveCells(activeBuffer.content).length
        : 0,
    [activeBuffer],
  );

  const gitChangeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of gitStatus?.changes ?? []) {
      map.set(c.relativePath, c.status);
    }
    return map;
  }, [gitStatus]);

  // Propagate Git dirty state up to ancestor directories (just like VS Code Explorer dots)
  const gitDirStatusMap = useMemo(() => {
    const map = new Map<string, 'M' | 'U'>();
    for (const c of gitStatus?.changes ?? []) {
      const parts = c.relativePath.split('/');
      const isMod = c.status === 'M' || c.status === 'D' || c.status === 'R';
      for (let i = 1; i < parts.length; i += 1) {
        const dir = parts.slice(0, i).join('/');
        const prev = map.get(dir);
        if (isMod) {
          map.set(dir, 'M');
        } else if (!prev) {
          map.set(dir, 'U');
        }
      }
    }
    return map;
  }, [gitStatus]);

  const setMarkdownModeForPath = useCallback(
    (relativePath: string, nextMode: IdeMarkdownViewMode) => {
      setMdViewModes((prev) => {
        const cur = prev[relativePath] ?? 'source';
        if (cur === nextMode) return prev;
        if (cur === 'preview' && nextMode !== 'preview') {
          setMdFocusNonce({ path: relativePath, nonce: Date.now() });
        }
        return { ...prev, [relativePath]: nextMode };
      });
    },
    [],
  );

  const handleMdSplitResizerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const container = e.currentTarget.parentElement;
      const width = Math.max(
        320,
        container?.getBoundingClientRect().width ?? 800,
      );
      const slotEl = e.currentTarget
        .previousElementSibling as HTMLElement | null;
      e.currentTarget.setPointerCapture(e.pointerId);
      mdSplitDragRef.current = {
        startX: e.clientX,
        startRatio: mdSplitRatio,
        latestRatio: mdSplitRatio,
        width,
        slotEl,
      };
      document.body.style.cursor = 'col-resize';
    },
    [mdSplitRatio],
  );

  const handleMdSplitResizerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = mdSplitDragRef.current;
      if (!drag) return;
      const delta = (e.clientX - drag.startX) / drag.width;
      const next = Math.max(0.26, Math.min(0.74, drag.startRatio + delta));
      drag.latestRatio = next;
      if (drag.slotEl) {
        drag.slotEl.style.flex = `0 0 ${(next * 100).toFixed(2)}%`;
      }
    },
    [],
  );

  const handleMdSplitResizerUp = useCallback(() => {
    const drag = mdSplitDragRef.current;
    mdSplitDragRef.current = null;
    document.body.style.cursor = '';
    if (drag && drag.latestRatio !== mdSplitRatio) {
      setMdSplitRatio(drag.latestRatio);
    }
  }, [mdSplitRatio]);

  // Capture-phase Alt+D shortcut for Markdown rendered view toggle (runs before
  // CodeMirror keymaps so Alt+D never deletes words or inserts special chars)
  // plus Ctrl/Cmd+S saving while focused inside rendered Markdown preview.
  useEffect(() => {
    if (!active) return;
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (centerMode !== 'editor' || dataActive || canvasOnly || paletteMode)
        return;
      if (
        !activeBuffer ||
        !isIdeMarkdownFile(activeBuffer.language, activeBuffer.relativePath)
      ) {
        return;
      }
      const isAltD =
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        (e.code === 'KeyD' || e.key.toLowerCase() === 'd');
      if (isAltD) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        const targetPath = activeBuffer.relativePath;
        setMdViewModes((prev) => {
          const cur = prev[targetPath] ?? 'source';
          const next = toggleIdeMarkdownViewMode(cur);
          if (cur === 'preview' && next !== 'preview') {
            setMdFocusNonce({ path: targetPath, nonce: Date.now() });
          }
          return { ...prev, [targetPath]: next };
        });
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const curMode = mdViewModes[activeBuffer.relativePath] ?? 'source';
      if (
        mod &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 's' &&
        curMode === 'preview'
      ) {
        e.preventDefault();
        e.stopPropagation();
        void handleSaveFile(activeBuffer.relativePath, activeBuffer.content);
      }
    };
    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => window.removeEventListener('keydown', onKeyDownCapture, true);
  }, [
    active,
    activeBuffer,
    centerMode,
    canvasOnly,
    dataActive,
    handleSaveFile,
    mdViewModes,
    paletteMode,
  ]);

  // Global IDE keyboard shortcuts (Ctrl+P, Ctrl+Shift+O, Ctrl+Shift+F, Ctrl+`)
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPaletteMode('files');
        setPaletteQuery('');
        setPaletteIdx(0);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setPaletteMode('symbols');
        setPaletteQuery('');
        setPaletteIdx(0);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setCenterMode('editor');
        setSidebarOpen(true);
        setActivityPanel('search');
        return;
      }
      if (mod && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape' && paletteMode) {
        e.preventDefault();
        setPaletteMode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, paletteMode]);

  // Palette items (Quick Open files, @ symbols, b: Git branches, # Git commits)
  const trimmedPalette = paletteQuery.trimStart();
  const effectivePaletteMode:
    'files' | 'symbols' | 'branches' | 'commits' | null =
    paletteMode === 'files'
      ? trimmedPalette.startsWith('@')
        ? 'symbols'
        : trimmedPalette.toLowerCase().startsWith('b:')
          ? 'branches'
          : trimmedPalette.startsWith('#')
            ? 'commits'
            : 'files'
      : paletteMode;

  // Lazily load commits if user types `#` in Ctrl+P before ever opening Commit Graph
  useEffect(() => {
    if (
      effectivePaletteMode === 'commits' &&
      projectRoot &&
      gitStatus?.isRepo &&
      gitGraphCommits.length === 0 &&
      !gitGraphLoading
    ) {
      void loadGitGraph(projectRoot, { skip: 0, append: false });
    }
  }, [
    effectivePaletteMode,
    gitGraphCommits.length,
    gitGraphLoading,
    gitStatus?.isRepo,
    loadGitGraph,
    projectRoot,
  ]);

  const paletteFileItems = useMemo(() => {
    if (effectivePaletteMode !== 'files') return [];
    return fuzzyFilterPaths(indexedFiles, paletteQuery, 50);
  }, [effectivePaletteMode, indexedFiles, paletteQuery]);

  const paletteSymbolItems = useMemo(() => {
    if (effectivePaletteMode !== 'symbols' || !activeBuffer) return [];
    const q = paletteQuery.trim().replace(/^@/, '').toLowerCase();
    return activeBuffer.symbols.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        (s.parent?.toLowerCase().includes(q) ?? false),
    );
  }, [activeBuffer, effectivePaletteMode, paletteQuery]);

  const paletteBranchItems = useMemo(() => {
    if (effectivePaletteMode !== 'branches') return [];
    const q = paletteQuery.trim().replace(/^b:/i, '').trim().toLowerCase();
    return gitBranches.filter(
      (b) =>
        !q ||
        b.name.toLowerCase().includes(q) ||
        b.subject.toLowerCase().includes(q),
    );
  }, [effectivePaletteMode, gitBranches, paletteQuery]);

  const paletteCommitItems = useMemo(() => {
    if (effectivePaletteMode !== 'commits') return [];
    const q = paletteQuery.trim().replace(/^#/, '').trim().toLowerCase();
    return gitGraphCommits
      .filter(
        (c) =>
          !q ||
          c.subject.toLowerCase().includes(q) ||
          c.shortHash.toLowerCase().includes(q) ||
          c.author.toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [effectivePaletteMode, gitGraphCommits, paletteQuery]);

  const paletteTotalCount =
    effectivePaletteMode === 'files'
      ? paletteFileItems.length
      : effectivePaletteMode === 'symbols'
        ? paletteSymbolItems.length
        : effectivePaletteMode === 'branches'
          ? paletteBranchItems.length
          : paletteCommitItems.length;

  const handlePaletteConfirm = useCallback(
    (index: number) => {
      if (effectivePaletteMode === 'files') {
        const picked = paletteFileItems[index];
        if (picked) {
          setPaletteMode(null);
          void openFile(picked.path);
        }
      } else if (effectivePaletteMode === 'symbols' && activeBuffer) {
        const picked = paletteSymbolItems[index];
        if (picked) {
          setPaletteMode(null);
          setJumpRequest({
            path: activeBuffer.relativePath,
            req: { line: picked.line, column: 1, nonce: Date.now() },
          });
        }
      } else if (effectivePaletteMode === 'branches' && projectRoot) {
        const picked = paletteBranchItems[index];
        if (picked) {
          setPaletteMode(null);
          if (!picked.isCurrent) {
            void runGitOp(
              'checkout',
              () => ideApi.gitCheckout(projectRoot, picked.name),
              { reloadFiles: true, successMsg: `已切换至分支 ${picked.name}` },
            );
          }
        }
      } else if (effectivePaletteMode === 'commits') {
        const picked = paletteCommitItems[index];
        if (picked) {
          setPaletteMode(null);
          openGitGraph(picked.hash);
        }
      }
    },
    [
      activeBuffer,
      effectivePaletteMode,
      openFile,
      openGitGraph,
      paletteBranchItems,
      paletteCommitItems,
      paletteFileItems,
      paletteSymbolItems,
      projectRoot,
      runGitOp,
    ],
  );

  // Persistent per-project bottom terminal sessions (lazy-booted on first launch, preserved across hide/show)
  const currentTerminalProjectKey = useMemo(
    () => normalizeIdeTerminalProjectKey(projectRoot),
    [projectRoot],
  );
  const activeTerminalSession = useMemo(
    () =>
      terminalSessions.find(
        (entry) => entry.projectKey === currentTerminalProjectKey,
      ) ?? null,
    [currentTerminalProjectKey, terminalSessions],
  );
  const activeTerminalStatus: TerminalTab['status'] | null =
    activeTerminalSession
      ? (terminalStatusById[activeTerminalSession.tab.id] ??
        activeTerminalSession.tab.status)
      : null;
  const hasLiveBackgroundTerminal = Boolean(
    activeTerminalSession && activeTerminalStatus !== 'exited',
  );

  // Lazy-boot a persistent PTY session the first time the user opens the Terminal tab for this project
  useEffect(() => {
    if (!terminalOpen || bottomTab !== 'terminal') return;
    setTerminalSessions((prev) =>
      ensureIdeTerminalSession(prev, projectRoot, terminalNonceRef.current),
    );
  }, [bottomTab, projectRoot, terminalOpen]);

  // Focus the restored live terminal cleanly when re-opening the drawer or switching back to the Terminal tab
  useEffect(() => {
    const visible = active && terminalOpen && bottomTab === 'terminal';
    const justBecameVisible = visible && !prevTerminalVisibleRef.current;
    prevTerminalVisibleRef.current = visible;
    if (!justBecameVisible || !activeTerminalSession) return;
    const handle = terminalHandlesRef.current.get(activeTerminalSession.tab.id);
    if (!handle) return;
    const rafId = requestAnimationFrame(() => {
      handle.focus();
    });
    return () => cancelAnimationFrame(rafId);
  }, [active, activeTerminalSession, bottomTab, terminalOpen]);

  // Flush queued run command as soon as the project's persistent TerminalSessionView mounts
  useEffect(() => {
    if (!terminalOpen || bottomTab !== 'terminal' || !activeTerminalSession) {
      return;
    }
    const cmd = pendingTerminalCmdRef.current;
    if (!cmd) return;
    const handle = terminalHandlesRef.current.get(activeTerminalSession.tab.id);
    if (!handle) return;
    pendingTerminalCmdRef.current = null;
    handle.sendCommand(cmd, true);
    handle.focus();
  }, [activeTerminalSession, bottomTab, terminalOpen]);

  const handleRunActiveFileInTerminal = useCallback(async () => {
    if (!activeBuffer || !isRunnableIdeLanguage(activeBuffer.language)) return;
    if (activeBuffer.content !== activeBuffer.savedContent) {
      await handleSaveFile(activeBuffer.relativePath);
    }
    const cmd = buildIdeTerminalRunCommand({
      language: activeBuffer.language,
      relativePath: activeBuffer.relativePath,
      pythonPath:
        activeBuffer.language === 'python' ? selectedPythonPath : null,
      shell: 'powershell',
    });
    if (!cmd) return;
    setBottomTab('terminal');
    const existingHandle = activeTerminalSession
      ? terminalHandlesRef.current.get(activeTerminalSession.tab.id)
      : null;
    if (existingHandle && activeTerminalStatus !== 'exited') {
      setTerminalOpen(true);
      existingHandle.sendCommand(cmd, true);
      requestAnimationFrame(() => existingHandle.focus());
    } else {
      pendingTerminalCmdRef.current = cmd;
      if (activeTerminalSession && activeTerminalStatus === 'exited') {
        terminalNonceRef.current += 1;
        const nextNonce = terminalNonceRef.current;
        setTerminalSessions((prev) =>
          restartIdeTerminalSession(prev, projectRoot, nextNonce),
        );
      } else {
        setTerminalSessions((prev) =>
          ensureIdeTerminalSession(prev, projectRoot, terminalNonceRef.current),
        );
      }
      setTerminalOpen(true);
    }
  }, [
    activeBuffer,
    activeTerminalSession,
    activeTerminalStatus,
    handleSaveFile,
    projectRoot,
    selectedPythonPath,
  ]);

  const handleRunActivePythonFile = useCallback(() => {
    void handleRunActiveFileInTerminal();
  }, [handleRunActiveFileInTerminal]);

  const handleTimedRunActiveFile = useCallback(
    async (mode: 'run' | 'test', openPanel = false) => {
      if (
        !activeBuffer ||
        !projectRoot ||
        !isTauri() ||
        !isTestableIdeLanguage(activeBuffer.language)
      ) {
        return;
      }
      if (timedRunBusy) return;
      setTimedRunBusy(true);
      try {
        if (activeBuffer.content !== activeBuffer.savedContent) {
          await handleSaveFile(activeBuffer.relativePath);
        }
        const res = await ideApi.runCodeOrTest({
          root: projectRoot,
          relativePath: activeBuffer.relativePath,
          language: activeBuffer.language,
          mode,
          args: [],
        });
        appendIdeCodeRunRecord(projectRoot, res);
        setLatestTestRecord(loadIdeTestRecords()[0] ?? null);
        const phaseSummary =
          res.compileMs !== null
            ? `（编译 ${formatTestDuration(res.compileMs)} + 执行 ${formatTestDuration(res.runMs)}）`
            : '';
        const durationText = `${formatTestDuration(res.totalMs)}${phaseSummary}`;
        setOutputLogs((prev) =>
          [
            {
              id: res.id,
              timestamp: res.timestamp,
              title: res.title,
              command: res.command,
              status:
                res.status === 'passed'
                  ? ('passed' as const)
                  : ('failed' as const),
              durationText,
              stdout: res.stdout,
              stderr: res.stderr,
            },
            ...prev,
          ].slice(0, 50),
        );
        flashNotice(
          `${res.status === 'passed' ? '✓' : '✕'} ${res.title} · ${durationText}`,
        );
        if (openPanel || mode === 'test') {
          setCenterMode('testing');
        } else {
          setBottomTab('output');
          setTerminalOpen(true);
        }
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '运行计时失败');
      } finally {
        setTimedRunBusy(false);
      }
    },
    [activeBuffer, flashNotice, handleSaveFile, projectRoot, timedRunBusy],
  );

  const handleFormatActiveFile = useCallback(async () => {
    if (!activeBuffer || !projectRoot || !isTauri()) return;
    try {
      const formatted = await ideApi.formatDocument({
        root: projectRoot,
        relativePath: activeBuffer.relativePath,
        language: activeBuffer.language,
        content: activeBuffer.content,
      });
      if (formatted !== null && formatted !== activeBuffer.content) {
        setBuffers((prev) => {
          const cur = prev[activeBuffer.relativePath];
          if (!cur) return prev;
          return {
            ...prev,
            [activeBuffer.relativePath]: { ...cur, content: formatted },
          };
        });
        scheduleSymbolRefresh(activeBuffer.relativePath, formatted);
        scheduleLspSyncAndLint(
          activeBuffer.relativePath,
          activeBuffer.language,
          formatted,
        );
        flashNotice(`已格式化 ${activeBuffer.name}`);
      } else {
        flashNotice('代码格式已是最新');
      }
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : '格式化失败');
    }
  }, [
    activeBuffer,
    flashNotice,
    projectRoot,
    scheduleLspSyncAndLint,
    scheduleSymbolRefresh,
  ]);

  const ensurePythonKernel = useCallback(async (): Promise<string | null> => {
    if (!isTauri()) return null;
    if (kernelIdRef.current) return kernelIdRef.current;
    setKernelState('starting');
    try {
      const id = await terminalApi.startPythonKernel({
        pythonPath: selectedPythonPath || null,
        cwd: projectRoot || null,
      });
      kernelIdRef.current = id;
      setKernelState('ready');
      if (cudaSelection !== 'auto') {
        const envSnippet = buildCudaPythonEnvSnippet(
          cudaSelection,
          gpuSnapshot?.devices ?? [],
        );
        await terminalApi
          .evalPythonKernel({ kernelId: id, code: envSnippet })
          .catch(() => undefined);
      }
      return id;
    } catch (err) {
      setKernelState('error');
      flashNotice(err instanceof Error ? err.message : '启动 Python 内核失败');
      return null;
    }
  }, [
    cudaSelection,
    flashNotice,
    gpuSnapshot?.devices,
    projectRoot,
    selectedPythonPath,
  ]);

  // Adaptive NVML GPU telemetry polling (1.5s when GPU sidebar open, 4.5s for statusbar chip, 0 when inactive)
  const fetchGpuTelemetry = useCallback(async (manual = false) => {
    if (!isTauri()) return;
    if (manual) setGpuLoading(true);
    try {
      const next = await ideApi.gpuSnapshot();
      setGpuSnapshot(next);
      setGpuError(null);
      setHostHistory((prev) => {
        const arr = [...prev];
        arr.push({
          timestampMs: next.timestampMs,
          cpuPct: next.host.cpuPercent,
          ramPct: next.host.memoryPercent,
        });
        if (arr.length > 60) arr.shift();
        return arr;
      });
      if (next.devices.length > 0) {
        setGpuHistoryByIdx((prev) => {
          const updated: Record<number, GpuHistorySample[]> = { ...prev };
          for (const dev of next.devices) {
            const arr = updated[dev.index] ? [...updated[dev.index]] : [];
            arr.push({
              timestampMs: next.timestampMs,
              gpuUtilPct: dev.gpuUtilPercent ?? 0,
              vramPct: dev.memoryPercent,
              tempC: dev.temperatureC,
              powerW: dev.powerDrawW,
            });
            if (arr.length > 60) arr.shift();
            updated[dev.index] = arr;
          }
          return updated;
        });
      }
    } catch (err) {
      setGpuError(err instanceof Error ? err.message : '采集 GPU 状态失败');
    } finally {
      if (manual) setGpuLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active || gpuPaused || !isTauri()) return;
    void fetchGpuTelemetry(false);
    const intervalMs = centerMode === 'gpu' ? gpuRefreshMs : 4500;
    const timer = window.setInterval(() => {
      void fetchGpuTelemetry(false);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, centerMode, fetchGpuTelemetry, gpuPaused, gpuRefreshMs]);

  // Keep IDE Activity Bar badge & auto-sync config synced with multi-project Publish store
  useEffect(() => {
    const onManifestChanged = () => {
      setPendingPublishCount(countAllPendingPublishItems(loadPublishStore()));
      setPublishManifestVersion((v) => v + 1);
    };
    window.addEventListener(PUBLISH_MANIFEST_CHANGED_EVENT, onManifestChanged);
    return () =>
      window.removeEventListener(
        PUBLISH_MANIFEST_CHANGED_EVENT,
        onManifestChanged,
      );
  }, []);

  // Keep status bar & Activity Bar synced with IDE test / timed run history
  useEffect(() => {
    const onTestRecordsChanged = () => {
      setLatestTestRecord(loadIdeTestRecords()[0] ?? null);
    };
    const onOpenTesting = () => {
      setCenterMode('testing');
    };
    window.addEventListener(
      IDE_TEST_RECORDS_CHANGED_EVENT,
      onTestRecordsChanged,
    );
    window.addEventListener(SEAMIND_OPEN_IDE_TESTING_EVENT, onOpenTesting);
    return () => {
      window.removeEventListener(
        IDE_TEST_RECORDS_CHANGED_EVENT,
        onTestRecordsChanged,
      );
      window.removeEventListener(SEAMIND_OPEN_IDE_TESTING_EVENT, onOpenTesting);
    };
  }, []);

  // Phase 2 (obsidian-git): multi-project background auto-sync scheduler with per-project interval, idle debounce & secret guard
  useEffect(() => {
    if (!isTauri()) return;
    const initialStore = loadPublishStore();
    const eligible = initialStore.projects.filter(
      (p) =>
        p.autoSync.enabled &&
        p.siteConfig.owner.trim() &&
        p.siteConfig.repo.trim() &&
        p.items.length > 0,
    );
    if (eligible.length === 0) {
      autoSyncDirtySinceRef.current.clear();
      autoSyncLastSigRef.current.clear();
      return;
    }

    const minIntervalMs = Math.min(
      ...eligible.map((p) => Math.max(1, p.autoSync.intervalMinutes) * 60_000),
    );
    const hasDebounce = eligible.some(
      (p) => p.autoSync.idleDebounceMinutes > 0,
    );
    const pollMs = hasDebounce
      ? Math.min(minIntervalMs, 30_000)
      : minIntervalMs;

    const runAutoSyncTick = async () => {
      if (autoSyncRunningRef.current) return;
      const latestStore = loadPublishStore();
      const candidates = latestStore.projects.filter(
        (p) =>
          p.autoSync.enabled &&
          p.siteConfig.owner.trim() &&
          p.siteConfig.repo.trim() &&
          p.items.length > 0,
      );
      if (candidates.length === 0) return;

      autoSyncRunningRef.current = true;
      try {
        for (const proj of candidates) {
          const requiredIntervalMs =
            Math.max(1, proj.autoSync.intervalMinutes) * 60_000;
          if (
            proj.lastSyncedAt &&
            Date.now() - proj.lastSyncedAt < requiredIntervalMs
          ) {
            continue;
          }

          try {
            const payloads = buildPublishExportPayloads(proj.items);
            const preview = await publishApi.previewBuild(
              proj.siteConfig,
              payloads,
            );
            const changedTotal =
              preview.addedCount + preview.modifiedCount + preview.removedCount;
            if (changedTotal === 0) {
              autoSyncDirtySinceRef.current.delete(proj.id);
              autoSyncLastSigRef.current.delete(proj.id);
              continue;
            }

            const hasSecret = preview.findings.some(
              (f) => f.severity === 'secret',
            );
            if (hasSecret) {
              const secretSig = preview.findings
                .filter((f) => f.severity === 'secret')
                .map((f) => `${f.itemId}:${f.rule}`)
                .join('|');
              if (
                proj.autoSync.notifyOnAutoSync &&
                secretSig !== autoSyncSecretNotifiedRef.current.get(proj.id)
              ) {
                autoSyncSecretNotifiedRef.current.set(proj.id, secretSig);
                flashNotice(
                  `「${proj.name}」自动同步已跳过：检测到疑似密钥，请先人工核对`,
                );
              }
              continue;
            }

            const contentSig = preview.items
              .map((item) => `${item.id}:${item.status}:${item.contentHash}`)
              .join('|');
            if (contentSig !== autoSyncLastSigRef.current.get(proj.id)) {
              autoSyncLastSigRef.current.set(proj.id, contentSig);
              autoSyncDirtySinceRef.current.set(proj.id, Date.now());
            }
            const idleMs =
              Math.max(0, proj.autoSync.idleDebounceMinutes) * 60_000;
            const dirtySince =
              autoSyncDirtySinceRef.current.get(proj.id) ?? Date.now();
            if (idleMs > 0 && Date.now() - dirtySince < idleMs) {
              continue;
            }

            const commitMessage = formatPublishCommitMessage(
              proj.autoSync.commitTemplate,
              {
                added: preview.addedCount,
                modified: preview.modifiedCount,
                removed: preview.removedCount,
              },
            );
            const result = await publishApi.syncNow({
              config: proj.siteConfig,
              items: payloads,
              commitMessage,
              allowWarnings: false,
            });

            const freshStore = loadPublishStore();
            const now = Date.now();
            const historyEntry = {
              id: `sync-${now.toString(36)}`,
              timestamp: now,
              trigger: 'auto' as const,
              commitHash: result.commitHash ?? null,
              changedFiles: result.changedFiles,
              ok: result.pushed,
              message: result.message,
            };
            savePublishStore({
              ...freshStore,
              projects: freshStore.projects.map((p) => {
                if (p.id !== proj.id) return p;
                return {
                  ...p,
                  updatedAt: now,
                  items: result.pushed
                    ? p.items.map((item) =>
                        result.syncedHashes[item.id]
                          ? {
                              ...item,
                              lastSyncedHash: result.syncedHashes[item.id],
                            }
                          : item,
                      )
                    : p.items,
                  lastSyncedAt: result.pushed ? now : p.lastSyncedAt,
                  lastCommitHash: result.pushed
                    ? (result.commitHash ?? p.lastCommitHash)
                    : p.lastCommitHash,
                  syncHistory: [historyEntry, ...p.syncHistory].slice(0, 15),
                };
              }),
            });
            if (result.pushed) {
              autoSyncDirtySinceRef.current.delete(proj.id);
              autoSyncLastSigRef.current.delete(proj.id);
              autoSyncSecretNotifiedRef.current.delete(proj.id);
              if (proj.autoSync.notifyOnAutoSync) {
                flashNotice(
                  `已自动发布「${proj.name}」${result.changedFiles} 项变更至 ${proj.siteConfig.owner}/${proj.siteConfig.repo}`,
                );
              }
            } else if (proj.autoSync.notifyOnAutoSync) {
              flashNotice(`自动发布「${proj.name}」未完成：${result.message}`);
            }
          } catch (err) {
            const freshStore = loadPublishStore();
            const now = Date.now();
            const errMsg = err instanceof Error ? err.message : '自动同步失败';
            savePublishStore({
              ...freshStore,
              projects: freshStore.projects.map((p) => {
                if (p.id !== proj.id) return p;
                return {
                  ...p,
                  syncHistory: [
                    {
                      id: `sync-err-${now.toString(36)}`,
                      timestamp: now,
                      trigger: 'auto' as const,
                      commitHash: null,
                      changedFiles: 0,
                      ok: false,
                      message: errMsg,
                    },
                    ...p.syncHistory,
                  ].slice(0, 15),
                };
              }),
            });
          }
        }
      } finally {
        autoSyncRunningRef.current = false;
      }
    };

    const timer = window.setInterval(() => {
      void runAutoSyncTick();
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [flashNotice, publishManifestVersion]);

  const handleSelectCuda = useCallback((next: IdeCudaSelection) => {
    setCudaSelection(next);
    saveCudaSelection(next);
  }, []);

  const handleInjectTerminalCuda = useCallback(
    (selection: IdeCudaSelection) => {
      const cmd = buildCudaShellExportCommand(
        selection,
        gpuSnapshot?.devices ?? [],
        'powershell',
      );
      setBottomTab('terminal');
      const existingHandle = activeTerminalSession
        ? terminalHandlesRef.current.get(activeTerminalSession.tab.id)
        : null;
      if (existingHandle && activeTerminalStatus !== 'exited') {
        setTerminalOpen(true);
        existingHandle.sendCommand(cmd, true);
        requestAnimationFrame(() => existingHandle.focus());
      } else {
        pendingTerminalCmdRef.current = cmd;
        if (activeTerminalSession && activeTerminalStatus === 'exited') {
          terminalNonceRef.current += 1;
          const nextNonce = terminalNonceRef.current;
          setTerminalSessions((prev) =>
            restartIdeTerminalSession(prev, projectRoot, nextNonce),
          );
        } else {
          setTerminalSessions((prev) =>
            ensureIdeTerminalSession(
              prev,
              projectRoot,
              terminalNonceRef.current,
            ),
          );
        }
        setTerminalOpen(true);
      }
      flashNotice(`已注入终端：${cmd}`);
    },
    [
      activeTerminalSession,
      activeTerminalStatus,
      flashNotice,
      gpuSnapshot?.devices,
      projectRoot,
    ],
  );

  const handleApplyKernelCuda = useCallback(
    async (selection: IdeCudaSelection) => {
      handleSelectCuda(selection);
      const envSnippet = buildCudaPythonEnvSnippet(
        selection,
        gpuSnapshot?.devices ?? [],
      );
      const kernelId = kernelIdRef.current;
      if (!kernelId) {
        flashNotice(
          '已保存 CUDA 设备设置，将在下次启动 Python 内核时自动生效。',
        );
        return;
      }
      try {
        await terminalApi.evalPythonKernel({ kernelId, code: envSnippet });
        flashNotice(
          '已更新当前 Python 内核 CUDA_VISIBLE_DEVICES（若已导入 torch.cuda 建议重启内核生效）。',
        );
      } catch (err) {
        flashNotice(
          err instanceof Error ? err.message : '更新 Python 内核环境变量失败',
        );
      }
    },
    [flashNotice, gpuSnapshot?.devices, handleSelectCuda],
  );

  const handleKillGpuProcess = useCallback(
    async (pid: number) => {
      try {
        const msg = await ideApi.gpuKillProcess(pid);
        flashNotice(msg);
        window.setTimeout(() => void fetchGpuTelemetry(false), 300);
      } catch (err) {
        flashNotice(
          err instanceof Error ? err.message : `终止 PID ${pid} 失败`,
        );
      }
    },
    [fetchGpuTelemetry, flashNotice],
  );

  const probeKernelTensors = useCallback(async (kernelId: string) => {
    try {
      const probe = await terminalApi.evalPythonKernel({
        kernelId,
        code: ML_TENSOR_PROBE_PYTHON,
      });
      const parsed = parseTensorProbeStdout(probe.stdout || '');
      if (parsed.length > 0) {
        setInspectedVars(parsed);
        return;
      }
      if (probe.variables?.length) {
        setInspectedVars(
          probe.variables.map((v) => ({
            name: v.name,
            category: 'value',
            typeName: v.typeName,
            preview: v.preview,
          })),
        );
      }
    } catch {
      // ignore probe failure
    }
  }, []);

  const handleRunInteractiveCode = useCallback(
    async (cellTitle: string, code: string) => {
      if (!code.trim()) return;
      // Plain Python scripts without `# %%` cells run in the VS Code-style bottom terminal.
      if (
        activeBuffer?.language === 'python' &&
        interactiveCellCount === 0 &&
        cellTitle === '完整脚本'
      ) {
        await handleRunActiveFileInTerminal();
        return;
      }
      setStudioOpen(false);
      setLogicGraphOpen(false);
      setInteractiveOpen(true);
      const kernelId = await ensurePythonKernel();
      if (!kernelId) return;
      setKernelState('running');
      try {
        const res = await terminalApi.evalPythonKernel({ kernelId, code });
        runCounterRef.current += 1;
        const entry: IdeInteractiveRunEntry = {
          id: `run-${Date.now()}-${runCounterRef.current}`,
          runIndex: runCounterRef.current,
          cellTitle,
          sourceFile: activeBuffer?.name ?? 'script.py',
          codePreview: code.trim().slice(0, 120),
          ok: res.ok,
          stdout: res.stdout || '',
          stderr: res.stderr || '',
          resultText: res.resultText || '',
          images: res.images || [],
          error: res.error,
          durationMs: res.durationMs ?? 0,
          timestamp: Date.now(),
        };
        setInteractiveRuns((prev) => [entry, ...prev].slice(0, 40));
        appendIdeCodeRunRecord(projectRoot || 'interactive', {
          id: entry.id,
          title: `${entry.sourceFile} · ${cellTitle}`,
          language: 'python',
          mode: 'run',
          targetPath: activeBuffer?.relativePath ?? null,
          tool: 'python-kernel',
          command: `interactive # %% ${cellTitle}`,
          status: entry.ok ? 'passed' : 'failed',
          exitCode: entry.ok ? 0 : 1,
          compileMs: null,
          runMs: entry.durationMs,
          totalMs: entry.durationMs,
          passedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          cases: [],
          stdout: [entry.stdout, entry.resultText].filter(Boolean).join('\n'),
          stderr: [entry.stderr, entry.error].filter(Boolean).join('\n'),
          timestamp: entry.timestamp,
        });
        await probeKernelTensors(kernelId);
        setKernelState('ready');
      } catch (err) {
        setKernelState('error');
        flashNotice(err instanceof Error ? err.message : '交互执行失败');
      }
    },
    [
      activeBuffer?.language,
      activeBuffer?.name,
      activeBuffer?.relativePath,
      ensurePythonKernel,
      flashNotice,
      handleRunActiveFileInTerminal,
      interactiveCellCount,
      probeKernelTensors,
      projectRoot,
    ],
  );

  const handleResetInteractiveKernel = useCallback(async () => {
    if (!kernelIdRef.current || !isTauri()) {
      setInspectedVars([]);
      setKernelState('idle');
      return;
    }
    try {
      await terminalApi.resetPythonKernel({ kernelId: kernelIdRef.current });
      setInspectedVars([]);
      setKernelState('ready');
      flashNotice('已重启持久化 Python 内核');
    } catch {
      void terminalApi
        .closePythonKernel({ kernelId: kernelIdRef.current })
        .catch(() => {});
      kernelIdRef.current = null;
      setInspectedVars([]);
      setKernelState('idle');
    }
  }, [flashNotice]);

  const handleSelectInteractivePython = useCallback((nextPath: string) => {
    setSelectedPythonPath(nextPath);
    if (kernelIdRef.current && isTauri()) {
      void terminalApi
        .closePythonKernel({ kernelId: kernelIdRef.current })
        .catch(() => {});
      kernelIdRef.current = null;
      setKernelState('idle');
      setInspectedVars([]);
    }
  }, []);

  const handleGotoDefinition = useCallback(
    (loc: IdeDefinitionLocation) => {
      void openFile(loc.relativePath, {
        line: loc.line,
        column: loc.column,
      });
    },
    [openFile],
  );

  const activeDiagnostics = activeBuffer?.diagnostics ?? [];
  const activeErrorCount = activeDiagnostics.filter(
    (d) => d.severity === 'error',
  ).length;
  const activeWarnCount = activeDiagnostics.filter(
    (d) => d.severity === 'warning',
  ).length;

  // Zero-rerender direct-DOM sidebar & terminal resize pointer handlers
  const startSidebarResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const startW = Math.round(
        sidebarHostRef.current?.getBoundingClientRect().width || sidebarWidth,
      );
      sidebarDragRef.current = { startX: e.clientX, startW, latestW: startW };
      document.body.style.cursor = 'col-resize';
    },
    [sidebarWidth],
  );
  const moveSidebarResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = sidebarDragRef.current;
      if (!d) return;
      const next = Math.round(
        Math.max(168, Math.min(400, d.startW + (e.clientX - d.startX))),
      );
      d.latestW = next;
      if (sidebarHostRef.current) {
        sidebarHostRef.current.style.width = `${next}px`;
      }
    },
    [],
  );
  const endSidebarResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = sidebarDragRef.current;
      sidebarDragRef.current = null;
      document.body.style.cursor = '';
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (d && d.latestW !== sidebarWidth) {
        setSidebarWidth(d.latestW);
      }
    },
    [sidebarWidth],
  );

  const startTerminalResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const startH = Math.round(
        terminalDrawerRef.current?.getBoundingClientRect().height ||
          terminalHeight,
      );
      if (terminalMaximized) setTerminalMaximized(false);
      terminalDragRef.current = { startY: e.clientY, startH, latestH: startH };
      document.body.style.cursor = 'row-resize';
    },
    [terminalHeight, terminalMaximized],
  );
  const moveTerminalResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = terminalDragRef.current;
      if (!d) return;
      const next = Math.round(
        Math.max(120, Math.min(600, d.startH - (e.clientY - d.startY))),
      );
      d.latestH = next;
      if (terminalDrawerRef.current) {
        terminalDrawerRef.current.style.height = `${next}px`;
      }
    },
    [],
  );
  const endTerminalResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = terminalDragRef.current;
      terminalDragRef.current = null;
      document.body.style.cursor = '';
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (d && d.latestH !== terminalHeight) {
        setTerminalHeight(d.latestH);
      }
    },
    [terminalHeight],
  );

  // Dismiss Explorer popovers on outside click
  useEffect(() => {
    if (!explorerNewMenuOpen && !explorerProjectMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        explorerNewMenuOpen &&
        explorerNewMenuRef.current &&
        target &&
        !explorerNewMenuRef.current.contains(target)
      ) {
        setExplorerNewMenuOpen(false);
      }
      if (
        explorerProjectMenuOpen &&
        explorerProjectMenuRef.current &&
        target &&
        !explorerProjectMenuRef.current.contains(target)
      ) {
        setExplorerProjectMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [explorerNewMenuOpen, explorerProjectMenuOpen]);

  const dirtyPaths = useMemo(() => {
    const set = new Set<string>();
    for (const [p, b] of Object.entries(buffers)) {
      if (b.content !== b.savedContent) set.add(p);
    }
    return set;
  }, [buffers]);

  const topLevelDirs = useMemo(
    () => (dirEntries[''] ?? []).filter((e) => e.isDir),
    [dirEntries],
  );

  const allExplorerDirsCollapsed = useMemo(
    () => Object.values(expandedDirs).every((v) => !v),
    [expandedDirs],
  );

  const explorerTotalFileCount =
    indexedFiles.length > 0
      ? indexedFiles.length
      : (dirEntries[''] ?? []).length;

  const handleToggleCollapseAllDirs = useCallback(() => {
    if (!projectRoot) return;
    if (allExplorerDirsCollapsed && topLevelDirs.length > 0) {
      const next: Record<string, boolean> = {};
      for (const dir of topLevelDirs) {
        next[dir.relativePath] = true;
        if (!dirEntries[dir.relativePath]) {
          void refreshDirectory(projectRoot, dir.relativePath);
        }
      }
      setExpandedDirs(next);
    } else {
      setExpandedDirs({});
    }
  }, [
    allExplorerDirsCollapsed,
    dirEntries,
    projectRoot,
    refreshDirectory,
    topLevelDirs,
  ]);

  // Stable callbacks for memoized IdeExplorerTree (prevents tree re-renders on typing/cursor moves)
  const handleExplorerOpenFile = useCallback(
    (relPath: string) => {
      void openFile(relPath);
    },
    [openFile],
  );
  const handleExplorerOpenSplit = useCallback(
    (relPath: string) => {
      setFocusedPane('secondary');
      void openFile(relPath, { targetPane: 'secondary' });
    },
    [openFile],
  );
  const handleExplorerCreateDraft = useCallback((draft: string) => {
    setCreatingItem((prev) => (prev ? { ...prev, draft } : null));
  }, []);
  const handleExplorerCommitCreate = useCallback(() => {
    void commitCreateEntry();
  }, [commitCreateEntry]);
  const handleExplorerCancelCreate = useCallback(() => {
    setCreatingItem(null);
  }, []);
  const handleExplorerStartCreateInDir = useCallback(
    (relDir: string, isDir = false) => {
      setExplorerSettingsOpen(false);
      setExpandedDirs((p) => ({ ...p, [relDir]: true }));
      if (projectRoot) void refreshDirectory(projectRoot, relDir);
      setCreatingItem({ parentDir: relDir, isDir, draft: '' });
    },
    [projectRoot, refreshDirectory],
  );
  const handleExplorerStartRename = useCallback(
    (relPath: string, currentName: string) => {
      setRenamingPath(relPath);
      setRenameDraft(currentName);
    },
    [],
  );
  const handleExplorerCommitRename = useCallback(() => {
    void commitRenameEntry();
  }, [commitRenameEntry]);
  const handleExplorerCancelRename = useCallback(() => {
    setRenamingPath(null);
  }, []);
  const handleExplorerDeleteEntry = useCallback(
    (entry: IdeDirEntry) => {
      void handleDeleteEntry(entry);
    },
    [handleDeleteEntry],
  );

  const renderEditorPane = (
    pane: 'primary' | 'secondary',
    path: string | null,
  ) => {
    const buf = path ? buffers[path] : null;
    if (!buf) {
      return (
        <div className="ide-empty-stage" onClick={() => setFocusedPane(pane)}>
          <span className="ide-empty-kicker">
            SEAMIND PROJECT IDE · RUST-BACKED
          </span>
          <h3>
            {projectRoot ? projectFolderName(projectRoot) : '打开一个代码工程'}
          </h3>
          <p>
            基于本地真实目录与 Rust 原生检索 / Tree-sitter 符号解析。 按{' '}
            <kbd>Ctrl+P</kbd> 模糊秒开文件，<kbd>Ctrl+Shift+F</kbd>{' '}
            全局正则搜索，
            <kbd>Ctrl+`</kbd> 呼出项目终端。
          </p>
          <div className="ide-empty-actions">
            <button
              type="button"
              className="ide-btn is-primary"
              onClick={() => void handleChooseProjectFolder()}
            >
              打开本地项目目录…
            </button>
            {projectRoot && (
              <button
                type="button"
                className="ide-btn"
                onClick={() => {
                  setPaletteMode('files');
                  setPaletteQuery('');
                  setPaletteIdx(0);
                }}
              >
                快速打开文件 (Ctrl+P)
              </button>
            )}
          </div>
          {recentProjects.length > 0 && (
            <div className="ide-recent-list">
              <span>最近打开的工程：</span>
              {recentProjects.slice(0, 5).map((dir) => (
                <div key={dir} className="ide-recent-row">
                  <button
                    type="button"
                    className="ide-recent-item"
                    onClick={() => openProjectRoot(dir)}
                  >
                    <strong>{projectFolderName(dir)}</strong>
                    <span>{dir}</span>
                  </button>
                  <button
                    type="button"
                    className="ide-recent-remove"
                    title="从最近工程列表中移除（不删除磁盘文件）"
                    aria-label={`移除最近工程 ${projectFolderName(dir)}`}
                    onClick={() =>
                      setRecentProjects(removeRecentIdeProject(dir))
                    }
                  >
                    <IdeCloseGlyph size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (buf.isBinary) {
      return (
        <div className="ide-empty-stage">
          <span className="ide-empty-kicker">BINARY ARTIFACT</span>
          <h3>{buf.name}</h3>
          <p>
            二进制文件（{(buf.size / 1024).toFixed(1)} KB），无法以纯文本编辑。
            后续第三期将直接支持 `.safetensors / .onnx / .gguf` 零拷贝张量透视。
          </p>
        </div>
      );
    }

    if (
      isIpynbPath(buf.relativePath) &&
      !rawJsonNotebookPaths[buf.relativePath]
    ) {
      const isBufDirty = buf.content !== buf.savedContent;
      return (
        <div
          className={`ide-pane-wrap${focusedPane === pane ? ' is-focused' : ''}`}
          onPointerDownCapture={() => setFocusedPane(pane)}
          onFocusCapture={() => setFocusedPane(pane)}
        >
          <IdeNotebookEditor
            provider={provider}
            saveNote={saveNote}
            fileKey={`${projectRoot}::${buf.relativePath}`}
            projectRoot={projectRoot}
            relativePath={buf.relativePath}
            name={buf.name}
            value={buf.content}
            theme={theme}
            isDirty={isBufDirty}
            onFocus={() => setFocusedPane(pane)}
            onChange={(nextJson) => {
              setBuffers((prev) => {
                const cur = prev[buf.relativePath];
                if (!cur) return prev;
                return {
                  ...prev,
                  [buf.relativePath]: { ...cur, content: nextJson },
                };
              });
            }}
            onSave={(latestJson) =>
              void handleSaveFile(buf.relativePath, latestJson)
            }
            onSwitchToRawJson={() =>
              setRawJsonNotebookPaths((prev) => ({
                ...prev,
                [buf.relativePath]: true,
              }))
            }
            onFlashNotice={flashNotice}
          />
        </div>
      );
    }

    const isMarkdownBuf = isIdeMarkdownFile(buf.language, buf.relativePath);
    const mdMode: IdeMarkdownViewMode = isMarkdownBuf
      ? (mdViewModes[buf.relativePath] ?? 'source')
      : 'source';
    const editorElement = (
      <IdeCodeEditor
        studioViews={studioViews}
        fileKey={`${projectRoot}::${buf.relativePath}`}
        projectRoot={projectRoot}
        relativePath={buf.relativePath}
        value={buf.content}
        language={isIpynbPath(buf.relativePath) ? 'json' : buf.language}
        theme={theme}
        diagnostics={buf.diagnostics}
        workspaceSymbols={workspaceSymbols}
        lspEnabled={Boolean(
          lspDetection?.servers.some(
            (s) =>
              s.available &&
              (s.language === buf.language ||
                (s.language === 'cpp' &&
                  (buf.language === 'c' || buf.language === 'cuda')) ||
                (s.language === 'typescript' && buf.language === 'javascript')),
          ),
        )}
        showMinimap={showMinimap && mdMode !== 'preview'}
        dualPage={dualPageOpen && !splitEditorOpen && mdMode === 'source'}
        jumpRequest={
          jumpRequest?.path === buf.relativePath ? jumpRequest.req : null
        }
        logicHighlight={
          ideLogicHighlight?.path === buf.relativePath
            ? ideLogicHighlight.hl
            : null
        }
        focusNonce={
          mdFocusNonce?.path === buf.relativePath ? mdFocusNonce.nonce : 0
        }
        onFocus={() => setFocusedPane(pane)}
        onChange={(nextVal) => {
          setBuffers((prev) => {
            const cur = prev[buf.relativePath];
            if (!cur) return prev;
            return {
              ...prev,
              [buf.relativePath]: { ...cur, content: nextVal },
            };
          });
          scheduleSymbolRefresh(buf.relativePath, nextVal);
          scheduleLspSyncAndLint(buf.relativePath, buf.language, nextVal);
        }}
        onSave={(latestVal) => void handleSaveFile(buf.relativePath, latestVal)}
        onFormat={() => void handleFormatActiveFile()}
        onGotoDefinition={handleGotoDefinition}
        onRunInteractiveCode={(title, code) =>
          void handleRunInteractiveCode(title, code)
        }
        onCursorChange={(line, col, selectedChars) => {
          const selected =
            selectedChars && selectedChars > 0 ? selectedChars : 0;
          setCursorMap((prev) => {
            const cur = prev[buf.relativePath];
            if (
              cur &&
              cur.line === line &&
              cur.col === col &&
              (cur.selected ?? 0) === selected
            ) {
              return prev;
            }
            return {
              ...prev,
              [buf.relativePath]: { line, col, selected },
            };
          });
        }}
      />
    );

    if (isMarkdownBuf) {
      return (
        <div
          className={`ide-pane-wrap${focusedPane === pane ? ' is-focused' : ''}`}
          onPointerDownCapture={() => setFocusedPane(pane)}
          onFocusCapture={() => setFocusedPane(pane)}
        >
          <div className={`ide-md-stage is-mode-${mdMode}`}>
            <div
              className={`ide-md-editor-slot${mdMode === 'preview' ? ' is-hidden' : ''}`}
              style={
                mdMode === 'split'
                  ? { flex: `0 0 ${(mdSplitRatio * 100).toFixed(2)}%` }
                  : undefined
              }
            >
              {editorElement}
            </div>
            {mdMode === 'split' && (
              <div
                className="ide-md-split-resizer"
                role="separator"
                aria-orientation="vertical"
                aria-label="调整 Markdown 源码与渲染预览比例"
                onPointerDown={handleMdSplitResizerDown}
                onPointerMove={handleMdSplitResizerMove}
                onPointerUp={handleMdSplitResizerUp}
                onPointerCancel={handleMdSplitResizerUp}
                onDoubleClick={() => setMdSplitRatio(0.5)}
              />
            )}
            {(mdMode === 'preview' || mdMode === 'split') && (
              <div className="ide-md-preview-slot">
                <IdeMarkdownPreview
                  relativePath={buf.relativePath}
                  name={buf.name}
                  content={buf.content}
                  theme={theme}
                  mode={mdMode}
                  renderDocumentPreview={
                    renderDocumentPreview ?? defaultPublishPreviewRenderer
                  }
                  onChangeMode={(next) =>
                    setMarkdownModeForPath(buf.relativePath, next)
                  }
                  onOpenRelativeFile={(targetRel) => {
                    void openFile(targetRel);
                  }}
                  onJumpToSourceLine={(line) => {
                    setJumpRequest({
                      path: buf.relativePath,
                      req: { line, column: 1, nonce: Date.now() },
                    });
                  }}
                  onFocus={() => setFocusedPane(pane)}
                />
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        className={`ide-pane-wrap${focusedPane === pane ? ' is-focused' : ''}`}
        onPointerDownCapture={() => setFocusedPane(pane)}
        onFocusCapture={() => setFocusedPane(pane)}
      >
        {isIpynbPath(buf.relativePath) && (
          <div className="ide-nb-raw-banner">
            <span>原始 Jupyter `.ipynb` JSON 源码视图</span>
            <button
              type="button"
              className="ide-nb-btn is-primary"
              onClick={() =>
                setRawJsonNotebookPaths((prev) => ({
                  ...prev,
                  [buf.relativePath]: false,
                }))
              }
            >
              返回分区笔记本视图
            </button>
          </div>
        )}
        {editorElement}
      </div>
    );
  };

  useEffect(() => {
    if (!topbarMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        topbarMenuRef.current &&
        !topbarMenuRef.current.contains(event.target as Node)
      ) {
        setTopbarMenuOpen(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTopbarMenuOpen(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [topbarMenuOpen]);

  const stepOpenTab = useCallback(
    (delta: -1 | 1) => {
      if (openOrder.length < 2) return;
      const curIdx = activePath ? openOrder.indexOf(activePath) : 0;
      const nextIdx = (curIdx + delta + openOrder.length) % openOrder.length;
      const nextPath = openOrder[nextIdx];
      if (nextPath) void openFile(nextPath);
    },
    [activePath, openFile, openOrder],
  );

  return (
    <section
      className="ide-workspace"
      aria-label="工程代码编辑器"
      data-editor-theme={editorAppearance.themePreset}
    >
      {editorAppearance.customCss.trim() ? (
        <style data-ide-custom-css="true">{editorAppearance.customCss}</style>
      ) : null}
      {/* VS Code-Aligned Title & Command Center Bar */}
      <header className="ide-topbar">
        <div className="ide-topbar-left" ref={topbarMenuRef}>
          <nav className="ide-menubar" aria-label="编辑器菜单">
            {(
              [
                ['file', '文件'],
                ['view', '查看'],
                ['run', '运行'],
                ['terminal', '终端'],
              ] as const
            ).map(([key, label]) => {
              const isOpen = topbarMenuOpen === key;
              return (
                <div className="ide-menu-wrap" key={key}>
                  <button
                    type="button"
                    className={`ide-menu-trigger${isOpen ? ' is-open' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onClick={() => setTopbarMenuOpen(isOpen ? null : key)}
                  >
                    {label}
                  </button>
                  {isOpen && (
                    <div className="ide-menu-popover" role="menu">
                      {key === 'file' && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              void handleChooseProjectFolder();
                            }}
                          >
                            <span>打开项目目录…</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setPaletteMode('files');
                              setPaletteQuery('');
                              setPaletteIdx(0);
                            }}
                          >
                            <span>快速打开文件</span>
                            <kbd>Ctrl+P</kbd>
                          </button>
                          <div className="ide-menu-sep" />
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={!projectRoot}
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setSidebarOpen(true);
                              setActivityPanel('explorer');
                              setCreatingItem({
                                parentDir: '',
                                isDir: false,
                                draft: '',
                              });
                            }}
                          >
                            <span>新建文件</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={!projectRoot}
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setSidebarOpen(true);
                              setActivityPanel('explorer');
                              setCreatingItem({
                                parentDir: '',
                                isDir: true,
                                draft: '',
                              });
                            }}
                          >
                            <span>新建文件夹</span>
                          </button>
                          <div className="ide-menu-sep" />
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={!activeBuffer}
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              if (activeBuffer) {
                                void handleSaveFile(activeBuffer.relativePath);
                              }
                            }}
                          >
                            <span>保存当前文件</span>
                            <kbd>Ctrl+S</kbd>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={
                              !dataActive && !activePath && !canvasVisible
                            }
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              if (dataActive) setDataTab(null);
                              else if (canvasVisible) setCanvasMode('closed');
                              else if (activePath) handleCloseTab(activePath);
                            }}
                          >
                            <span>关闭当前标签</span>
                          </button>
                        </>
                      )}
                      {key === 'view' && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              toggleStudio();
                            }}
                          >
                            {studioVisible
                              ? '收起工程思维工坊'
                              : '工程思维工坊'}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={!activeBuffer}
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setPaletteMode('symbols');
                              setPaletteQuery('');
                              setPaletteIdx(0);
                            }}
                          >
                            <span>跳转符号大纲</span>
                            <kbd>Ctrl+Shift+O</kbd>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setSidebarOpen(true);
                              setActivityPanel('search');
                              setCenterMode('editor');
                            }}
                          >
                            <span>全局搜索</span>
                            <kbd>Ctrl+Shift+F</kbd>
                          </button>
                          <div className="ide-menu-sep" />
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setSidebarOpen((v) => !v);
                            }}
                          >
                            <span>
                              {sidebarOpen ? '隐藏侧边栏' : '显示侧边栏'}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setShowMinimap((v) => !v);
                            }}
                          >
                            <span>
                              {showMinimap ? '隐藏缩略图' : '显示缩略图'}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('editor');
                              setSidebarOpen(true);
                              setActivityPanel('explorer');
                              setExplorerSettingsOpen(true);
                              setExplorerSettingsTab('style');
                            }}
                          >
                            <span>代码主题与字体样式…</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('editor');
                              setDualPageOpen((prev) => {
                                const next = !prev;
                                if (next) {
                                  setSplitEditorOpen(false);
                                }
                                return next;
                              });
                            }}
                          >
                            <span>
                              {dualPageOpen && !splitEditorOpen
                                ? '退出双页连续代码阅读'
                                : '双页连续代码阅读（左页接续右页）'}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={
                              !activeBuffer ||
                              !isIdeMarkdownFile(
                                activeBuffer.language,
                                activeBuffer.relativePath,
                              )
                            }
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              if (!activeBuffer) return;
                              const cur =
                                mdViewModes[activeBuffer.relativePath] ??
                                'source';
                              setMarkdownModeForPath(
                                activeBuffer.relativePath,
                                toggleIdeMarkdownViewMode(cur),
                              );
                            }}
                          >
                            <span>
                              {activeBuffer &&
                              (mdViewModes[activeBuffer.relativePath] ??
                                'source') === 'preview'
                                ? '返回 Markdown 源码视图'
                                : 'Markdown 渲染视图'}
                            </span>
                            <kbd>Alt+D</kbd>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={
                              !activeBuffer ||
                              !isIdeMarkdownFile(
                                activeBuffer.language,
                                activeBuffer.relativePath,
                              )
                            }
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              if (!activeBuffer) return;
                              const cur =
                                mdViewModes[activeBuffer.relativePath] ??
                                'source';
                              setMarkdownModeForPath(
                                activeBuffer.relativePath,
                                cur === 'split' ? 'source' : 'split',
                              );
                            }}
                          >
                            <span>
                              {activeBuffer &&
                              (mdViewModes[activeBuffer.relativePath] ??
                                'source') === 'split'
                                ? '关闭 Markdown 分屏预览'
                                : 'Markdown 分屏实时预览'}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setStudioOpen(false);
                              setLogicGraphOpen(false);
                              if (centerMode !== 'editor') {
                                setCenterMode('editor');
                                setInteractiveOpen(true);
                              } else {
                                setInteractiveOpen((v) => !v);
                              }
                            }}
                          >
                            <span>
                              {interactiveOpen ? '隐藏交互台' : '显示交互台'}
                            </span>
                          </button>
                          <div className="ide-menu-sep" />
                          {gitStatus?.isRepo && (
                            <button
                              type="button"
                              role="menuitem"
                              className="ide-menu-item"
                              onClick={() => {
                                setTopbarMenuOpen(null);
                                setActivityPanel('git');
                                setSidebarOpen(true);
                                openGitGraph();
                              }}
                            >
                              <span>Git 提交历史图</span>
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('github');
                            }}
                          >
                            <span>GitHub 主页</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('publish');
                            }}
                          >
                            <span>知识发布与在线知识站</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('testing');
                            }}
                          >
                            <span>测试、静态检查与运行记录</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              toggleIdeLogicGraph();
                            }}
                          >
                            <span>
                              {ideLogicDockActive
                                ? '隐藏代码逻辑图'
                                : '代码逻辑图（CPG / AI / 运行状态）'}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              openIdeLogicGraph('step-through');
                            }}
                          >
                            <span>分步执行可视化</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('architecture');
                            }}
                          >
                            <span>代码架构星系（全仓依赖与循环检测）</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setCenterMode('gpu');
                              void fetchGpuTelemetry(false);
                            }}
                          >
                            <span>CPU / GPU 硬件与进程星图</span>
                          </button>
                        </>
                      )}
                      {key === 'run' && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={activeBuffer?.language !== 'python'}
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              if (activeBuffer?.language === 'python') {
                                const cell = extractInteractiveCellAtLine(
                                  activeBuffer.content,
                                  activeCursor.line,
                                );
                                void handleRunInteractiveCode(
                                  cell.title,
                                  cell.code,
                                );
                              }
                            }}
                          >
                            <span>运行当前区块</span>
                            <kbd>Shift+Enter</kbd>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={
                              !activeBuffer ||
                              !isTestableIdeLanguage(activeBuffer.language) ||
                              timedRunBusy
                            }
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              void handleTimedRunActiveFile('run', true);
                            }}
                          >
                            <span>运行当前文件并记录时长</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={
                              !activeBuffer ||
                              !isTestableIdeLanguage(activeBuffer.language) ||
                              timedRunBusy
                            }
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              void handleTimedRunActiveFile('test', true);
                            }}
                          >
                            <span>运行动态测试套件</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={activeBuffer?.language !== 'python'}
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              handleRunActivePythonFile();
                            }}
                          >
                            <span>在终端运行当前文件</span>
                          </button>
                          <div className="ide-menu-sep" />
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            disabled={
                              !activeBuffer ||
                              !(
                                activeBuffer.language === 'python' ||
                                activeBuffer.language === 'rust' ||
                                activeBuffer.language === 'cpp' ||
                                activeBuffer.language === 'c'
                              )
                            }
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              void handleFormatActiveFile();
                            }}
                          >
                            <span>格式化当前代码</span>
                            <kbd>Shift+Alt+F</kbd>
                          </button>
                        </>
                      )}
                      {key === 'terminal' && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setBottomTab('terminal');
                              setTerminalOpen((v) => !v);
                            }}
                          >
                            <span>
                              {terminalOpen ? '隐藏底部终端' : '打开底部终端'}
                            </span>
                            <kbd>Ctrl+`</kbd>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ide-menu-item"
                            onClick={() => {
                              setTopbarMenuOpen(null);
                              setBottomTab('problems');
                              setTerminalOpen(true);
                            }}
                          >
                            <span>打开问题面板</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        <div className="ide-topbar-center">
          <button
            type="button"
            className="ide-nav-arrow"
            title="上一个打开的文件"
            aria-label="上一个打开的文件"
            disabled={openOrder.length < 2}
            onClick={() => stepOpenTab(-1)}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12.5 8h-9M7.2 4.3 3.5 8l3.7 3.7" />
            </svg>
          </button>
          <button
            type="button"
            className="ide-nav-arrow"
            title="下一个打开的文件"
            aria-label="下一个打开的文件"
            disabled={openOrder.length < 2}
            onClick={() => stepOpenTab(1)}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3.5 8h9M8.8 4.3 12.5 8l-3.7 3.7" />
            </svg>
          </button>
          <button
            type="button"
            className="ide-command-center"
            title="快速打开项目文件 (Ctrl+P) · 输入 @ 跳转符号"
            onClick={() => {
              setPaletteMode('files');
              setPaletteQuery('');
              setPaletteIdx(0);
            }}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="7" cy="7" r="4.5" />
              <path d="m10.5 10.5 3 3" />
            </svg>
            <span className="ide-command-center-label">
              {projectRoot ? projectFolderName(projectRoot) : '选择工程目录'}
            </span>
            <span className="ide-command-center-kbd">Ctrl+P</span>
          </button>
        </div>

        <div className="ide-topbar-right" aria-label="布局切换">
          <button
            type="button"
            className={`ide-layout-icon${sidebarOpen ? ' is-active' : ''}`}
            title={sidebarOpen ? '隐藏主侧边栏' : '显示主侧边栏'}
            aria-label={sidebarOpen ? '隐藏主侧边栏' : '显示主侧边栏'}
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
              <path d="M6 2.5v11" strokeWidth="1.35" />
              {sidebarOpen && (
                <rect
                  x="2.6"
                  y="3.1"
                  width="3"
                  height="9.8"
                  rx="0.8"
                  fill="currentColor"
                  stroke="none"
                />
              )}
            </svg>
          </button>
          <button
            type="button"
            className={`ide-layout-icon${splitEditorOpen && centerMode === 'editor' ? ' is-active' : ''}`}
            title="左右分屏对照编辑两个文件"
            aria-label="左右分屏对照编辑"
            aria-pressed={splitEditorOpen && centerMode === 'editor'}
            onClick={() => {
              setCenterMode('editor');
              setSplitEditorOpen((prev) => {
                const next = !prev;
                if (next) {
                  setDualPageOpen(false);
                  if (!secondaryPath) {
                    const other =
                      openOrder.find((p) => p !== primaryPath) ?? primaryPath;
                    setSecondaryPath(other ?? null);
                  }
                }
                return next;
              });
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
              <path d="M8 2.5v11" />
            </svg>
          </button>
          <button
            type="button"
            className={`ide-layout-icon${dualPageOpen && !splitEditorOpen && centerMode === 'editor' ? ' is-active is-dual-active' : ''}`}
            title={
              dualPageOpen && !splitEditorOpen && centerMode === 'editor'
                ? '退出双页连续代码阅读'
                : '双页连续代码阅读（单文件左页接续右页）'
            }
            aria-label="双页连续代码阅读"
            aria-pressed={
              dualPageOpen && !splitEditorOpen && centerMode === 'editor'
            }
            onClick={() => {
              setCenterMode('editor');
              setDualPageOpen((prev) => {
                const next = !prev;
                if (next) {
                  setSplitEditorOpen(false);
                }
                return next;
              });
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {dualPageOpen && !splitEditorOpen && centerMode === 'editor' && (
                <>
                  <rect
                    x="2.8"
                    y="3.3"
                    width="4.2"
                    height="9.4"
                    rx="0.6"
                    fill="currentColor"
                    fillOpacity="0.16"
                    stroke="none"
                  />
                  <rect
                    x="9"
                    y="3.3"
                    width="4.2"
                    height="9.4"
                    rx="0.6"
                    fill="currentColor"
                    fillOpacity="0.16"
                    stroke="none"
                  />
                </>
              )}
              <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
              <path
                d="M8 3.9v1.7M8 7.15v1.7M8 10.4v1.7"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={`ide-layout-icon${terminalOpen ? ' is-active' : ''}`}
            title="切换底部项目终端 (Ctrl+`)"
            aria-label="切换底部项目终端"
            onClick={() => setTerminalOpen((v) => !v)}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
              <path d="M2 9.8h12" />
              {terminalOpen && (
                <rect
                  x="2.6"
                  y="10.2"
                  width="10.8"
                  height="2.7"
                  rx="0.6"
                  fill="currentColor"
                  stroke="none"
                />
              )}
            </svg>
          </button>
          <button
            type="button"
            className={`ide-layout-icon${interactiveOpen && centerMode === 'editor' ? ' is-active' : ''}`}
            title="切换右侧交互台与张量显微镜"
            aria-label="切换右侧交互台"
            onClick={() => {
              setStudioOpen(false);
              setLogicGraphOpen(false);
              if (centerMode !== 'editor') {
                setCenterMode('editor');
                setInteractiveOpen(true);
              } else {
                setInteractiveOpen((v) => !v);
              }
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
              <path d="M10 2.5v11" />
              {interactiveOpen && centerMode === 'editor' && (
                <rect
                  x="10.4"
                  y="3.1"
                  width="3"
                  height="9.8"
                  rx="0.8"
                  fill="currentColor"
                  stroke="none"
                />
              )}
            </svg>
          </button>
        </div>
      </header>

      {/* Main VS Code-Aligned Shell: Activity Bar | Side Panel | Editor + Terminal */}
      <div className="ide-body">
        <aside className="ide-activity-bar" aria-label="工程活动栏">
          <div className="ide-activity-group">
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'editor' && sidebarOpen && activityPanel === 'explorer' ? ' is-active' : ''}`}
              title="资源管理器（项目文件树）"
              onClick={() => {
                if (centerMode !== 'editor') {
                  setCenterMode('editor');
                  setActivityPanel('explorer');
                  setSidebarOpen(true);
                } else if (sidebarOpen && activityPanel === 'explorer') {
                  setSidebarOpen(false);
                } else {
                  setActivityPanel('explorer');
                  setSidebarOpen(true);
                }
              }}
            >
              <IdeExplorerNavIcon />
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'editor' && sidebarOpen && activityPanel === 'search' ? ' is-active' : ''}`}
              title="搜索 (Ctrl+Shift+F)"
              onClick={() => {
                if (centerMode !== 'editor') {
                  setCenterMode('editor');
                  setActivityPanel('search');
                  setSidebarOpen(true);
                } else if (sidebarOpen && activityPanel === 'search') {
                  setSidebarOpen(false);
                } else {
                  setActivityPanel('search');
                  setSidebarOpen(true);
                }
              }}
            >
              <IdeSearchNavIcon />
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'git-graph' || centerMode === 'git-diff' || centerMode === 'git-conflict' || (centerMode === 'editor' && sidebarOpen && activityPanel === 'git') ? ' is-active' : ''}`}
              title="源代码管理与提交图 (Gitilla)"
              onClick={() => {
                const isGitCenter =
                  centerMode === 'git-graph' ||
                  centerMode === 'git-diff' ||
                  centerMode === 'git-conflict';
                if (sidebarOpen && activityPanel === 'git' && isGitCenter) {
                  setCenterMode('editor');
                  setSidebarOpen(false);
                } else {
                  setActivityPanel('git');
                  setSidebarOpen(true);
                  if (projectRoot) {
                    void refreshGitStatus(projectRoot);
                    openGitGraph();
                  } else {
                    setCenterMode('git-graph');
                  }
                }
              }}
            >
              <IdeGitNavIcon />
              {(gitStatus?.changes.length ?? 0) > 0 && (
                <span className="ide-activity-badge">
                  {gitStatus!.changes.length}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'github' ? ' is-active' : ''}`}
              title="GitHub 个人主页、热力图与远端仓库同步"
              onClick={() => {
                if (centerMode === 'github') {
                  setCenterMode('editor');
                } else {
                  setCenterMode('github');
                }
              }}
            >
              <IdeGitHubNavIcon />
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'publish' ? ' is-active' : ''}`}
              title="知识发布与在线知识站 (VitePress + GitHub Pages)"
              onClick={() => {
                if (centerMode === 'publish') {
                  setCenterMode('editor');
                } else {
                  setCenterMode('publish');
                }
              }}
            >
              <IdePublishNavIcon />
              {pendingPublishCount > 0 && (
                <span
                  className="ide-activity-badge"
                  aria-label={`${pendingPublishCount} 项待同步`}
                >
                  {pendingPublishCount > 99 ? '99+' : pendingPublishCount}
                </span>
              )}
            </button>
            <DataTools
              className="ide-activity-btn"
              disabled={
                !dataTab &&
                (kernelState === 'running' || kernelState === 'starting')
              }
              active={dataActive}
              toggle={() => {
                setCenterMode('editor');
                setDataTab(dataActive ? 'background' : 'active');
              }}
            />
            <button
              type="button"
              className={`ide-activity-btn${interactiveOpen && centerMode === 'editor' ? ' is-active' : ''}`}
              title="ML 交互台与张量显微镜"
              onClick={() => {
                setStudioOpen(false);
                if (centerMode !== 'editor') {
                  setCenterMode('editor');
                  setLogicGraphOpen(false);
                  setInteractiveOpen(true);
                } else {
                  setLogicGraphOpen(false);
                  setInteractiveOpen((v) => !v);
                }
              }}
            >
              <IdeFlaskNavIcon />
            </button>
            <button
              type="button"
              className={`ide-activity-btn${studioVisible ? ' is-active' : ''}`}
              title="工程思维工坊 · 方案、组件库与 Agent"
              aria-label="工程思维工坊"
              aria-pressed={studioVisible}
              onClick={toggleStudio}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.65"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M12 2.6 20.4 7.4v9.2L12 21.4 3.6 16.6V7.4L12 2.6Z" />
                <path d="M3.6 7.4 12 12.2l8.4-4.8M12 12.2v9.2" />
                <circle
                  cx="12"
                  cy="7.4"
                  r="1.25"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'cs408' ? ' is-active' : ''}`}
              title="408 动手实验室（逻辑门电路 · ALU / IEEE 754 · RV32I 汇编与 5 级流水线 CPU · Cache 模拟）"
              aria-label="408 动手实验室"
              aria-pressed={centerMode === 'cs408'}
              onClick={() => {
                if (centerMode === 'cs408') {
                  setCenterMode('editor');
                } else {
                  setStudioOpen(false);
                  setLogicGraphOpen(false);
                  setInteractiveOpen(false);
                  setCenterMode('cs408');
                }
              }}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.65"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <rect x="6" y="6" width="12" height="12" rx="2" />
                <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
                <path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5" />
              </svg>
            </button>
            <button
              type="button"
              className={`ide-activity-btn${ideLogicDockActive ? ' is-active' : ''}`}
              title="代码逻辑图与分步执行（CPG 静态解析 · AI 深度精绘 · 运行状态叠加）"
              onClick={toggleIdeLogicGraph}
            >
              <IdeLogicGraphNavIcon />
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'testing' ? ' is-active' : ''}`}
              title="测试、静态检查、运行计时与行为对比 (C++ / R / Java / Python / Rust)"
              onClick={() => {
                if (centerMode === 'testing') {
                  setCenterMode('editor');
                } else {
                  setCenterMode('testing');
                }
              }}
            >
              <IdeTestNavIcon />
              {latestTestRecord &&
                ((latestTestRecord.kind === 'code-run' &&
                  latestTestRecord.result.status !== 'passed') ||
                  (latestTestRecord.kind === 'static-check' &&
                    !latestTestRecord.result.passed)) && (
                  <span
                    className="igpu-activity-dot"
                    aria-label="最近一次测试存在失败或错误"
                  />
                )}
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'architecture' ? ' is-active' : ''}`}
              title="代码架构星系（全仓依赖拓扑 · 循环依赖 · 符号星图）"
              onClick={() => {
                if (centerMode === 'architecture') {
                  setCenterMode('editor');
                } else {
                  setCenterMode('architecture');
                }
              }}
            >
              <IdeArchitectureNavIcon />
            </button>
            <button
              type="button"
              className={`ide-activity-btn${centerMode === 'gpu' ? ' is-active' : ''}`}
              title="CPU / GPU 硬件与进程星图全屏监测"
              onClick={() => {
                if (centerMode === 'gpu') {
                  setCenterMode('editor');
                } else {
                  setCenterMode('gpu');
                  void fetchGpuTelemetry(false);
                }
              }}
            >
              <IdeGpuNavIcon />
              {gpuSnapshot?.devices.some(
                (d) => d.memoryPercent >= 85 || (d.temperatureC ?? 0) >= 84,
              ) && (
                <span className="igpu-activity-dot" aria-label="GPU 负载预警" />
              )}
            </button>
          </div>
          <div className="ide-activity-bottom">
            <button
              type="button"
              className={`ide-activity-btn${terminalOpen ? ' is-active' : ''}`}
              title={
                !terminalOpen && hasLiveBackgroundTerminal
                  ? '项目终端在后台保持运行（点击恢复 · Ctrl+`）'
                  : '项目终端与问题面板 (Ctrl+`)'
              }
              onClick={() => setTerminalOpen((v) => !v)}
            >
              <IdeTerminalNavIcon />
              {!terminalOpen && hasLiveBackgroundTerminal && (
                <span
                  className="ide-terminal-live-dot"
                  aria-label="终端后台运行中"
                />
              )}
            </button>
          </div>
        </aside>

        {sidebarOpen &&
          centerMode !== 'gpu' &&
          centerMode !== 'github' &&
          centerMode !== 'publish' &&
          centerMode !== 'testing' &&
          centerMode !== 'architecture' &&
          centerMode !== 'cs408' && (
            <aside
              ref={sidebarHostRef}
              className="ide-sidebar"
              style={{ width: sidebarWidth }}
              aria-label="工程侧栏"
            >
              {activityPanel === 'explorer' && (
                <div className="ide-panel ide-obs-sidebar">
                  {/* Single Clean Top Brand Header (mirrors Jupyter sidebar) */}
                  <div className="ide-obs-rail-header">
                    <div
                      className="ide-obs-project-wrap"
                      ref={explorerProjectMenuRef}
                    >
                      <button
                        type="button"
                        className="ide-obs-rail-title-btn"
                        title={
                          projectRoot
                            ? `${projectRoot}（点击切换或刷新工程）`
                            : '点击打开本地工程目录'
                        }
                        onClick={() => {
                          if (!projectRoot && recentProjects.length === 0) {
                            void handleChooseProjectFolder();
                          } else {
                            setExplorerProjectMenuOpen((v) => !v);
                          }
                        }}
                      >
                        <span className="ide-obs-rail-title">
                          {projectRoot
                            ? projectFolderName(projectRoot)
                            : '编辑器'}
                        </span>
                      </button>

                      {explorerProjectMenuOpen && (
                        <div className="ide-obs-project-popover" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setExplorerProjectMenuOpen(false);
                              void handleChooseProjectFolder();
                            }}
                          >
                            <IdeImportFolderGlyph size={14} />
                            <span className="ide-obs-new-label">
                              打开本地工程目录…
                            </span>
                          </button>
                          {projectRoot && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setExplorerProjectMenuOpen(false);
                                void refreshDirectory(projectRoot, '');
                                void refreshProjectIndex(projectRoot);
                                void refreshGitStatus(projectRoot);
                                flashNotice('已刷新工程目录与 Git 状态');
                              }}
                            >
                              <IdeRefreshIcon />
                              <span className="ide-obs-new-label">
                                刷新目录与 Git 状态
                              </span>
                            </button>
                          )}
                          {recentProjects.length > 0 && (
                            <>
                              <div
                                className="ide-obs-new-divider"
                                role="separator"
                              />
                              <div className="ide-obs-popover-caption">
                                最近打开的工程
                              </div>
                              {recentProjects.slice(0, 6).map((dir) => (
                                <div
                                  key={dir}
                                  className="ide-obs-recent-pop-row"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className={
                                      dir === projectRoot ? 'is-current' : ''
                                    }
                                    title={dir}
                                    onClick={() => {
                                      setExplorerProjectMenuOpen(false);
                                      openProjectRoot(dir);
                                    }}
                                  >
                                    <span className="ide-obs-new-label">
                                      {projectFolderName(dir)}
                                    </span>
                                    {dir === projectRoot && (
                                      <span className="ide-obs-new-tag">
                                        当前
                                      </span>
                                    )}
                                  </button>
                                  {dir !== projectRoot && (
                                    <button
                                      type="button"
                                      className="ide-obs-pop-del"
                                      title="从最近列表移除"
                                      aria-label={`移除 ${projectFolderName(dir)}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRecentProjects(
                                          removeRecentIdeProject(dir),
                                        );
                                      }}
                                    >
                                      <IdeCloseGlyph size={9} />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="ide-obs-collapse-btn"
                      onClick={() => setSidebarOpen(false)}
                      title="收起左侧边栏"
                      aria-label="收起左侧边栏"
                    >
                      <IdeCollapseSidebarGlyph />
                    </button>
                  </div>

                  {!explorerSettingsOpen ? (
                    <>
                      {/* Compact Obsidian / Jupyter Action Toolbar */}
                      <div className="ide-obs-toolbar">
                        <div className="ide-obs-toolbar-left">
                          <div
                            className="ide-obs-new-wrap"
                            ref={explorerNewMenuRef}
                          >
                            <button
                              type="button"
                              className={`ide-obs-icon-btn ide-obs-plus-btn${explorerNewMenuOpen ? ' is-active' : ''}`}
                              disabled={!projectRoot}
                              onClick={() => setExplorerNewMenuOpen((v) => !v)}
                              title="新建文件或文件夹"
                              aria-label="新建文件或文件夹"
                              aria-expanded={explorerNewMenuOpen}
                            >
                              <IdePlusGlyph />
                            </button>
                            {explorerNewMenuOpen && projectRoot && (
                              <div className="ide-obs-new-popover" role="menu">
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setExplorerNewMenuOpen(false);
                                    setCreatingItem({
                                      parentDir: '',
                                      isDir: false,
                                      draft: '',
                                    });
                                  }}
                                >
                                  <span className="ide-obs-new-glyph">
                                    <IdePlusGlyph size={13} />
                                  </span>
                                  <span className="ide-obs-new-label">
                                    新建空白文件
                                  </span>
                                  <span className="ide-obs-new-tag">FILE</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setExplorerNewMenuOpen(false);
                                    setCreatingItem({
                                      parentDir: '',
                                      isDir: true,
                                      draft: '',
                                    });
                                  }}
                                >
                                  <span className="ide-obs-new-glyph">
                                    <IdeFolderPlusGlyph size={13} />
                                  </span>
                                  <span className="ide-obs-new-label">
                                    新建文件夹
                                  </span>
                                  <span className="ide-obs-new-tag">目录</span>
                                </button>
                                <div
                                  className="ide-obs-new-divider"
                                  role="separator"
                                />
                                {(
                                  [
                                    [
                                      'notebook.ipynb',
                                      'Jupyter 笔记本',
                                      'IPYNB',
                                    ],
                                    ['untitled.py', 'Python 脚本', 'PY'],
                                    ['main.c', 'C 语言源码', 'C'],
                                    ['main.cpp', 'C++ 源码', 'C++'],
                                    ['Main.java', 'Java 类文件', 'JAVA'],
                                    ['analysis.R', 'R 统计脚本', 'R'],
                                    ['index.ts', 'TypeScript 文件', 'TS'],
                                    ['index.html', 'HTML 页面', 'HTML'],
                                    ['query.sql', 'SQL 查询脚本', 'SQL'],
                                  ] as const
                                ).map(([seedName, label, tag]) => (
                                  <button
                                    key={seedName}
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setExplorerNewMenuOpen(false);
                                      setCreatingItem({
                                        parentDir: '',
                                        isDir: false,
                                        draft: seedName,
                                      });
                                    }}
                                  >
                                    <IdeFileIcon path={seedName} size={14} />
                                    <span className="ide-obs-new-label">
                                      {label}
                                    </span>
                                    <span className="ide-obs-new-tag">
                                      {tag}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            className={`ide-obs-icon-btn${creatingItem?.isDir && creatingItem.parentDir === '' ? ' is-active' : ''}`}
                            disabled={!projectRoot}
                            onClick={() =>
                              setCreatingItem({
                                parentDir: '',
                                isDir: true,
                                draft: '',
                              })
                            }
                            title="新建文件夹"
                            aria-label="新建文件夹"
                          >
                            <IdeFolderPlusGlyph />
                          </button>

                          <button
                            type="button"
                            className="ide-obs-icon-btn"
                            onClick={() => void handleChooseProjectFolder()}
                            title="打开或切换本地工程目录"
                            aria-label="打开或切换本地工程目录"
                          >
                            <IdeImportFolderGlyph />
                          </button>

                          <button
                            type="button"
                            className="ide-obs-icon-btn"
                            disabled={!projectRoot}
                            onClick={() => {
                              if (!projectRoot) return;
                              void syncWorkspaceFromDisk(projectRoot, {
                                force: true,
                              });
                              void pruneStaleRecentProjects();
                              flashNotice('已与本地磁盘同步最新文件列表');
                            }}
                            title="同步本地磁盘最新文件名与目录变更"
                            aria-label="同步本地磁盘文件列表"
                          >
                            <IdeRefreshIcon />
                          </button>
                        </div>

                        <div className="ide-obs-toolbar-right">
                          <select
                            className="ide-obs-filter-select"
                            value={explorerFilter}
                            aria-label="按文件类型筛选目录"
                            onChange={(e) =>
                              setExplorerFilter(
                                e.target.value as IdeExplorerFilter,
                              )
                            }
                          >
                            <option value="all">全部</option>
                            <option value="python">Python</option>
                            <option value="c_cpp">C / C++</option>
                            <option value="java">Java</option>
                            <option value="ts_js">前端</option>
                            <option value="r">R 语言</option>
                            <option value="rust">Rust</option>
                            <option value="sql_data">SQL / 数据</option>
                            <option value="changed">Git 变更</option>
                          </select>

                          <button
                            type="button"
                            className={`ide-obs-icon-btn${explorerSearchOpen || explorerSearchQuery.trim() ? ' is-active' : ''}`}
                            onClick={() => {
                              const next = !(
                                explorerSearchOpen || explorerSearchQuery.trim()
                              );
                              setExplorerSearchOpen(next);
                              if (!next) {
                                setExplorerSearchQuery('');
                              } else {
                                requestAnimationFrame(() =>
                                  explorerSearchInputRef.current?.focus(),
                                );
                              }
                            }}
                            title="筛选文件树"
                            aria-label="筛选文件树"
                          >
                            <IdeTreeSearchGlyph />
                          </button>

                          <button
                            type="button"
                            className="ide-obs-icon-btn"
                            disabled={!projectRoot}
                            onClick={handleToggleCollapseAllDirs}
                            title={
                              allExplorerDirsCollapsed
                                ? '展开顶层文件夹'
                                : '折叠全部文件夹'
                            }
                            aria-label={
                              allExplorerDirsCollapsed
                                ? '展开顶层文件夹'
                                : '折叠全部文件夹'
                            }
                          >
                            <IdeTreeCollapseGlyph
                              allCollapsed={allExplorerDirsCollapsed}
                            />
                          </button>
                        </div>
                      </div>

                      {(explorerSearchOpen || explorerSearchQuery.trim()) && (
                        <div className="ide-obs-search-wrap">
                          <input
                            ref={explorerSearchInputRef}
                            type="search"
                            className="ide-obs-search-input"
                            value={explorerSearchQuery}
                            onChange={(e) =>
                              setExplorerSearchQuery(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setExplorerSearchQuery('');
                                setExplorerSearchOpen(false);
                              }
                            }}
                            placeholder="筛选文件夹、文件名或路径…"
                            aria-label="筛选工程文件"
                          />
                        </div>
                      )}

                      <div className="ide-obs-tree-scroll">
                        {!projectRoot || projectRootMissing ? (
                          <div className="ide-panel-empty">
                            <p>
                              {projectRootMissing
                                ? `目录「${projectFolderName(projectRoot)}」已在外部重命名或移动`
                                : '尚未打开工程目录'}
                            </p>
                            <button
                              type="button"
                              className="ide-btn is-primary"
                              onClick={() => void handleChooseProjectFolder()}
                            >
                              {projectRootMissing
                                ? '重新选择目录…'
                                : '选择本地文件夹'}
                            </button>
                          </div>
                        ) : (
                          <IdeExplorerTree
                            dirEntries={dirEntries}
                            indexedFiles={indexedFiles}
                            expandedDirs={expandedDirs}
                            activePath={activePath}
                            dirtyPaths={dirtyPaths}
                            gitChangeMap={gitChangeMap}
                            gitDirStatusMap={gitDirStatusMap}
                            filter={explorerFilter}
                            searchQuery={explorerSearchQuery}
                            creatingItem={creatingItem}
                            renamingPath={renamingPath}
                            renameDraft={renameDraft}
                            onToggleDir={toggleExpandDir}
                            onOpenFile={handleExplorerOpenFile}
                            onOpenFileSplit={handleExplorerOpenSplit}
                            onCreateDraftChange={handleExplorerCreateDraft}
                            onCommitCreate={handleExplorerCommitCreate}
                            onCancelCreate={handleExplorerCancelCreate}
                            onStartCreateInDir={handleExplorerStartCreateInDir}
                            onStartRename={handleExplorerStartRename}
                            onRenameDraftChange={setRenameDraft}
                            onCommitRename={handleExplorerCommitRename}
                            onCancelRename={handleExplorerCancelRename}
                            onDeleteEntry={handleExplorerDeleteEntry}
                          />
                        )}
                      </div>
                    </>
                  ) : (
                    /* Seamless In-Place Settings & Auxiliary Panel (大纲 | 已打开 | 工程) */
                    <div className="ide-obs-settings-view">
                      <div className="ide-obs-settings-head">
                        <button
                          type="button"
                          className="ide-obs-settings-back"
                          onClick={() => setExplorerSettingsOpen(false)}
                          title="返回工程文件树"
                        >
                          <IdeBackChevronGlyph />
                          <span>文件</span>
                        </button>
                        <div
                          className="ide-obs-settings-tabs"
                          role="tablist"
                          aria-label="编辑器侧栏辅助视图"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={explorerSettingsTab === 'outline'}
                            className={`ide-obs-settings-tab${explorerSettingsTab === 'outline' ? ' is-active' : ''}`}
                            onClick={() => setExplorerSettingsTab('outline')}
                          >
                            大纲
                            {activeBuffer &&
                              activeBuffer.symbols.length > 0 && (
                                <span className="ide-obs-settings-count">
                                  {activeBuffer.symbols.length}
                                </span>
                              )}
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={explorerSettingsTab === 'open'}
                            className={`ide-obs-settings-tab${explorerSettingsTab === 'open' ? ' is-active' : ''}`}
                            onClick={() => setExplorerSettingsTab('open')}
                          >
                            已打开
                            {openOrder.length > 0 && (
                              <span className="ide-obs-settings-count">
                                {openOrder.length}
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={explorerSettingsTab === 'workspace'}
                            className={`ide-obs-settings-tab${explorerSettingsTab === 'workspace' ? ' is-active' : ''}`}
                            onClick={() => setExplorerSettingsTab('workspace')}
                          >
                            工程
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={explorerSettingsTab === 'style'}
                            className={`ide-obs-settings-tab${explorerSettingsTab === 'style' ? ' is-active' : ''}`}
                            onClick={() => setExplorerSettingsTab('style')}
                          >
                            样式
                          </button>
                        </div>
                      </div>

                      <div className="ide-obs-settings-body">
                        {explorerSettingsTab === 'outline' && (
                          <div className="ide-obs-settings-section">
                            {!activeBuffer ||
                            activeBuffer.symbols.length === 0 ? (
                              <div className="ide-obs-empty-hint">
                                当前文件暂无可解析符号
                              </div>
                            ) : (
                              activeBuffer.symbols.map((sym, idx) => (
                                <button
                                  key={`${sym.kind}-${sym.name}-${sym.line}-${idx}`}
                                  type="button"
                                  className="ide-outline-row"
                                  style={{ paddingLeft: sym.parent ? 22 : 8 }}
                                  onClick={() =>
                                    setJumpRequest({
                                      path: activeBuffer.relativePath,
                                      req: {
                                        line: sym.line,
                                        column: 1,
                                        nonce: Date.now(),
                                      },
                                    })
                                  }
                                >
                                  <IdeSymbolGlyph kind={sym.kind} />
                                  <span className="ide-outline-name">
                                    {sym.name}
                                  </span>
                                  <span className="ide-outline-ln">
                                    {sym.line}
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        )}

                        {explorerSettingsTab === 'open' && (
                          <div className="ide-obs-settings-section">
                            {openOrder.length === 0 ? (
                              <div className="ide-obs-empty-hint">
                                暂未打开文件
                              </div>
                            ) : (
                              openOrder.map((path) => {
                                const buf = buffers[path];
                                if (!buf) return null;
                                const dirty = buf.content !== buf.savedContent;
                                return (
                                  <div
                                    key={`oe-${path}`}
                                    className={`ide-obs-file-row${path === activePath ? ' is-active' : ''}`}
                                  >
                                    <button
                                      type="button"
                                      className="ide-obs-file-main"
                                      onClick={() => void openFile(path)}
                                      title={path}
                                    >
                                      <span className="ide-obs-file-icon">
                                        <IdeFileIcon path={path} size={13} />
                                      </span>
                                      <span className="ide-obs-file-name">
                                        {buf.name}
                                      </span>
                                      {dirty && (
                                        <span
                                          className="ide-obs-dirty-dot"
                                          title="未保存"
                                        />
                                      )}
                                    </button>
                                    <div className="ide-obs-row-actions">
                                      <button
                                        type="button"
                                        className="is-danger"
                                        onClick={() => handleCloseTab(path)}
                                        title={`关闭 ${buf.name}`}
                                        aria-label={`关闭 ${buf.name}`}
                                      >
                                        <IdeCloseGlyph size={10} />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}

                        {explorerSettingsTab === 'workspace' && (
                          <div className="ide-obs-workspace-settings">
                            <div className="ide-obs-settings-group">
                              <div className="ide-obs-settings-caption">
                                当前工作区
                              </div>
                              <div
                                className="ide-obs-workspace-path"
                                title={projectRoot || '未选择目录'}
                              >
                                {projectRoot || '尚未打开本地目录'}
                              </div>
                              <div className="ide-obs-workspace-actions">
                                <button
                                  type="button"
                                  className="ide-btn"
                                  onClick={() =>
                                    void handleChooseProjectFolder()
                                  }
                                >
                                  切换目录…
                                </button>
                                {projectRoot && (
                                  <button
                                    type="button"
                                    className="ide-btn"
                                    onClick={() => {
                                      void refreshDirectory(projectRoot, '');
                                      void refreshProjectIndex(projectRoot);
                                      void refreshGitStatus(projectRoot);
                                      flashNotice('已刷新目录与 Git 状态');
                                    }}
                                  >
                                    刷新索引
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="ide-obs-settings-group">
                              <div className="ide-obs-settings-caption">
                                编辑区显示
                              </div>
                              <label className="ide-obs-toggle-row">
                                <span>代码缩略图（Minimap）</span>
                                <input
                                  type="checkbox"
                                  checked={showMinimap}
                                  onChange={(e) =>
                                    setShowMinimap(e.target.checked)
                                  }
                                />
                              </label>
                              <label className="ide-obs-toggle-row">
                                <span>左右分屏对照编辑</span>
                                <input
                                  type="checkbox"
                                  checked={splitEditorOpen}
                                  onChange={(e) =>
                                    setSplitEditorOpen(e.target.checked)
                                  }
                                />
                              </label>
                              <label className="ide-obs-toggle-row">
                                <span>右侧 ML 交互台</span>
                                <input
                                  type="checkbox"
                                  checked={interactiveOpen}
                                  onChange={(e) => {
                                    setStudioOpen(false);
                                    setLogicGraphOpen(false);
                                    setInteractiveOpen(e.target.checked);
                                  }}
                                />
                              </label>
                              <label className="ide-obs-toggle-row">
                                <span>底部项目终端</span>
                                <input
                                  type="checkbox"
                                  checked={terminalOpen}
                                  onChange={(e) =>
                                    setTerminalOpen(e.target.checked)
                                  }
                                />
                              </label>
                            </div>

                            {recentProjects.length > 0 && (
                              <div className="ide-obs-settings-group">
                                <div className="ide-obs-settings-caption">
                                  最近打开的工程
                                </div>
                                <div className="ide-obs-recent-stack">
                                  {recentProjects.slice(0, 6).map((dir) => (
                                    <button
                                      key={dir}
                                      type="button"
                                      className={`ide-obs-recent-btn${dir === projectRoot ? ' is-current' : ''}`}
                                      title={dir}
                                      onClick={() => {
                                        openProjectRoot(dir);
                                        setExplorerSettingsOpen(false);
                                      }}
                                    >
                                      <strong>{projectFolderName(dir)}</strong>
                                      <span>{dir}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {explorerSettingsTab === 'style' && (
                          <div className="ide-obs-style-host">
                            <CodeLabAppearancePanel
                              context="ide"
                              onNotify={flashNotice}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Calm Obsidian / Jupyter Bottom Bar */}
                  <div className="ide-obs-bottom-bar">
                    <button
                      type="button"
                      className={`ide-obs-settings-trigger${explorerSettingsOpen ? ' is-active' : ''}`}
                      aria-pressed={explorerSettingsOpen}
                      onClick={() => setExplorerSettingsOpen((open) => !open)}
                      title="工作区设置、大纲、已打开文件与编辑区样式"
                    >
                      <IdeSettingsGearGlyph />
                      <span>设置</span>
                    </button>
                    <button
                      type="button"
                      className="ide-obs-bottom-status"
                      title={
                        projectRoot
                          ? `${projectFolderName(projectRoot)} · ${explorerTotalFileCount} 个文件（点击快速打开 Ctrl+P）`
                          : '点击打开本地工程目录'
                      }
                      onClick={() => {
                        if (!projectRoot) {
                          void handleChooseProjectFolder();
                        } else {
                          setPaletteMode('files');
                          setPaletteQuery('');
                          setPaletteIdx(0);
                        }
                      }}
                    >
                      {projectRoot
                        ? `${projectFolderName(projectRoot)} · ${explorerTotalFileCount}`
                        : '未打开工程'}
                    </button>
                  </div>
                </div>
              )}

              {activityPanel === 'search' && (
                <div className="ide-panel">
                  <div className="ide-obs-rail-header">
                    <span className="ide-obs-rail-title">全局搜索</span>
                    <button
                      type="button"
                      className="ide-obs-collapse-btn"
                      onClick={() => setSidebarOpen(false)}
                      title="收起左侧边栏"
                      aria-label="收起左侧边栏"
                    >
                      <IdeCollapseSidebarGlyph />
                    </button>
                  </div>
                  <form
                    className="ide-search-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runSearch();
                    }}
                  >
                    <div className="ide-search-input-row">
                      <input
                        type="text"
                        className="ide-input"
                        placeholder="输入关键词或正则，回车搜索…"
                        value={searchQuery}
                        autoFocus
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      <button
                        type="button"
                        className={`ide-flag-btn${searchCaseSensitive ? ' is-active' : ''}`}
                        title="区分大小写"
                        onClick={() => setSearchCaseSensitive((v) => !v)}
                      >
                        Aa
                      </button>
                      <button
                        type="button"
                        className={`ide-flag-btn${searchRegex ? ' is-active' : ''}`}
                        title="使用正则表达式"
                        onClick={() => setSearchRegex((v) => !v)}
                      >
                        .*
                      </button>
                    </div>
                    <div className="ide-search-filter-row">
                      <input
                        type="text"
                        className="ide-input"
                        placeholder="文件过滤（如 .py, models/）"
                        value={searchInclude}
                        onChange={(e) => setSearchInclude(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="ide-btn is-primary"
                        disabled={searchBusy || !projectRoot}
                      >
                        {searchBusy ? '…' : '搜索'}
                      </button>
                    </div>
                  </form>

                  {searchError && (
                    <div className="ide-search-error">{searchError}</div>
                  )}
                  {searchResult && (
                    <div className="ide-search-summary">
                      {searchResult.totalMatches} 处匹配 ·{' '}
                      {searchResult.groups.length} 个文件 ·{' '}
                      {searchResult.durationMs} ms
                      {searchResult.truncated ? ' (已截断)' : ''}
                    </div>
                  )}
                  <div className="ide-panel-scroll">
                    {searchResult?.groups.map((group) => (
                      <div
                        key={group.relativePath}
                        className="ide-search-group"
                      >
                        <div className="ide-search-file-head">
                          <span>{group.relativePath}</span>
                          <em>{group.matches.length}</em>
                        </div>
                        {group.matches.map((m, idx) => (
                          <button
                            key={`${group.relativePath}-${m.line}-${idx}`}
                            type="button"
                            className="ide-search-hit"
                            onClick={() =>
                              void openFile(group.relativePath, {
                                line: m.line,
                                column: m.column,
                              })
                            }
                          >
                            <span className="ide-search-ln">{m.line}</span>
                            <span className="ide-search-text">
                              {m.lineText}
                            </span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activityPanel === 'git' && (
                <IdeGitSidebar
                  projectRoot={projectRoot}
                  gitStatus={gitStatus}
                  branches={gitBranches}
                  stashes={gitStashes}
                  worktrees={gitWorktrees}
                  undoInfo={gitUndoInfo}
                  busyAction={gitBusyAction}
                  activeDiffPath={
                    centerMode === 'git-diff' && !gitDiffTarget?.commitHash
                      ? (gitDiffTarget?.relativePath ?? null)
                      : null
                  }
                  activeDiffStaged={
                    centerMode === 'git-diff' && !gitDiffTarget?.commitHash
                      ? (gitDiffTarget?.staged ?? null)
                      : null
                  }
                  graphActive={centerMode === 'git-graph'}
                  onRefreshAll={() => {
                    if (projectRoot) void syncAfterGitMutation();
                  }}
                  onOpenGraph={() => openGitGraph()}
                  onOpenFile={(rel) => void openFile(rel)}
                  onOpenDiff={(rel, staged) =>
                    void openWorkingDiff(rel, staged)
                  }
                  onOpenConflict={(rel) => void openConflictResolver(rel)}
                  onStagePaths={async (paths) => {
                    if (!projectRoot) return;
                    await runGitOp('stage', () =>
                      ideApi.gitStagePaths(projectRoot, paths),
                    );
                  }}
                  onUnstagePaths={async (paths) => {
                    if (!projectRoot) return;
                    await runGitOp('unstage', () =>
                      ideApi.gitUnstagePaths(projectRoot, paths),
                    );
                  }}
                  onDiscardPaths={async (paths, untracked) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'discard',
                      () =>
                        ideApi.gitDiscardPaths(projectRoot, paths, untracked),
                      { reloadFiles: true, successMsg: '已丢弃本地更改' },
                    );
                  }}
                  onCommit={async (message, amend, autoStageAll) => {
                    if (!projectRoot) return false;
                    return runGitOp(
                      'commit',
                      async () => {
                        if (autoStageAll && gitStatus) {
                          const allPaths = gitStatus.unstaged.map(
                            (f) => f.relativePath,
                          );
                          if (allPaths.length > 0) {
                            await ideApi.gitStagePaths(projectRoot, allPaths);
                          }
                        }
                        const hash = await ideApi.gitCommit(
                          projectRoot,
                          message,
                          amend,
                        );
                        return amend ? `已修正提交 ${hash}` : `已提交 ${hash}`;
                      },
                      { reloadFiles: false },
                    );
                  }}
                  onSync={async (action) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      action,
                      () => ideApi.gitSync(projectRoot, action),
                      { reloadFiles: action === 'pull' },
                    );
                  }}
                  onSessionUndo={async (forcePushed) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'undo',
                      async () => {
                        const res = await ideApi.gitSessionUndo(
                          projectRoot,
                          forcePushed,
                        );
                        return res.message;
                      },
                      { reloadFiles: true },
                    );
                  }}
                  onCheckoutBranch={async (target) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'checkout',
                      () => ideApi.gitCheckout(projectRoot, target),
                      { reloadFiles: true, successMsg: `已切换至 ${target}` },
                    );
                  }}
                  onCreateBranch={async (name) => {
                    if (!projectRoot) return false;
                    return runGitOp(
                      'create-branch',
                      () => ideApi.gitCreateBranch(projectRoot, name),
                      {
                        reloadFiles: true,
                        successMsg: `已创建并切换至 ${name}`,
                      },
                    );
                  }}
                  onDeleteBranch={async (name, force) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'delete-branch',
                      () => ideApi.gitDeleteBranch(projectRoot, name, force),
                      { successMsg: `已删除分支 ${name}` },
                    );
                  }}
                  onMergeBranch={async (source) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'merge',
                      () => ideApi.gitMerge(projectRoot, source),
                      { reloadFiles: true },
                    );
                  }}
                  onStashPush={async (msg) => {
                    if (!projectRoot) return false;
                    return runGitOp(
                      'stash-push',
                      () =>
                        ideApi.gitStashPush(
                          projectRoot,
                          msg || undefined,
                          true,
                        ),
                      { reloadFiles: true, successMsg: '已储藏当前工作区改动' },
                    );
                  }}
                  onStashApply={async (index, pop) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'stash-apply',
                      () => ideApi.gitStashApply(projectRoot, index, pop),
                      {
                        reloadFiles: true,
                        successMsg: pop ? '已弹出储藏改动' : '已应用储藏改动',
                      },
                    );
                  }}
                  onStashDrop={async (index) => {
                    if (!projectRoot) return;
                    await runGitOp(
                      'stash-drop',
                      () => ideApi.gitStashDrop(projectRoot, index),
                      { successMsg: `已删除 stash@{${index}}` },
                    );
                  }}
                  onSwitchWorktree={(wtPath) => {
                    openProjectRoot(wtPath);
                    flashNotice(`已切换至工作树：${projectFolderName(wtPath)}`);
                  }}
                />
              )}
              <div
                className="ide-sidebar-resizer"
                onPointerDown={startSidebarResize}
                onPointerMove={moveSidebarResize}
                onPointerUp={endSidebarResize}
              />
            </aside>
          )}

        {/* Center Editor + Tabs + Breadcrumbs + Optional Diff + Bottom Terminal */}
        <div className="ide-center">
          {centerMode === 'editor' && (openOrder.length > 0 || toolTabOpen) && (
            <div className="ide-editor-tabbar">
              <div
                className="ide-tabs-strip"
                role="tablist"
                aria-label="已打开的文件与工具"
              >
                {canvasMode !== 'closed' && (
                  <div
                    className={`ide-tab${canvasVisible ? ' is-active' : ''}`}
                    role="tab"
                    tabIndex={0}
                    aria-selected={canvasVisible}
                    onClick={() =>
                      showStudio(canvasMode === 'split' ? 'split' : 'full')
                    }
                    onKeyDown={(e) => {
                      if (
                        e.currentTarget === e.target &&
                        (e.key === 'Enter' || e.key === ' ')
                      )
                        showStudio('full');
                    }}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      style={{ flexShrink: 0, opacity: 0.78 }}
                    >
                      <path d="M8 1.8L13.8 5.2v5.6L8 14.2 2.2 10.8V5.2L8 1.8z" />
                      <path d="M2.2 5.2L8 8.6l5.8-3.4M8 8.6v5.6" />
                    </svg>
                    <span className="ide-tab-name">工程画布</span>
                    <button
                      type="button"
                      className="ide-tab-close"
                      aria-label="关闭工程画布标签"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCanvasMode('closed');
                      }}
                    >
                      <IdeCloseGlyph />
                    </button>
                  </div>
                )}
                {dataTab && (
                  <div
                    role="tab"
                    tabIndex={0}
                    aria-selected={dataActive}
                    className={`ide-tab${dataActive ? ' is-active' : ''}`}
                    onClick={() => setDataTab('active')}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setDataTab('active');
                      }
                    }}
                  >
                    <span className="ide-tab-name">数据探索</span>
                    <button
                      type="button"
                      className="ide-tab-close"
                      aria-label="关闭数据探索标签"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDataTab(null);
                      }}
                    >
                      ×
                    </button>
                  </div>
                )}
                {openOrder.map((path) => {
                  const buf = buffers[path];
                  if (!buf) return null;
                  const dirty = buf.content !== buf.savedContent;
                  const isActive =
                    !dataActive && !canvasOnly && path === activePath;
                  return (
                    <div
                      key={path}
                      role="tab"
                      aria-selected={isActive}
                      className={`ide-tab${isActive ? ' is-active' : ''}${dirty ? ' is-dirty' : ''}`}
                      title={path}
                      onClick={() => void openFile(path)}
                    >
                      <IdeFileIcon path={path} />
                      <span className="ide-tab-name">{buf.name}</span>
                      {dirty && (
                        <span className="ide-tab-dirty" aria-label="未保存" />
                      )}
                      <button
                        type="button"
                        className="ide-tab-close"
                        aria-label={`关闭 ${buf.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseTab(path);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
              <div
                className="ide-tabbar-actions"
                style={
                  dataActive || canvasOnly ? { display: 'none' } : undefined
                }
              >
                {activeBuffer &&
                  isRunnableIdeLanguage(activeBuffer.language) && (
                    <button
                      type="button"
                      className="ide-tab-action is-accent"
                      title="在底部项目终端中运行当前文件"
                      onClick={() => void handleRunActiveFileInTerminal()}
                    >
                      ▶ 运行
                    </button>
                  )}
                {activeBuffer &&
                  isTestableIdeLanguage(activeBuffer.language) && (
                    <>
                      <button
                        type="button"
                        className="ide-tab-action"
                        disabled={timedRunBusy}
                        title="编译/运行当前文件并记录耗时与输出至底部「输出」面板"
                        onClick={() => void handleTimedRunActiveFile('run')}
                      >
                        {timedRunBusy ? '运行中…' : '运行计时'}
                      </button>
                      <button
                        type="button"
                        className="ide-tab-action"
                        disabled={timedRunBusy}
                        title="在测试栏中运行动态测试套件并记录结果"
                        onClick={() =>
                          void handleTimedRunActiveFile('test', true)
                        }
                      >
                        测试
                      </button>
                    </>
                  )}
                {activeBuffer?.language === 'python' &&
                  interactiveCellCount > 0 && (
                    <button
                      type="button"
                      className="ide-tab-action"
                      title="交互运行当前 # %% 区块 (Shift+Enter)"
                      onClick={() => {
                        const cell = extractInteractiveCellAtLine(
                          activeBuffer.content,
                          activeCursor.line,
                        );
                        void handleRunInteractiveCode(cell.title, cell.code);
                      }}
                    >
                      运行块
                    </button>
                  )}
                {activeBuffer &&
                  (activeBuffer.language === 'python' ||
                    activeBuffer.language === 'rust' ||
                    activeBuffer.language === 'cpp' ||
                    activeBuffer.language === 'c') && (
                    <button
                      type="button"
                      className="ide-tab-action"
                      title="格式化当前代码 (Shift+Alt+F · Ruff / rustfmt / clang-format)"
                      onClick={() => void handleFormatActiveFile()}
                    >
                      格式化
                    </button>
                  )}
                {activeBuffer &&
                  isIdeMarkdownFile(
                    activeBuffer.language,
                    activeBuffer.relativePath,
                  ) &&
                  (() => {
                    const activeMdMode =
                      mdViewModes[activeBuffer.relativePath] ?? 'source';
                    return (
                      <div
                        className="ide-md-mode-seg"
                        role="group"
                        aria-label="Markdown 视图切换"
                      >
                        <button
                          type="button"
                          className={`ide-md-mode-btn${activeMdMode === 'source' ? ' is-active' : ''}`}
                          title="Markdown 源码编辑视图"
                          onClick={() =>
                            setMarkdownModeForPath(
                              activeBuffer.relativePath,
                              'source',
                            )
                          }
                        >
                          源码
                        </button>
                        <button
                          type="button"
                          className={`ide-md-mode-btn${activeMdMode === 'split' ? ' is-active' : ''}`}
                          title="源码与渲染分屏实时预览"
                          onClick={() =>
                            setMarkdownModeForPath(
                              activeBuffer.relativePath,
                              'split',
                            )
                          }
                        >
                          分屏
                        </button>
                        <button
                          type="button"
                          className={`ide-md-mode-btn${activeMdMode === 'preview' ? ' is-active' : ''}`}
                          title="Markdown 渲染预览视图 (Alt+D)"
                          onClick={() =>
                            setMarkdownModeForPath(
                              activeBuffer.relativePath,
                              'preview',
                            )
                          }
                        >
                          渲染
                        </button>
                      </div>
                    );
                  })()}
                <button
                  type="button"
                  className={`ide-tab-action${ideLogicDockActive ? ' is-active' : ''}`}
                  title="打开代码逻辑图与分步执行（亚 2ms 静态控制流 · 双向代码点亮）"
                  onClick={toggleIdeLogicGraph}
                >
                  逻辑图
                </button>
                <IdeKnowledgeSplitPicker
                  snapshot={effectiveLibrarySnapshot}
                  activeRelativePath={
                    activeKnowledgeSplitDoc?.relativePath ?? null
                  }
                  activeViewMode={
                    activeKnowledgeSplitDoc ? knowledgeSplitViewMode : null
                  }
                  loadingLibrary={loadingLibrarySnapshot}
                  onSelectDocument={handleSelectKnowledgeSplitDoc}
                  onCloseSplit={handleCloseKnowledgeSplit}
                  onRequestRefreshLibrary={requestRefreshLibrarySnapshot}
                />
                {!(
                  activeBuffer &&
                  isIdeMarkdownFile(
                    activeBuffer.language,
                    activeBuffer.relativePath,
                  ) &&
                  (mdViewModes[activeBuffer.relativePath] ?? 'source') ===
                    'preview'
                ) && (
                  <button
                    type="button"
                    className={`ide-tab-action${showMinimap ? ' is-active' : ''}`}
                    title="显示或隐藏右侧代码缩略图 Minimap"
                    onClick={() => setShowMinimap((v) => !v)}
                  >
                    缩略图
                  </button>
                )}
              </div>
            </div>
          )}

          {/* VS Code Breadcrumbs Bar (hidden while full-stage Git Graph/Diff/Conflict is focused) */}
          {centerMode === 'editor' &&
            !dataActive &&
            !canvasOnly &&
            activeBuffer && (
              <div
                className="ide-breadcrumbs"
                aria-label="文件路径与符号面包屑"
              >
                <div className="ide-breadcrumbs-trail">
                  {activeBuffer.relativePath.split('/').map((seg, idx, arr) => (
                    <span key={`${seg}-${idx}`} className="ide-crumb-seg">
                      {idx > 0 && <i className="ide-crumb-sep">&rsaquo;</i>}
                      <span
                        className={
                          idx === arr.length - 1 ? 'is-file' : undefined
                        }
                      >
                        {seg}
                      </span>
                    </span>
                  ))}
                  {activeSymbolChain.map((sym) => (
                    <button
                      key={`${sym.kind}-${sym.name}-${sym.line}`}
                      type="button"
                      className="ide-crumb-symbol"
                      title={`${sym.kind} · 第 ${sym.line} 行`}
                      onClick={() => {
                        setPaletteMode('symbols');
                        setPaletteQuery('');
                        setPaletteIdx(0);
                      }}
                    >
                      <i className="ide-crumb-sep">&rsaquo;</i>
                      <em className="ide-sym-kind">{sym.kind}</em>
                      <span>{sym.name}</span>
                    </button>
                  ))}
                </div>
                {activeBuffer.symbols.length > 0 && (
                  <button
                    type="button"
                    className="ide-crumb-outline-btn"
                    title="当前文件符号大纲 (Ctrl+Shift+O)"
                    onClick={() => {
                      setPaletteMode('symbols');
                      setPaletteQuery('');
                      setPaletteIdx(0);
                    }}
                  >
                    符号 ({activeBuffer.symbols.length})
                  </button>
                )}
              </div>
            )}

          {dataTab && (
            <div
              className="ide-editor-stage"
              style={dataActive ? undefined : { display: 'none' }}
            >
              <DataPanel
                key={selectedPythonPath}
                visible={active && dataActive}
                afterInsert={() => setDataTab('background')}
                close={() => setDataTab(null)}
                origin={activeBuffer?.relativePath}
                provider={provider}
                saveNote={saveNote}
                kernelId={kernelIdRef.current}
                ensureKernel={ensurePythonKernel}
                insertPython={
                  activeBuffer?.language === 'python' && !activeBuffer.isBinary
                    ? (code) => {
                        const path = activeBuffer.relativePath;
                        setBuffers((prev) => {
                          const file = prev[path];
                          if (!file) return prev;
                          return {
                            ...prev,
                            [path]: {
                              ...file,
                              content:
                                file.content +
                                '\n\n# %% 数据分析\n' +
                                code +
                                '\n',
                            },
                          };
                        });
                        setCenterMode('editor');
                      }
                    : undefined
                }
              />
            </div>
          )}
          {/* Center Stage: Gitilla Commit Graph / Interactive Diff / Conflict Resolver / Code Editor */}
          <div
            style={dataActive ? { display: 'none' } : undefined}
            className={`ide-editor-stage${centerMode === 'editor' && splitEditorOpen ? ' is-split' : ''}${canvasOnly ? ' es-exclusive' : ''}`}
          >
            {centerMode === 'github' ? (
              <IdeGitHubView
                projectRoot={projectRoot}
                gitStatus={gitStatus}
                onOpenProjectRoot={(path) => openProjectRoot(path)}
                onSyncLocalGit={async (action) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    action,
                    () => ideApi.gitSync(projectRoot, action),
                    { reloadFiles: action === 'pull' },
                  );
                }}
                onFlashNotice={flashNotice}
                onClose={() => setCenterMode('editor')}
              />
            ) : centerMode === 'publish' ? (
              <Suspense
                fallback={
                  <div className="ide-empty-stage">
                    <p>正在载入知识发布工作台…</p>
                  </div>
                }
              >
                <PublishWorkspace
                  active={active && centerMode === 'publish'}
                  librarySnapshot={librarySnapshot ?? null}
                  activeProjectRoot={projectRoot || undefined}
                  renderDocumentPreview={
                    renderDocumentPreview ?? defaultPublishPreviewRenderer
                  }
                  onClose={() => setCenterMode('editor')}
                  onFlashNotice={flashNotice}
                />
              </Suspense>
            ) : centerMode === 'testing' ? (
              <Suspense
                fallback={
                  <div className="ide-empty-stage">
                    <p>正在载入测试与运行分析工作台…</p>
                  </div>
                }
              >
                <IdeTestingWorkspace
                  active={active && centerMode === 'testing'}
                  projectRoot={projectRoot}
                  activeFilePath={activeBuffer?.relativePath ?? null}
                  activeFileLanguage={activeBuffer?.language ?? null}
                  onSaveActiveFile={async () => {
                    if (
                      activeBuffer &&
                      activeBuffer.content !== activeBuffer.savedContent
                    ) {
                      await handleSaveFile(activeBuffer.relativePath);
                    }
                  }}
                  onOpenFileAtLine={(rel, line, column) => {
                    setCenterMode('editor');
                    void openFile(rel, { line, column });
                  }}
                  onFlashNotice={flashNotice}
                  onClose={() => setCenterMode('editor')}
                />
              </Suspense>
            ) : centerMode === 'architecture' ? (
              <Suspense
                fallback={
                  <div className="ide-empty-stage">
                    <p>正在载入 Rust 代码架构星系…</p>
                  </div>
                }
              >
                <IdeArchitectureWorkspace
                  active={active && centerMode === 'architecture'}
                  projectRoot={projectRoot}
                  activeFilePath={activeBuffer?.relativePath ?? null}
                  onOpenFileAtLine={(rel, line) => {
                    setCenterMode('editor');
                    void openFile(rel, line ? { line, column: 1 } : undefined);
                  }}
                  onFlashNotice={flashNotice}
                  onClose={() => setCenterMode('editor')}
                />
              </Suspense>
            ) : centerMode === 'cs408' ? (
              <Suspense
                fallback={
                  <div className="ide-empty-stage">
                    <p>正在载入 408 动手实验室…</p>
                  </div>
                }
              >
                <Cs408LabWorkspace
                  active={active && centerMode === 'cs408'}
                  initialLabId={cs408Target.labId}
                  initialSubject={cs408Target.subject}
                  onOpenStudio={() => {
                    setCenterMode('editor');
                    showStudio('full');
                  }}
                  onClose={() => setCenterMode('editor')}
                />
              </Suspense>
            ) : centerMode === 'gpu' ? (
              <IdeGpuSidebar
                active={active && centerMode === 'gpu'}
                projectRoot={projectRoot}
                snapshot={gpuSnapshot}
                historyByGpu={gpuHistoryByIdx}
                hostHistory={hostHistory}
                refreshMs={gpuRefreshMs}
                paused={gpuPaused}
                loading={gpuLoading}
                error={gpuError}
                cudaSelection={cudaSelection}
                onChangeRefreshMs={setGpuRefreshMs}
                onTogglePaused={() => setGpuPaused((v) => !v)}
                onRefresh={() => void fetchGpuTelemetry(true)}
                onSelectCuda={handleSelectCuda}
                onInjectTerminalCuda={handleInjectTerminalCuda}
                onApplyKernelCuda={(sel) => void handleApplyKernelCuda(sel)}
                onKillProcess={handleKillGpuProcess}
                onTraceRemoteHost={(host) => {
                  useWorkspaceStore
                    .getState()
                    .setActiveWorkspace('development');
                  window.setTimeout(() => {
                    window.dispatchEvent(
                      new CustomEvent(SEAMIND_OPEN_NETTRACE_HOST_EVENT, {
                        detail: { host },
                      }),
                    );
                  }, 80);
                }}
                onClose={() => setCenterMode('editor')}
              />
            ) : centerMode === 'git-graph' ? (
              <IdeGitGraphView
                gitStatus={gitStatus}
                commits={gitGraphCommits}
                hasMore={gitGraphHasMore}
                loading={gitGraphLoading}
                branches={gitBranches}
                branchFilter={gitBranchFilter}
                searchQuery={gitGraphSearch}
                selectedHash={gitSelectedHash}
                commitDetail={gitCommitDetail}
                detailLoading={gitDetailLoading}
                busyAction={gitBusyAction}
                onBranchFilterChange={(next) => {
                  setGitBranchFilter(next);
                  if (projectRoot) {
                    void loadGitGraph(projectRoot, {
                      skip: 0,
                      append: false,
                      branchFilter: next,
                    });
                  }
                }}
                onSearchQueryChange={setGitGraphSearch}
                onRunSearch={() => {
                  if (projectRoot) {
                    void loadGitGraph(projectRoot, { skip: 0, append: false });
                  }
                }}
                onRefresh={() => {
                  if (projectRoot) {
                    void refreshGitStatus(projectRoot);
                    void loadGitGraph(projectRoot, { skip: 0, append: false });
                  }
                }}
                onLoadMore={() => {
                  if (projectRoot) {
                    void loadGitGraph(projectRoot, {
                      skip: gitGraphCommits.length,
                      append: true,
                    });
                  }
                }}
                onSelectCommit={(hash) => void handleSelectCommit(hash)}
                onOpenWorkingDiff={(rel, staged) =>
                  void openWorkingDiff(rel, staged)
                }
                onOpenConflict={(rel) => void openConflictResolver(rel)}
                onOpenCommitFileDiff={(hash, rel, subj) =>
                  void openCommitFileDiff(hash, rel, subj)
                }
                onCheckout={async (target) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    'checkout',
                    () => ideApi.gitCheckout(projectRoot, target),
                    {
                      reloadFiles: true,
                      successMsg: `已检出 ${target.slice(0, 12)}`,
                    },
                  );
                }}
                onCreateBranchFromCommit={async (name, fromRef) => {
                  if (!projectRoot) return false;
                  return runGitOp(
                    'create-branch',
                    () => ideApi.gitCreateBranch(projectRoot, name, fromRef),
                    {
                      reloadFiles: true,
                      successMsg: `已基于提交创建分支 ${name}`,
                    },
                  );
                }}
                onCherryPick={async (hash) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    'cherry-pick',
                    () => ideApi.gitCherryPick(projectRoot, hash),
                    {
                      reloadFiles: true,
                      successMsg: `已 Cherry-Pick ${hash.slice(0, 7)}`,
                    },
                  );
                }}
                onRevert={async (hash) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    'revert',
                    () => ideApi.gitRevert(projectRoot, hash),
                    {
                      reloadFiles: true,
                      successMsg: `已 Revert ${hash.slice(0, 7)}`,
                    },
                  );
                }}
                onReset={async (hash, mode) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    'reset',
                    () => ideApi.gitReset(projectRoot, hash, mode),
                    {
                      reloadFiles: mode !== 'soft',
                      successMsg: `已执行 git reset --${mode} ${hash.slice(0, 7)}`,
                    },
                  );
                }}
                onClose={() => setCenterMode('editor')}
              />
            ) : centerMode === 'git-diff' ? (
              <IdeGitDiffViewer
                diff={gitParsedDiff}
                loading={gitDiffLoading}
                commitHash={gitDiffTarget?.commitHash}
                commitSubject={gitDiffTarget?.commitSubject}
                busy={gitBusyAction !== null}
                onToggleStaged={(staged) => {
                  if (gitDiffTarget) {
                    void openWorkingDiff(gitDiffTarget.relativePath, staged);
                  }
                }}
                onStageFile={async (rel) => {
                  if (!projectRoot) return;
                  await runGitOp('stage', () =>
                    ideApi.gitStagePaths(projectRoot, [rel]),
                  );
                }}
                onUnstageFile={async (rel) => {
                  if (!projectRoot) return;
                  await runGitOp('unstage', () =>
                    ideApi.gitUnstagePaths(projectRoot, [rel]),
                  );
                }}
                onDiscardFile={async (rel, untracked) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    'discard',
                    () => ideApi.gitDiscardPaths(projectRoot, [rel], untracked),
                    { reloadFiles: true, successMsg: `已丢弃 ${rel} 的改动` },
                  );
                }}
                onApplyPatch={async ({ patch, cached, reverse }) => {
                  if (!projectRoot) return;
                  await runGitOp(
                    'patch',
                    () =>
                      ideApi.gitApplyPatch({
                        root: projectRoot,
                        patch,
                        cached,
                        reverse,
                      }),
                    { reloadFiles: !cached },
                  );
                }}
                onOpenFile={(rel) => void openFile(rel)}
                onBackToGraph={
                  gitDiffTarget?.commitHash
                    ? () => setCenterMode('git-graph')
                    : undefined
                }
                onClose={() => setCenterMode('editor')}
              />
            ) : centerMode === 'git-conflict' && gitConflictTarget ? (
              <IdeGitConflictResolver
                relativePath={gitConflictTarget.relativePath}
                rawContent={gitConflictTarget.rawContent}
                loading={gitConflictTarget.loading}
                busy={gitBusyAction !== null}
                onResolveSave={async (resolvedContent, stageAfter) => {
                  if (!projectRoot) return;
                  const ok = await runGitOp(
                    'resolve-conflict',
                    () =>
                      ideApi.gitResolveConflict({
                        root: projectRoot,
                        relativePath: gitConflictTarget.relativePath,
                        resolvedContent,
                        stageAfter,
                      }),
                    {
                      reloadFiles: true,
                      successMsg: `已解决并暂存 ${gitConflictTarget.relativePath}`,
                    },
                  );
                  if (ok) {
                    setGitConflictTarget(null);
                    setCenterMode('editor');
                  }
                }}
                onOpenFile={(rel) => void openFile(rel)}
                onClose={() => setCenterMode('editor')}
              />
            ) : (
              <>
                {renderEditorPane('primary', primaryPath)}
                {splitEditorOpen && (
                  <div className="ide-split-divider" aria-hidden="true" />
                )}
                {splitEditorOpen &&
                  renderEditorPane('secondary', secondaryPath)}
                {canvasVisible && (
                  <div className="es-canvas-host" ref={setCanvasHost} />
                )}
              </>
            )}
          </div>

          {/* Collapsible Bottom Panel: VS Code-aligned Problems / Output / Terminal (stays mounted after first boot) */}
          {(terminalOpen || terminalSessions.length > 0) && (
            <div
              ref={terminalDrawerRef}
              className={`ide-terminal-drawer${terminalOpen ? '' : ' is-hidden'}`}
              aria-hidden={!terminalOpen}
              style={{
                height: terminalMaximized ? '58%' : terminalHeight,
              }}
            >
              <div
                className="ide-terminal-resizer"
                onPointerDown={startTerminalResize}
                onPointerMove={moveTerminalResize}
                onPointerUp={endTerminalResize}
              />
              <div className="ide-terminal-head">
                <div className="ide-bottom-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bottomTab === 'problems'}
                    className={`ide-bottom-tab${bottomTab === 'problems' ? ' is-active' : ''}`}
                    onClick={() => setBottomTab('problems')}
                  >
                    <span>问题</span>
                    {activeDiagnostics.length > 0 && (
                      <span className="ide-bottom-tab-count">
                        {activeDiagnostics.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bottomTab === 'output'}
                    className={`ide-bottom-tab${bottomTab === 'output' ? ' is-active' : ''}`}
                    onClick={() => setBottomTab('output')}
                  >
                    <span>输出</span>
                    {outputLogs.length > 0 && (
                      <span className="ide-bottom-tab-count">
                        {outputLogs.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bottomTab === 'terminal'}
                    className={`ide-bottom-tab${bottomTab === 'terminal' ? ' is-active' : ''}`}
                    onClick={() => setBottomTab('terminal')}
                  >
                    <span>终端</span>
                  </button>
                </div>
                <div className="ide-panel-actions">
                  {bottomTab === 'terminal' && (
                    <>
                      <span
                        className="ide-bottom-shell-chip"
                        title={
                          projectRoot
                            ? `工作目录：${projectRoot}`
                            : '本地 PowerShell 会话'
                        }
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M2.5 3.5h11v9h-11v-9Z"
                            stroke="currentColor"
                            strokeWidth="1.2"
                          />
                          <path
                            d="m5 6.5 2 1.5-2 1.5M8.2 9.5h2.6"
                            stroke="currentColor"
                            strokeWidth="1.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                        <span
                          className={`ide-bottom-shell-dot${activeTerminalStatus === 'exited' ? ' is-exited' : activeTerminalStatus === 'error' ? ' is-error' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {activeTerminalSession?.tab.shell ?? 'powershell'}
                          {activeTerminalStatus === 'exited' ? ' · 已退出' : ''}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="ide-bottom-icon-btn"
                        title="新建 / 重启终端会话"
                        aria-label="新建终端会话"
                        onClick={() => {
                          terminalNonceRef.current += 1;
                          const nextNonce = terminalNonceRef.current;
                          setTerminalSessions((prev) =>
                            restartIdeTerminalSession(
                              prev,
                              projectRoot,
                              nextNonce,
                            ),
                          );
                          setBottomTab('terminal');
                        }}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M8 3.2v9.6M3.2 8h9.6"
                            stroke="currentColor"
                            strokeWidth="1.35"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    </>
                  )}
                  {(bottomTab === 'terminal' || bottomTab === 'output') && (
                    <button
                      type="button"
                      className="ide-bottom-icon-btn"
                      title={
                        bottomTab === 'terminal' ? '清屏' : '清空运行输出日志'
                      }
                      aria-label={
                        bottomTab === 'terminal' ? '清屏' : '清空输出'
                      }
                      onClick={() => {
                        if (bottomTab === 'terminal') {
                          if (activeTerminalSession) {
                            terminalHandlesRef.current
                              .get(activeTerminalSession.tab.id)
                              ?.clear();
                          }
                        } else {
                          setOutputLogs([]);
                        }
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.8 4.5l.6 8.2h5.2l.6-8.2"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ide-bottom-icon-btn"
                    title={terminalMaximized ? '还原面板高度' : '最大化面板'}
                    aria-label={
                      terminalMaximized ? '还原面板高度' : '最大化面板'
                    }
                    onClick={() => setTerminalMaximized((v) => !v)}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d={
                          terminalMaximized
                            ? 'm4.2 6.5 3.8 3.8 3.8-3.8'
                            : 'm4.2 9.5 3.8-3.8 3.8 3.8'
                        }
                        stroke="currentColor"
                        strokeWidth="1.35"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="ide-bottom-icon-btn"
                    title="隐藏面板（终端后台保持运行 · Ctrl+`）"
                    aria-label="隐藏面板"
                    onClick={() => setTerminalOpen(false)}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="m4.2 4.2 7.6 7.6m0-7.6-7.6 7.6"
                        stroke="currentColor"
                        strokeWidth="1.35"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="ide-terminal-body">
                {bottomTab === 'problems' && (
                  <div className="ide-problems-list">
                    {activeDiagnostics.length === 0 ? (
                      <div className="ide-panel-empty">
                        <p>当前文件没有检测到诊断问题</p>
                      </div>
                    ) : (
                      activeDiagnostics.map((d, idx) => (
                        <button
                          key={`${d.line}-${d.column}-${idx}`}
                          type="button"
                          className={`ide-problem-row is-${d.severity}`}
                          onClick={() => {
                            if (!activeBuffer) return;
                            setJumpRequest({
                              path: activeBuffer.relativePath,
                              req: {
                                line: d.line,
                                column: d.column,
                                nonce: Date.now(),
                              },
                            });
                          }}
                        >
                          <span className="ide-problem-sev">
                            {d.severity === 'error' ? '✕' : '⚠'}
                          </span>
                          <span className="ide-problem-msg">{d.message}</span>
                          <span className="ide-problem-meta">
                            {d.source}
                            {d.code ? ` ${d.code}` : ''} · L{d.line}:{d.column}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
                {bottomTab === 'output' && (
                  <div className="ide-output-log">
                    {outputLogs.length === 0 ? (
                      <div className="ide-panel-empty">
                        <p>
                          暂无运行计时输出。点击「运行计时」可查看完整日志。
                        </p>
                      </div>
                    ) : (
                      outputLogs.map((log) => (
                        <div
                          key={log.id}
                          className={`ide-output-entry is-${log.status}`}
                        >
                          <div className="ide-output-head">
                            <span className="ide-output-status">
                              {log.status === 'passed' ? '✓' : '✕'}
                            </span>
                            <span className="ide-output-title">
                              {log.title}
                            </span>
                            <span className="ide-output-meta">
                              {log.durationText} ·{' '}
                              {new Date(log.timestamp).toLocaleTimeString()}
                            </span>
                          </div>
                          {log.command && (
                            <div className="ide-output-cmd">
                              $ {log.command}
                            </div>
                          )}
                          {log.stdout && (
                            <pre className="ide-output-stream">
                              {log.stdout}
                            </pre>
                          )}
                          {log.stderr && (
                            <pre className="ide-output-stream is-err">
                              {log.stderr}
                            </pre>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
                <div
                  className="ide-terminal-pane"
                  style={{
                    display: bottomTab === 'terminal' ? 'flex' : 'none',
                  }}
                >
                  {terminalSessions.map((entry) => {
                    const isCurrentSession =
                      entry.projectKey === currentTerminalProjectKey;
                    const sessionVisible =
                      active &&
                      terminalOpen &&
                      bottomTab === 'terminal' &&
                      isCurrentSession;
                    return (
                      <TerminalSessionView
                        key={entry.tab.id}
                        ref={(instance) => {
                          if (instance) {
                            terminalHandlesRef.current.set(
                              entry.tab.id,
                              instance,
                            );
                          } else {
                            terminalHandlesRef.current.delete(entry.tab.id);
                          }
                        }}
                        tab={entry.tab}
                        theme={theme}
                        active={sessionVisible}
                        isFocused={isCurrentSession}
                        compact
                        onStatusChange={(status) => {
                          setTerminalStatusById((prev) =>
                            prev[entry.tab.id] === status
                              ? prev
                              : { ...prev, [entry.tab.id]: status },
                          );
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {studioUsed && (
          <Suspense fallback={null}>
            <EngineeringStudio
              key={projectRoot}
              visible={studioVisible}
              canvas={canvasMode}
              show={setCanvasMode}
              target={canvasHost}
              onClose={() => setStudioOpen(false)}
              host={{
                root: projectRoot,
                activePath,
                files: buffers,
                provider,
                views: studioViews,
                current: () => ({
                  root: rootRef.current,
                  files: buffersRef.current,
                }),
                open: (path, line) => void openFile(path, { line }),
                created: (path) => {
                  if (rootRef.current !== projectRoot) return;
                  void refreshDirectory(projectRoot, '');
                  const dir = path.split('/').slice(0, -1).join('/');
                  if (dir) void refreshDirectory(projectRoot, dir);
                  setIndexedFiles((prev) =>
                    prev.includes(path) ? prev : [...prev, path],
                  );
                  void openFile(path);
                },
                update: (path, original, content) => {
                  setBuffers((prev) =>
                    prev[path]?.content === original
                      ? { ...prev, [path]: { ...prev[path], content } }
                      : prev,
                  );
                  scheduleSymbolRefresh(path, content);
                  scheduleLspSyncAndLint(
                    path,
                    detectIdeLanguage(path),
                    content,
                  );
                },
              }}
            />
          </Suspense>
        )}
        {/* Right Companion Interactive Execution & Tensor Microscope */}
        {interactiveOpen && centerMode === 'editor' && (
          <IdeInteractivePanel
            pythonEnvs={pythonEnvs}
            selectedPythonPath={selectedPythonPath}
            kernelState={kernelState}
            runs={interactiveRuns}
            inspectedVars={inspectedVars}
            onSelectPythonPath={handleSelectInteractivePython}
            onResetKernel={() => void handleResetInteractiveKernel()}
            onClearRuns={() => setInteractiveRuns([])}
            onRefreshVars={() => {
              if (kernelIdRef.current) {
                void probeKernelTensors(kernelIdRef.current);
              }
            }}
            onClose={() => setInteractiveOpen(false)}
          />
        )}

        {/* Right IDE Fast Static Logic Flow & Step-Through Panel (isolated from Jupyter) */}
        {ideLogicDockActive && activeBuffer && !activeIsBinary && (
          <>
            <div
              className="ide-logic-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整逻辑图面板宽度"
              onPointerDown={handleLogicResizerDown}
              onPointerMove={handleLogicResizerMove}
              onPointerUp={handleLogicResizerUp}
              onPointerCancel={handleLogicResizerUp}
            />
            <div
              ref={logicHostRef}
              className="ide-logic-dock-host"
              style={{ width: `${logicGraphWidth}px` }}
            >
              <IdeLogicFlowDock
                theme={theme}
                provider={provider}
                fileKey={`${projectRoot}::${activeBuffer.relativePath}`}
                fileName={activeBuffer.name}
                language={activeBuffer.language}
                source={activeBuffer.content}
                cursorLine={activeCursor.line}
                panelMode={logicDock.panelMode}
                onPanelModeChange={setLogicGraphDockPanelMode}
                onHighlightCode={handleIdeLogicHighlight}
                onClose={handleCloseIdeLogicDock}
                stepThrough={ideStepThroughProps}
              />
            </div>
          </>
        )}

        {/* Right Institutional Knowledge Base Document / Mindmap Split Dock */}
        {activeKnowledgeSplitDoc && centerMode === 'editor' && (
          <>
            <div
              className="ide-logic-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整知识分屏面板宽度"
              onPointerDown={handleKnowledgeSplitResizerDown}
              onPointerMove={handleKnowledgeSplitResizerMove}
              onPointerUp={handleKnowledgeSplitResizerUp}
              onPointerCancel={handleKnowledgeSplitResizerUp}
            />
            <div
              ref={knowledgeSplitHostRef}
              className="ide-knowledge-split-host"
              style={{ width: `${knowledgeSplitWidth}px` }}
            >
              <IdeKnowledgeSplitDock
                theme={theme}
                snapshot={effectiveLibrarySnapshot}
                document={activeKnowledgeSplitDoc}
                viewMode={knowledgeSplitViewMode}
                loadingLibrary={loadingLibrarySnapshot}
                renderDocumentPreview={
                  renderDocumentPreview ?? defaultPublishPreviewRenderer
                }
                onChangeViewMode={setKnowledgeSplitViewMode}
                onSelectDocument={handleSelectKnowledgeSplitDoc}
                onRequestRefreshLibrary={requestRefreshLibrarySnapshot}
                onClose={handleCloseKnowledgeSplit}
              />
            </div>
          </>
        )}
      </div>

      {/* Bottom Compact Status Bar */}
      <footer className="ide-statusbar">
        <div className="ide-status-left">
          {gitStatus?.isRepo && (
            <button
              type="button"
              className="ide-status-item"
              title="打开源代码管理与 Git 提交历史图"
              onClick={() => {
                setSidebarOpen(true);
                setActivityPanel('git');
                openGitGraph();
              }}
            >
              ⎇ {gitStatus.branch}
              {gitStatus.behind > 0 ? ` ↓${gitStatus.behind}` : ''}
              {gitStatus.ahead > 0 ? ` ↑${gitStatus.ahead}` : ''}
              {gitStatus.changes.length > 0
                ? ` (${gitStatus.changes.length})`
                : ''}
            </button>
          )}
          <button
            type="button"
            className="ide-status-item"
            title="打开当前文件诊断问题列表"
            onClick={() => {
              setBottomTab('problems');
              setTerminalOpen(true);
            }}
          >
            ✕ {activeErrorCount} · ⚠ {activeWarnCount}
          </button>
          <button
            type="button"
            className="ide-status-item is-accent"
            title="点击查看多语言自动补全与外部 LSP 语言服务状态"
            onClick={() => setLspPopoverOpen((v) => !v)}
          >
            {(() => {
              const lang = activeBuffer?.language;
              const matchedSrv = lang
                ? lspDetection?.servers.find(
                    (s) =>
                      s.available &&
                      (s.language === lang ||
                        (s.language === 'cpp' &&
                          (lang === 'c' || lang === 'cuda')) ||
                        (s.language === 'typescript' && lang === 'javascript')),
                  )
                : undefined;
              const lspLabel =
                matchedSrv?.serverName ?? (lang ? null : activeLspName);
              const showRuff =
                Boolean(lspDetection?.ruffPath) && (!lang || lang === 'python');
              if (lspLabel) {
                return `LSP: ${[lspLabel, showRuff ? 'ruff' : null].filter(Boolean).join(' + ')}`;
              }
              if (showRuff) {
                return '智能补全 + ruff';
              }
              return `智能补全 · ${workspaceSymbols.length > 0 ? `${workspaceSymbols.length} 符号` : '内置'}`;
            })()}
          </button>
          <span className="ide-status-item">
            {indexedFiles.length > 0 ? `${indexedFiles.length} 文件` : '未索引'}
          </span>
          {interactiveCellCount > 0 && (
            <span className="ide-status-item is-accent">
              # %% {interactiveCellCount} 个交互区块
            </span>
          )}
          {latestTestRecord && (
            <button
              type="button"
              className="ide-status-item"
              title="点击打开测试、静态检查与运行记录工作台"
              onClick={() =>
                setCenterMode((m) => (m === 'testing' ? 'editor' : 'testing'))
              }
            >
              {latestTestRecord.kind === 'code-run'
                ? `${latestTestRecord.result.status === 'passed' ? '✓' : '✕'} ${formatTestDuration(latestTestRecord.result.totalMs)} · ${latestTestRecord.result.title}`
                : `${latestTestRecord.result.passed ? '✓ 静态通过' : `✕ 静态 ${latestTestRecord.result.errorCount}错`} · ${formatTestDuration(latestTestRecord.result.durationMs)}`}
            </button>
          )}
          {gpuSnapshot && (
            <button
              type="button"
              className={`ide-status-item igpu-status-pill${
                gpuSnapshot.devices[0] &&
                classifyGpuLoadTier(
                  gpuSnapshot.devices[0].memoryPercent,
                  'vram',
                ) === 'heavy'
                  ? ' is-heavy'
                  : ''
              }`}
              title={
                gpuSnapshot.devices[0]
                  ? `${gpuSnapshot.devices[0].name} · 点击全屏打开 GPU 监测台`
                  : '主机 CPU / 内存实时状态 · 点击全屏打开硬件监测台'
              }
              onClick={() => {
                if (centerMode === 'gpu') {
                  setCenterMode('editor');
                } else {
                  setCenterMode('gpu');
                  void fetchGpuTelemetry(false);
                }
              }}
            >
              {gpuSnapshot.devices[0]
                ? `GPU ${gpuSnapshot.devices[0].gpuUtilPercent ?? 0}% · ${formatGpuBytes(gpuSnapshot.devices[0].memoryUsedBytes)}/${formatGpuBytes(gpuSnapshot.devices[0].memoryTotalBytes)}${gpuSnapshot.devices[0].temperatureC !== null ? ` · ${gpuSnapshot.devices[0].temperatureC}°C` : ''}`
                : `CPU ${gpuSnapshot.host.cpuPercent.toFixed(0)}% · RAM ${gpuSnapshot.host.memoryPercent.toFixed(0)}%`}
            </button>
          )}
        </div>
        <div className="ide-status-right">
          {activeBlameLine && (
            <button
              type="button"
              className="ide-status-item igit-blame-status"
              title={`Git Blame · ${activeBlameLine.shortHash} ${activeBlameLine.author} (${activeBlameLine.date}) — 点击在提交图中查看`}
              onClick={() => {
                if (
                  activeBlameLine.shortHash &&
                  !/^0+$/.test(activeBlameLine.shortHash)
                ) {
                  openGitGraph(activeBlameLine.shortHash);
                } else {
                  setBlameEnabled((v) => !v);
                }
              }}
            >
              {activeBlameLine.author}, {activeBlameLine.date} ·{' '}
              {activeBlameLine.summary}
            </button>
          )}
          {activeBuffer && (
            <>
              <span
                className={`ide-status-item${activeCursor.selected ? ' is-accent' : ''}`}
              >
                Ln {activeCursor.line}, Col {activeCursor.col}
                {activeCursor.selected
                  ? ` (已选 ${activeCursor.selected})`
                  : ''}
              </span>
              <button
                type="button"
                className="ide-status-item"
                title={`切换 Tab 缩进（当前 ${editorAppearance.tabSize} 空格）`}
                onClick={() => {
                  const next = editorAppearance.tabSize === 4 ? 2 : 4;
                  patchCodeLabAppearance({ tabSize: next });
                  flashNotice(`Tab 缩进已切换为 ${next} 空格`);
                }}
              >
                Spaces: {editorAppearance.tabSize}
              </button>
              <span className="ide-status-item">UTF-8</span>
              <span className="ide-status-item">
                {isIpynbPath(activeBuffer.relativePath)
                  ? 'Jupyter Notebook'
                  : ideLanguageLabel(activeBuffer.language)}
              </span>
            </>
          )}
        </div>
      </footer>

      {/* Quick Open (Ctrl+P) & Symbol Jump (Ctrl+Shift+O) Modal */}
      {paletteMode && (
        <div
          className="ide-palette-backdrop"
          onMouseDown={() => setPaletteMode(null)}
        >
          <div
            className="ide-palette-modal"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              className="ide-palette-input"
              autoFocus
              placeholder={
                effectivePaletteMode === 'symbols'
                  ? '输入函数 / 类 / 结构体名跳转…'
                  : effectivePaletteMode === 'branches'
                    ? '输入分支名快速切换 (git checkout)…'
                    : effectivePaletteMode === 'commits'
                      ? '输入提交说明 / 作者 / Hash 在提交图中定位…'
                      : '输入文件名搜索（@ 符号 · b: 切换分支 · # 搜索提交）…'
              }
              value={paletteQuery}
              onChange={(e) => {
                setPaletteQuery(e.target.value);
                setPaletteIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setPaletteIdx((i) =>
                    paletteTotalCount > 0 ? (i + 1) % paletteTotalCount : 0,
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setPaletteIdx((i) =>
                    paletteTotalCount > 0
                      ? (i - 1 + paletteTotalCount) % paletteTotalCount
                      : 0,
                  );
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  handlePaletteConfirm(paletteIdx);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setPaletteMode(null);
                }
              }}
            />
            <div className="ide-palette-list">
              {effectivePaletteMode === 'files' ? (
                paletteFileItems.length === 0 ? (
                  <div className="ide-palette-empty">无匹配文件</div>
                ) : (
                  paletteFileItems.map((item, idx) => (
                    <button
                      key={item.path}
                      type="button"
                      className={`ide-palette-row${idx === paletteIdx ? ' is-selected' : ''}`}
                      onMouseEnter={() => setPaletteIdx(idx)}
                      onClick={() => handlePaletteConfirm(idx)}
                    >
                      <IdeFileIcon path={item.path} />
                      <strong>{item.fileName}</strong>
                      <span className="ide-palette-dir">{item.dirName}</span>
                    </button>
                  ))
                )
              ) : effectivePaletteMode === 'branches' ? (
                paletteBranchItems.length === 0 ? (
                  <div className="ide-palette-empty">无匹配分支</div>
                ) : (
                  paletteBranchItems.map((b, idx) => (
                    <button
                      key={`${b.isRemote ? 'r' : 'l'}:${b.name}`}
                      type="button"
                      className={`ide-palette-row${idx === paletteIdx ? ' is-selected' : ''}`}
                      onMouseEnter={() => setPaletteIdx(idx)}
                      onClick={() => handlePaletteConfirm(idx)}
                    >
                      <span className="igit-palette-badge">
                        {b.isCurrent ? '★ 当前' : b.isRemote ? '远程' : '分支'}
                      </span>
                      <strong>{b.name}</strong>
                      <span className="ide-palette-dir">{b.subject}</span>
                      <span className="ide-palette-ln">{b.shortHash}</span>
                    </button>
                  ))
                )
              ) : effectivePaletteMode === 'commits' ? (
                paletteCommitItems.length === 0 ? (
                  <div className="ide-palette-empty">
                    {gitGraphLoading ? '加载提交历史中…' : '无匹配提交'}
                  </div>
                ) : (
                  paletteCommitItems.map((c, idx) => (
                    <button
                      key={c.hash}
                      type="button"
                      className={`ide-palette-row${idx === paletteIdx ? ' is-selected' : ''}`}
                      onMouseEnter={() => setPaletteIdx(idx)}
                      onClick={() => handlePaletteConfirm(idx)}
                    >
                      <span className="igit-palette-badge">{c.shortHash}</span>
                      <strong>{c.subject}</strong>
                      <span className="ide-palette-dir">{c.author}</span>
                      <span className="ide-palette-ln">{c.relativeDate}</span>
                    </button>
                  ))
                )
              ) : paletteSymbolItems.length === 0 ? (
                <div className="ide-palette-empty">
                  {activeBuffer ? '当前文件无匹配符号' : '请先打开一个代码文件'}
                </div>
              ) : (
                paletteSymbolItems.map((sym, idx) => (
                  <button
                    key={`${sym.kind}-${sym.name}-${sym.line}`}
                    type="button"
                    className={`ide-palette-row${idx === paletteIdx ? ' is-selected' : ''}`}
                    onMouseEnter={() => setPaletteIdx(idx)}
                    onClick={() => handlePaletteConfirm(idx)}
                  >
                    <em className="ide-sym-kind">{sym.kind}</em>
                    <strong>{sym.name}</strong>
                    {sym.parent && (
                      <span className="ide-palette-dir">{sym.parent}</span>
                    )}
                    <span className="ide-palette-ln">:{sym.line}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {lspPopoverOpen && (
        <div
          className="ide-palette-backdrop"
          onMouseDown={() => setLspPopoverOpen(false)}
        >
          <div
            className="ide-lsp-modal"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="ide-lsp-modal-head">
              <div>
                <strong>智能代码补全与 LSP 语言服务</strong>
                <p>
                  内置零延迟补全（关键字 / 标准库 / Snippet / 当前文件与工程{' '}
                  {workspaceSymbols.length} 符号）已全语言默认就绪，装有外部 LSP
                  时自动融合增强。
                </p>
              </div>
              <button
                type="button"
                className="ide-obs-collapse-btn"
                onClick={() => setLspPopoverOpen(false)}
                aria-label="关闭语言服务状态面板"
              >
                <IdeCloseGlyph size={12} />
              </button>
            </div>
            <div className="ide-lsp-grid">
              {(
                [
                  [
                    'python',
                    'Python',
                    '内置 + NumPy/Pandas/PyTorch',
                    'pip install basedpyright',
                  ],
                  [
                    'cpp',
                    'C / C++',
                    '内置 + stdio/stdlib/STL',
                    'winget install LLVM.LLVM (clangd)',
                  ],
                  [
                    'java',
                    'Java',
                    '内置 + sout/psvm/JDK 集合',
                    'scoop install jdtls',
                  ],
                  [
                    'typescript',
                    'JS / TS / React',
                    '内置 + DOM/Hooks/Utility Types',
                    'npm i -g typescript-language-server typescript',
                  ],
                  [
                    'html',
                    'HTML / CSS',
                    '内置 + 标签/属性/CSS 属性值',
                    'npm i -g vscode-langservers-extracted',
                  ],
                  [
                    'r',
                    'R 语言',
                    '内置 + Base R / dplyr / ggplot2',
                    'Rscript -e "install.packages(\'languageserver\')"',
                  ],
                  [
                    'rust',
                    'Rust',
                    '内置 + 常用宏与标准库',
                    'rustup component add rust-analyzer',
                  ],
                ] as const
              ).map(([langKey, label, builtinDesc, installCmd]) => {
                const srv = lspDetection?.servers.find(
                  (s) => s.language === langKey,
                );
                return (
                  <div key={langKey} className="ide-lsp-row">
                    <div className="ide-lsp-row-main">
                      <strong>{label}</strong>
                      <span>{builtinDesc}</span>
                    </div>
                    <div className="ide-lsp-row-status">
                      <span className="ide-lsp-pill is-ready">内置就绪</span>
                      {srv?.available ? (
                        <span
                          className="ide-lsp-pill is-lsp"
                          title={srv.binaryPath ?? srv.serverName}
                        >
                          LSP: {srv.serverName}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="ide-lsp-install-btn"
                          title={`复制可选深度 LSP 安装命令：${installCmd}`}
                          onClick={() => {
                            void navigator.clipboard
                              ?.writeText(installCmd)
                              .then(() =>
                                flashNotice(`已复制安装命令：${installCmd}`),
                              );
                          }}
                        >
                          复制 LSP 安装命令
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="ide-toast" role="status" aria-live="polite">
          {notice}
        </div>
      )}
    </section>
  );
}
