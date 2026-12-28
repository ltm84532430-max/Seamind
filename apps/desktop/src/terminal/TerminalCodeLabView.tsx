import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Theme } from '../app/app-storage';
import {
  CodeLanguageIcon,
  DevelopmentFileIcon,
} from '../development/DevelopmentFileIcon';
import { systemApi } from '../system/system-api';
import { AnalysisChartGallery } from './AnalysisChartGallery';
import { EditorNoteLinks } from './EditorNoteLinks';
import { AnalysisFocusPanels } from './AnalysisFocusPanels';
import { clampFocusRatio, collectAnalysisCharts } from './analysis-focus-model';
import {
  CodeLogicDockPanel,
  cascadeDeleteLogicGraphForCell,
  cascadeDeleteLogicGraphForGroup,
  closeLogicGraphDock,
  getLogicGraphDockState,
  hasLogicGraphForFile,
  hasLogicGraphForScope,
  makeLogicGraphOwnerKey,
  openLogicGraphDock,
  promoteDraftLogicGraphToFile,
  reportCodeCursorPosition,
  resolveLogicGraphHostSlot,
  setLogicGraphRightWidthPct,
  setLogicGraphSplitBottomPct,
  subscribeLocateCodeAnchor,
  syncLogicGraphLiveCells,
  useLogicGraphDockState,
} from './logic-graph';
import type {
  PythonWorkerRequest,
  PythonWorkerResponse,
  PythonWorkerVarSummary,
} from '../workbench/python.worker';
import { CellOutputList, CodeLabCellRow } from './CodeLabCellRow';
import { CodeLabDataPanel } from './CodeLabDataPanel';
import { CodeLabKnowledgePanel } from './CodeLabKnowledgePanel';
import { DataPanel, DataTools } from './data-lab/DataTools';
import { CellDependencies } from './data-lab/CellDependencies';
import { CodeLabLearningPlayer } from './CodeLabLearningPlayer';
import { CodeLabDropdown, CodeLabMenuItem } from './codelab-ui/CodeLabDropdown';
import { OFFLINE_ER_CONNECTION_ID } from './db-er-model';
import { DbErStudioView } from './DbErStudioView';
import {
  LabCellsIcon,
  LabCheckIcon,
  LabChevronDownIcon,
  LabCloseIcon,
  LabCodeIcon,
  LabCopyIcon,
  LabDownloadIcon,
  LabExpandIcon,
  LabGraphIcon,
  LabMoreIcon,
  LabSettingsIcon,
  LabNoteIcon,
  LabPlayAllIcon,
  LabPlayIcon,
  LabPlusIcon,
  LabResetIcon,
  LabSaveIcon,
  LabStopIcon,
  LabTrashIcon,
  LabVarsIcon,
} from './CodeLabIcons';
import { BusDatasetInspectorModal } from './codelab-ui/BusDatasetInspectorModal';
import {
  terminalApi,
  type DataDbConnectionInput,
  type DataScalarValue,
  type PythonEnvInfo,
  type REnvInfo,
} from './terminal-api';
import {
  assembleCCellProgram,
  assembleCombinedCodeExport,
  assembleFullScriptSource,
  buildNotebookRenderItems,
  CODELAB_COLLECTION_EVENT,
  CODELAB_SYNC_VIEW_EVENT,
  createEmptyAnalysisBlockCells,
  createPolyglotAnalysisTemplateCells,
  createStarterCodeLabCells,
  DATALAB_STORAGE_EVENT,
  DEFAULT_C_PROLOGUE,
  DEFAULT_CODELAB_SNIPPETS,
  DEFAULT_CPP_PROLOGUE,
  duplicateCodeLabCell,
  exportCodeLabToMarkdown,
  formatCellStudyExportMarkdown,
  formatDurationCompact,
  getLastCodeLabSaveDiagnostic,
  getLastCodeLabSaveMode,
  loadCodeLabCollection,
  loadCodeLabFolders,
  loadCustomEnvPaths,
  loadDataLabBaseProfile,
  loadDataLabConnections,
  loadDataLabFiles,
  makeCodeLabCellId,
  moveCodeLabCell,
  parseIpynbJson,
  saveDataLabConnections,
  saveDataLabFiles,
  serializeIpynbJson,
  stripHeavyOutputsForIdb,
  stripHeavyOutputsForStorage,
  summarizeCellOutputsForAgent,
  upsertCodeLabFile,
  type CodeLabCell,
  type CodeLabOutputItem,
  type CodeLabSavedFile,
  type CodeLabSourceOrigin,
  type CodeLabSyncViewPayload,
  type DataLabDbConnection,
  type DataLabMountedFile,
} from './terminal-codelab-model';
import type {
  CodeLabCellExecutionRecord,
  CodeLabDeleteCellRequest,
  CodeLabLiveNotebookSnapshot,
  CodeLabSourceNotebook,
  CodeLabProfileRequest,
  CodeLabMutationResult,
  CodeLabPushCellRequest,
  CodeLabRunCellRequest,
  CodeLabUpdateCellRequest,
} from './codelab-live-bridge';
import {
  notebookError,
  type NotebookCellTiming,
  type NotebookExecutionContext,
  type NotebookPerformanceReport,
  type PythonCellProfile,
} from './codelab-performance';
import {
  buildCodeLabAppearanceCssVars,
  patchCodeLabAppearance,
  useCodeLabAppearance,
} from './codelab-appearance';
import { CodeLabAppearancePanel } from './CodeLabAppearancePanel';
import {
  flushCodeLabStorage,
  isCodeLabIdbActive,
  readCodeLabDraftFromEngine,
  removeCodeLabDraftFromEngine,
  writeCodeLabDraftToEngine,
} from './codelab-storage-engine';
import {
  TerminalAgentView,
  type PaneReaderAccessor,
} from './TerminalAgentView';
import type {
  TerminalCodeLabLanguage,
  TerminalTab,
  TerminalWorkspaceBridge,
} from './terminal-types';

export type CodeLabCanvasViewMode = 'notebook' | 'script';

export interface TerminalCodeLabViewHandle {
  openDataExplorer: () => void;
  focus: () => void;
  insertAndRunCell: (
    language: TerminalCodeLabLanguage,
    source: string,
    autoRun?: boolean,
    origin?: CodeLabSourceOrigin,
    sqlConnectionId?: string,
    sqlResultVar?: string,
    kind?: 'code' | 'markdown',
    groupId?: string,
    groupTitle?: string,
    sqlAttachDbIds?: string[],
  ) => void;
  setPythonRuntime: (runtime: string) => void;
  setRRuntime: (rscriptPath: string) => void;
  loadSavedFile: (file: CodeLabSavedFile) => void;
  saveCurrentToCollection: (asNew?: boolean) => CodeLabSavedFile | null;
  createNewNotebook: (
    language: TerminalCodeLabLanguage,
    folder?: string,
  ) => void;
  setCanvasViewMode: (mode: CodeLabCanvasViewMode) => void;
  getCanvasViewMode: () => CodeLabCanvasViewMode;
  getActiveFileId: () => string | null;
  getNotebookTitle: () => string;
  getLiveNotebookSnapshot: () => CodeLabLiveNotebookSnapshot;
  getSourceNotebook: () => CodeLabSourceNotebook;
  profileNotebook: (
    request: CodeLabProfileRequest,
  ) => Promise<NotebookPerformanceReport>;
  stopNotebookProfile: () => boolean;
  agentPushCell: (
    request: CodeLabPushCellRequest,
  ) => Promise<CodeLabMutationResult>;
  agentUpdateCell: (
    request: CodeLabUpdateCellRequest,
  ) => Promise<CodeLabMutationResult>;
  agentRunCell: (
    request: CodeLabRunCellRequest,
  ) => Promise<CodeLabMutationResult>;
  agentDeleteCell: (
    request: CodeLabDeleteCellRequest,
  ) => Promise<CodeLabMutationResult>;
  hasUnsavedChanges: () => boolean;
  getScreenText: (maxLines?: number) => string;
  getLastErrorText: () => string;
}

interface TerminalCodeLabViewProps {
  tab: TerminalTab;
  initialProfileNotebook?: CodeLabSourceNotebook;
  theme: Theme;
  active: boolean;
  standalone?: boolean;
  isSplitView?: boolean;
  isFocused?: boolean;
  workspaceDrawerOpen?: boolean;
  universalSplitWithLabPrimary?: boolean;
  style?: React.CSSProperties;
  bridge?: TerminalWorkspaceBridge;
  paneAccessor?: PaneReaderAccessor;
  mountedFiles?: DataLabMountedFile[];
  dbConnections?: DataLabDbConnection[];
  onUpdateMountedFiles?: (next: DataLabMountedFile[]) => void;
  onUpdateDbConnections?: (next: DataLabDbConnection[]) => void;
  pythonEnvs?: PythonEnvInfo[];
  rEnvs?: REnvInfo[];
  preferredPythonRuntime?: string;
  preferredRRuntime?: string;
  onSelectPythonRuntime?: (runtime: string) => void;
  onSelectRRuntime?: (rscriptPath: string) => void;
  onFocusPane?: () => void;
  onStatusChange?: (status: TerminalTab['status'], message?: string) => void;
  onSendToShellPane?: (command: string, execute?: boolean) => void;
  onSendToAgentPane?: (prompt: string) => void;
  onOpenSyncView?: () => void;
  onImportFiles?: (folder: string) => void;
  onDuplicateNotebook?: (file: CodeLabSavedFile) => void;
  onActiveFileChange?: (
    tabId: string,
    info: {
      fileId: string | null;
      title: string;
      folder: string;
      language: TerminalCodeLabLanguage;
      viewMode: CodeLabCanvasViewMode;
      dirty?: boolean;
    },
  ) => void;
}

interface ReplHistoryEntry {
  id: string;
  code: string;
  language: TerminalCodeLabLanguage;
  ok: boolean;
  text: string;
  images?: string[];
  durationMs?: number;
}

const MAX_LIVE_CM_EDITORS = 5;
const CODELAB_DRAFT_PREFIX = 'seamind:codelab-draft:v1:';

interface CodeLabDraft {
  fileId: string | null;
  fileRevision: number | null;
  title: string;
  folder: string;
  language: TerminalCodeLabLanguage;
  starred: boolean;
  cells: CodeLabCell[];
  prologueSource: string;
}

function codeLabDraftKey(tabId: string, standalone: boolean): string {
  if (!standalone) return `${CODELAB_DRAFT_PREFIX}main:${tabId}`;
  try {
    let windowId = sessionStorage.getItem('seamind:codelab-window-id:v1');
    if (!windowId) {
      windowId = `window-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem('seamind:codelab-window-id:v1', windowId);
    }
    return `${CODELAB_DRAFT_PREFIX}${windowId}:${tabId}`;
  } catch {
    return `${CODELAB_DRAFT_PREFIX}standalone:${tabId}`;
  }
}

function readCodeLabDraft(key: string, fileId?: string): CodeLabDraft | null {
  try {
    const value = readCodeLabDraftFromEngine<CodeLabDraft>(key);
    if (!value) return null;
    if (!Array.isArray(value.cells) || value.fileId !== (fileId ?? null))
      return null;
    return value;
  } catch {
    return null;
  }
}

function pushHydratedLru(prev: string[], cellId: string): string[] {
  if (!cellId) return prev;
  if (prev[0] === cellId) return prev;
  const filtered = prev.filter((id) => id !== cellId);
  return [cellId, ...filtered].slice(0, MAX_LIVE_CM_EDITORS);
}

export const TerminalCodeLabView = forwardRef<
  TerminalCodeLabViewHandle,
  TerminalCodeLabViewProps
>(function TerminalCodeLabView(
  {
    tab,
    initialProfileNotebook,
    theme,
    active,
    standalone = false,
    isSplitView = false,
    isFocused = false,
    workspaceDrawerOpen = false,
    universalSplitWithLabPrimary = false,
    style,
    bridge,
    paneAccessor,
    mountedFiles: mountedFilesProp,
    dbConnections: dbConnectionsProp,
    onUpdateMountedFiles,
    onUpdateDbConnections,
    pythonEnvs: pythonEnvsProp,
    rEnvs: rEnvsProp,
    preferredPythonRuntime,
    preferredRRuntime,
    onSelectPythonRuntime,
    onSelectRRuntime,
    onFocusPane,
    onStatusChange,
    onSendToShellPane,
    onSendToAgentPane,
    onOpenSyncView,
    onImportFiles,
    onDuplicateNotebook,
    onActiveFileChange,
  },
  ref,
) {
  const initialLang: TerminalCodeLabLanguage = tab.labLanguage ?? 'python';
  const initialFile = useMemo(
    () =>
      tab.labFileId
        ? loadCodeLabCollection().find((file) => file.id === tab.labFileId)
        : null,
    [tab.labFileId],
  );
  const draftKey = useMemo(
    () => codeLabDraftKey(tab.id, standalone),
    [standalone, tab.id],
  );
  const initialDraft = useMemo(
    () => readCodeLabDraft(draftKey, tab.labFileId),
    [draftKey, tab.labFileId],
  );
  const [language, setLanguage] = useState<TerminalCodeLabLanguage>(
    initialDraft?.language ??
      initialProfileNotebook?.language ??
      initialFile?.language ??
      initialLang,
  );
  const [cells, setCells] = useState<CodeLabCell[]>(() =>
    initialDraft?.cells.length ||
    initialProfileNotebook ||
    initialFile?.cells.length
      ? (
          initialDraft?.cells ??
          initialProfileNotebook?.cells ??
          initialFile?.cells ??
          []
        ).map((cell) => ({
          ...cell,
          id: cell.id || makeCodeLabCellId(),
        }))
      : createStarterCodeLabCells(initialLang),
  );
  const [activeFileId, setActiveFileId] = useState<string | null>(
    initialDraft?.fileId ?? initialFile?.id ?? null,
  );
  const [activeFileRevision, setActiveFileRevision] = useState<number | null>(
    initialDraft?.fileRevision ?? initialFile?.updatedAt ?? null,
  );
  const [activeFileTitle, setActiveFileTitle] = useState<string>(() => {
    return (
      initialDraft?.title ??
      initialProfileNotebook?.title ??
      initialFile?.title ??
      (initialLang === 'c'
        ? 'C 语言步进实验.c'
        : initialLang === 'cpp'
          ? 'C++ 算法验证实验.cpp'
          : initialLang === 'sql'
            ? 'SQL 数据分析实验.sql'
            : initialLang === 'r'
              ? 'R 统计分析实验.R'
              : 'Python 交互实验本.ipynb')
    );
  });
  const [activeFileFolder, setActiveFileFolder] = useState<string>(
    initialDraft?.folder || initialFile?.folder || '书籍伴读验证',
  );
  const [activeFileStarred, setActiveFileStarred] = useState<boolean>(
    Boolean(initialDraft?.starred ?? initialFile?.starred),
  );
  const [dirty, setDirty] = useState<boolean>(Boolean(initialDraft));
  const [editingTitle, setEditingTitle] = useState<boolean>(false);
  const [canvasViewMode, setCanvasViewMode] =
    useState<CodeLabCanvasViewMode>('notebook');
  const [focusedCellId, setFocusedCellId] = useState<string>(
    () => cells[1]?.id ?? cells[0]?.id ?? '',
  );
  const [interactionMode, setInteractionMode] = useState<'command' | 'edit'>(
    'edit',
  );
  const [editingCellId, setEditingCellId] = useState<string | null>(
    () => cells.find((cell) => cell.kind === 'code')?.id ?? null,
  );
  const [hydratedCellIds, setHydratedCellIds] = useState<string[]>(() => {
    const firstCode = cells.find((c) => c.kind === 'code') ?? cells[0];
    return firstCode ? [firstCode.id] : [];
  });
  const [showPrologue, setShowPrologue] = useState(
    language === 'c' || language === 'cpp',
  );
  const [prologueSource, setPrologueSource] = useState(
    () =>
      initialDraft?.prologueSource ??
      initialProfileNotebook?.prologueSource ??
      initialFile?.prologueSource ??
      (language === 'cpp' ? DEFAULT_CPP_PROLOGUE : DEFAULT_C_PROLOGUE),
  );

  // Popovers & panels
  const [showFolderMenu, setShowFolderMenu] = useState(false);
  const [showKernelMenu, setShowKernelMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showThemeStudioInSettings, setShowThemeStudioInSettings] =
    useState(false);
  const [focusExportFeedback, setFocusExportFeedback] = useState<string | null>(
    null,
  );
  const focusExportTimerRef = useRef<number | null>(null);
  const [showVars, setShowVars] = useState(() => {
    try {
      return localStorage.getItem(`${draftKey}:vars`) === 'true';
    } catch {
      return false;
    }
  });
  const [pinnedCellId, setPinnedCellId] = useState<string | null>(null);
  const [fullWidth, setFullWidth] = useState(() => {
    try {
      return localStorage.getItem('seamind:codelab-full-width:v1') === 'true';
    } catch {
      return false;
    }
  });
  const [replOpen, setReplOpen] = useState(() => {
    try {
      return localStorage.getItem(`${draftKey}:console`) === 'true';
    } catch {
      return false;
    }
  });
  const [bottomDrawerTab, setBottomDrawerTab] = useState<'console' | 'vars'>(
    () => {
      try {
        return localStorage.getItem(`${draftKey}:vars`) === 'true'
          ? 'vars'
          : 'console';
      } catch {
        return 'console';
      }
    },
  );
  const [bottomDrawerHeight, setBottomDrawerHeight] = useState<number>(() => {
    try {
      const saved = Number(
        localStorage.getItem('seamind:codelab-drawer-height:v1'),
      );
      if (Number.isFinite(saved) && saved >= 120 && saved <= 400) return saved;
    } catch {
      // ignore storage errors
    }
    return 192;
  });
  const isApplyingSyncRef = useRef(false);
  const [varFilter, setVarFilter] = useState('');
  const [expandedVarName, setExpandedVarName] = useState<string | null>(null);
  const [variablePreview, setVariablePreview] = useState<{
    name: string;
    text: string;
  } | null>(null);
  const [variablePreviewLoading, setVariablePreviewLoading] = useState(false);
  const [zoomedImageSrc, setZoomedImageSrc] = useState<string | null>(null);
  const [inspectedBusVar, setInspectedBusVar] = useState<string | null>(null);
  const [blockResultsOnly, setBlockResultsOnly] = useState<
    Record<string, boolean>
  >({});
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [focusedGroupId, setFocusedGroupId] = useState<string | null>(null);
  const [focusTopTab, setFocusTopTab] = useState<
    'agent' | 'data' | 'player' | 'knowledge'
  >('agent');
  const [focusBottomTab, setFocusBottomTab] = useState<
    'logic' | 'er' | 'charts'
  >('logic');
  const [focusAgentMounted, setFocusAgentMounted] = useState(false);
  const [focusPlayerMounted, setFocusPlayerMounted] = useState(false);
  const [focusKnowledgeMounted, setFocusKnowledgeMounted] = useState(false);
  const [focusErMounted, setFocusErMounted] = useState(false);
  const [focusLeftRatio, setFocusLeftRatio] = useState(60);
  const focusReturnScrollRef = useRef(0);
  const focusReturnCellRef = useRef<string | null>(null);
  const focusReturnLogicDockRef = useRef<{
    open: boolean;
    ownerKind: 'file' | 'draft';
    ownerId: string;
    tabId: string;
    title: string;
    scope: 'file' | 'group' | 'cell';
    scopeGroupId: string | null;
    scopeCellId: string | null;
  } | null>(null);
  const focusLogicHydratedKeyRef = useRef<string | null>(null);

  // Python & R Kernels + Data Lab state
  const [localPythonEnvs, setLocalPythonEnvs] = useState<PythonEnvInfo[]>([]);
  const [localREnvs, setLocalREnvs] = useState<REnvInfo[]>([]);
  const [localMountedFiles, setLocalMountedFiles] = useState<
    DataLabMountedFile[]
  >(() => loadDataLabFiles());
  const [localDbConnections, setLocalDbConnections] = useState<
    DataLabDbConnection[]
  >(() => loadDataLabConnections());
  const pythonEnvs = pythonEnvsProp ?? localPythonEnvs;
  const rEnvs = rEnvsProp ?? localREnvs;
  const boundContext = initialProfileNotebook?.executionContext;
  const recordedContext = boundContext ?? initialFile?.executionContext;
  const executionCwd = recordedContext?.cwd || tab.cwd || '';
  const executionSessionId = initialProfileNotebook ? tab.id : 'default';
  const availableMountedFiles = mountedFilesProp ?? localMountedFiles;
  const effectiveMountedFiles = useMemo(
    () =>
      boundContext
        ? availableMountedFiles.filter((file) =>
            boundContext.mountedFiles.some(
              (entry) =>
                entry.alias === file.alias &&
                entry.path === file.path &&
                entry.format === file.format,
            ),
          )
        : availableMountedFiles,
    [availableMountedFiles, boundContext],
  );
  const effectiveDbConnections = dbConnectionsProp ?? localDbConnections;

  const [selectedPyRuntime, setSelectedPyRuntime] = useState<string>(
    () =>
      recordedContext?.python ||
      preferredPythonRuntime ||
      loadDataLabBaseProfile().pythonPath ||
      'pyodide',
  );
  const [selectedRRuntime, setSelectedRRuntime] = useState<string>(
    () =>
      recordedContext?.r ||
      preferredRRuntime ||
      loadDataLabBaseProfile().rscriptPath ||
      '',
  );
  const profilingRef = useRef(false);
  const activeCellRunsRef = useRef(0);
  const [labTool, setLabTool] = useState<'data' | 'dependencies' | null>(null);
  const [dependencyPanel, setDependencyPanel] = useState<HTMLDivElement | null>(
    null,
  );
  const dependenciesOpen =
    labTool === 'dependencies' && canvasViewMode === 'notebook';
  const [localKernelId, setLocalKernelId] = useState<string | null>(null);
  const [localKernelStarting, setLocalKernelStarting] = useState(false);
  const [localKernelStartError, setLocalKernelStartError] = useState('');
  const [rKernelId, setRKernelId] = useState<string | null>(null);
  const [variables, setVariables] = useState<PythonWorkerVarSummary[]>([]);
  const lastPreferredPyRuntimeRef = useRef(preferredPythonRuntime);
  const activeSqlQueryIdsRef = useRef<Map<string, string>>(new Map());
  const rKernelIdRef = useRef<string | null>(null);
  rKernelIdRef.current = rKernelId;

  useEffect(() => {
    if (
      boundContext ||
      !preferredPythonRuntime ||
      preferredPythonRuntime === lastPreferredPyRuntimeRef.current
    )
      return;
    lastPreferredPyRuntimeRef.current = preferredPythonRuntime;
    if (preferredPythonRuntime !== selectedPyRuntime) {
      localKernelGenerationRef.current += 1;
      localKernelStartRef.current = null;
      setLocalKernelStarting(false);
      setLocalKernelStartError('');
      const oldId = localKernelIdRef.current;
      localKernelIdRef.current = null;
      setLocalKernelId(null);
      if (oldId) {
        void terminalApi
          .closePythonKernel({ kernelId: oldId })
          .catch(() => undefined);
      }
      setSelectedPyRuntime(preferredPythonRuntime);
    }
  }, [boundContext, preferredPythonRuntime, selectedPyRuntime]);

  useEffect(() => {
    if (
      !recordedContext &&
      preferredRRuntime !== undefined &&
      preferredRRuntime !== selectedRRuntime
    ) {
      setSelectedRRuntime(preferredRRuntime);
    }
  }, [preferredRRuntime, recordedContext, selectedRRuntime]);

  const readExecutionContext = useCallback(
    (): NotebookExecutionContext => ({
      python: selectedPyRuntime,
      r: selectedRRuntime,
      cwd: executionCwd,
      defaultConnectionId: boundContext
        ? boundContext.defaultConnectionId
        : loadDataLabBaseProfile().defaultConnectionId || null,
      connections: effectiveDbConnections.map(({ id, name, dbType }) => ({
        id,
        name,
        dbType,
      })),
      mountedFiles: effectiveMountedFiles.map(({ alias, path, format }) => ({
        alias,
        path,
        format,
      })),
    }),
    [
      boundContext,
      effectiveDbConnections,
      effectiveMountedFiles,
      executionCwd,
      selectedPyRuntime,
      selectedRRuntime,
    ],
  );

  useEffect(() => {
    if (!selectedRRuntime && rEnvs.length > 0) {
      setSelectedRRuntime(rEnvs[0].rscriptPath);
    }
  }, [rEnvs, selectedRRuntime]);

  useEffect(() => {
    if (mountedFilesProp && dbConnectionsProp) return;
    const syncDataSources = () => {
      setLocalMountedFiles(loadDataLabFiles());
      setLocalDbConnections(loadDataLabConnections());
    };
    window.addEventListener(DATALAB_STORAGE_EVENT, syncDataSources);
    return () =>
      window.removeEventListener(DATALAB_STORAGE_EVENT, syncDataSources);
  }, [dbConnectionsProp, mountedFilesProp]);

  // C/C++ compiler status
  const [cCompilerReady, setCCompilerReady] = useState<boolean | null>(null);
  const [cCompilerError, setCCompilerError] = useState<string>('');

  // Bottom quick console REPL
  const [replInput, setReplInput] = useState('');
  const [replBusy, setReplBusy] = useState(false);
  const [replHistory, setReplHistory] = useState<ReplHistoryEntry[]>([]);
  const [replLogCollapsed, setReplLogCollapsed] = useState(false);
  const [notice, setNotice] = useState('');
  const [copiedScript, setCopiedScript] = useState(false);

  const execCounterRef = useRef(0);
  const pyodideWorkerRef = useRef<Worker | null>(null);
  const runAbortRef = useRef(false);
  const workerPendingRef = useRef<
    Map<
      string,
      {
        resolve: (res: PythonWorkerResponse) => void;
        reject: (err: Error) => void;
      }
    >
  >(new Map());
  const localKernelIdRef = useRef<string | null>(null);
  localKernelIdRef.current = localKernelId;
  const localKernelStartRef = useRef<Promise<string> | null>(null);
  const localKernelGenerationRef = useRef(0);
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const liveSourceMapRef = useRef<Map<string, string>>(
    new Map(cells.map((c) => [c.id, c.source])),
  );
  const focusedCellIdRef = useRef(focusedCellId);
  focusedCellIdRef.current = focusedCellId;
  const lastDKeyTimeRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderMenuRef = useRef<HTMLDivElement>(null);
  const kernelMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const rootContainerRef = useRef<HTMLDivElement>(null);
  const cellsScrollRef = useRef<HTMLDivElement>(null);
  const replInputRef = useRef<HTMLInputElement>(null);

  const hydratedSet = useMemo(
    () => new Set(hydratedCellIds),
    [hydratedCellIds],
  );

  const isAnyRunning = useMemo(
    () => replBusy || cells.some((c) => c.status === 'running'),
    [cells, replBusy],
  );
  const pinnedCell = cells.find((cell) => cell.id === pinnedCellId) ?? null;

  useEffect(() => {
    try {
      localStorage.setItem('seamind:codelab-full-width:v1', String(fullWidth));
    } catch {
      // View preference is optional when storage is unavailable.
    }
  }, [fullWidth]);

  useEffect(() => {
    try {
      localStorage.setItem(`${draftKey}:vars`, String(showVars));
      localStorage.setItem(`${draftKey}:console`, String(replOpen));
    } catch {
      // Panel visibility is a best-effort view preference.
    }
  }, [draftKey, replOpen, showVars]);

  useEffect(() => {
    const element = cellsScrollRef.current;
    if (!element) return;
    const key = `${draftKey}:scroll`;
    try {
      const saved = Number(localStorage.getItem(key));
      if (Number.isFinite(saved) && saved > 0) element.scrollTop = saved;
    } catch {
      /* optional scroll restoration */
    }
    const onScroll = () => {
      try {
        localStorage.setItem(key, String(element.scrollTop));
      } catch {
        /* optional scroll restoration */
      }
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => element.removeEventListener('scroll', onScroll);
  }, [draftKey]);

  const getCellsWithLiveSources = useCallback((): CodeLabCell[] => {
    const liveMap = liveSourceMapRef.current;
    return cellsRef.current.map((c) => {
      const live = liveMap.get(c.id);
      return live !== undefined && live !== c.source
        ? { ...c, source: live }
        : c;
    });
  }, []);

  const persistDraft = useCallback(() => {
    if (!dirty) return;
    const draft: CodeLabDraft = {
      fileId: activeFileId,
      fileRevision: activeFileRevision,
      title: activeFileTitle,
      folder: activeFileFolder,
      language,
      starred: activeFileStarred,
      cells: isCodeLabIdbActive()
        ? stripHeavyOutputsForIdb(getCellsWithLiveSources())
        : stripHeavyOutputsForStorage(getCellsWithLiveSources()),
      prologueSource,
    };
    writeCodeLabDraftToEngine(draftKey, draft);
  }, [
    activeFileFolder,
    activeFileId,
    activeFileRevision,
    activeFileStarred,
    activeFileTitle,
    dirty,
    draftKey,
    getCellsWithLiveSources,
    language,
    prologueSource,
  ]);

  useEffect(() => {
    if (!dirty) {
      removeCodeLabDraftFromEngine(draftKey);
      return;
    }
    const timer = window.setTimeout(persistDraft, 900);
    window.addEventListener('pagehide', persistDraft);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persistDraft);
    };
  }, [dirty, draftKey, persistDraft]);

  // Dismiss popovers on outside mousedown
  useEffect(() => {
    if (
      !showFolderMenu &&
      !showKernelMenu &&
      !showExportMenu &&
      !showSettingsMenu
    )
      return;
    const onDown = (e: MouseEvent) => {
      const node = e.target instanceof Node ? e.target : null;
      if (!node) return;
      if (showFolderMenu && !folderMenuRef.current?.contains(node)) {
        setShowFolderMenu(false);
      }
      if (showKernelMenu && !kernelMenuRef.current?.contains(node)) {
        setShowKernelMenu(false);
      }
      if (showExportMenu && !exportMenuRef.current?.contains(node)) {
        setShowExportMenu(false);
      }
      if (showSettingsMenu && !settingsMenuRef.current?.contains(node)) {
        setShowSettingsMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showExportMenu, showFolderMenu, showKernelMenu, showSettingsMenu]);

  const showTempNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? '' : curr));
    }, 2400);
  }, []);

  useEffect(() => {
    onStatusChange?.('ready', '实验室就绪');
  }, [onStatusChange]);

  useEffect(() => {
    onActiveFileChange?.(tab.id, {
      fileId: activeFileId,
      title: activeFileTitle,
      folder: activeFileFolder,
      language,
      viewMode: canvasViewMode,
      dirty,
    });
  }, [
    activeFileId,
    activeFileTitle,
    activeFileFolder,
    language,
    canvasViewMode,
    dirty,
    tab.id,
    onActiveFileChange,
  ]);

  // Synchronized Views: broadcast live edits, outputs, variables & save state to sibling tabs sharing activeFileId
  useEffect(() => {
    if (!activeFileId || isApplyingSyncRef.current) return;
    const payload: CodeLabSyncViewPayload = {
      sourceTabId: tab.id,
      fileId: activeFileId,
      title: activeFileTitle,
      folder: activeFileFolder,
      language,
      starred: activeFileStarred,
      cells: getCellsWithLiveSources(),
      prologueSource,
      variables,
      dirty,
      revision: activeFileRevision,
    };
    window.dispatchEvent(
      new CustomEvent<CodeLabSyncViewPayload>(CODELAB_SYNC_VIEW_EVENT, {
        detail: payload,
      }),
    );
  }, [
    activeFileFolder,
    activeFileId,
    activeFileRevision,
    activeFileStarred,
    activeFileTitle,
    cells,
    dirty,
    getCellsWithLiveSources,
    language,
    prologueSource,
    tab.id,
    variables,
  ]);

  useEffect(() => {
    if (!activeFileId) return;
    const onSyncView = (event: Event) => {
      const custom = event as CustomEvent<CodeLabSyncViewPayload>;
      const detail = custom.detail;
      if (
        !detail ||
        detail.fileId !== activeFileId ||
        detail.sourceTabId === tab.id
      ) {
        return;
      }
      isApplyingSyncRef.current = true;
      liveSourceMapRef.current = new Map(
        detail.cells.map((c) => [c.id, c.source]),
      );
      setCells(detail.cells);
      setActiveFileTitle(detail.title);
      setActiveFileFolder(detail.folder);
      setActiveFileStarred(detail.starred);
      setLanguage(detail.language);
      setPrologueSource(detail.prologueSource);
      setDirty(detail.dirty);
      setActiveFileRevision(detail.revision);
      if (detail.variables) {
        setVariables(detail.variables);
      }
      queueMicrotask(() => {
        isApplyingSyncRef.current = false;
      });
    };
    const onExternalSaved = () => {
      if (dirty) return;
      const targetFileId = activeFileId ?? tab.labFileId ?? null;
      if (!targetFileId) return;
      const latest = loadCodeLabCollection().find(
        (item) => item.id === targetFileId,
      );
      if (
        !latest ||
        (activeFileId === latest.id && latest.updatedAt === activeFileRevision)
      ) {
        return;
      }
      isApplyingSyncRef.current = true;
      liveSourceMapRef.current = new Map(
        latest.cells.map((c) => [c.id, c.source]),
      );
      setActiveFileId(latest.id);
      setCells(latest.cells);
      setActiveFileTitle(latest.title);
      setActiveFileFolder(latest.folder);
      setActiveFileStarred(Boolean(latest.starred));
      setLanguage(latest.language);
      setActiveFileRevision(latest.updatedAt);
      queueMicrotask(() => {
        isApplyingSyncRef.current = false;
      });
    };
    window.addEventListener(CODELAB_SYNC_VIEW_EVENT, onSyncView);
    window.addEventListener(CODELAB_COLLECTION_EVENT, onExternalSaved);
    return () => {
      window.removeEventListener(CODELAB_SYNC_VIEW_EVENT, onSyncView);
      window.removeEventListener(CODELAB_COLLECTION_EVENT, onExternalSaved);
    };
  }, [activeFileId, activeFileRevision, dirty, tab.id, tab.labFileId]);

  const handleLoadSavedFile = useCallback(
    (file: CodeLabSavedFile) => {
      setActiveFileId(file.id);
      setActiveFileRevision(file.updatedAt);
      setActiveFileTitle(file.title);
      setActiveFileFolder(file.folder || '未归类代码');
      setActiveFileStarred(Boolean(file.starred));
      setLanguage(file.language);
      const nextCells =
        file.cells.length > 0
          ? file.cells.map((c) => ({ ...c, id: c.id || makeCodeLabCellId() }))
          : createStarterCodeLabCells(file.language);
      liveSourceMapRef.current = new Map(
        nextCells.map((c) => [c.id, c.source]),
      );
      setCells(nextCells);
      setPinnedCellId(null);
      setDirty(false);
      const firstCode =
        nextCells.find((c) => c.kind === 'code') ?? nextCells[0];
      if (firstCode) {
        setFocusedCellId(firstCode.id);
        setEditingCellId(firstCode.id);
        setHydratedCellIds([firstCode.id]);
      }
      if (file.language === 'c' || file.language === 'cpp') {
        setShowPrologue(true);
        setPrologueSource(
          file.prologueSource ||
            (file.language === 'cpp'
              ? DEFAULT_CPP_PROLOGUE
              : DEFAULT_C_PROLOGUE),
        );
      } else {
        setShowPrologue(false);
      }
      showTempNotice(`已加载：${file.title}`);
    },
    [showTempNotice],
  );

  const handleSaveToCollection = useCallback(
    (asNew = false): CodeLabSavedFile | null => {
      const liveCells = getCellsWithLiveSources();
      const ext =
        language === 'cpp'
          ? '.cpp'
          : language === 'c'
            ? '.c'
            : language === 'sql'
              ? '.sql'
              : language === 'r'
                ? '.R'
                : '.ipynb';
      const rawTitle = activeFileTitle.trim() || `未命名实验${ext}`;
      const id =
        !asNew && activeFileId
          ? activeFileId
          : `codelab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const makeInput = (fileId: string, title: string) => ({
        id: fileId,
        title,
        folder: activeFileFolder || '未归类代码',
        language,
        cells: liveCells,
        executionContext: readExecutionContext(),
        prologueSource:
          language === 'c' || language === 'cpp' ? prologueSource : undefined,
        tags: [
          language === 'cpp'
            ? 'C++'
            : language === 'c'
              ? 'C'
              : language === 'sql'
                ? 'SQL'
                : language === 'r'
                  ? 'R'
                  : 'Python',
          activeFileFolder || '实验',
        ],
        starred: activeFileStarred,
      });
      try {
        let saved: CodeLabSavedFile;
        let conflictCopy = false;
        try {
          const list = upsertCodeLabFile(
            makeInput(id, rawTitle),
            !asNew && activeFileId ? activeFileRevision : undefined,
          );
          saved = list.find((item) => item.id === id)!;
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== 'CODELAB_REVISION_CONFLICT'
          ) {
            throw error;
          }
          const copyId = `codelab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const copyTitle = `${rawTitle.replace(/(\.ipynb|\.cpp|\.c)$/i, '')}（冲突副本）${ext}`;
          const list = upsertCodeLabFile(makeInput(copyId, copyTitle));
          saved = list.find((item) => item.id === copyId)!;
          conflictCopy = true;
        }
        setActiveFileId(saved.id);
        setActiveFileRevision(saved.updatedAt);
        setActiveFileTitle(saved.title);
        setDirty(false);
        // Losslessly promote any draft-bound logic graph to the newly persisted fileId
        if (!asNew && !activeFileId) {
          promoteDraftLogicGraphToFile(tab.id, saved.id, saved.title);
        }
        const saveMode = getLastCodeLabSaveMode();
        showTempNotice(
          conflictCopy
            ? `另一窗口已修改原文件，已保存为冲突副本：${saved.title}`
            : saveMode === 'code-only'
              ? `已优先保存源码与笔记（受存储配额限制，已省略运行输出）：${saved.title}`
              : asNew
                ? `已另存至代码库：${saved.title}`
                : `已归档：${saved.title}`,
        );
        if (isCodeLabIdbActive()) {
          void flushCodeLabStorage().then((result) => {
            if (!result.ok) {
              setDirty(true);
              showTempNotice(
                `磁盘持久化失败（${result.error || '写入未完成'}），请导出 .ipynb 备份`,
              );
            }
          });
        }
        return saved;
      } catch {
        const detail = getLastCodeLabSaveDiagnostic();
        showTempNotice(
          detail
            ? `保存失败（${detail}），请导出 .ipynb 备份`
            : '保存失败：本地存储配额不足或不可用，请导出 .ipynb 备份',
        );
        return null;
      }
    },
    [
      activeFileFolder,
      activeFileId,
      activeFileRevision,
      activeFileStarred,
      activeFileTitle,
      getCellsWithLiveSources,
      language,
      prologueSource,
      readExecutionContext,
      showTempNotice,
    ],
  );

  const handleCreateNewNotebook = useCallback(
    (nextLang: TerminalCodeLabLanguage, folder = '未归类代码') => {
      const ext =
        nextLang === 'cpp'
          ? '.cpp'
          : nextLang === 'c'
            ? '.c'
            : nextLang === 'sql'
              ? '.sql'
              : nextLang === 'r'
                ? '.R'
                : '.ipynb';
      const nextCells = createStarterCodeLabCells(nextLang);
      liveSourceMapRef.current = new Map(
        nextCells.map((c) => [c.id, c.source]),
      );
      setActiveFileId(null);
      setActiveFileRevision(null);
      setPinnedCellId(null);
      setActiveFileTitle(
        `新建_${nextLang.toUpperCase()}_${new Date().toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }).replace(':', '')}${ext}`,
      );
      setActiveFileFolder(folder);
      setActiveFileStarred(false);
      setLanguage(nextLang);
      setCells(nextCells);
      setDirty(true);
      setCanvasViewMode('notebook');
      const firstCode =
        nextCells.find((c) => c.kind === 'code') ?? nextCells[0];
      if (firstCode) {
        setFocusedCellId(firstCode.id);
        setEditingCellId(firstCode.id);
        setHydratedCellIds([firstCode.id]);
      }
      if (nextLang === 'c' || nextLang === 'cpp') {
        setShowPrologue(true);
        setPrologueSource(
          nextLang === 'cpp' ? DEFAULT_CPP_PROLOGUE : DEFAULT_C_PROLOGUE,
        );
      } else {
        setShowPrologue(false);
      }
      showTempNotice(`已新建 ${nextLang.toUpperCase()} 实验本`);
    },
    [showTempNotice],
  );

  // Idle-scheduled environment detection to keep tab switch 60fps
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const probe = () => {
      if (cancelled) return;
      const customPaths = loadCustomEnvPaths();
      if (!pythonEnvsProp) {
        terminalApi
          .detectPythonEnvs({
            cwd: tab.cwd || null,
            extraPaths: customPaths.pythonPaths,
          })
          .then((envs) => {
            if (!cancelled) setLocalPythonEnvs(envs);
          })
          .catch(() => {
            if (!cancelled) setLocalPythonEnvs([]);
          });
      }
      if (!rEnvsProp) {
        terminalApi
          .detectREnvs({ extraPaths: customPaths.rPaths })
          .then((envs) => {
            if (!cancelled) setLocalREnvs(envs);
          })
          .catch(() => {
            if (!cancelled) setLocalREnvs([]);
          });
      }

      systemApi
        .checkCEnvironment()
        .then((res) => {
          if (!cancelled) {
            setCCompilerReady(res.available);
            setCCompilerError(res.error ?? '');
          }
        })
        .catch(() => {
          if (!cancelled) setCCompilerReady(false);
        });
    };

    const timer = window.setTimeout(probe, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, pythonEnvsProp, rEnvsProp, tab.cwd]);

  // Terminate worker + close Rust kernels cleanly on unmount
  useEffect(() => {
    const pending = workerPendingRef.current;
    return () => {
      localKernelGenerationRef.current += 1;
      if (pyodideWorkerRef.current) {
        pyodideWorkerRef.current.terminate();
        pyodideWorkerRef.current = null;
      }
      for (const [, waiter] of pending) {
        waiter.reject(new Error('实验本标签已关闭'));
      }
      pending.clear();
      if (localKernelIdRef.current) {
        void terminalApi
          .closePythonKernel({ kernelId: localKernelIdRef.current })
          .catch(() => undefined);
      }
      if (rKernelIdRef.current) {
        void terminalApi
          .closeRKernel({ kernelId: rKernelIdRef.current })
          .catch(() => undefined);
      }
    };
  }, []);

  const ensurePyodideWorker = useCallback(() => {
    if (pyodideWorkerRef.current) return pyodideWorkerRef.current;
    const worker = new Worker(
      new URL('../workbench/python.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (event: MessageEvent<PythonWorkerResponse>) => {
      const reqId = event.data.requestId;
      if (!reqId) return;
      const waiter = workerPendingRef.current.get(reqId);
      if (!waiter) return;
      workerPendingRef.current.delete(reqId);
      waiter.resolve(event.data);
    };
    worker.onerror = (event) => {
      for (const [id, waiter] of workerPendingRef.current) {
        waiter.reject(new Error(event.message || 'Pyodide Worker 崩溃'));
        workerPendingRef.current.delete(id);
      }
      pyodideWorkerRef.current = null;
    };
    pyodideWorkerRef.current = worker;
    return worker;
  }, []);

  const runWorkerRequest = useCallback(
    (action: 'exec' | 'reset' | 'vars', source: string) =>
      new Promise<PythonWorkerResponse>((resolve, reject) => {
        const worker = ensurePyodideWorker();
        const requestId = `pyw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const timer = window.setTimeout(() => {
          workerPendingRef.current.delete(requestId);
          worker.terminate();
          pyodideWorkerRef.current = null;
          reject(new Error('Pyodide 执行超过 25 秒超时，Worker 已重置。'));
        }, 25_000);
        workerPendingRef.current.set(requestId, {
          resolve: (res) => {
            window.clearTimeout(timer);
            resolve(res);
          },
          reject: (err) => {
            window.clearTimeout(timer);
            reject(err);
          },
        });
        const indexURL = new URL('pyodide/', document.baseURI).href;
        const moduleURL = new URL('pyodide/pyodide.mjs', document.baseURI).href;
        const payload: PythonWorkerRequest = {
          requestId,
          action,
          source,
          indexURL,
          moduleURL,
        };
        worker.postMessage(payload);
      }),
    [ensurePyodideWorker],
  );

  const handleInterruptExecution = useCallback(() => {
    runAbortRef.current = true;
    if (pyodideWorkerRef.current) {
      pyodideWorkerRef.current.terminate();
      pyodideWorkerRef.current = null;
    }
    for (const [id, waiter] of workerPendingRef.current) {
      waiter.reject(new Error('已由用户手动中断执行（内核已重置）'));
      workerPendingRef.current.delete(id);
    }
    setCells((prev) =>
      prev.map((c) => (c.status === 'running' ? { ...c, status: 'idle' } : c)),
    );
    setReplBusy(false);
    setVariables([]);
    onStatusChange?.('ready', '执行已中断');
    showTempNotice('已中断当前执行并重置沙盒 Worker');
  }, [onStatusChange, showTempNotice]);

  const ensureLocalPythonKernel = useCallback((): Promise<string> => {
    if (localKernelIdRef.current)
      return Promise.resolve(localKernelIdRef.current);
    if (localKernelStartRef.current) return localKernelStartRef.current;
    const generation = localKernelGenerationRef.current;
    setLocalKernelStarting(true);
    setLocalKernelStartError('');
    const task = (async () => {
      const baseProf = loadDataLabBaseProfile();
      await terminalApi
        .syncDataBusContext({
          sessionId: executionSessionId,
          mountedFiles: effectiveMountedFiles.map((f) => ({
            alias: f.alias,
            path: f.path,
            format: f.format,
          })),
          dbConnections: effectiveDbConnections.map((c) => ({
            id: c.id,
            name: c.name,
            dbType: c.dbType,
            filePath: c.filePath ?? null,
            host: c.host ?? null,
            port: c.port ?? null,
            database: c.database ?? null,
            username: c.username ?? null,
            readOnly: c.readOnly ?? true,
            sslMode: c.sslMode ?? null,
            statementTimeoutSec: c.statementTimeoutSec ?? null,
          })),
          defaultPythonPath:
            baseProf.pythonPath && baseProf.pythonPath !== 'pyodide'
              ? baseProf.pythonPath
              : null,
          defaultRscriptPath: baseProf.rscriptPath || null,
          defaultConnectionId: boundContext
            ? boundContext.defaultConnectionId
            : baseProf.defaultConnectionId || null,
        })
        .catch(() => undefined);
      const kernelId = await terminalApi.startPythonKernel({
        pythonPath: selectedPyRuntime,
        cwd: executionCwd || null,
        sessionId: executionSessionId,
      });
      if (generation !== localKernelGenerationRef.current) {
        await terminalApi
          .closePythonKernel({ kernelId })
          .catch(() => undefined);
        throw new Error('Python 环境已切换，旧内核已关闭。');
      }
      localKernelIdRef.current = kernelId;
      setLocalKernelId(kernelId);
      return kernelId;
    })();
    localKernelStartRef.current = task;
    void task
      .then(
        () => {
          if (generation === localKernelGenerationRef.current)
            setLocalKernelStarting(false);
        },
        (error: unknown) => {
          if (generation === localKernelGenerationRef.current) {
            setLocalKernelStarting(false);
            setLocalKernelStartError(
              error instanceof Error ? error.message : String(error),
            );
          }
        },
      )
      .finally(() => {
        if (localKernelStartRef.current === task)
          localKernelStartRef.current = null;
      });
    return task;
  }, [
    effectiveDbConnections,
    effectiveMountedFiles,
    boundContext,
    executionSessionId,
    selectedPyRuntime,
    executionCwd,
  ]);

  useEffect(() => {
    if (!active || language !== 'python' || selectedPyRuntime === 'pyodide')
      return;
    const timer = window.setTimeout(() => {
      void ensureLocalPythonKernel().catch(() => undefined);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [active, ensureLocalPythonKernel, language, selectedPyRuntime]);

  const ensureRKernel = useCallback(async (): Promise<string> => {
    if (rKernelIdRef.current) return rKernelIdRef.current;
    const baseProf = loadDataLabBaseProfile();
    await terminalApi
      .syncDataBusContext({
        sessionId: executionSessionId,
        mountedFiles: effectiveMountedFiles.map((f) => ({
          alias: f.alias,
          path: f.path,
          format: f.format,
        })),
        dbConnections: effectiveDbConnections.map((c) => ({
          id: c.id,
          name: c.name,
          dbType: c.dbType,
          filePath: c.filePath ?? null,
          host: c.host ?? null,
          port: c.port ?? null,
          database: c.database ?? null,
          username: c.username ?? null,
          readOnly: c.readOnly ?? true,
          sslMode: c.sslMode ?? null,
          statementTimeoutSec: c.statementTimeoutSec ?? null,
        })),
        defaultPythonPath:
          baseProf.pythonPath && baseProf.pythonPath !== 'pyodide'
            ? baseProf.pythonPath
            : null,
        defaultRscriptPath: baseProf.rscriptPath || null,
        defaultConnectionId: boundContext
          ? boundContext.defaultConnectionId
          : baseProf.defaultConnectionId || null,
      })
      .catch(() => undefined);
    const rPath =
      selectedRRuntime || baseProf.rscriptPath || rEnvs[0]?.rscriptPath || null;
    const kernelId = await terminalApi.startRKernel({
      rscriptPath: rPath,
      cwd: executionCwd || null,
      sessionId: executionSessionId,
    });
    rKernelIdRef.current = kernelId;
    setRKernelId(kernelId);
    return kernelId;
  }, [
    effectiveDbConnections,
    effectiveMountedFiles,
    rEnvs,
    selectedRRuntime,
    boundContext,
    executionSessionId,
    executionCwd,
  ]);

  const executeRSnippet = useCallback(
    async (
      code: string,
    ): Promise<{
      ok: boolean;
      outputs: CodeLabOutputItem[];
      durationMs: number;
      vars: PythonWorkerVarSummary[];
      plainError: string;
    }> => {
      const started = performance.now();
      const kernelId = await ensureRKernel();
      const res = await terminalApi.evalRKernel({ kernelId, code });
      const outputs: CodeLabOutputItem[] = [];
      if (res.stdout.trim()) {
        outputs.push({ kind: 'stream', name: 'stdout', text: res.stdout });
      }
      if (res.stderr.trim()) {
        outputs.push({ kind: 'stream', name: 'stderr', text: res.stderr });
      }
      for (const img of res.images) {
        outputs.push({ kind: 'image/png', dataUrl: img });
      }
      for (const html of res.htmls) {
        outputs.push({ kind: 'text/html', html });
      }
      if (
        res.resultText.trim() &&
        res.htmls.length === 0 &&
        res.images.length === 0
      ) {
        outputs.push({ kind: 'text', text: res.resultText });
      }
      let plainError = '';
      if (!res.ok || res.error) {
        plainError = res.error || res.stderr || 'R 内核执行失败';
        outputs.push({ kind: 'error', message: plainError });
      }
      return {
        ok: res.ok && !res.error,
        outputs,
        durationMs: Math.round(performance.now() - started),
        vars: res.variables,
        plainError,
      };
    },
    [ensureRKernel],
  );

  const executePythonSnippet = useCallback(
    async (
      code: string,
      params?: Record<string, DataScalarValue>,
      profile = false,
    ): Promise<{
      ok: boolean;
      outputs: CodeLabOutputItem[];
      durationMs: number;
      vars: PythonWorkerVarSummary[];
      plainError: string;
      savedBusTables?: string[];
      profile?: PythonCellProfile;
      telemetry?: import('./terminal-api').PythonCellRuntimeTelemetry;
      kernelSetupMs?: number;
    }> => {
      const started = performance.now();
      const outputs: CodeLabOutputItem[] = [];
      let vars: PythonWorkerVarSummary[] = [];
      let plainError = '';
      let savedBusTables: string[] = [];
      let ok = true;
      let measured: PythonCellProfile | undefined;
      let telemetry:
        import('./terminal-api').PythonCellRuntimeTelemetry | undefined;
      let kernelSetupMs: number | undefined;

      if (selectedPyRuntime === 'pyodide') {
        const res = await runWorkerRequest('exec', code);
        if (res.output?.trim()) {
          outputs.push({ kind: 'stream', name: 'stdout', text: res.output });
        }
        if (res.stderr?.trim()) {
          outputs.push({ kind: 'stream', name: 'stderr', text: res.stderr });
        }
        for (const img of res.images ?? []) {
          outputs.push({ kind: 'image/png', dataUrl: img });
        }
        for (const svg of res.svgs ?? []) {
          outputs.push({ kind: 'image/svg+xml', svg });
        }
        for (const html of res.htmls ?? []) {
          outputs.push({ kind: 'text/html', html });
        }
        for (const latex of res.latexes ?? []) {
          outputs.push({ kind: 'text/latex', latex });
        }
        if (
          res.resultText?.trim() &&
          (res.htmls?.length ?? 0) === 0 &&
          (res.svgs?.length ?? 0) === 0 &&
          (res.images?.length ?? 0) === 0
        ) {
          outputs.push({ kind: 'text', text: res.resultText });
        }
        if (res.type === 'error' || res.error) {
          ok = false;
          plainError = res.error || 'Python 执行失败';
          outputs.push({ kind: 'error', message: plainError });
        }
        vars = res.variables ?? [];
      } else {
        const kernelId = await ensureLocalPythonKernel();
        kernelSetupMs = performance.now() - started;
        const res = await terminalApi
          .evalPythonKernel({
            kernelId,
            code,
            params: params && Object.keys(params).length > 0 ? params : null,
            profile,
          })
          .catch((error: unknown) => {
            const message =
              error instanceof Error ? error.message : String(error);
            if (
              /写入 Python 内核失败|刷新 Python 内核输入失败|Python 内核已意外终止|读取 Python 内核响应失败|Python 执行超过 .*已终止/.test(
                message,
              )
            ) {
              if (localKernelIdRef.current === kernelId) {
                localKernelIdRef.current = null;
                setLocalKernelId(null);
              }
              void terminalApi
                .closePythonKernel({ kernelId })
                .catch(() => undefined);
              throw new Error(
                `Python 内核进程已退出，失效会话已清理；重新运行将启动所选环境。${message}`,
              );
            }
            throw error;
          });
        savedBusTables = res.savedBusTables ?? [];
        measured = res.profile;
        telemetry = res.telemetry;
        for (const formSpec of res.forms ?? []) {
          if (formSpec?.fields?.length) {
            outputs.push({ kind: 'seamind/form', spec: formSpec });
          }
        }
        if (res.stdout.trim()) {
          outputs.push({ kind: 'stream', name: 'stdout', text: res.stdout });
        }
        if (res.stderr.trim()) {
          outputs.push({ kind: 'stream', name: 'stderr', text: res.stderr });
        }
        const pyTables = res.tables ?? [];
        for (let tIdx = 0; tIdx < pyTables.length; tIdx += 1) {
          const tbl = pyTables[tIdx];
          const inferredBound =
            tbl.boundVar ??
            (savedBusTables.length > 0 && tIdx === pyTables.length - 1
              ? savedBusTables[savedBusTables.length - 1]
              : undefined);
          outputs.push({
            kind: 'table',
            columns: tbl.columns,
            rows: tbl.rows,
            totalRows: tbl.totalRows ?? null,
            truncated: Boolean(tbl.truncated),
            engine: tbl.engine || 'pandas',
            boundVar: inferredBound ?? undefined,
            message: tbl.message ?? undefined,
          });
        }
        const pyPlots = res.plots ?? [];
        for (const plotSpec of pyPlots) {
          outputs.push({ kind: 'seamind/plot', spec: plotSpec });
        }
        for (const img of res.images) {
          outputs.push({ kind: 'image/png', dataUrl: img });
        }
        for (const svg of res.svgs) {
          outputs.push({ kind: 'image/svg+xml', svg });
        }
        for (const html of res.htmls) {
          outputs.push({ kind: 'text/html', html });
        }
        for (const latex of res.latexes) {
          outputs.push({ kind: 'text/latex', latex });
        }
        if (
          res.resultText.trim() &&
          res.htmls.length === 0 &&
          res.svgs.length === 0 &&
          res.images.length === 0 &&
          pyTables.length === 0 &&
          pyPlots.length === 0
        ) {
          outputs.push({ kind: 'text', text: res.resultText });
        }
        if (!res.ok || res.error) {
          ok = false;
          plainError = res.error || res.stderr || '本地 Python 内核报错';
          outputs.push({ kind: 'error', message: plainError });
        }
        vars = res.variables;
      }

      return {
        ok,
        outputs,
        durationMs: Math.round(performance.now() - started),
        vars,
        plainError,
        savedBusTables,
        profile: measured,
        telemetry,
        kernelSetupMs,
      };
    },
    [ensureLocalPythonKernel, runWorkerRequest, selectedPyRuntime],
  );

  const runCellById = useCallback(
    async (
      cellId: string,
      advance = false,
      sqlPageOverride?: number,
      paramsOverride?: Record<string, DataScalarValue>,
      timing?: NotebookCellTiming,
      onResult?: (ok: boolean) => void,
    ) => {
      if (profilingRef.current && !timing) return;
      const targetIndex = cellsRef.current.findIndex((c) => c.id === cellId);
      if (targetIndex < 0) return;
      const cell = cellsRef.current[targetIndex];
      const liveSource = liveSourceMapRef.current.get(cellId) ?? cell.source;

      if (cell.kind === 'markdown') {
        setCells((prev) =>
          prev.map((item) =>
            item.id === cellId && item.source !== liveSource
              ? { ...item, source: liveSource }
              : item,
          ),
        );
        setEditingCellId((curr) => (curr === cellId ? null : curr));
        if (advance) {
          const next = cellsRef.current[targetIndex + 1];
          if (next) {
            setFocusedCellId(next.id);
            setHydratedCellIds((prev) => pushHydratedLru(prev, next.id));
          }
        }
        return;
      }

      runAbortRef.current = false;
      activeCellRunsRef.current += 1;
      const started = performance.now();
      execCounterRef.current += 1;
      const runNumber = execCounterRef.current;

      setCells((prev) =>
        prev.map((item) =>
          item.id === cellId
            ? { ...item, source: liveSource, status: 'running' }
            : item,
        ),
      );
      onStatusChange?.('starting', `正在执行 [${runNumber}]`);

      try {
        if (cell.language === 'python') {
          const activeParams = paramsOverride ?? cell.paramValues;
          const res = await executePythonSnippet(
            liveSource,
            activeParams,
            Boolean(timing),
          );
          if (timing) {
            timing.ok = res.ok;
            if (!res.ok) timing.error = notebookError(res.plainError);
            if (res.profile) {
              timing.phases = {
                ...res.profile.phaseMs,
                kernelSetup: res.kernelSetupMs,
              };
              timing.codeCpuMs = res.profile.codeCpuMs;
              timing.hotspots = res.profile.hotspots;
            }
          }
          onResult?.(res.ok);
          setVariables(res.vars);
          setCells((prev) =>
            prev.map((item) =>
              item.id === cellId
                ? {
                    ...item,
                    executionCount: runNumber,
                    status: res.ok ? 'success' : 'error',
                    outputs: res.outputs,
                    lastExecutedSource: liveSource,
                    durationMs: res.durationMs,
                    paramValues: activeParams ?? item.paramValues,
                    runtimeTelemetry: res.telemetry,
                  }
                : item,
            ),
          );
          const busTag =
            res.savedBusTables && res.savedBusTables.length > 0
              ? ` · 总线已写入 ${res.savedBusTables.join(', ')}`
              : '';
          onStatusChange?.(
            res.ok ? 'ready' : 'error',
            res.ok
              ? `PY [${runNumber}] · ${formatDurationCompact(res.durationMs)}${busTag}`
              : 'Python 运行出错',
          );
        } else if (cell.language === 'r') {
          const res = await executeRSnippet(liveSource);
          if (timing) {
            timing.ok = res.ok;
            if (!res.ok) timing.error = notebookError(res.plainError);
          }
          onResult?.(res.ok);
          setVariables(res.vars);
          setCells((prev) =>
            prev.map((item) =>
              item.id === cellId
                ? {
                    ...item,
                    executionCount: runNumber,
                    status: res.ok ? 'success' : 'error',
                    outputs: res.outputs,
                    lastExecutedSource: liveSource,
                    durationMs: res.durationMs,
                  }
                : item,
            ),
          );
          onStatusChange?.(
            res.ok ? 'ready' : 'error',
            res.ok
              ? `R [${runNumber}] · ${formatDurationCompact(res.durationMs)}`
              : 'R 运行出错',
          );
        } else if (cell.language === 'sql') {
          const conn = cell.sqlConnectionId
            ? effectiveDbConnections.find((c) => c.id === cell.sqlConnectionId)
            : undefined;
          if (cell.sqlConnectionId && !conn)
            throw new Error(
              '找不到单元格绑定的数据库连接，请在数据管理中恢复连接。',
            );
          if (
            !conn &&
            cell.sqlAttachDbIds?.some(
              (id) => !effectiveDbConnections.some((item) => item.id === id),
            )
          ) {
            throw new Error(
              '找不到 SQL 挂载的数据库连接，请在数据管理中恢复连接。',
            );
          }
          if (timing) {
            timing.connection = conn?.name ?? '本地挂载与数据总线';
            timing.resultVar = cell.sqlResultVar;
          }
          const effectivePyFallback =
            selectedPyRuntime !== 'pyodide' ? selectedPyRuntime : null;
          const connPayload: DataDbConnectionInput | null = conn
            ? {
                id: conn.id,
                name: conn.name,
                dbType: conn.dbType,
                filePath: conn.filePath ?? null,
                host: conn.host ?? null,
                port: conn.port ?? null,
                database: conn.database ?? null,
                username: conn.username ?? null,
                password: null,
                pythonPath: conn.pythonPath ?? effectivePyFallback,
                readOnly: conn.readOnly ?? true,
                sslMode: conn.sslMode ?? 'prefer',
                statementTimeoutSec: conn.statementTimeoutSec ?? 30,
              }
            : null;
          const mountedPayload = conn
            ? []
            : effectiveMountedFiles.map((f) => ({
                alias: f.alias,
                path: f.path,
                format: f.format,
              }));
          const attachPayloads: DataDbConnectionInput[] = !conn
            ? (cell.sqlAttachDbIds ?? [])
                .map((id) => effectiveDbConnections.find((c) => c.id === id))
                .filter((c): c is DataLabDbConnection => Boolean(c))
                .map((c) => ({
                  id: c.id,
                  name: c.name,
                  dbType: c.dbType,
                  filePath: c.filePath ?? null,
                  host: c.host ?? null,
                  port: c.port ?? null,
                  database: c.database ?? null,
                  username: c.username ?? null,
                  password: null,
                  pythonPath: c.pythonPath ?? effectivePyFallback,
                  readOnly: true,
                  sslMode: c.sslMode ?? 'prefer',
                  statementTimeoutSec: c.statementTimeoutSec ?? 30,
                }))
            : [];
          const rawVar = (cell.sqlResultVar ?? '').trim();
          const validBusVar =
            rawVar && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(rawVar) ? rawVar : null;
          const baseProf = loadDataLabBaseProfile();
          const effectivePyForSql =
            selectedPyRuntime !== 'pyodide'
              ? selectedPyRuntime
              : baseProf.pythonPath && baseProf.pythonPath !== 'pyodide'
                ? baseProf.pythonPath
                : null;
          const queryId = `sql-${cellId}-${Date.now().toString(36)}`;
          activeSqlQueryIdsRef.current.set(cellId, queryId);
          const pageNum = Math.max(1, sqlPageOverride ?? 1);
          const pageSize = Math.max(
            50,
            Math.min(2000, cell.sqlPageSize ?? 200),
          );
          let res;
          try {
            res = await terminalApi.querySql({
              sql: liveSource,
              connection: connPayload,
              mountedFiles: mountedPayload,
              pythonPath: effectivePyForSql,
              maxRows: pageSize,
              page: pageNum,
              readOnly: conn ? (conn.readOnly ?? true) : true,
              queryId,
              exportBusTable: pageNum === 1 ? validBusVar : null,
              attachConnections:
                attachPayloads.length > 0 ? attachPayloads : null,
              statementTimeoutSec: conn?.statementTimeoutSec ?? 30,
              sessionId: executionSessionId,
            });
          } finally {
            if (activeSqlQueryIdsRef.current.get(cellId) === queryId) {
              activeSqlQueryIdsRef.current.delete(cellId);
            }
          }
          let transferred = true;
          if (timing) {
            timing.phases = res.phaseMs ?? {};
            timing.ok = res.ok;
            timing.engine = res.engine;
            timing.driverPython = res.driverPython;
            timing.rows = res.rows.length;
            timing.exportedRows = res.exportedRows;
            timing.exported = Boolean(res.busTablePath);
            if (!res.ok)
              timing.error = notebookError(res.error || 'SQL 查询失败');
            else if (
              pageNum === 1 &&
              validBusVar &&
              res.columns.length &&
              !res.busTablePath
            ) {
              timing.ok = false;
              timing.error = `结果「${validBusVar}」未写入共享数据总线。`;
            }
          }
          const outputs: CodeLabOutputItem[] = [];
          let boundVarName: string | undefined;
          if (res.ok) {
            if (validBusVar && res.busTablePath) {
              boundVarName = `${validBusVar} (Parquet 总线 · Py/R 可 sm_load)`;
            }
            if (pageNum === 1 && validBusVar && res.columns.length > 0) {
              const colNames = res.columns.map((c) => c.name);
              const injectPy = res.busTablePath
                ? `try:\n    ${validBusVar} = sm_load(${JSON.stringify(validBusVar)})\nexcept Exception:\n    import json as _sm_json\n    _sm_cols = _sm_json.loads(${JSON.stringify(JSON.stringify(colNames))})\n    _sm_rows = _sm_json.loads(${JSON.stringify(JSON.stringify(res.rows))})\n    ${validBusVar} = [dict(zip(_sm_cols, _r)) for _r in _sm_rows]`
                : `import json as _sm_json\n_sm_cols = _sm_json.loads(${JSON.stringify(JSON.stringify(colNames))})\n_sm_rows = _sm_json.loads(${JSON.stringify(JSON.stringify(res.rows))})\ntry:\n    import pandas as _sm_pd\n    ${validBusVar} = _sm_pd.DataFrame(_sm_rows, columns=_sm_cols)\nexcept Exception:\n    ${validBusVar} = [dict(zip(_sm_cols, _r)) for _r in _sm_rows]\ndel _sm_cols, _sm_rows, _sm_json`;
              const transferStart = performance.now();
              try {
                const injected = await executePythonSnippet(injectPy);
                transferred = injected.ok && !!res.busTablePath;
                if (injected.ok) {
                  setVariables(injected.vars);
                  boundVarName = res.busTablePath
                    ? `${validBusVar} (Py + Parquet 总线)`
                    : validBusVar;
                }
                if (timing && !injected.ok) {
                  timing.ok = false;
                  timing.error = `Python 结果绑定失败。${notebookError(injected.plainError)}`;
                }
              } catch (error) {
                transferred = false;
                if (timing) {
                  timing.ok = false;
                  timing.error = `Python 结果绑定失败。${notebookError(error)}`;
                }
              } finally {
                if (timing)
                  timing.phases.transfer = performance.now() - transferStart;
              }
            }
            outputs.push({
              kind: 'table',
              columns: res.columns,
              rows: res.rows,
              totalRows: res.totalRows ?? null,
              truncated: res.truncated,
              engine: res.engine,
              boundVar: boundVarName,
              message: res.message ?? undefined,
              page: res.page ?? pageNum,
              pageSize: res.pageSize ?? pageSize,
              hasMore: res.hasMore ?? res.truncated,
              readOnly: res.readOnly ?? (conn ? (conn.readOnly ?? true) : true),
              exportedRows: res.exportedRows ?? null,
            });
          } else {
            outputs.push({
              kind: 'error',
              message: res.error || 'SQL 查询失败',
            });
          }
          onResult?.(res.ok && transferred);
          setCells((prev) =>
            prev.map((item) =>
              item.id === cellId
                ? {
                    ...item,
                    executionCount: runNumber,
                    status: res.ok ? 'success' : 'error',
                    outputs,
                    lastExecutedSource: liveSource,
                    durationMs: res.durationMs,
                    stage: res.engine,
                  }
                : item,
            ),
          );
          onStatusChange?.(
            res.ok ? 'ready' : 'error',
            res.ok
              ? `SQL [${runNumber}] · ${res.rows.length} 行 · ${formatDurationCompact(res.durationMs)}`
              : 'SQL 执行出错',
          );
        } else {
          const isCpp = cell.language === 'cpp';
          const assembled = assembleCCellProgram(
            prologueSource,
            liveSource,
            isCpp,
          );
          const res = await systemApi.runCCode({
            source: assembled,
            stdinInput: cell.stdinInput ? cell.stdinInput : null,
            isCpp,
          });
          onResult?.(res.success);
          if (timing) {
            timing.ok = res.success;
            timing.engine = res.stage;
            if (!res.success)
              timing.error = notebookError(
                res.stderr || `执行失败，退出码 ${res.exitCode ?? '未知'}`,
              );
          }
          const outputs: CodeLabOutputItem[] = [];
          if (res.stdout.trim()) {
            outputs.push({ kind: 'stream', name: 'stdout', text: res.stdout });
          }
          if (res.stderr.trim()) {
            if (res.success) {
              outputs.push({
                kind: 'stream',
                name: 'stderr',
                text: res.stderr,
              });
            } else {
              outputs.push({ kind: 'error', message: res.stderr });
            }
          }
          if (!res.success && !res.stderr.trim()) {
            outputs.push({
              kind: 'error',
              message: `${res.stage} 失败，退出码: ${res.exitCode ?? 'unknown'}`,
            });
          }
          setCells((prev) =>
            prev.map((item) =>
              item.id === cellId
                ? {
                    ...item,
                    executionCount: runNumber,
                    status: res.success ? 'success' : 'error',
                    outputs,
                    lastExecutedSource: liveSource,
                    durationMs: res.durationMs,
                    stage: res.stage,
                    exitCode: res.exitCode ?? null,
                  }
                : item,
            ),
          );
          onStatusChange?.(
            res.success ? 'ready' : 'error',
            `${isCpp ? 'C++' : 'C'} [${runNumber}] · ${formatDurationCompact(res.durationMs)}`,
          );
        }
      } catch (err) {
        onResult?.(false);
        const msg = err instanceof Error ? err.message : String(err);
        if (timing) {
          timing.ok = false;
          timing.error = notebookError(err);
        }
        setCells((prev) =>
          prev.map((item) =>
            item.id === cellId
              ? {
                  ...item,
                  executionCount: runNumber,
                  status: 'error',
                  outputs: [{ kind: 'error', message: msg }],
                  lastExecutedSource: liveSource,
                }
              : item,
          ),
        );
        onStatusChange?.('error', msg);
      } finally {
        activeCellRunsRef.current -= 1;
        if (timing) {
          timing.durationMs = performance.now() - started;
          const accounted = Object.values(timing.phases).reduce(
            (sum, ms) => sum + (ms ?? 0),
            0,
          );
          timing.phases.unattributed = Math.max(
            0,
            timing.durationMs - accounted,
          );
        }
      }

      setDirty(true);

      if (advance && !runAbortRef.current) {
        const snapshot = cellsRef.current;
        const nextCell = snapshot[targetIndex + 1];
        if (nextCell) {
          setFocusedCellId(nextCell.id);
          if (nextCell.kind === 'code') {
            setEditingCellId(nextCell.id);
            setHydratedCellIds((prev) => pushHydratedLru(prev, nextCell.id));
          }
        } else {
          const added: CodeLabCell = {
            id: makeCodeLabCellId(),
            kind: 'code',
            language: cell.language,
            source: '',
            stdinInput: '',
            executionCount: null,
            status: 'idle',
            outputs: [],
          };
          liveSourceMapRef.current.set(added.id, '');
          setCells((prev) => [...prev, added]);
          setFocusedCellId(added.id);
          setEditingCellId(added.id);
          setHydratedCellIds((prev) => pushHydratedLru(prev, added.id));
        }
      }
    },
    [
      effectiveDbConnections,
      effectiveMountedFiles,
      executePythonSnippet,
      executeRSnippet,
      onStatusChange,
      prologueSource,
      selectedPyRuntime,
      executionSessionId,
    ],
  );

  const profileNotebook = useCallback(
    async (
      request: CodeLabProfileRequest,
    ): Promise<NotebookPerformanceReport> => {
      if (profilingRef.current || activeCellRunsRef.current > 0) {
        throw new Error('该实验本正在执行，请等当前运行结束。');
      }
      if (
        boundContext &&
        effectiveMountedFiles.length !== boundContext.mountedFiles.length
      ) {
        const missing = boundContext.mountedFiles.filter(
          (entry) =>
            !effectiveMountedFiles.some(
              (file) => file.alias === entry.alias && file.path === entry.path,
            ),
        );
        throw new Error(
          `请恢复参考副本绑定的数据文件。${missing.map((entry) => entry.alias).join('、')}`,
        );
      }
      const cells = getCellsWithLiveSources();
      const end = request.groupId
        ? cells.reduce(
            (last, cell, index) =>
              cell.groupId === request.groupId ? index + 1 : last,
            0,
          )
        : cells.length;
      const targets = cells
        .slice(0, end)
        .map((cell, index) => ({ cell, index: index + 1 }))
        .filter(({ cell }) => cell.kind === 'code' && cell.source.trim());
      if (!targets.length) throw new Error('该范围内没有可录制的代码。');
      const scope = request.groupId
        ? `运行至${cells[end - 1]?.groupTitle?.trim() || '选定区块'}`
        : '整本顺序运行';
      const started = performance.now();
      const report: NotebookPerformanceReport = {
        notebookProfileVersion: 1,
        title: activeFileTitle.trim() || tab.title,
        startedAt: Date.now(),
        durationMs: 0,
        plannedCells: targets.length,
        status: 'success',
        mode: request.mode,
        scope,
        context: readExecutionContext(),
        cells: [],
      };
      runAbortRef.current = false;
      profilingRef.current = true;
      try {
        request.onProgress?.(0, targets.length);
        for (const { cell, index } of targets) {
          request.onProgress?.(report.cells.length, targets.length, {
            index,
            language: cell.language,
          });
          const timing: NotebookCellTiming = {
            id: cell.id,
            index,
            language: cell.language,
            groupTitle: cell.groupTitle,
            source: cell.source.slice(0, 8000),
            startMs: performance.now() - started,
            durationMs: 0,
            phases: {},
            ok: true,
          };
          await runCellById(cell.id, false, undefined, undefined, timing);
          report.cells.push(timing);
          request.onProgress?.(report.cells.length, targets.length);
          if (runAbortRef.current || !timing.ok) {
            report.status = runAbortRef.current ? 'interrupted' : 'failed';
            break;
          }
        }
        report.durationMs = performance.now() - started;
        return report;
      } finally {
        profilingRef.current = false;
      }
    },
    [
      activeFileTitle,
      boundContext,
      effectiveMountedFiles,
      getCellsWithLiveSources,
      readExecutionContext,
      runCellById,
      tab.title,
    ],
  );

  const insertCell = useCallback(
    (
      relative: 'above' | 'below',
      kind: 'code' | 'markdown' = 'code',
      overrideLang?: TerminalCodeLabLanguage,
    ) => {
      const idx = cellsRef.current.findIndex(
        (c) => c.id === focusedCellIdRef.current,
      );
      const insertAt =
        idx < 0
          ? cellsRef.current.length
          : relative === 'above'
            ? idx
            : idx + 1;
      const targetLang = overrideLang ?? language;
      const defaultSqlConnId =
        targetLang === 'sql'
          ? loadDataLabBaseProfile().defaultConnectionId || undefined
          : undefined;
      const newCell: CodeLabCell = {
        id: makeCodeLabCellId(),
        kind,
        language: targetLang,
        sqlConnectionId: defaultSqlConnId,
        source: '',
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
      };
      liveSourceMapRef.current.set(newCell.id, '');
      setCells((prev) => [
        ...prev.slice(0, insertAt),
        newCell,
        ...prev.slice(insertAt),
      ]);
      setDirty(true);
      setFocusedCellId(newCell.id);
      setEditingCellId(newCell.id);
      setHydratedCellIds((prev) => pushHydratedLru(prev, newCell.id));
      setInteractionMode('edit');
    },
    [language],
  );

  const deleteCellById = useCallback(
    (id: string) => {
      liveSourceMapRef.current.delete(id);
      setCells((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((c) => c.id === id);
        const next = prev.filter((c) => c.id !== id);
        const nextFocus = next[Math.max(0, Math.min(idx, next.length - 1))];
        if (nextFocus) {
          setFocusedCellId(nextFocus.id);
          setHydratedCellIds((h) =>
            pushHydratedLru(
              h.filter((item) => item !== id),
              nextFocus.id,
            ),
          );
        }
        return next;
      });
      cascadeDeleteLogicGraphForCell(
        activeFileId ? 'file' : 'draft',
        activeFileId ?? tab.id,
        id,
      );
      setDirty(true);
    },
    [activeFileId, tab.id],
  );

  const handleMoveCell = useCallback(
    (cellId: string, direction: 'up' | 'down') => {
      setCells((prev) => moveCodeLabCell(prev, cellId, direction));
      setDirty(true);
    },
    [],
  );

  const handleDuplicateCell = useCallback(
    (cellId: string) => {
      const liveCells = getCellsWithLiveSources();
      const { cells: nextCells, duplicatedCellId } = duplicateCodeLabCell(
        liveCells,
        cellId,
      );
      if (!duplicatedCellId) return;
      const cloned = nextCells.find((c) => c.id === duplicatedCellId);
      if (cloned) {
        liveSourceMapRef.current.set(cloned.id, cloned.source);
      }
      setCells(nextCells);
      setDirty(true);
      setFocusedCellId(duplicatedCellId);
      setEditingCellId(duplicatedCellId);
      setHydratedCellIds((prev) => pushHydratedLru(prev, duplicatedCellId));
      setInteractionMode('edit');
    },
    [getCellsWithLiveSources],
  );

  const handleInsertCellBelowById = useCallback(
    (cellId: string, kind: 'code' | 'markdown') => {
      const idx = cellsRef.current.findIndex((c) => c.id === cellId);
      const insertAt = idx < 0 ? cellsRef.current.length : idx + 1;
      const newCell: CodeLabCell = {
        id: makeCodeLabCellId(),
        kind,
        language,
        source: '',
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
      };
      liveSourceMapRef.current.set(newCell.id, '');
      setCells((prev) => [
        ...prev.slice(0, insertAt),
        newCell,
        ...prev.slice(insertAt),
      ]);
      setDirty(true);
      setFocusedCellId(newCell.id);
      setEditingCellId(newCell.id);
      setHydratedCellIds((prev) => pushHydratedLru(prev, newCell.id));
      setInteractionMode('edit');
    },
    [language],
  );

  const handleExportCellToStudy = useCallback(
    async (cellId: string, target: 'knowledge' | 'mindmap') => {
      const liveCells = getCellsWithLiveSources();
      const idx = liveCells.findIndex((c) => c.id === cellId);
      if (idx < 0) return;
      const cell = liveCells[idx];
      const docTitle = activeFileTitle.trim() || tab.title;
      const md = formatCellStudyExportMarkdown(docTitle, cell, idx);
      if (target === 'mindmap') {
        if (bridge?.onAppendToMindmap) {
          const ok = await bridge.onAppendToMindmap({
            title: `${docTitle} #${idx + 1}`,
            markdown: md,
          });
          showTempNotice(
            ok ? '已将此格结论与代码追加到思维导图' : '追加思维导图失败',
          );
        } else {
          await navigator.clipboard?.writeText(md);
          showTempNotice('已复制导图分支 Markdown 到剪贴板');
        }
        return;
      }
      if (bridge?.onSaveMarkdownNote) {
        const ok = await bridge.onSaveMarkdownNote({
          title: `${docTitle} · 格 #${idx + 1} 实验记录`,
          category: '代码实验',
          source: `# ${docTitle} · 格 #${idx + 1}\n\n${md}\n`,
        });
        showTempNotice(ok ? '已将此格代码与结果写入知识库' : '保存知识库失败');
      } else {
        await navigator.clipboard?.writeText(md);
        showTempNotice('已复制实验记录 Markdown 到剪贴板');
      }
    },
    [
      activeFileTitle,
      bridge,
      getCellsWithLiveSources,
      showTempNotice,
      tab.title,
    ],
  );

  const handleClearCellOutputs = useCallback((cellId: string) => {
    setCells((prev) =>
      prev.map((c) =>
        c.id === cellId
          ? { ...c, outputs: [], status: 'idle', durationMs: undefined }
          : c,
      ),
    );
  }, []);

  const handleClearAllOutputs = useCallback(() => {
    setCells((prev) =>
      prev.map((c) =>
        c.outputs.length > 0 || c.status !== 'idle'
          ? {
              ...c,
              outputs: [],
              status: 'idle',
              executionCount: null,
              durationMs: undefined,
            }
          : c,
      ),
    );
    showTempNotice('已清空全部单元格输出');
  }, [showTempNotice]);

  const handleResetPythonKernel = useCallback(async () => {
    try {
      if (selectedPyRuntime === 'pyodide') {
        await runWorkerRequest('reset', '');
      } else if (localKernelIdRef.current) {
        await terminalApi.resetPythonKernel({
          kernelId: localKernelIdRef.current,
        });
      } else {
        await ensureLocalPythonKernel();
      }
      setVariables([]);
      setVariablePreview(null);
      showTempNotice('Python 内核变量空间已清空重置');
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : '内核重置失败');
    }
  }, [
    ensureLocalPythonKernel,
    runWorkerRequest,
    selectedPyRuntime,
    showTempNotice,
  ]);

  const handleInspectVariable = useCallback(
    async (name: string) => {
      if (isAnyRunning || variablePreviewLoading) return;
      setVariablePreviewLoading(true);
      try {
        const variableName = JSON.stringify(name);
        const code = `__seamind_inspect_value = globals().get(${variableName})\nif hasattr(__seamind_inspect_value, 'head') and hasattr(__seamind_inspect_value, 'to_string'):\n    print(__seamind_inspect_value.head(20).to_string(max_rows=20, max_cols=12))\nelif hasattr(__seamind_inspect_value, 'shape'):\n    print('shape:', getattr(__seamind_inspect_value, 'shape', None))\n    print(repr(__seamind_inspect_value)[:8000])\nelif isinstance(__seamind_inspect_value, (list, tuple)):\n    print(repr(__seamind_inspect_value[:50])[:8000])\nelse:\n    print(repr(__seamind_inspect_value)[:8000])`;
        const result = await executePythonSnippet(code);
        const text = result.outputs
          .map((item) =>
            item.kind === 'stream' || item.kind === 'text'
              ? item.text
              : item.kind === 'error'
                ? item.message
                : '',
          )
          .filter(Boolean)
          .join('\n');
        setVariablePreview({ name, text: text || '没有可显示的文本预览' });
        setVariables(result.vars);
      } catch (error) {
        setVariablePreview({
          name,
          text: error instanceof Error ? error.message : '预览失败',
        });
      } finally {
        setVariablePreviewLoading(false);
      }
    },
    [executePythonSnippet, isAnyRunning, variablePreviewLoading],
  );

  const handleResetRKernel = useCallback(async () => {
    try {
      if (rKernelIdRef.current) {
        await terminalApi.resetRKernel({ kernelId: rKernelIdRef.current });
      }
      setVariables([]);
      setVariablePreview(null);
      showTempNotice('R 内核变量空间已清空重置');
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : 'R 内核重置失败');
    }
  }, [showTempNotice]);

  const handleSwitchRRuntime = useCallback(
    async (nextRPath: string) => {
      if (nextRPath === selectedRRuntime) return;
      if (rKernelIdRef.current) {
        const oldId = rKernelIdRef.current;
        rKernelIdRef.current = null;
        setRKernelId(null);
        await terminalApi
          .closeRKernel({ kernelId: oldId })
          .catch(() => undefined);
      }
      setSelectedRRuntime(nextRPath);
      onSelectRRuntime?.(nextRPath);
      setVariables([]);
      showTempNotice('已切换本地 R 环境（下次运行自动拉起）');
    },
    [onSelectRRuntime, selectedRRuntime, showTempNotice],
  );

  const handleSwitchPythonRuntime = useCallback(
    async (nextRuntime: string) => {
      if (nextRuntime === selectedPyRuntime) return;
      localKernelGenerationRef.current += 1;
      localKernelStartRef.current = null;
      setLocalKernelStarting(false);
      setLocalKernelStartError('');
      if (localKernelIdRef.current) {
        const oldId = localKernelIdRef.current;
        localKernelIdRef.current = null;
        setLocalKernelId(null);
        await terminalApi
          .closePythonKernel({ kernelId: oldId })
          .catch(() => undefined);
      }
      setSelectedPyRuntime(nextRuntime);
      onSelectPythonRuntime?.(nextRuntime);
      setVariables([]);
      showTempNotice(
        nextRuntime === 'pyodide'
          ? '已切换至 Pyodide WebAssembly 沙盒内核'
          : '已切换本地 Python 环境，正在自动启动内核',
      );
    },
    [onSelectPythonRuntime, selectedPyRuntime, showTempNotice],
  );

  const handleSwitchLanguage = useCallback(
    (nextLang: TerminalCodeLabLanguage) => {
      setLanguage(nextLang);
      if (nextLang === 'c' || nextLang === 'cpp') {
        setShowPrologue(true);
        setPrologueSource(
          nextLang === 'cpp' ? DEFAULT_CPP_PROLOGUE : DEFAULT_C_PROLOGUE,
        );
      } else {
        setShowPrologue(false);
      }
    },
    [],
  );

  const handleSendCellToShellById = useCallback(
    async (cellId: string) => {
      const cell = cellsRef.current.find((c) => c.id === cellId);
      if (!cell) return;
      const source = liveSourceMapRef.current.get(cellId) ?? cell.source;
      if (cell.language === 'python') {
        const stagedPath = await terminalApi
          .stageScript({ source })
          .catch(() => null);
        const cmd =
          selectedPyRuntime !== 'pyodide'
            ? stagedPath
              ? `& '${selectedPyRuntime}' '${stagedPath}'`
              : `${selectedPyRuntime} -i`
            : stagedPath
              ? `python '${stagedPath}'`
              : 'python';
        onSendToShellPane?.(cmd, Boolean(stagedPath));
        return;
      }

      const isCpp = cell.language === 'cpp';
      const assembled = assembleCCellProgram(prologueSource, source, isCpp);
      try {
        const staged = await terminalApi.stageCSource({
          source: assembled,
          suggestedName: `lab_${cell.id.slice(-4)}`,
          workspaceRoot: tab.cwd || null,
          isCpp,
        });
        onSendToShellPane?.(staged.command, true);
        showTempNotice(`已编译并推入终端：${staged.fileName}`);
      } catch (err) {
        showTempNotice(err instanceof Error ? err.message : '导出到终端失败');
      }
    },
    [
      onSendToShellPane,
      prologueSource,
      selectedPyRuntime,
      showTempNotice,
      tab.cwd,
    ],
  );

  const handleSendCellToAgentById = useCallback(
    (cellId: string) => {
      const cell = cellsRef.current.find((c) => c.id === cellId);
      if (!cell || !onSendToAgentPane) return;
      const source = liveSourceMapRef.current.get(cellId) ?? cell.source;
      const err = cell.outputs.find((o) => o.kind === 'error');
      onSendToAgentPane(
        `/code 请诊断这段 ${cell.language.toUpperCase()} 代码的报错并给出修正：\n\`\`\`${cell.language}\n${source}\n\`\`\`\n报错信息：\n${err && err.kind === 'error' ? err.message : ''}`,
      );
    },
    [onSendToAgentPane],
  );

  const handleRunAll = useCallback(async () => {
    runAbortRef.current = false;
    for (const cell of cellsRef.current) {
      if (runAbortRef.current) break;
      if (cell.kind === 'code') {
        await runCellById(cell.id, false);
      }
    }
  }, [runCellById]);

  const handleRunRange = useCallback(
    async (direction: 'through' | 'below') => {
      const snapshot = cellsRef.current;
      const selectedIndex = snapshot.findIndex(
        (cell) => cell.id === focusedCellIdRef.current,
      );
      if (selectedIndex < 0) return;
      runAbortRef.current = false;
      for (let index = 0; index < snapshot.length; index += 1) {
        if (runAbortRef.current) break;
        if (
          direction === 'through'
            ? index > selectedIndex
            : index < selectedIndex
        )
          continue;
        if (snapshot[index].kind === 'code')
          await runCellById(snapshot[index].id, false);
      }
    },
    [runCellById],
  );

  const handleGoToNextError = useCallback(() => {
    const snapshot = cellsRef.current;
    const currentIndex = snapshot.findIndex(
      (cell) => cell.id === focusedCellIdRef.current,
    );
    const next = [
      ...snapshot.slice(currentIndex + 1),
      ...snapshot.slice(0, currentIndex + 1),
    ].find((cell) => cell.status === 'error');
    if (!next) {
      showTempNotice('当前实验本没有运行错误');
      return;
    }
    setFocusedCellId(next.id);
    setHydratedCellIds((previous) => pushHydratedLru(previous, next.id));
    rootContainerRef.current
      ?.querySelector(`[data-cell-id="${next.id}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [showTempNotice]);

  const handleRunQuickRepl = useCallback(
    async (overrideCode?: string) => {
      const code = (overrideCode ?? replInput).trim();
      if (!code || replBusy) return;
      setReplBusy(true);
      setReplLogCollapsed(false);
      try {
        if (language === 'python') {
          const res = await executePythonSnippet(code);
          setVariables(res.vars);
          const lines: string[] = [];
          for (const o of res.outputs) {
            if (o.kind === 'stream' || o.kind === 'text')
              lines.push(o.text.trimEnd());
            if (o.kind === 'error') lines.push(o.message);
          }
          const images = res.outputs
            .filter(
              (o): o is Extract<CodeLabOutputItem, { kind: 'image/png' }> =>
                o.kind === 'image/png',
            )
            .map((o) => o.dataUrl);
          setReplHistory((prev) => [
            ...prev.slice(-14),
            {
              id: `repl-${Date.now()}`,
              code,
              language,
              ok: res.ok,
              text: lines.join('\n') || (res.ok ? '(ok)' : 'error'),
              images,
              durationMs: res.durationMs,
            },
          ]);
        } else if (language === 'r') {
          const res = await executeRSnippet(code);
          setVariables(res.vars);
          const lines: string[] = [];
          for (const o of res.outputs) {
            if (o.kind === 'stream' || o.kind === 'text')
              lines.push(o.text.trimEnd());
            if (o.kind === 'error') lines.push(o.message);
          }
          const images = res.outputs
            .filter(
              (o): o is Extract<CodeLabOutputItem, { kind: 'image/png' }> =>
                o.kind === 'image/png',
            )
            .map((o) => o.dataUrl);
          setReplHistory((prev) => [
            ...prev.slice(-14),
            {
              id: `repl-${Date.now()}`,
              code,
              language,
              ok: res.ok,
              text: lines.join('\n') || (res.ok ? '(ok)' : 'error'),
              images,
              durationMs: res.durationMs,
            },
          ]);
        } else if (language === 'sql') {
          const res = await terminalApi.querySql({
            sql: code,
            connection: null,
            mountedFiles: effectiveMountedFiles.map((f) => ({
              alias: f.alias,
              path: f.path,
              format: f.format,
            })),
            pythonPath:
              selectedPyRuntime !== 'pyodide' ? selectedPyRuntime : null,
            maxRows: 30,
          });
          const summaryText = res.ok
            ? res.columns.length > 0
              ? `${res.engine} · ${res.rows.length} 行 × ${res.columns.length} 列\n` +
                res.columns.map((c) => c.name).join(' | ') +
                '\n' +
                res.rows
                  .slice(0, 8)
                  .map((r) =>
                    r.map((v) => (v === null ? 'NULL' : String(v))).join(' | '),
                  )
                  .join('\n')
              : res.message || 'SQL 执行成功'
            : res.error || 'SQL 执行失败';
          setReplHistory((prev) => [
            ...prev.slice(-14),
            {
              id: `repl-${Date.now()}`,
              code,
              language,
              ok: res.ok,
              text: summaryText,
              durationMs: res.durationMs,
            },
          ]);
        } else {
          const isCpp = language === 'cpp';
          const assembled = assembleCCellProgram(prologueSource, code, isCpp);
          const res = await systemApi.runCCode({
            source: assembled,
            stdinInput: null,
            isCpp,
          });
          setReplHistory((prev) => [
            ...prev.slice(-14),
            {
              id: `repl-${Date.now()}`,
              code,
              language,
              ok: res.success,
              text:
                (res.success ? res.stdout : res.stderr) ||
                `exit ${res.exitCode ?? 0}`,
              durationMs: res.durationMs,
            },
          ]);
        }
        if (overrideCode === undefined) setReplInput('');
      } catch (err) {
        setReplHistory((prev) => [
          ...prev.slice(-14),
          {
            id: `repl-${Date.now()}`,
            code,
            language,
            ok: false,
            text: err instanceof Error ? err.message : String(err),
          },
        ]);
      } finally {
        setReplBusy(false);
      }
    },
    [
      effectiveMountedFiles,
      executePythonSnippet,
      executeRSnippet,
      language,
      prologueSource,
      replBusy,
      replInput,
      selectedPyRuntime,
    ],
  );

  // Stable cell callbacks for React.memo isolation
  const handleSelectCell = useCallback((cellId: string) => {
    setFocusedCellId(cellId);
  }, []);

  const handleRequestHydrate = useCallback((cellId: string) => {
    setFocusedCellId(cellId);
    setEditingCellId(cellId);
    setInteractionMode('edit');
    setHydratedCellIds((prev) => pushHydratedLru(prev, cellId));
  }, []);

  const handleCommitCellSource = useCallback((cellId: string, next: string) => {
    const existing = cellsRef.current.find((c) => c.id === cellId);
    if (!existing) return;
    liveSourceMapRef.current.set(cellId, next);
    if (existing.source === next) return;
    setCells((prev) => {
      const target = prev.find((c) => c.id === cellId);
      if (!target || target.source === next) return prev;
      return prev.map((c) => (c.id === cellId ? { ...c, source: next } : c));
    });
    setDirty(true);
  }, []);

  const handleChangeCellLanguage = useCallback(
    (cellId: string, nextLang: TerminalCodeLabLanguage) => {
      setCells((prev) =>
        prev.map((c) => (c.id === cellId ? { ...c, language: nextLang } : c)),
      );
      setDirty(true);
    },
    [],
  );

  const handleChangeCellStdin = useCallback((cellId: string, stdin: string) => {
    setCells((prev) =>
      prev.map((c) => (c.id === cellId ? { ...c, stdinInput: stdin } : c)),
    );
    setDirty(true);
  }, []);

  const handleChangeCellSqlConfig = useCallback(
    (
      cellId: string,
      patch: {
        sqlConnectionId?: string;
        sqlResultVar?: string;
        sqlPageSize?: number;
        sqlAttachDbIds?: string[];
      },
    ) => {
      setCells((prev) =>
        prev.map((c) => (c.id === cellId ? { ...c, ...patch } : c)),
      );
      setDirty(true);
    },
    [],
  );

  const handleCancelSqlCell = useCallback(
    (cellId: string) => {
      const qid = activeSqlQueryIdsRef.current.get(cellId);
      if (!qid) return;
      void terminalApi
        .cancelSql({ queryId: qid })
        .then(() => showTempNotice('已发送 SQL 取消指令'))
        .catch(() => undefined);
    },
    [showTempNotice],
  );

  const handleChangeSqlPage = useCallback(
    (cellId: string, nextPage: number) => {
      void runCellById(cellId, false, nextPage);
    },
    [runCellById],
  );

  const handleChangeCellParams = useCallback(
    (
      cellId: string,
      nextParams: Record<string, DataScalarValue>,
      autoRun: boolean,
    ) => {
      setCells((prev) => {
        const updated = prev.map((item) =>
          item.id === cellId ? { ...item, paramValues: nextParams } : item,
        );
        cellsRef.current = updated;
        return updated;
      });
      if (autoRun) {
        void runCellById(cellId, false, undefined, nextParams);
      }
    },
    [runCellById],
  );

  const handleInsertSnippetCell = useCallback(
    (
      lang: TerminalCodeLabLanguage,
      code: string,
      sqlConnectionId?: string,
      sqlResultVar?: string,
    ) => {
      const idx = cellsRef.current.findIndex(
        (c) => c.id === focusedCellIdRef.current,
      );
      const insertAt = idx < 0 ? cellsRef.current.length : idx + 1;
      const newCell: CodeLabCell = {
        id: makeCodeLabCellId(),
        kind: 'code',
        language: lang,
        source: code,
        sqlConnectionId,
        sqlResultVar,
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
      };
      liveSourceMapRef.current.set(newCell.id, code);
      setCells((prev) => [
        ...prev.slice(0, insertAt),
        newCell,
        ...prev.slice(insertAt),
      ]);
      setDirty(true);
      setFocusedCellId(newCell.id);
      setEditingCellId(newCell.id);
      setHydratedCellIds((prev) => pushHydratedLru(prev, newCell.id));
      setInteractionMode('edit');
    },
    [],
  );

  const handleToggleMarkdownEdit = useCallback((cellId: string) => {
    setEditingCellId((curr) => {
      const next = curr === cellId ? null : cellId;
      if (next) {
        setInteractionMode('edit');
        setHydratedCellIds((prev) => pushHydratedLru(prev, cellId));
      }
      return next;
    });
  }, []);

  const handleStartMarkdownEdit = useCallback((cellId: string) => {
    setFocusedCellId(cellId);
    setEditingCellId(cellId);
    setInteractionMode('edit');
    setHydratedCellIds((prev) => pushHydratedLru(prev, cellId));
  }, []);

  const handleEditorFocus = useCallback((cellId: string) => {
    setFocusedCellId(cellId);
    setEditingCellId(cellId);
    setInteractionMode('edit');
    setHydratedCellIds((prev) => pushHydratedLru(prev, cellId));
  }, []);

  const handleRunAnalysisBlock = useCallback(
    async (groupId: string) => {
      const targetIds = cellsRef.current
        .filter((c) => c.groupId === groupId && c.kind === 'code')
        .map((c) => c.id);
      if (targetIds.length === 0) return;
      runAbortRef.current = false;
      for (const cid of targetIds) {
        if (runAbortRef.current) break;
        await runCellById(cid, false);
        const latest = cellsRef.current.find((c) => c.id === cid);
        if (latest?.status === 'error') {
          showTempNotice('复合分析区块在出错分区自动暂停');
          break;
        }
      }
    },
    [runCellById, showTempNotice],
  );

  const handleInsertSubBlockInGroup = useCallback(
    (
      groupId: string,
      groupTitle: string,
      kind: 'code' | 'markdown',
      lang: TerminalCodeLabLanguage,
    ) => {
      const defaultSqlConnId =
        kind === 'code' && lang === 'sql'
          ? loadDataLabBaseProfile().defaultConnectionId || undefined
          : undefined;
      const newCell: CodeLabCell = {
        id: makeCodeLabCellId(),
        kind,
        language: lang,
        sqlConnectionId: defaultSqlConnId,
        source: '',
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
        groupId,
        groupTitle,
        groupCollapsed: false,
      };
      liveSourceMapRef.current.set(newCell.id, '');
      setCells((prev) => {
        let lastIdx = -1;
        for (let i = 0; i < prev.length; i += 1) {
          if (prev[i].groupId === groupId) lastIdx = i;
        }
        const insertAt = lastIdx >= 0 ? lastIdx + 1 : prev.length;
        const normalized = prev.map((c) =>
          c.groupId === groupId ? { ...c, groupCollapsed: false } : c,
        );
        return [
          ...normalized.slice(0, insertAt),
          newCell,
          ...normalized.slice(insertAt),
        ];
      });
      setDirty(true);
      setFocusedCellId(newCell.id);
      setEditingCellId(newCell.id);
      setHydratedCellIds((prev) => pushHydratedLru(prev, newCell.id));
      setInteractionMode('edit');
    },
    [],
  );

  const handleInsertFocusedDataCell = useCallback(
    (
      lang: TerminalCodeLabLanguage,
      source: string,
      autoRun: boolean,
      sqlConnectionId?: string,
      sqlAttachDbIds?: string[],
    ) => {
      if (!focusedGroupId) return;
      const groupTitle =
        cellsRef.current.find((cell) => cell.groupId === focusedGroupId)
          ?.groupTitle || '分析区块';
      const newCell: CodeLabCell = {
        id: makeCodeLabCellId(),
        kind: 'code',
        language: lang,
        source,
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
        sqlConnectionId,
        sqlAttachDbIds:
          lang === 'sql' && sqlAttachDbIds?.length ? sqlAttachDbIds : undefined,
        groupId: focusedGroupId,
        groupTitle,
        groupCollapsed: false,
      };
      liveSourceMapRef.current.set(newCell.id, source);
      setCells((previous) => {
        let lastIndex = -1;
        for (let index = 0; index < previous.length; index += 1) {
          if (previous[index].groupId === focusedGroupId) lastIndex = index;
        }
        return [
          ...previous.slice(0, lastIndex + 1),
          newCell,
          ...previous.slice(lastIndex + 1),
        ];
      });
      setDirty(true);
      setFocusedCellId(newCell.id);
      setEditingCellId(newCell.id);
      setHydratedCellIds((previous) => pushHydratedLru(previous, newCell.id));
      setInteractionMode('edit');
      if (autoRun) {
        requestAnimationFrame(() => void runCellById(newCell.id, false));
      }
    },
    [focusedGroupId, runCellById],
  );

  const handleRenameAnalysisBlock = useCallback(
    (groupId: string, nextTitle: string) => {
      setCells((prev) =>
        prev.map((c) =>
          c.groupId === groupId ? { ...c, groupTitle: nextTitle } : c,
        ),
      );
      setDirty(true);
    },
    [],
  );

  const handleToggleAnalysisBlockCollapse = useCallback((groupId: string) => {
    setCells((prev) => {
      const currCollapsed = prev.some(
        (c) => c.groupId === groupId && c.groupCollapsed,
      );
      return prev.map((c) =>
        c.groupId === groupId ? { ...c, groupCollapsed: !currCollapsed } : c,
      );
    });
    setDirty(true);
  }, []);

  const handleDeleteAnalysisBlock = useCallback(
    (groupId: string) => {
      let removedCellIds: string[] = [];
      setCells((prev) => {
        removedCellIds = prev
          .filter((c) => c.groupId === groupId)
          .map((c) => c.id);
        const remaining = prev.filter((c) => c.groupId !== groupId);
        if (remaining.length === 0) {
          return createStarterCodeLabCells('python');
        }
        return remaining;
      });
      cascadeDeleteLogicGraphForGroup(
        activeFileId ? 'file' : 'draft',
        activeFileId ?? tab.id,
        groupId,
        removedCellIds,
      );
      setDirty(true);
    },
    [activeFileId, tab.id],
  );

  const handleExportAnalysisBlock = useCallback(
    async (
      groupId: string,
      blockTitle: string,
      target: 'knowledge' | 'mindmap',
    ) => {
      const blockCells = getCellsWithLiveSources().filter(
        (c) => c.groupId === groupId,
      );
      if (blockCells.length === 0) return;
      const md = exportCodeLabToMarkdown(blockTitle, language, blockCells);
      if (target === 'mindmap') {
        if (bridge?.onAppendToMindmap) {
          const ok = await bridge.onAppendToMindmap({
            title: blockTitle,
            markdown: md,
          });
          showTempNotice(ok ? '已将复合分析区块追加到导图' : '追加导图失败');
        } else {
          await navigator.clipboard?.writeText(md);
          showTempNotice('已复制复合分析区块 Markdown');
        }
        return;
      }
      if (bridge?.onSaveMarkdownNote) {
        const ok = await bridge.onSaveMarkdownNote({
          title: blockTitle,
          category: '数据分析',
          source: md,
        });
        showTempNotice(ok ? '已将复合分析区块存入知识库' : '保存知识库失败');
      } else {
        await navigator.clipboard?.writeText(md);
        showTempNotice('已复制复合分析区块 Markdown');
      }
    },
    [bridge, getCellsWithLiveSources, language, showTempNotice],
  );

  useEffect(
    () => () => {
      if (focusExportTimerRef.current !== null) {
        window.clearTimeout(focusExportTimerRef.current);
      }
    },
    [],
  );

  const flashFocusExportFeedback = useCallback((label: string) => {
    setFocusExportFeedback(label);
    if (focusExportTimerRef.current !== null) {
      window.clearTimeout(focusExportTimerRef.current);
    }
    focusExportTimerRef.current = window.setTimeout(() => {
      setFocusExportFeedback(null);
      focusExportTimerRef.current = null;
    }, 2200);
  }, []);

  const handleExportCombinedCode = useCallback(
    async (
      groupId: string,
      blockTitle: string,
      scope: 'block' | 'notebook' | 'copy-block',
    ) => {
      const allLiveCells = getCellsWithLiveSources();
      const targetCells =
        scope === 'notebook'
          ? allLiveCells
          : allLiveCells.filter((c) => c.groupId === groupId);
      const exportTitle =
        scope === 'notebook'
          ? activeFileTitle.trim() || tab.title
          : blockTitle.trim() || activeFileTitle.trim() || tab.title;
      const result = assembleCombinedCodeExport(targetCells, {
        title: exportTitle,
        fallbackLanguage: language,
        prologueSource:
          language === 'c' || language === 'cpp' ? prologueSource : undefined,
        includeGroupBanners: scope === 'notebook',
      });

      if (scope === 'copy-block') {
        try {
          await navigator.clipboard?.writeText(result.content);
          flashFocusExportFeedback('已复制代码');
          showTempNotice(
            `已复制整合后的 ${result.regionCount} 个分区源码（.${result.extension}）`,
          );
        } catch {
          showTempNotice('复制整合源码失败');
        }
        return;
      }

      const blob = new Blob([result.content], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      flashFocusExportFeedback(`已导出 .${result.extension}`);
      showTempNotice(
        scope === 'notebook'
          ? `已整合导出整本源码：${result.filename}（${result.regionCount} 分区）`
          : `已整合导出源码：${result.filename}（${result.regionCount} 分区）`,
      );
    },
    [
      activeFileTitle,
      flashFocusExportFeedback,
      getCellsWithLiveSources,
      language,
      prologueSource,
      showTempNotice,
      tab.title,
    ],
  );

  const handleAddAnalysisBlock = useCallback(
    (kind: 'empty' | 'polyglot') => {
      const baseProf = loadDataLabBaseProfile();
      const blockCells =
        kind === 'polyglot'
          ? createPolyglotAnalysisTemplateCells()
          : createEmptyAnalysisBlockCells(
              `复合分析区块 #${
                buildNotebookRenderItems(cellsRef.current).filter(
                  (it) => it.kind === 'group',
                ).length + 1
              }`,
              baseProf.defaultConnectionId || undefined,
            );
      for (const c of blockCells) {
        liveSourceMapRef.current.set(c.id, c.source);
      }
      setCells((prev) => [...prev, ...blockCells]);
      setDirty(true);
      if (blockCells[0]) {
        setFocusedCellId(blockCells[0].id);
        setEditingCellId(blockCells[0].id);
        setHydratedCellIds((prev) => pushHydratedLru(prev, blockCells[0].id));
      }
      showTempNotice(
        kind === 'polyglot'
          ? '已新建多语言复合分析区块（SQL → Python → R → 结论）'
          : '已新建复合分析区块，可在块内自由嵌套 SQL / Python / R 分区',
      );
    },
    [showTempNotice],
  );

  const handleEditorBlur = useCallback((cellId: string) => {
    const cell = cellsRef.current.find((c) => c.id === cellId);
    if (cell?.kind === 'markdown') {
      setEditingCellId((curr) => (curr === cellId ? null : curr));
    }
  }, []);

  const handleEscapeCommandMode = useCallback((cellId: string) => {
    setInteractionMode('command');
    const cell = cellsRef.current.find((c) => c.id === cellId);
    if (cell?.kind === 'markdown') {
      setEditingCellId((curr) => (curr === cellId ? null : curr));
    }
    rootContainerRef.current?.focus();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      openDataExplorer: () => setLabTool('data'),
      focus: () => {
        rootContainerRef.current?.focus();
      },
      insertAndRunCell: (
        lang,
        source,
        autoRun = true,
        origin,
        sqlConnectionId,
        sqlResultVar,
        kind = 'code',
        groupId,
        groupTitle,
        sqlAttachDbIds,
      ) => {
        if (kind === 'code') {
          setLanguage(lang);
          if (lang === 'c' || lang === 'cpp') setShowPrologue(true);
        }
        const cleanGroupId = groupId?.trim() || undefined;
        const newCell: CodeLabCell = {
          id: makeCodeLabCellId(),
          kind,
          language: lang,
          source,
          stdinInput: '',
          executionCount: null,
          status: 'idle',
          outputs: [],
          origin,
          sqlConnectionId:
            kind === 'code' && lang === 'sql'
              ? (sqlConnectionId ?? '')
              : undefined,
          sqlResultVar:
            kind === 'code' && lang === 'sql'
              ? (sqlResultVar ?? '')
              : undefined,
          sqlAttachDbIds:
            kind === 'code' && lang === 'sql' && sqlAttachDbIds?.length
              ? sqlAttachDbIds
              : undefined,
          groupId: cleanGroupId,
          groupTitle: cleanGroupId
            ? groupTitle?.trim() || 'Agent 复合分析区块'
            : undefined,
        };
        liveSourceMapRef.current.set(newCell.id, source);
        setCells((prev) => {
          if (cleanGroupId) {
            let lastIdx = -1;
            for (let i = 0; i < prev.length; i += 1) {
              if (prev[i].groupId === cleanGroupId) lastIdx = i;
            }
            if (lastIdx >= 0) {
              return [
                ...prev.slice(0, lastIdx + 1),
                newCell,
                ...prev.slice(lastIdx + 1),
              ];
            }
          }
          return [...prev, newCell];
        });
        setDirty(true);
        setFocusedCellId(newCell.id);
        setEditingCellId(newCell.id);
        setHydratedCellIds((prev) => pushHydratedLru(prev, newCell.id));
        if (autoRun && kind === 'code') {
          requestAnimationFrame(() => {
            void runCellById(newCell.id, false);
          });
        }
      },
      setPythonRuntime: (runtime) => {
        void handleSwitchPythonRuntime(runtime);
      },
      setRRuntime: (rscriptPath) => {
        void handleSwitchRRuntime(rscriptPath);
      },
      loadSavedFile: (file) => {
        handleLoadSavedFile(file);
      },
      saveCurrentToCollection: (asNew = false) => {
        return handleSaveToCollection(asNew);
      },
      createNewNotebook: (nextLang, folder) => {
        handleCreateNewNotebook(nextLang, folder);
      },
      setCanvasViewMode: (mode) => {
        if (mode === 'script') {
          const liveCells = getCellsWithLiveSources();
          setCells(liveCells);
        }
        setCanvasViewMode(mode);
      },
      getCanvasViewMode: () => canvasViewMode,
      getActiveFileId: () => activeFileId,
      getNotebookTitle: () => activeFileTitle.trim() || tab.title,
      profileNotebook,
      stopNotebookProfile: () => {
        if (!profilingRef.current) return false;
        runAbortRef.current = true;
        for (const queryId of activeSqlQueryIdsRef.current.values()) {
          void terminalApi.cancelSql({ queryId }).catch(() => undefined);
        }
        return true;
      },
      getSourceNotebook: () => ({
        tabId: tab.id,
        fileId: activeFileId,
        title: activeFileTitle.trim() || tab.title,
        language,
        prologueSource:
          language === 'c' || language === 'cpp' ? prologueSource : undefined,
        cells: getCellsWithLiveSources(),
        executionContext: readExecutionContext(),
      }),
      getLiveNotebookSnapshot: (): CodeLabLiveNotebookSnapshot => {
        const liveCells = getCellsWithLiveSources();
        return {
          source: 'live',
          tabId: tab.id,
          fileId: activeFileId,
          title: activeFileTitle.trim() || tab.title,
          folder: activeFileFolder,
          language,
          cells: liveCells.map((c, idx) => ({
            cellId: c.id,
            index: idx + 1,
            kind: c.kind,
            language: c.language,
            status: c.status,
            executionCount: c.executionCount,
            groupId: c.groupId,
            groupTitle: c.groupTitle,
            sqlConnectionId: c.sqlConnectionId,
            sqlResultVar: c.sqlResultVar,
            source: c.source,
            outputs: summarizeCellOutputsForAgent(c.outputs),
          })),
        };
      },
      agentPushCell: async (
        request: CodeLabPushCellRequest,
      ): Promise<CodeLabMutationResult> => {
        const notebookTitle = activeFileTitle.trim() || tab.title;
        const kind = request.kind ?? 'code';
        const lang = request.language;
        if (kind === 'code') {
          setLanguage(lang);
          if (lang === 'c' || lang === 'cpp') setShowPrologue(true);
        }
        const cleanGroupId = request.groupId?.trim() || undefined;
        const existingGroupTitle = cleanGroupId
          ? cellsRef.current.find((c) => c.groupId === cleanGroupId)?.groupTitle
          : undefined;
        const resolvedGroupTitle = cleanGroupId
          ? request.groupTitle?.trim() ||
            existingGroupTitle ||
            'Agent 复合分析区块'
          : undefined;
        const newCell: CodeLabCell = {
          id: makeCodeLabCellId(),
          kind,
          language: lang,
          source: request.source,
          stdinInput: '',
          executionCount: null,
          status: 'idle',
          outputs: [],
          sqlConnectionId:
            kind === 'code' && lang === 'sql'
              ? (request.sqlConnectionId ?? '')
              : undefined,
          sqlResultVar:
            kind === 'code' && lang === 'sql'
              ? (request.sqlResultVar ?? '')
              : undefined,
          groupId: cleanGroupId,
          groupTitle: resolvedGroupTitle,
        };

        const currentCells = getCellsWithLiveSources();
        let insertIndex = currentCells.length;
        if (request.afterCellId) {
          const afterIdx = currentCells.findIndex(
            (c) => c.id === request.afterCellId,
          );
          if (afterIdx >= 0) insertIndex = afterIdx + 1;
        } else if (cleanGroupId) {
          let lastIdx = -1;
          for (let i = 0; i < currentCells.length; i += 1) {
            if (currentCells[i].groupId === cleanGroupId) lastIdx = i;
          }
          if (lastIdx >= 0) insertIndex = lastIdx + 1;
        }

        const nextCells = [
          ...currentCells.slice(0, insertIndex),
          newCell,
          ...currentCells.slice(insertIndex),
        ];
        liveSourceMapRef.current.set(newCell.id, newCell.source);
        cellsRef.current = nextCells;
        setCells(nextCells);
        setDirty(true);
        setFocusedCellId(newCell.id);
        setHydratedCellIds((prev) => pushHydratedLru(prev, newCell.id));

        const executedCells: CodeLabCellExecutionRecord[] = [];
        if (request.autoRun && kind === 'code') {
          await runCellById(newCell.id, false);
          const after = cellsRef.current.find((c) => c.id === newCell.id);
          if (after) {
            executedCells.push({
              cellId: after.id,
              index: insertIndex + 1,
              language: after.language,
              groupId: after.groupId,
              status: after.status,
              executionCount: after.executionCount,
              outputs: summarizeCellOutputsForAgent(after.outputs),
            });
          }
        }

        return {
          ok: true,
          notebookTitle,
          fileId: activeFileId,
          tabId: tab.id,
          cellId: newCell.id,
          cellIndex: insertIndex + 1,
          groupId: cleanGroupId,
          groupTitle: resolvedGroupTitle,
          ...(executedCells.length > 0 ? { executedCells } : {}),
          message:
            executedCells.length > 0
              ? `已向「${notebookTitle}」插入第 #${insertIndex + 1} 格并完成执行（${executedCells[0].status}）`
              : `已向「${notebookTitle}」插入第 #${insertIndex + 1} 格${resolvedGroupTitle ? `（区块：${resolvedGroupTitle}）` : ''}`,
        };
      },
      agentUpdateCell: async (
        request: CodeLabUpdateCellRequest,
      ): Promise<CodeLabMutationResult> => {
        const notebookTitle = activeFileTitle.trim() || tab.title;
        const currentCells = getCellsWithLiveSources();
        let targetIndex = -1;

        if (request.cellId) {
          targetIndex = currentCells.findIndex((c) => c.id === request.cellId);
        }
        if (targetIndex < 0 && request.cellIndex) {
          const idx = request.cellIndex - 1;
          if (idx >= 0 && idx < currentCells.length) targetIndex = idx;
        }
        if (targetIndex < 0 && request.groupId) {
          targetIndex = currentCells.findIndex((c) => {
            if (c.groupId !== request.groupId) return false;
            if (!request.matchLanguage) return true;
            if (request.matchLanguage === 'markdown') {
              return c.kind === 'markdown';
            }
            return c.kind === 'code' && c.language === request.matchLanguage;
          });
        }

        if (targetIndex < 0) {
          return {
            ok: false,
            notebookTitle,
            fileId: activeFileId,
            tabId: tab.id,
            message: `未在「${notebookTitle}」中找到目标单元格（当前共 ${currentCells.length} 格）。`,
            error: `未在「${notebookTitle}」中找到匹配的单元格，请先调用 datalab_read_notebook 核对 cellId / cellIndex / groupId。`,
          };
        }

        const existing = currentCells[targetIndex];
        const nextKind = request.kind ?? existing.kind;
        const nextLanguage = request.language ?? existing.language;
        const nextSource =
          request.source !== undefined ? request.source : existing.source;
        const nextGroupId =
          request.newGroupId !== undefined
            ? request.newGroupId || undefined
            : existing.groupId;
        const nextGroupTitle =
          nextGroupId !== undefined
            ? request.newGroupTitle?.trim() ||
              existing.groupTitle ||
              '复合分析区块'
            : undefined;

        const updatedCell: CodeLabCell = {
          ...existing,
          kind: nextKind,
          language: nextLanguage,
          source: nextSource,
          sqlConnectionId:
            nextKind === 'code' && nextLanguage === 'sql'
              ? (request.sqlConnectionId ?? existing.sqlConnectionId ?? '')
              : existing.sqlConnectionId,
          sqlResultVar:
            nextKind === 'code' && nextLanguage === 'sql'
              ? (request.sqlResultVar ?? existing.sqlResultVar ?? '')
              : existing.sqlResultVar,
          groupId: nextGroupId,
          groupTitle: nextGroupTitle,
        };

        const nextCells = currentCells.map((c, idx) =>
          idx === targetIndex ? updatedCell : c,
        );
        liveSourceMapRef.current.set(updatedCell.id, updatedCell.source);
        cellsRef.current = nextCells;
        setCells(nextCells);
        setDirty(true);
        setFocusedCellId(updatedCell.id);
        setHydratedCellIds((prev) => pushHydratedLru(prev, updatedCell.id));

        const executedCells: CodeLabCellExecutionRecord[] = [];
        if (request.autoRun && updatedCell.kind === 'code') {
          await runCellById(updatedCell.id, false);
          const after = cellsRef.current.find((c) => c.id === updatedCell.id);
          if (after) {
            executedCells.push({
              cellId: after.id,
              index: targetIndex + 1,
              language: after.language,
              groupId: after.groupId,
              status: after.status,
              executionCount: after.executionCount,
              outputs: summarizeCellOutputsForAgent(after.outputs),
            });
          }
        }

        return {
          ok: true,
          notebookTitle,
          fileId: activeFileId,
          tabId: tab.id,
          cellId: updatedCell.id,
          cellIndex: targetIndex + 1,
          groupId: updatedCell.groupId,
          groupTitle: updatedCell.groupTitle,
          ...(executedCells.length > 0 ? { executedCells } : {}),
          message:
            executedCells.length > 0
              ? `已原地更新「${notebookTitle}」第 #${targetIndex + 1} 格并执行完成（${executedCells[0].status}）`
              : `已原地更新「${notebookTitle}」第 #${targetIndex + 1} 格（${updatedCell.kind === 'markdown' ? 'MD' : updatedCell.language.toUpperCase()}）`,
        };
      },
      agentRunCell: async (
        request: CodeLabRunCellRequest,
      ): Promise<CodeLabMutationResult> => {
        const notebookTitle = activeFileTitle.trim() || tab.title;
        const currentCells = getCellsWithLiveSources();
        let targets: Array<{ cell: CodeLabCell; index: number }> = [];

        if (request.runAll) {
          targets = currentCells
            .map((cell, idx) => ({ cell, index: idx + 1 }))
            .filter(({ cell }) => cell.kind === 'code');
        } else if (request.groupId) {
          targets = currentCells
            .map((cell, idx) => ({ cell, index: idx + 1 }))
            .filter(
              ({ cell }) =>
                cell.groupId === request.groupId && cell.kind === 'code',
            );
        } else if (request.cellId) {
          const idx = currentCells.findIndex((c) => c.id === request.cellId);
          if (idx >= 0) targets = [{ cell: currentCells[idx], index: idx + 1 }];
        } else if (request.cellIndex) {
          const idx = request.cellIndex - 1;
          if (idx >= 0 && idx < currentCells.length) {
            targets = [{ cell: currentCells[idx], index: idx + 1 }];
          }
        }

        if (targets.length === 0) {
          return {
            ok: false,
            notebookTitle,
            fileId: activeFileId,
            tabId: tab.id,
            message: `未在「${notebookTitle}」中找到可运行的目标代码块。`,
            error: '未找到匹配的可运行单元格或复合分析区块。',
          };
        }

        const executedCells: CodeLabCellExecutionRecord[] = [];
        let hasError = false;
        for (const target of targets) {
          await runCellById(target.cell.id, false);
          const after = cellsRef.current.find((c) => c.id === target.cell.id);
          if (after) {
            if (after.status === 'error') hasError = true;
            executedCells.push({
              cellId: after.id,
              index: target.index,
              language: after.language,
              groupId: after.groupId,
              status: after.status,
              executionCount: after.executionCount,
              outputs: summarizeCellOutputsForAgent(after.outputs),
            });
          }
        }

        const first = targets[0];
        return {
          ok: !hasError,
          notebookTitle,
          fileId: activeFileId,
          tabId: tab.id,
          cellId: targets.length === 1 ? first.cell.id : undefined,
          cellIndex: targets.length === 1 ? first.index : undefined,
          groupId: request.groupId ?? first.cell.groupId,
          groupTitle: first.cell.groupTitle,
          executedCells,
          message: hasError
            ? `已执行「${notebookTitle}」中 ${executedCells.length} 个代码块，其中存在运行报错`
            : `已完成「${notebookTitle}」中 ${executedCells.length} 个代码块执行`,
        };
      },
      agentDeleteCell: async (
        request: CodeLabDeleteCellRequest,
      ): Promise<CodeLabMutationResult> => {
        const notebookTitle = activeFileTitle.trim() || tab.title;
        const currentCells = getCellsWithLiveSources();
        const idsToDelete = new Set<string>();

        if (request.groupId) {
          for (const c of currentCells) {
            if (c.groupId === request.groupId) idsToDelete.add(c.id);
          }
        } else if (request.cellId) {
          if (currentCells.some((c) => c.id === request.cellId)) {
            idsToDelete.add(request.cellId);
          }
        } else if (request.cellIndex) {
          const target = currentCells[request.cellIndex - 1];
          if (target) idsToDelete.add(target.id);
        }

        if (idsToDelete.size === 0) {
          return {
            ok: false,
            notebookTitle,
            fileId: activeFileId,
            tabId: tab.id,
            message: `未在「${notebookTitle}」中找到要删除的单元格。`,
            error: '未找到匹配的 cellId / cellIndex / groupId。',
          };
        }

        for (const id of idsToDelete) {
          liveSourceMapRef.current.delete(id);
        }
        const remaining = currentCells.filter((c) => !idsToDelete.has(c.id));
        const nextCells =
          remaining.length > 0
            ? remaining
            : createStarterCodeLabCells(language);
        for (const c of nextCells) {
          if (!liveSourceMapRef.current.has(c.id)) {
            liveSourceMapRef.current.set(c.id, c.source);
          }
        }
        cellsRef.current = nextCells;
        setCells(nextCells);
        setDirty(true);
        if (nextCells[0]) {
          setFocusedCellId(nextCells[0].id);
        }

        return {
          ok: true,
          notebookTitle,
          fileId: activeFileId,
          tabId: tab.id,
          groupId: request.groupId,
          deletedCount: idsToDelete.size,
          message: `已从「${notebookTitle}」删除 ${idsToDelete.size} 个单元格`,
        };
      },
      hasUnsavedChanges: () => dirty,
      getScreenText: (maxLines = 80) => {
        const lines: string[] = [];
        for (const c of getCellsWithLiveSources()) {
          if (c.kind === 'markdown') continue;
          lines.push(
            `[${c.language.toUpperCase()} In[${c.executionCount ?? ' '}]]:`,
          );
          lines.push(c.source);
          for (const out of c.outputs) {
            if (out.kind === 'stream' || out.kind === 'text') {
              lines.push(out.text);
            } else if (out.kind === 'error') {
              lines.push(`[ERROR] ${out.message}`);
            }
          }
        }
        const joined = lines.join('\n').split('\n');
        return joined.slice(-maxLines).join('\n');
      },
      getLastErrorText: () => {
        const snapshot = getCellsWithLiveSources();
        for (let i = snapshot.length - 1; i >= 0; i -= 1) {
          const cell = snapshot[i];
          const errOut = cell.outputs.find((o) => o.kind === 'error');
          if (errOut && errOut.kind === 'error') {
            return `语言: ${cell.language}\n代码:\n${cell.source}\n报错:\n${errOut.message}`;
          }
        }
        return '';
      },
    }),
    [
      activeFileFolder,
      activeFileId,
      activeFileTitle,
      dirty,
      canvasViewMode,
      getCellsWithLiveSources,
      handleCreateNewNotebook,
      handleLoadSavedFile,
      language,
      prologueSource,
      profileNotebook,
      readExecutionContext,
      tab.id,
      tab.title,
      handleSaveToCollection,
      handleSwitchPythonRuntime,
      handleSwitchRRuntime,
      runCellById,
    ],
  );

  // Command Mode + Ctrl/Cmd+S hotkeys
  const handleContainerKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      handleSaveToCollection(false);
      return;
    }

    if (interactionMode === 'edit') return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.closest('.cm-editor'))
    ) {
      return;
    }

    const idx = cells.findIndex((c) => c.id === focusedCellId);
    if (event.key === 'j' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = cells[Math.min(cells.length - 1, Math.max(0, idx + 1))];
      if (next) setFocusedCellId(next.id);
    } else if (event.key === 'k' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = cells[Math.max(0, idx - 1)];
      if (prev) setFocusedCellId(prev.id);
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      setInteractionMode('edit');
      setEditingCellId(focusedCellId);
      setHydratedCellIds((prev) => pushHydratedLru(prev, focusedCellId));
    } else if (event.key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      void runCellById(focusedCellId, true);
    } else if (event.key === 'a') {
      event.preventDefault();
      insertCell('above', 'code');
    } else if (event.key === 'b') {
      event.preventDefault();
      insertCell('below', 'code');
    } else if (event.key === 'm') {
      event.preventDefault();
      setCells((prev) =>
        prev.map((c) =>
          c.id === focusedCellId ? { ...c, kind: 'markdown' } : c,
        ),
      );
      setDirty(true);
    } else if (event.key === 'y') {
      event.preventDefault();
      setCells((prev) =>
        prev.map((c) => (c.id === focusedCellId ? { ...c, kind: 'code' } : c)),
      );
      setDirty(true);
    } else if (event.key === 'd') {
      const now = Date.now();
      if (now - lastDKeyTimeRef.current < 450) {
        deleteCellById(focusedCellId);
        lastDKeyTimeRef.current = 0;
      } else {
        lastDKeyTimeRef.current = now;
      }
    }
  };

  const handleExportIpynb = () => {
    const liveCells = getCellsWithLiveSources();
    const docTitle = activeFileTitle.trim() || tab.title;
    const content = serializeIpynbJson(liveCells, language, docTitle, {
      executionContext: readExecutionContext(),
      prologueSource:
        language === 'c' || language === 'cpp' ? prologueSource : undefined,
    });
    const blob = new Blob([content], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docTitle.replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.ipynb`;
    a.click();
    URL.revokeObjectURL(url);
    showTempNotice('已导出标准 .ipynb 文件');
  };

  const handleExportScriptFile = () => {
    const liveCells = getCellsWithLiveSources();
    const ext =
      language === 'cpp'
        ? 'cpp'
        : language === 'c'
          ? 'c'
          : language === 'sql'
            ? 'sql'
            : language === 'r'
              ? 'R'
              : 'py';
    const docTitle = activeFileTitle.trim() || tab.title;
    const scriptText = assembleFullScriptSource(
      liveCells,
      language,
      prologueSource,
    );
    const blob = new Blob([scriptText], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docTitle.replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    showTempNotice(`已导出完整 .${ext} 源码文件`);
  };

  const handleExportMarkdownNote = async () => {
    const liveCells = getCellsWithLiveSources();
    const docTitle = activeFileTitle.trim() || tab.title;
    const md = exportCodeLabToMarkdown(docTitle, language, liveCells);
    if (bridge?.onSaveMarkdownNote) {
      const ok = await bridge.onSaveMarkdownNote({
        title: `${docTitle} 实验笔记`,
        category: '代码实验',
        source: md,
      });
      showTempNotice(ok ? '已写入 Seamind 知识库' : '保存知识库失败');
    } else {
      await navigator.clipboard?.writeText(md);
      showTempNotice('已复制 Markdown 实验笔记到剪贴板');
    }
  };

  const handleExportNotebookToMindmap = async () => {
    const liveCells = getCellsWithLiveSources();
    const docTitle = activeFileTitle.trim() || tab.title;
    const md = exportCodeLabToMarkdown(docTitle, language, liveCells);
    if (bridge?.onAppendToMindmap) {
      const ok = await bridge.onAppendToMindmap({
        title: `${docTitle} 实验结论`,
        markdown: md,
      });
      showTempNotice(
        ok ? '已将实验结论与代码追加到思维导图' : '追加思维导图失败',
      );
    } else {
      await navigator.clipboard?.writeText(md);
      showTempNotice('已复制导图分支 Markdown 到剪贴板');
    }
  };

  // Lazy computation: zero cost while editing cells in notebook mode
  const assembledFullScript = useMemo(() => {
    if (canvasViewMode !== 'script') return '';
    return assembleFullScriptSource(cells, language, prologueSource);
  }, [canvasViewMode, cells, language, prologueSource]);

  const activeEnvObj = useMemo(
    () => pythonEnvs.find((e) => e.pythonPath === selectedPyRuntime),
    [pythonEnvs, selectedPyRuntime],
  );
  const activeREnvObj = useMemo(
    () => rEnvs.find((e) => e.rscriptPath === selectedRRuntime) ?? rEnvs[0],
    [rEnvs, selectedRRuntime],
  );

  const filteredVariables = useMemo(() => {
    const q = varFilter.trim().toLowerCase();
    if (!q) return variables;
    return variables.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.typeName.toLowerCase().includes(q) ||
        v.preview.toLowerCase().includes(q),
    );
  }, [varFilter, variables]);

  const inferShortEnvName = useCallback((rawPath: string) => {
    const clean = rawPath.trim().replace(/[\\/]+$/, '');
    if (!clean) return '';
    const parts = clean.split(/[\\/]/).filter(Boolean);
    const last = parts[parts.length - 1] ?? '';
    if (/^(python|rscript)(\.exe)?$/i.test(last)) {
      const parent = parts[parts.length - 2] ?? '';
      if (/^(scripts|bin|x64)$/i.test(parent)) {
        const grand = parts[parts.length - 3] ?? '';
        return /^(bin)$/i.test(grand)
          ? (parts[parts.length - 4] ?? parent)
          : grand || parent;
      }
      return parent || last;
    }
    return last;
  }, []);

  const renderItems = useMemo(() => buildNotebookRenderItems(cells), [cells]);
  const focusedBlock = renderItems.find(
    (item) => item.kind === 'group' && item.groupId === focusedGroupId,
  );
  const focusedBlockTitle =
    focusedBlock?.kind === 'group' ? focusedBlock.title : '分析区块';
  const focusedCharts = useMemo(
    () => (focusedGroupId ? collectAnalysisCharts(cells, focusedGroupId) : []),
    [cells, focusedGroupId],
  );
  const focusedBlockSqlConnId = useMemo(() => {
    if (focusedBlock?.kind === 'group') {
      const sqlCellWithConn = focusedBlock.cells.find(
        (c) => c.cell.language === 'sql' && c.cell.sqlConnectionId,
      );
      if (sqlCellWithConn?.cell.sqlConnectionId) {
        return sqlCellWithConn.cell.sqlConnectionId;
      }
    }
    return effectiveDbConnections[0]?.id || OFFLINE_ER_CONNECTION_ID;
  }, [effectiveDbConnections, focusedBlock]);
  const focusErTab = useMemo<TerminalTab>(
    () => ({
      id: `${tab.id}:analysis-er`,
      title: '数据库 ER 逻辑图',
      kind: 'lab',
      labMode: 'er',
      shell: tab.shell,
      cwd: tab.cwd,
      erConnectionId: focusedBlockSqlConnId,
      status: 'ready',
      createdAt: tab.createdAt,
    }),
    [focusedBlockSqlConnId, tab.createdAt, tab.cwd, tab.id, tab.shell],
  );
  const focusAgentTab = useMemo<TerminalTab>(
    () => ({
      id: `${tab.id}:analysis-agent`,
      title: '分析区块 Agent',
      kind: 'agent',
      shell: tab.shell,
      cwd: tab.cwd,
      agentEngine: 'hybrid',
      status: 'ready',
      createdAt: tab.createdAt,
    }),
    [tab.id, tab.shell, tab.cwd, tab.createdAt],
  );
  const focusPaneAccessor = useMemo<PaneReaderAccessor | undefined>(
    () =>
      paneAccessor
        ? {
            ...paneAccessor,
            pushToCodeLab: (lang, source, autoRun) =>
              handleInsertFocusedDataCell(lang, source, autoRun ?? true),
          }
        : undefined,
    [paneAccessor, handleInsertFocusedDataCell],
  );
  const exitAnalysisFocus = useCallback(() => {
    const priorDock = focusReturnLogicDockRef.current;
    focusReturnLogicDockRef.current = null;
    focusLogicHydratedKeyRef.current = null;
    setFocusedGroupId(null);

    const ownerPrefix = makeLogicGraphOwnerKey(
      activeFileId ? 'file' : 'draft',
      activeFileId ?? tab.id,
    );
    if (priorDock?.open) {
      openLogicGraphDock({
        ownerKind: priorDock.ownerKind,
        ownerId: priorDock.ownerId,
        tabId: priorDock.tabId,
        title: priorDock.title,
        cells: getCellsWithLiveSources(),
        scope: priorDock.scope,
        scopeGroupId: priorDock.scopeGroupId,
        scopeCellId: priorDock.scopeCellId,
      });
    } else {
      const liveDock = getLogicGraphDockState();
      if (
        liveDock.open &&
        (liveDock.tabId === tab.id || liveDock.ownerPrefix === ownerPrefix)
      ) {
        closeLogicGraphDock();
      }
    }

    requestAnimationFrame(() => {
      if (cellsScrollRef.current) {
        cellsScrollRef.current.scrollTop = focusReturnScrollRef.current;
      }
      if (focusReturnCellRef.current) {
        setFocusedCellId(focusReturnCellRef.current);
      }
      rootContainerRef.current?.focus();
    });
  }, [activeFileId, getCellsWithLiveSources, tab.id]);
  const enterAnalysisFocus = useCallback(
    (groupId: string) => {
      focusReturnScrollRef.current = cellsScrollRef.current?.scrollTop ?? 0;
      focusReturnCellRef.current = focusedCellId;
      if (!focusedGroupId) {
        const liveDock = getLogicGraphDockState();
        const ownerPrefix = makeLogicGraphOwnerKey(
          activeFileId ? 'file' : 'draft',
          activeFileId ?? tab.id,
        );
        const isOpenForThisTab =
          liveDock.open &&
          (liveDock.tabId === tab.id || liveDock.ownerPrefix === ownerPrefix);
        focusReturnLogicDockRef.current = isOpenForThisTab
          ? {
              open: true,
              ownerKind: liveDock.ownerKind,
              ownerId: liveDock.ownerId,
              tabId: liveDock.tabId,
              title: liveDock.title,
              scope: liveDock.scope,
              scopeGroupId: liveDock.scopeGroupId,
              scopeCellId: liveDock.scopeCellId,
            }
          : null;
      }
      focusLogicHydratedKeyRef.current = null;
      setFocusAgentMounted(true);
      setFocusTopTab('agent');
      setFocusBottomTab('logic');
      setFocusedGroupId(groupId);
      requestAnimationFrame(() => {
        if (cellsScrollRef.current) cellsScrollRef.current.scrollTop = 0;
      });
    },
    [activeFileId, focusedCellId, focusedGroupId, tab.id],
  );
  const getAnalysisContext = useCallback((): string | null => {
    if (!focusedGroupId) return null;
    const groupCells = getCellsWithLiveSources().filter(
      (cell) => cell.groupId === focusedGroupId,
    );
    if (!groupCells.length) return null;
    const parts = [
      `分析区块：${groupCells[0].groupTitle || focusedBlockTitle}`,
      `笔记本：${activeFileTitle}`,
      `数据源：${effectiveMountedFiles.map((file) => `${file.alias} (${file.format})`).join('、') || '无'}`,
      ...groupCells.map((cell, index) => {
        const outputs = summarizeCellOutputsForAgent(cell.outputs)
          .join('\n')
          .slice(0, 1200);
        return [
          `[${index + 1}] ${cell.kind === 'markdown' ? 'MD' : cell.language.toUpperCase()} · ${cell.status}`,
          cell.source.slice(0, 2400),
          outputs ? `输出摘要：\n${outputs}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }),
    ];
    return parts.join('\n\n').slice(0, 14000);
  }, [
    focusedGroupId,
    getCellsWithLiveSources,
    focusedBlockTitle,
    activeFileTitle,
    effectiveMountedFiles,
  ]);
  useEffect(() => {
    if (focusedGroupId && !focusedBlock) exitAnalysisFocus();
  }, [focusedGroupId, focusedBlock, exitAnalysisFocus]);
  useEffect(() => {
    if (!focusedGroupId) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        exitAnalysisFocus();
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [focusedGroupId, exitAnalysisFocus]);

  const kernelSummary = useMemo(() => {
    if (language === 'c') {
      return {
        tag: 'C',
        label: cCompilerReady === false ? 'GCC 不可用' : 'GCC',
        tone: cCompilerReady === false ? 'warn' : 'ready',
      };
    }
    if (language === 'cpp') {
      return {
        tag: 'C++',
        label: cCompilerReady === false ? 'G++ 不可用' : 'G++',
        tone: cCompilerReady === false ? 'warn' : 'ready',
      };
    }
    if (language === 'sql') {
      const hasDuck = pythonEnvs.some((e) => e.hasDuckdb);
      return {
        tag: 'SQL',
        label: hasDuck ? 'DuckDB / DB' : 'SQLite / DB',
        tone: isAnyRunning ? 'busy' : 'ready',
      };
    }
    if (language === 'r') {
      const rName =
        activeREnvObj?.label ||
        (selectedRRuntime
          ? `${inferShortEnvName(selectedRRuntime)} (自动激活)`
          : '未指定 R 基座');
      return {
        tag: 'R',
        label: rName,
        tone:
          !activeREnvObj && !selectedRRuntime
            ? 'warn'
            : isAnyRunning
              ? 'busy'
              : rKernelId
                ? 'ready'
                : 'idle',
      };
    }
    if (selectedPyRuntime === 'pyodide') {
      return {
        tag: 'Python',
        label: 'Pyodide',
        tone: isAnyRunning ? 'busy' : 'ready',
      };
    }
    const pyEnvShort = inferShortEnvName(selectedPyRuntime);
    return {
      tag: 'Python',
      label:
        activeEnvObj?.label ||
        (pyEnvShort ? `${pyEnvShort} (自动激活)` : 'Local Python'),
      tone:
        isAnyRunning || localKernelStarting
          ? 'busy'
          : localKernelStartError
            ? 'warn'
            : localKernelId
              ? 'ready'
              : 'idle',
    };
  }, [
    activeEnvObj?.label,
    activeREnvObj,
    cCompilerReady,
    inferShortEnvName,
    isAnyRunning,
    language,
    localKernelId,
    localKernelStarting,
    localKernelStartError,
    pythonEnvs,
    rKernelId,
    selectedPyRuntime,
    selectedRRuntime,
  ]);

  const isLocalPythonRuntime =
    language === 'python' && selectedPyRuntime !== 'pyodide';
  const kernelStateLabel =
    isLocalPythonRuntime && localKernelStarting
      ? '启动中'
      : isLocalPythonRuntime && localKernelStartError
        ? '启动失败'
        : kernelSummary.tone === 'busy'
          ? '运行中'
          : kernelSummary.tone === 'warn'
            ? '不可用'
            : kernelSummary.tone === 'idle'
              ? '未启动'
              : '就绪';
  const kernelStatusTitle =
    isLocalPythonRuntime && localKernelStartError
      ? `Python 内核启动失败：${localKernelStartError}`
      : `切换语言与计算内核环境 · ${kernelStateLabel}`;

  const supportsVarsDrawer = language === 'python' || language === 'r';
  const logicDock = useLogicGraphDockState();
  const [locateHighlight, setLocateHighlight] = useState<{
    cellId: string;
    startLine: number;
    endLine: number;
    pulseId: number;
    focusEditor?: boolean;
    label?: string;
    kind?: string;
    mode: 'selected';
    scroll: boolean;
  } | null>(null);
  const [hoverHighlight, setHoverHighlight] = useState<{
    cellId: string;
    startLine: number;
    endLine: number;
    pulseId: number;
    label?: string;
    kind?: string;
    mode: 'hover';
    scroll: false;
  } | null>(null);
  const logicRightStackRef = useRef<HTMLDivElement>(null);
  const currentLogicOwnerKind = activeFileId ? 'file' : 'draft';
  const currentLogicOwnerId = activeFileId ?? tab.id;
  const currentLogicOwnerKey = makeLogicGraphOwnerKey(
    currentLogicOwnerKind,
    currentLogicOwnerId,
  );
  const isLogicDockOpenForThisTab =
    logicDock.open &&
    (logicDock.tabId === tab.id ||
      logicDock.ownerPrefix === currentLogicOwnerKey);
  const hasSavedLogicGraph = activeFileId
    ? hasLogicGraphForFile(activeFileId)
    : false;
  const effectiveHostSlot = resolveLogicGraphHostSlot({
    universalSplitWithLabPrimary,
    workspaceDrawerOpen,
    codelabFocusModeOpen: Boolean(focusedGroupId),
    codelabPinnedOpen: Boolean(pinnedCell && pinnedCell.outputs.length > 0),
  });

  // Debounced, digest-gated live cell sync into the Logic Graph dock (zero typing jank)
  useEffect(() => {
    if (!isLogicDockOpenForThisTab) return;
    const timer = window.setTimeout(() => {
      const liveCells = getCellsWithLiveSources();
      syncLogicGraphLiveCells(
        tab.id,
        currentLogicOwnerKey,
        activeFileTitle,
        liveCells,
      );
    }, 260);
    return () => window.clearTimeout(timer);
  }, [
    activeFileTitle,
    cells,
    currentLogicOwnerKey,
    getCellsWithLiveSources,
    isLogicDockOpenForThisTab,
    tab.id,
  ]);

  // Ensure composite block logic graph is automatically hydrated once when entering
  // Focus Mode or switching back to the Logic tab (without hijacking manual cell scopes/deletes)
  useEffect(() => {
    if (!focusedGroupId || focusBottomTab !== 'logic') return;
    const hydrateKey = `${focusedGroupId}:${currentLogicOwnerKey}`;
    if (focusLogicHydratedKeyRef.current === hydrateKey) return;
    focusLogicHydratedKeyRef.current = hydrateKey;
    const liveDock = getLogicGraphDockState();
    const sameGroupAlreadyOpen =
      liveDock.open &&
      (liveDock.tabId === tab.id ||
        liveDock.ownerPrefix === currentLogicOwnerKey) &&
      liveDock.scope === 'group' &&
      liveDock.scopeGroupId === focusedGroupId;
    if (sameGroupAlreadyOpen) return;
    const liveCells = getCellsWithLiveSources();
    openLogicGraphDock({
      ownerKind: currentLogicOwnerKind,
      ownerId: currentLogicOwnerId,
      tabId: tab.id,
      title: focusedBlockTitle || activeFileTitle,
      cells: liveCells,
      scope: 'group',
      scopeGroupId: focusedGroupId,
      scopeCellId: null,
    });
  }, [
    activeFileTitle,
    currentLogicOwnerId,
    currentLogicOwnerKind,
    currentLogicOwnerKey,
    focusBottomTab,
    focusedBlockTitle,
    focusedGroupId,
    getCellsWithLiveSources,
    tab.id,
  ]);

  // Listen for Graph Canvas -> CodeMirror 6 persistent selection highlight & hover preview
  useEffect(() => {
    return subscribeLocateCodeAnchor((payload) => {
      if (
        payload.tabId !== tab.id &&
        payload.ownerPrefix !== currentLogicOwnerKey
      ) {
        return;
      }
      if (payload.mode === 'clear') {
        setLocateHighlight(null);
        setHoverHighlight(null);
        return;
      }
      if (payload.mode === 'hover') {
        if (!payload.cellId) {
          setHoverHighlight(null);
          return;
        }
        setHoverHighlight({
          cellId: payload.cellId,
          startLine: payload.startLine,
          endLine: payload.endLine,
          pulseId: payload.pulseId,
          label: payload.label,
          kind: payload.kind,
          mode: 'hover',
          scroll: false,
        });
        return;
      }

      const targetCell = cellsRef.current.find((c) => c.id === payload.cellId);
      // Unfold collapsed composite block and disable results-only hiding so code is visible
      if (targetCell?.groupId) {
        const gid = targetCell.groupId;
        setBlockResultsOnly((prev) =>
          prev[gid] ? { ...prev, [gid]: false } : prev,
        );
        if (targetCell.groupCollapsed) {
          setCells((prev) =>
            prev.map((c) =>
              c.groupId === gid ? { ...c, groupCollapsed: false } : c,
            ),
          );
        }
      }
      setHoverHighlight(null);
      setCanvasViewMode('notebook');
      setFocusedCellId(payload.cellId);
      setHydratedCellIds((prev) => pushHydratedLru(prev, payload.cellId));
      setLocateHighlight({
        cellId: payload.cellId,
        startLine: payload.startLine,
        endLine: payload.endLine,
        pulseId: payload.pulseId,
        focusEditor: payload.focusEditor,
        label: payload.label,
        kind: payload.kind,
        mode: 'selected',
        scroll: payload.scroll ?? true,
      });

      // For Markdown cells (which do not mount CodeLabEditor in preview mode), scroll the cell card itself cleanly
      if (!targetCell || targetCell.kind === 'markdown') {
        window.requestAnimationFrame(() => {
          const scroller = cellsScrollRef.current;
          const cellEl = scroller?.querySelector<HTMLElement>(
            `[data-cell-id="${payload.cellId}"]`,
          );
          cellEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      }
    });
  }, [currentLogicOwnerKey, tab.id]);

  const handleOpenLogicGraph = useCallback(
    (
      scope: 'file' | 'group' | 'cell',
      targetId?: string,
      customTitle?: string,
    ) => {
      const liveCells = getCellsWithLiveSources();
      if (
        isLogicDockOpenForThisTab &&
        logicDock.scope === scope &&
        (scope === 'file' ||
          (scope === 'group' && logicDock.scopeGroupId === targetId) ||
          (scope === 'cell' && logicDock.scopeCellId === targetId))
      ) {
        closeLogicGraphDock();
        return;
      }
      openLogicGraphDock({
        ownerKind: currentLogicOwnerKind,
        ownerId: currentLogicOwnerId,
        tabId: tab.id,
        title: customTitle?.trim() || activeFileTitle,
        cells: liveCells,
        scope,
        scopeGroupId: scope === 'group' ? (targetId ?? null) : null,
        scopeCellId: scope === 'cell' ? (targetId ?? null) : null,
      });
    },
    [
      activeFileTitle,
      currentLogicOwnerId,
      currentLogicOwnerKind,
      getCellsWithLiveSources,
      isLogicDockOpenForThisTab,
      logicDock.scope,
      logicDock.scopeCellId,
      logicDock.scopeGroupId,
      tab.id,
    ],
  );

  const handleCursorLineChange = useCallback(
    (cellId: string, line: number, selection?: readonly [number, number]) => {
      reportCodeCursorPosition(tab.id, cellId, line, selection);
    },
    [tab.id],
  );
  const bottomDrawerOpen = replOpen || (showVars && supportsVarsDrawer);
  const activeBottomTab: 'console' | 'vars' = !supportsVarsDrawer
    ? 'console'
    : showVars && (!replOpen || bottomDrawerTab === 'vars')
      ? 'vars'
      : 'console';
  const [availableFolders, setAvailableFolders] = useState<string[]>(() =>
    loadCodeLabFolders(),
  );

  useEffect(() => {
    const syncFolders = () => {
      setAvailableFolders(loadCodeLabFolders());
    };
    window.addEventListener(CODELAB_COLLECTION_EVENT, syncFolders);
    return () => {
      window.removeEventListener(CODELAB_COLLECTION_EVENT, syncFolders);
    };
  }, []);

  const appearance = useCodeLabAppearance();
  const appearanceVars = useMemo(
    () => buildCodeLabAppearanceCssVars(appearance, theme),
    [appearance, theme],
  );
  const mergedRootStyle = useMemo(
    () => ({ ...appearanceVars, ...style }),
    [appearanceVars, style],
  );
  const runningCellsCount = useMemo(
    () => cells.filter((c) => c.status === 'running').length,
    [cells],
  );

  return (
    <div
      ref={rootContainerRef}
      tabIndex={0}
      data-editor-theme={appearance.themePreset}
      data-cell-radius={appearance.cellRadius}
      data-cl-quiet-chrome={appearance.quietCellHeaders ? '1' : '0'}
      data-cl-prompt-style={appearance.jupyterPromptStyle}
      data-cl-density={appearance.cellDensity}
      className={`codelab-root${active ? '' : ' is-hidden-pane'}${isFocused ? ' is-focused' : ''}${isSplitView ? ' is-split-view' : ''}${focusedGroupId ? ' is-analysis-focus' : ''}`}
      style={
        {
          ...mergedRootStyle,
          '--analysis-left': `${focusLeftRatio}%`,
        } as React.CSSProperties
      }
      onPointerDownCapture={() => onFocusPane?.()}
      onFocusCapture={() => onFocusPane?.()}
      onKeyDown={handleContainerKeyDown}
    >
      {appearance.customCss.trim() ? (
        <style data-codelab-custom-css="true">{appearance.customCss}</style>
      ) : null}
      {/* Single-Row Document-Centric Notebook Toolbar */}
      <header className="codelab-toolbar" aria-label="代码实验室控制栏">
        {/* File location, title and save state */}
        <div className="codelab-toolbar-left">
          <div className="codelab-popover-wrap" ref={folderMenuRef}>
            <button
              type="button"
              className="codelab-crumb-folder"
              onClick={() => setShowFolderMenu((v) => !v)}
              aria-expanded={showFolderMenu}
              aria-haspopup="menu"
              title="切换归档目录"
            >
              <DevelopmentFileIcon
                name={activeFileFolder}
                kind="folder"
                size={14}
              />
              <span>{activeFileFolder}</span>
              <LabChevronDownIcon size={10} />
            </button>
            {showFolderMenu && (
              <div className="codelab-popover-menu is-left" role="menu">
                <div className="codelab-popover-head">笔记本目录</div>
                {availableFolders.map((folder) => (
                  <button
                    key={folder}
                    type="button"
                    role="menuitemradio"
                    aria-checked={activeFileFolder === folder}
                    className={activeFileFolder === folder ? 'is-active' : ''}
                    onClick={() => {
                      setActiveFileFolder(folder);
                      setDirty(true);
                      setShowFolderMenu(false);
                    }}
                  >
                    <span>{folder}</span>
                    {activeFileFolder === folder && <LabCheckIcon size={11} />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="codelab-crumb-slash" aria-hidden="true">
            /
          </span>

          {editingTitle ? (
            <input
              type="text"
              className="codelab-crumb-input"
              value={activeFileTitle}
              autoFocus
              onChange={(e) => {
                setActiveFileTitle(e.target.value);
                setDirty(true);
              }}
              onBlur={() => setEditingTitle(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') {
                  setEditingTitle(false);
                }
              }}
              placeholder="输入实验文件名…"
              aria-label="当前代码实验文件名"
            />
          ) : (
            <button
              type="button"
              className="codelab-crumb-title"
              onClick={() => setEditingTitle(true)}
              title="点击重命名当前实验文件"
            >
              <CodeLanguageIcon
                language={language}
                size={14}
                className="cl-lang-icon"
              />
              <span>{activeFileTitle || '未命名实验'}</span>
            </button>
          )}

          <button
            type="button"
            className={`codelab-save-dot-btn${dirty ? ' is-dirty' : ''}`}
            onClick={() => handleSaveToCollection(false)}
            title={
              dirty
                ? '有未保存更改 · 点击存入代码库 (Ctrl+S)'
                : activeFileId
                  ? '已归档至代码库 (Ctrl+S 覆盖保存)'
                  : '点击归档保存至代码库 (Ctrl+S)'
            }
            aria-label={
              dirty
                ? '有未保存更改，点击保存当前实验到代码库'
                : '保存当前实验到代码库'
            }
          >
            {dirty && <span className="cl-save-pip" aria-hidden="true" />}
            <LabSaveIcon size={11.5} />
            <span>{dirty ? '保存' : activeFileId ? '已保存' : '保存'}</span>
          </button>
          {active &&
            activeFileId &&
            bridge?.onOpenDocument &&
            bridge.documents && (
              <EditorNoteLinks
                fileId={activeFileId}
                documents={bridge.documents}
                onOpen={bridge.onOpenDocument}
              />
            )}
          {!activeFileId && !dirty && (
            <span className="codelab-save-state" role="status">
              未归档
            </span>
          )}
        </div>

        {/* Primary execution & cell insertion */}
        <div className="codelab-toolbar-center">
          <button
            type="button"
            className="codelab-tool-btn is-primary"
            onClick={() => void runCellById(focusedCellId, false)}
            disabled={isAnyRunning && canvasViewMode === 'notebook'}
            title="运行当前选中格 (Ctrl+Enter)"
          >
            <LabPlayIcon size={11.5} />
            <span>运行当前格</span>
          </button>
          <div className="cl-toolbar-split-group">
            {isAnyRunning ? (
              <button
                type="button"
                className="codelab-tool-btn is-danger cl-split-main"
                onClick={handleInterruptExecution}
                title="中断当前执行"
              >
                <LabStopIcon size={11} />
                <span>停止</span>
              </button>
            ) : (
              <button
                type="button"
                className="codelab-tool-btn cl-split-main"
                onClick={() => void handleRunAll()}
                title="从上到下依次运行全部代码格"
              >
                <LabPlayAllIcon size={11.5} />
                <span>运行全部</span>
              </button>
            )}
            <details className="codelab-insert-menu codelab-run-range-menu">
              <summary
                className="codelab-tool-btn cl-split-caret"
                title="选择运行范围"
                aria-label="选择运行范围"
              >
                <LabChevronDownIcon size={10} />
              </summary>
              <div className="codelab-insert-options">
                <button
                  type="button"
                  onClick={(event) => {
                    void handleRunRange('through');
                    event.currentTarget
                      .closest('details')
                      ?.removeAttribute('open');
                  }}
                >
                  运行至当前格
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    void handleRunRange('below');
                    event.currentTarget
                      .closest('details')
                      ?.removeAttribute('open');
                  }}
                >
                  从当前格运行到末尾
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    handleGoToNextError();
                    event.currentTarget
                      .closest('details')
                      ?.removeAttribute('open');
                  }}
                >
                  跳转下一处错误
                </button>
              </div>
            </details>
          </div>

          <span className="codelab-tool-sep" aria-hidden="true" />

          <details className="codelab-insert-menu">
            <summary
              className="codelab-tool-btn"
              title="在当前格下方添加单元格或插入常用代码片段"
            >
              <LabPlusIcon size={12} />
              <span>添加单元格</span>
              <LabChevronDownIcon size={10} />
            </summary>
            <div className="codelab-insert-options is-wide">
              <div className="codelab-insert-group-head">新建单元格</div>
              <button
                type="button"
                onClick={(event) => {
                  insertCell('below', 'code', 'python');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <CodeLanguageIcon language="python" size={14} /> Python 代码格
              </button>
              <button
                type="button"
                onClick={(event) => {
                  insertCell('below', 'code', 'sql');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <CodeLanguageIcon language="sql" size={14} /> SQL 查询格
              </button>
              <button
                type="button"
                onClick={(event) => {
                  insertCell('below', 'code', 'r');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <CodeLanguageIcon language="r" size={14} /> R 语言代码格
              </button>
              <button
                type="button"
                onClick={(event) => {
                  insertCell('below', 'code', language === 'cpp' ? 'cpp' : 'c');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <CodeLanguageIcon
                  language={language === 'cpp' ? 'cpp' : 'c'}
                  size={14}
                />{' '}
                C / C++ 代码格
              </button>
              <button
                type="button"
                onClick={(event) => {
                  insertCell('below', 'markdown');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <CodeLanguageIcon language="markdown" size={14} /> Markdown
                笔记格
              </button>
              <button
                type="button"
                onClick={(event) => {
                  handleAddAnalysisBlock('empty');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <LabCellsIcon size={13} /> 新建复合分析区块（嵌套多语言）
              </button>
              <button
                type="button"
                onClick={(event) => {
                  handleAddAnalysisBlock('polyglot');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                <LabCellsIcon size={13} /> 多语言分析流水线示例 (SQL→Py→R)
              </button>

              <div className="codelab-popover-sep" />
              <div className="codelab-insert-group-head">
                常用代码片段 ({DEFAULT_CODELAB_SNIPPETS.length})
              </div>
              {DEFAULT_CODELAB_SNIPPETS.map((snip) => (
                <button
                  key={snip.id}
                  type="button"
                  className="codelab-insert-snippet-btn"
                  title={snip.description}
                  onClick={(event) => {
                    handleInsertSnippetCell(snip.language, snip.code);
                    event.currentTarget
                      .closest('details')
                      ?.removeAttribute('open');
                  }}
                >
                  <span
                    className={`terminal-rail-lang-badge is-${snip.language}`}
                  >
                    {snip.language === 'cpp'
                      ? 'CPP'
                      : snip.language.toUpperCase()}
                  </span>
                  <span className="codelab-insert-snippet-title">
                    {snip.title}
                  </span>
                </button>
              ))}
            </div>
          </details>
        </div>

        {/* Runtime, width toggle, bottom drawer toggle and More menu */}
        <div className="codelab-toolbar-right">
          <div className="codelab-popover-wrap" ref={kernelMenuRef}>
            <button
              type="button"
              className={`codelab-kernel-trigger is-${kernelSummary.tone}`}
              onClick={() => setShowKernelMenu((v) => !v)}
              aria-expanded={showKernelMenu}
              aria-haspopup="menu"
              title={kernelStatusTitle}
              aria-label={`${kernelSummary.tag} ${kernelSummary.label}，切换内核`}
            >
              <span
                className={`codelab-kernel-dot is-${kernelSummary.tone}`}
                aria-hidden="true"
              />
              <span className="codelab-kernel-lang">{kernelSummary.tag}</span>
              <span className="codelab-kernel-name">{kernelSummary.label}</span>
              <span className="codelab-kernel-state" aria-live="polite">
                {kernelStateLabel}
              </span>
              <LabChevronDownIcon size={10} />
            </button>

            {showKernelMenu && (
              <div
                className="codelab-popover-menu codelab-kernel-menu"
                role="menu"
              >
                <div className="codelab-popover-head">计算语言</div>
                <div className="codelab-kernel-lang-tabs is-five-way">
                  {(['python', 'sql', 'r', 'c', 'cpp'] as const).map(
                    (langOpt) => (
                      <button
                        key={langOpt}
                        type="button"
                        className={language === langOpt ? 'is-active' : ''}
                        onClick={() => handleSwitchLanguage(langOpt)}
                      >
                        {langOpt === 'python'
                          ? 'PY'
                          : langOpt === 'sql'
                            ? 'SQL'
                            : langOpt === 'r'
                              ? 'R'
                              : langOpt === 'c'
                                ? 'C'
                                : 'C++'}
                      </button>
                    ),
                  )}
                </div>

                {language === 'python' ? (
                  <>
                    <div className="codelab-popover-head">
                      Anaconda / Python 运行时内核
                    </div>
                    {isLocalPythonRuntime && localKernelStartError && (
                      <div className="codelab-kernel-info-row" role="alert">
                        <span className="codelab-kernel-dot is-warn" />
                        <span>{localKernelStartError}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={selectedPyRuntime === 'pyodide'}
                      className={`codelab-kernel-option${selectedPyRuntime === 'pyodide' ? ' is-active' : ''}`}
                      onClick={() => {
                        void handleSwitchPythonRuntime('pyodide');
                        setShowKernelMenu(false);
                      }}
                    >
                      <div className="codelab-kernel-opt-main">
                        <strong>Pyodide · WebAssembly 沙盒</strong>
                        <span>零配置隔离运行 · 支持数值计算</span>
                      </div>
                      {selectedPyRuntime === 'pyodide' && (
                        <LabCheckIcon size={12} />
                      )}
                    </button>
                    {pythonEnvs.map((env) => {
                      const pkgs = [
                        env.hasPandas ? 'pd' : '',
                        env.hasDuckdb ? 'duckdb' : '',
                        env.hasPyarrow ? 'pyarrow' : '',
                        env.hasNumpy ? 'np' : '',
                        env.hasMatplotlib ? 'plt' : '',
                      ].filter(Boolean);
                      const isSelected = selectedPyRuntime === env.pythonPath;
                      return (
                        <button
                          key={env.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          className={`codelab-kernel-option${isSelected ? ' is-active' : ''}`}
                          onClick={() => {
                            void handleSwitchPythonRuntime(env.pythonPath);
                            setShowKernelMenu(false);
                          }}
                        >
                          <div className="codelab-kernel-opt-main">
                            <strong>
                              {env.label}
                              {env.version ? ` v${env.version}` : ''}
                            </strong>
                            <span>
                              {pkgs.length > 0
                                ? pkgs.join(' · ')
                                : env.pythonPath}
                            </span>
                          </div>
                          {isSelected && <LabCheckIcon size={12} />}
                        </button>
                      );
                    })}
                    <div className="codelab-popover-sep" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowKernelMenu(false);
                        void handleResetPythonKernel();
                      }}
                    >
                      <LabResetIcon size={12} />
                      <span>
                        {isLocalPythonRuntime && localKernelStartError
                          ? '重试启动 Python 内核'
                          : '重置 Python 内核变量空间'}
                      </span>
                    </button>
                  </>
                ) : language === 'r' ? (
                  <>
                    <div className="codelab-popover-head">R 语言运行时内核</div>
                    {rEnvs.length === 0 ? (
                      <div className="codelab-kernel-info-row">
                        <span className="codelab-kernel-dot is-warn" />
                        <span>
                          未检测到 Rscript，请在左侧「环境」面板添加 R 路径
                        </span>
                      </div>
                    ) : (
                      rEnvs.map((env) => {
                        const pkgs = [
                          env.hasTidyverse ? 'tidyverse' : '',
                          env.hasGgplot2 ? 'ggplot2' : '',
                          env.hasDataTable ? 'data.table' : '',
                          env.hasArrow ? 'arrow' : '',
                          env.hasDuckdb ? 'duckdb' : '',
                        ].filter(Boolean);
                        const isSelected = selectedRRuntime === env.rscriptPath;
                        return (
                          <button
                            key={env.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isSelected}
                            className={`codelab-kernel-option${isSelected ? ' is-active' : ''}`}
                            onClick={() => {
                              void handleSwitchRRuntime(env.rscriptPath);
                              setShowKernelMenu(false);
                            }}
                          >
                            <div className="codelab-kernel-opt-main">
                              <strong>
                                {env.label}
                                {env.version ? ` v${env.version}` : ''}
                              </strong>
                              <span>
                                {pkgs.length > 0
                                  ? pkgs.join(' · ')
                                  : env.rscriptPath}
                              </span>
                            </div>
                            {isSelected && <LabCheckIcon size={12} />}
                          </button>
                        );
                      })
                    )}
                    <div className="codelab-popover-sep" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowKernelMenu(false);
                        void handleResetRKernel();
                      }}
                    >
                      <LabResetIcon size={12} />
                      <span>重置 R 内核变量空间</span>
                    </button>
                  </>
                ) : language === 'sql' ? (
                  <>
                    <div className="codelab-popover-head">SQL 数据引擎</div>
                    <div className="codelab-kernel-info-row">
                      <span className="codelab-kernel-dot is-ready" />
                      <span>
                        已挂载 {effectiveMountedFiles.length} 个数据文件 ·{' '}
                        {effectiveDbConnections.length} 个数据库连接
                      </span>
                    </div>
                    <div className="codelab-kernel-info-row">
                      <span>
                        可在每个 SQL
                        单元格顶部选择目标数据库或本地文件模式，并指定变量名直接注入
                        Python
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="codelab-popover-head">本地编译工具链</div>
                    <div className="codelab-kernel-info-row">
                      <span
                        className={`codelab-kernel-dot is-${cCompilerReady === false ? 'warn' : 'ready'}`}
                      />
                      <span>
                        {cCompilerReady === false
                          ? cCompilerError || '未检测到本地 GCC/G++'
                          : '本地 GCC / G++ 编译链路就绪'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPrologue((s) => !s);
                        setShowKernelMenu(false);
                      }}
                    >
                      <LabCodeIcon size={12} />
                      <span>
                        {showPrologue
                          ? '收起 #include 前置格'
                          : '展开 #include 前置格'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <DataTools
            className="codelab-tool-btn"
            active={labTool === 'data'}
            toggle={() =>
              setLabTool((tool) => (tool === 'data' ? null : 'data'))
            }
            disabled={isAnyRunning}
          />
          {canvasViewMode === 'notebook' && (
            <CellDependencies
              panel={dependencyPanel}
              open={dependenciesOpen}
              setOpen={(open) => setLabTool(open ? 'dependencies' : null)}
              className="codelab-tool-btn"
              active={active}
              cells={cells}
              readCells={getCellsWithLiveSources}
              busy={isAnyRunning || profilingRef.current}
              identity={tab.id + ':' + activeFileId + ':' + selectedPyRuntime}
              focus={setFocusedCellId}
              run={async (id) => {
                if (activeCellRunsRef.current || profilingRef.current)
                  return false;
                let ok = false;
                await runCellById(
                  id,
                  false,
                  undefined,
                  undefined,
                  undefined,
                  (success) => {
                    ok = success;
                  },
                );
                return ok && !runAbortRef.current;
              }}
            />
          )}
          <button
            type="button"
            className={`codelab-tool-btn codelab-logic-graph-btn${isLogicDockOpenForThisTab ? ' is-active' : ''}`}
            onClick={() => handleOpenLogicGraph('file')}
            aria-pressed={isLogicDockOpenForThisTab}
            title="展开/收起交互式代码逻辑图（无右栏时停靠右侧，已有右栏时自动切分为下窗口）"
          >
            <LabGraphIcon size={12} />
            <span>逻辑图</span>
            {hasSavedLogicGraph && !isLogicDockOpenForThisTab && (
              <span className="cl-bound-dot" aria-label="已绑定逻辑图" />
            )}
          </button>

          {/* Unified Institutional Jupyter Settings & Display Popover */}
          <div className="codelab-popover-wrap" ref={settingsMenuRef}>
            <button
              type="button"
              className={`codelab-icon-only-btn${showSettingsMenu ? ' is-active' : ''}`}
              onClick={() => setShowSettingsMenu((v) => !v)}
              aria-expanded={showSettingsMenu}
              aria-haspopup="dialog"
              aria-label="实验本视图与设置"
              title="视图布局、变量检查器、机构 Jupyter 样式与快捷键"
            >
              <LabSettingsIcon size={13.5} />
            </button>
            {showSettingsMenu && (
              <div
                className="codelab-popover-menu cl-settings-popover"
                role="dialog"
                aria-label="实验本设置"
              >
                <div className="codelab-popover-head">画布与视图</div>
                <div className="cl-settings-row">
                  <span className="cl-settings-label">页面宽度</span>
                  <div className="cl-settings-seg">
                    <button
                      type="button"
                      className={!fullWidth ? 'is-active' : ''}
                      onClick={() => setFullWidth(false)}
                    >
                      标准
                    </button>
                    <button
                      type="button"
                      className={fullWidth ? 'is-active' : ''}
                      onClick={() => setFullWidth(true)}
                    >
                      全宽
                    </button>
                  </div>
                </div>
                <div className="cl-settings-row">
                  <span className="cl-settings-label">编辑模式</span>
                  <div className="cl-settings-seg">
                    <button
                      type="button"
                      className={
                        canvasViewMode === 'notebook' ? 'is-active' : ''
                      }
                      onClick={() => setCanvasViewMode('notebook')}
                    >
                      单元格
                    </button>
                    <button
                      type="button"
                      className={canvasViewMode === 'script' ? 'is-active' : ''}
                      onClick={() => {
                        setCells(getCellsWithLiveSources());
                        setCanvasViewMode('script');
                      }}
                    >
                      源码
                    </button>
                  </div>
                </div>
                {supportsVarsDrawer && (
                  <button
                    type="button"
                    className={`cl-settings-toggle-row${showVars && activeBottomTab === 'vars' ? ' is-on' : ''}`}
                    onClick={() => {
                      if (bottomDrawerOpen && activeBottomTab === 'vars') {
                        setShowVars(false);
                        setReplOpen(false);
                      } else {
                        setBottomDrawerTab('vars');
                        setShowVars(true);
                      }
                    }}
                  >
                    <span className="cl-settings-toggle-main">
                      <LabVarsIcon size={12} />
                      <span>底部变量检查器 ({variables.length})</span>
                    </span>
                    <span className="cl-settings-pill">
                      {showVars && activeBottomTab === 'vars'
                        ? '已开启'
                        : '关闭'}
                    </span>
                  </button>
                )}
                {(language === 'c' || language === 'cpp') && (
                  <button
                    type="button"
                    className={`cl-settings-toggle-row${showPrologue ? ' is-on' : ''}`}
                    onClick={() => setShowPrologue((s) => !s)}
                  >
                    <span>#include 前置定义格</span>
                    <span className="cl-settings-pill">
                      {showPrologue ? '展开' : '收起'}
                    </span>
                  </button>
                )}

                <div className="codelab-popover-sep" />
                <div className="codelab-popover-head">机构 Jupyter 样式</div>
                <div className="cl-settings-row">
                  <span className="cl-settings-label">提示符栏</span>
                  <div className="cl-settings-seg">
                    <button
                      type="button"
                      className={
                        appearance.jupyterPromptStyle === 'jupyter'
                          ? 'is-active'
                          : ''
                      }
                      onClick={() =>
                        patchCodeLabAppearance({
                          jupyterPromptStyle: 'jupyter',
                        })
                      }
                    >
                      In [n]:
                    </button>
                    <button
                      type="button"
                      className={
                        appearance.jupyterPromptStyle === 'compact'
                          ? 'is-active'
                          : ''
                      }
                      onClick={() =>
                        patchCodeLabAppearance({
                          jupyterPromptStyle: 'compact',
                        })
                      }
                    >
                      [n]
                    </button>
                  </div>
                </div>
                <div className="cl-settings-row">
                  <span className="cl-settings-label">排版密度</span>
                  <div className="cl-settings-seg">
                    <button
                      type="button"
                      className={
                        appearance.cellDensity === 'institutional'
                          ? 'is-active'
                          : ''
                      }
                      onClick={() =>
                        patchCodeLabAppearance({
                          cellDensity: 'institutional',
                          cellRadius: 'sharp',
                        })
                      }
                    >
                      机构紧凑
                    </button>
                    <button
                      type="button"
                      className={
                        appearance.cellDensity === 'comfortable'
                          ? 'is-active'
                          : ''
                      }
                      onClick={() =>
                        patchCodeLabAppearance({
                          cellDensity: 'comfortable',
                          cellRadius: 'soft',
                        })
                      }
                    >
                      舒适阅读
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className={`cl-settings-toggle-row${appearance.quietCellHeaders ? ' is-on' : ''}`}
                  onClick={() =>
                    patchCodeLabAppearance({
                      quietCellHeaders: !appearance.quietCellHeaders,
                    })
                  }
                >
                  <span>静谧单元格头（悬停显示操作）</span>
                  <span className="cl-settings-pill">
                    {appearance.quietCellHeaders ? '开' : '关'}
                  </span>
                </button>
                <button
                  type="button"
                  className={`cl-settings-toggle-row${appearance.showLineNumbers ? ' is-on' : ''}`}
                  onClick={() =>
                    patchCodeLabAppearance({
                      showLineNumbers: !appearance.showLineNumbers,
                    })
                  }
                >
                  <span>显示代码行号</span>
                  <span className="cl-settings-pill">
                    {appearance.showLineNumbers ? '开' : '关'}
                  </span>
                </button>
                <button
                  type="button"
                  className={`cl-settings-toggle-row${appearance.wordWrap ? ' is-on' : ''}`}
                  onClick={() =>
                    patchCodeLabAppearance({ wordWrap: !appearance.wordWrap })
                  }
                >
                  <span>长行自动折行</span>
                  <span className="cl-settings-pill">
                    {appearance.wordWrap ? '开' : '关'}
                  </span>
                </button>
                <button
                  type="button"
                  className="cl-settings-toggle-row"
                  onClick={() => setShowThemeStudioInSettings((v) => !v)}
                >
                  <span>代码主题、字体与字号</span>
                  <span className="cl-settings-pill">
                    {showThemeStudioInSettings ? '收起 ▴' : '展开 ▾'}
                  </span>
                </button>
                {showThemeStudioInSettings && (
                  <div className="cl-settings-theme-embed">
                    <CodeLabAppearancePanel onNotify={showTempNotice} />
                  </div>
                )}

                <div className="codelab-popover-sep" />
                <div className="codelab-popover-head">快捷键速查</div>
                <div className="cl-settings-shortcuts">
                  <span>
                    <kbd>Shift+Enter</kbd> 运行并下移
                  </span>
                  <span>
                    <kbd>Ctrl+Enter</kbd> 运行当前格
                  </span>
                  <span>
                    <kbd>Esc</kbd> 命令模式 · <kbd>J/K</kbd> 移动
                  </span>
                  <span>
                    <kbd>A/B</kbd> 插格 · <kbd>DD</kbd> 删除
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="codelab-popover-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className={`codelab-icon-only-btn${showExportMenu ? ' is-active' : ''}`}
              onClick={() => setShowExportMenu((v) => !v)}
              aria-expanded={showExportMenu}
              aria-haspopup="menu"
              aria-label="更多操作与导出"
              title="视图、多开、导入导出与维护"
            >
              <LabMoreIcon size={14} />
            </button>
            {showExportMenu && (
              <div className="codelab-popover-menu" role="menu">
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    const next =
                      canvasViewMode === 'notebook' ? 'script' : 'notebook';
                    if (next === 'script') {
                      setCells(getCellsWithLiveSources());
                    }
                    setCanvasViewMode(next);
                  }}
                >
                  {canvasViewMode === 'notebook'
                    ? '切换至完整源码视图'
                    : '返回交互单元格视图'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    setEditingTitle(true);
                  }}
                >
                  重命名实验本
                </button>
                {onOpenSyncView && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      onOpenSyncView();
                    }}
                  >
                    新建同步视图（右侧分屏）
                  </button>
                )}
                {onDuplicateNotebook && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      const saved = handleSaveToCollection(false);
                      if (saved) {
                        onDuplicateNotebook(saved);
                      }
                    }}
                  >
                    复制实验本（新文档 · 独立内核）
                  </button>
                )}
                <div className="codelab-popover-sep" />
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    handleSaveToCollection(true);
                  }}
                >
                  另存为代码库新文件
                </button>
                {onImportFiles && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      onImportFiles(activeFileFolder);
                    }}
                  >
                    导入外部文件或文件夹…
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    fileInputRef.current?.click();
                  }}
                >
                  用 .ipynb 替换当前笔记内容…
                </button>
                <div className="codelab-popover-sep" />
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    handleExportIpynb();
                  }}
                >
                  导出标准 .ipynb 文件
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    handleExportScriptFile();
                  }}
                >
                  导出完整源码 (.
                  {language === 'cpp' ? 'cpp' : language === 'c' ? 'c' : 'py'})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    void handleExportMarkdownNote();
                  }}
                >
                  写入知识库 Markdown 笔记
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    void handleExportNotebookToMindmap();
                  }}
                >
                  追加实验结论到当前思维导图
                </button>
                <div className="codelab-popover-sep" />
                {language === 'python' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void handleResetPythonKernel();
                    }}
                  >
                    重置 Python 内核状态
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    handleClearAllOutputs();
                  }}
                >
                  清空全部单元格输出
                </button>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".ipynb,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                try {
                  const imported = parseIpynbJson(String(reader.result ?? ''));
                  liveSourceMapRef.current = new Map(
                    imported.cells.map((c) => [c.id, c.source]),
                  );
                  setLanguage(imported.language);
                  if (imported.prologueSource !== undefined) {
                    setPrologueSource(imported.prologueSource);
                  }
                  setCells(imported.cells);
                  setDirty(true);
                  if (imported.cells[0]) {
                    setFocusedCellId(imported.cells[0].id);
                    setHydratedCellIds([imported.cells[0].id]);
                  }
                  showTempNotice(`已导入 ${imported.cells.length} 个实验格`);
                } catch {
                  showTempNotice('解析 .ipynb JSON 失败');
                }
              };
              reader.readAsText(file);
              e.target.value = '';
            }}
          />
        </div>
      </header>

      {notice && (
        <div className="codelab-notice-strip" role="status">
          {notice}
        </div>
      )}

      {dependenciesOpen && (
        <div className="dl-panel-slot" ref={setDependencyPanel} />
      )}
      {labTool === 'data' && (
        <DataPanel
          key={executionSessionId + ':' + selectedPyRuntime}
          visible={active}
          close={() => setLabTool(null)}
          provider={bridge?.provider}
          origin={`实验本 ${activeFileId ?? tab.id} · 单元格 ${focusedCellId}`}
          ensureKernel={ensureLocalPythonKernel}
          kernelId={localKernelId}
          sessionId={executionSessionId}
          files={effectiveMountedFiles}
          connections={effectiveDbConnections}
          locked={!!boundContext}
          unavailable={
            selectedPyRuntime === 'pyodide'
              ? '请先切换到本地 Python 环境。'
              : undefined
          }
          insertPython={(code) => {
            setCanvasViewMode('notebook');
            handleInsertSnippetCell('python', code);
          }}
          insertSql={(code, id, resultName) => {
            setCanvasViewMode('notebook');
            handleInsertSnippetCell('sql', code, id, resultName);
          }}
          saveNote={
            bridge?.onSaveMarkdownNote &&
            ((title, source) =>
              bridge.onSaveMarkdownNote!({
                title,
                source,
                category: '数据分析',
              }))
          }
        />
      )}
      {/* Main Notebook / Script Stage + Dedicated Right Pinned Output Panel */}
      <div
        className="codelab-main-area"
        style={
          labTool === 'data' || dependenciesOpen
            ? { display: 'none' }
            : undefined
        }
      >
        <div className="codelab-cells-scroll" ref={cellsScrollRef}>
          <div
            className={`codelab-paper-column${fullWidth || isSplitView ? ' is-full-width' : ''}`}
          >
            {canvasViewMode === 'script' ? (
              <div className="codelab-script-view">
                <div className="codelab-script-head">
                  <div className="codelab-script-title">
                    <span className="codelab-script-lang-pill">
                      {language.toUpperCase()}
                    </span>
                    <strong>{activeFileTitle}</strong>
                    <span className="codelab-script-meta">
                      {cells.length} 格 ·{' '}
                      {assembledFullScript.split('\n').length} 行
                    </span>
                  </div>
                  <div className="codelab-script-actions">
                    <button
                      type="button"
                      className="codelab-tool-btn"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(assembledFullScript)
                          .then(() => {
                            setCopiedScript(true);
                            showTempNotice('已复制完整汇编源码');
                            window.setTimeout(
                              () => setCopiedScript(false),
                              1400,
                            );
                          });
                      }}
                    >
                      {copiedScript ? (
                        <LabCheckIcon size={12} />
                      ) : (
                        <LabCopyIcon size={12} />
                      )}
                      <span>{copiedScript ? '已复制' : '复制源码'}</span>
                    </button>
                    <button
                      type="button"
                      className="codelab-tool-btn"
                      onClick={handleExportScriptFile}
                    >
                      导出 .
                      {language === 'cpp'
                        ? 'cpp'
                        : language === 'c'
                          ? 'c'
                          : 'py'}
                    </button>
                    <button
                      type="button"
                      className="codelab-tool-btn is-primary"
                      onClick={() => handleSaveToCollection(false)}
                    >
                      <LabSaveIcon size={12} />
                      <span>归档</span>
                    </button>
                    <button
                      type="button"
                      className="codelab-tool-btn"
                      onClick={() => setCanvasViewMode('notebook')}
                    >
                      <LabCellsIcon size={12} />
                      <span>返回实验本</span>
                    </button>
                  </div>
                </div>
                <pre className="codelab-script-pre">
                  <code>{assembledFullScript}</code>
                </pre>
              </div>
            ) : (
              <>
                {/* C/C++ Shared Prologue Header Strip */}
                {showPrologue && (language === 'c' || language === 'cpp') && (
                  <section className="codelab-prologue-box">
                    <div className="codelab-prologue-head">
                      <span>
                        SHARED PROLOGUE · {language === 'cpp' ? 'C++' : 'C'}{' '}
                        公共头文件与辅助声明
                      </span>
                      <button
                        type="button"
                        className="codelab-ghost-icon-btn"
                        onClick={() => setShowPrologue(false)}
                        title="收起前置定义"
                      >
                        <LabCloseIcon size={11} />
                      </button>
                    </div>
                    <textarea
                      className="codelab-prologue-input"
                      rows={4}
                      value={prologueSource}
                      onChange={(e) => {
                        setPrologueSource(e.target.value);
                        setDirty(true);
                      }}
                      spellCheck={false}
                    />
                  </section>
                )}

                {/* Paper-Stream Memoized Cells & Nested Composite Analysis Blocks */}
                <div className="codelab-cell-stream">
                  {renderItems.map((item) => {
                    if (item.kind === 'single') {
                      const { cell, index } = item;
                      return (
                        <CodeLabCellRow
                          key={cell.id}
                          cell={cell}
                          index={index}
                          totalCells={cells.length}
                          isFocused={cell.id === focusedCellId}
                          isEditing={editingCellId === cell.id}
                          hydrated={
                            cell.id === focusedCellId ||
                            editingCellId === cell.id ||
                            hydratedSet.has(cell.id)
                          }
                          theme={theme}
                          canSendToShell={Boolean(onSendToShellPane)}
                          canSendToAgent={Boolean(onSendToAgentPane)}
                          liveSourceMapRef={liveSourceMapRef}
                          onSelectCell={handleSelectCell}
                          onRequestHydrate={handleRequestHydrate}
                          onCommitSource={handleCommitCellSource}
                          onChangeLanguage={handleChangeCellLanguage}
                          onChangeStdin={handleChangeCellStdin}
                          dbConnections={effectiveDbConnections}
                          onChangeSqlConfig={handleChangeCellSqlConfig}
                          onCancelSqlCell={handleCancelSqlCell}
                          onChangeSqlPage={handleChangeSqlPage}
                          onToggleMarkdownEdit={handleToggleMarkdownEdit}
                          onStartMarkdownEdit={handleStartMarkdownEdit}
                          onEditorFocus={handleEditorFocus}
                          onEditorBlur={handleEditorBlur}
                          onRunCell={runCellById}
                          onEscapeCommandMode={handleEscapeCommandMode}
                          onSendToShell={handleSendCellToShellById}
                          onSendToAgent={handleSendCellToAgentById}
                          onMoveCell={handleMoveCell}
                          onDeleteCell={deleteCellById}
                          onDuplicateCell={handleDuplicateCell}
                          onInsertCellBelow={handleInsertCellBelowById}
                          onExportCellToStudy={(cellId, target) => {
                            void handleExportCellToStudy(cellId, target);
                          }}
                          onOpenCellLogicGraph={(cellId) =>
                            handleOpenLogicGraph('cell', cellId)
                          }
                          highlightRange={
                            hoverHighlight?.cellId === cell.id
                              ? hoverHighlight
                              : locateHighlight?.cellId === cell.id
                                ? locateHighlight
                                : null
                          }
                          onCursorLineChange={handleCursorLineChange}
                          onClearOutputs={handleClearCellOutputs}
                          onZoomImage={setZoomedImageSrc}
                          onChangeCellParams={handleChangeCellParams}
                          onInspectBusVar={setInspectedBusVar}
                          onPinOutput={(cellId) => {
                            setPinnedCellId((current) =>
                              current === cellId ? null : cellId,
                            );
                          }}
                          pinnedOutputCellId={pinnedCellId}
                        />
                      );
                    }

                    const isResultsOnly = Boolean(
                      blockResultsOnly[item.groupId],
                    );
                    const blockHasRunning = item.cells.some(
                      (c) => c.cell.status === 'running',
                    );
                    const blockHasError = item.cells.some(
                      (c) => c.cell.status === 'error',
                    );
                    const chartCount = item.cells.reduce(
                      (acc, c) =>
                        acc +
                        c.cell.outputs.filter(
                          (o) =>
                            o.kind === 'image/png' ||
                            o.kind === 'image/svg+xml',
                        ).length,
                      0,
                    );
                    const langTags = Array.from(
                      new Set(
                        item.cells.map((c) =>
                          c.cell.kind === 'markdown'
                            ? 'MD'
                            : c.cell.language.toUpperCase(),
                        ),
                      ),
                    );

                    return (
                      <section
                        key={item.groupId}
                        className={`codelab-analysis-block${item.collapsed ? ' is-collapsed' : ''}${blockHasRunning ? ' is-running' : ''}${blockHasError ? ' is-error' : ''}${focusedGroupId === item.groupId ? ' is-analysis-focus-target' : ''}`}
                      >
                        <header className="codelab-ablock-head">
                          <div className="codelab-ablock-head-left">
                            <button
                              type="button"
                              className="codelab-ablock-collapse-btn"
                              onClick={() =>
                                handleToggleAnalysisBlockCollapse(item.groupId)
                              }
                              title={
                                item.collapsed
                                  ? '展开复合分析区块'
                                  : '折叠复合分析区块'
                              }
                              aria-expanded={!item.collapsed}
                            >
                              <LabChevronDownIcon size={11} />
                            </button>

                            {editingGroupId === item.groupId ? (
                              <input
                                type="text"
                                className="codelab-ablock-title-input"
                                value={item.title}
                                autoFocus
                                onChange={(e) =>
                                  handleRenameAnalysisBlock(
                                    item.groupId,
                                    e.target.value,
                                  )
                                }
                                onBlur={() => setEditingGroupId(null)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === 'Escape') {
                                    setEditingGroupId(null);
                                  }
                                }}
                                aria-label="复合分析区块标题"
                              />
                            ) : (
                              <button
                                type="button"
                                className="codelab-ablock-title-btn"
                                onClick={() => setEditingGroupId(item.groupId)}
                                title="点击重命名本次分析区块"
                              >
                                {item.title}
                              </button>
                            )}

                            <div className="cl-ablock-stack-meta">
                              {langTags.map((tag) => (
                                <span key={tag} className="cl-ablock-lang-chip">
                                  <CodeLanguageIcon
                                    language={tag}
                                    size={13}
                                    className="cl-lang-icon"
                                  />
                                  <span>{tag}</span>
                                </span>
                              ))}
                              <span>
                                {item.cells.length} 分区
                                {chartCount > 0 ? ` · ${chartCount} 图` : ''}
                              </span>
                            </div>
                          </div>

                          <div className="codelab-ablock-actions">
                            <button
                              type="button"
                              className="cl-ablock-btn is-primary"
                              disabled={isAnyRunning}
                              onClick={() =>
                                void handleRunAnalysisBlock(item.groupId)
                              }
                              title="按顺序自动激活虚拟环境并串行运行块内全部语言分区"
                            >
                              <LabPlayIcon size={10.5} />
                              <span>运行整块</span>
                            </button>
                            {focusedGroupId === item.groupId && (
                              <div className="cl-ablock-export-split">
                                <button
                                  type="button"
                                  className={`cl-ablock-btn cl-ablock-export-main${focusExportFeedback ? ' is-exported' : ''}`}
                                  onClick={() =>
                                    void handleExportCombinedCode(
                                      item.groupId,
                                      item.title,
                                      'block',
                                    )
                                  }
                                  title="一键整合当前全屏内所有分区代码并导出为单个源码文件"
                                >
                                  {focusExportFeedback ? (
                                    <LabCheckIcon size={11} />
                                  ) : (
                                    <LabDownloadIcon size={11} />
                                  )}
                                  <span>
                                    {focusExportFeedback ?? '导出代码'}
                                  </span>
                                </button>
                                <CodeLabDropdown
                                  align="right"
                                  menuMinWidth={210}
                                  triggerClassName="cl-ablock-btn cl-ablock-export-caret"
                                  triggerTitle="更多代码导出范围（整本全部区块 / 复制整合源码）"
                                  triggerAriaLabel="更多代码导出选项"
                                  trigger={<LabChevronDownIcon size={9.5} />}
                                >
                                  {(close) => (
                                    <>
                                      <div className="cl-menu-section-label">
                                        整合导出代码文件
                                      </div>
                                      <CodeLabMenuItem
                                        label="导出当前全屏块代码"
                                        hint={`${item.cells.length} 分区`}
                                        icon={<LabDownloadIcon size={11} />}
                                        onSelect={() => {
                                          void handleExportCombinedCode(
                                            item.groupId,
                                            item.title,
                                            'block',
                                          );
                                          close();
                                        }}
                                      />
                                      <CodeLabMenuItem
                                        label="导出整本全部区块代码"
                                        hint={`${cells.length} 格`}
                                        icon={<LabCodeIcon size={11} />}
                                        onSelect={() => {
                                          void handleExportCombinedCode(
                                            item.groupId,
                                            item.title,
                                            'notebook',
                                          );
                                          close();
                                        }}
                                      />
                                      <div className="cl-menu-sep" />
                                      <CodeLabMenuItem
                                        label="复制整块整合源码"
                                        hint="剪贴板"
                                        icon={<LabCopyIcon size={11} />}
                                        onSelect={() => {
                                          void handleExportCombinedCode(
                                            item.groupId,
                                            item.title,
                                            'copy-block',
                                          );
                                          close();
                                        }}
                                      />
                                    </>
                                  )}
                                </CodeLabDropdown>
                              </div>
                            )}
                            <button
                              type="button"
                              className={`cl-ablock-btn${focusedGroupId === item.groupId ? ' is-active' : ''}`}
                              onClick={() =>
                                focusedGroupId === item.groupId
                                  ? exitAnalysisFocus()
                                  : enterAnalysisFocus(item.groupId)
                              }
                              aria-label={
                                focusedGroupId === item.groupId
                                  ? '退出分析全屏'
                                  : '全屏分析区块'
                              }
                              title={
                                focusedGroupId === item.groupId
                                  ? '退出分析全屏 (Esc)'
                                  : '进入双栏全屏分析工作台'
                              }
                            >
                              <LabExpandIcon size={11} />
                              <span>
                                {focusedGroupId === item.groupId
                                  ? '退出全屏'
                                  : '全屏分析'}
                              </span>
                            </button>
                            <button
                              type="button"
                              className={`cl-ablock-btn is-hide-in-focus${isLogicDockOpenForThisTab && logicDock.scope === 'group' && logicDock.scopeGroupId === item.groupId ? ' is-active' : ''}`}
                              onClick={() =>
                                handleOpenLogicGraph(
                                  'group',
                                  item.groupId,
                                  item.title,
                                )
                              }
                              title="展开此复合分析区块的整体跨语言逻辑图（点击节点精准定位并高亮源码行）"
                            >
                              <LabGraphIcon size={11} />
                              <span>逻辑图</span>
                              {hasLogicGraphForScope(
                                currentLogicOwnerKind,
                                currentLogicOwnerId,
                                'group',
                                item.groupId,
                              ) &&
                                !(
                                  isLogicDockOpenForThisTab &&
                                  logicDock.scope === 'group' &&
                                  logicDock.scopeGroupId === item.groupId
                                ) && (
                                  <span
                                    className="cl-bound-dot"
                                    aria-hidden="true"
                                  />
                                )}
                            </button>
                            <CodeLabDropdown
                              align="right"
                              menuMinWidth={166}
                              triggerClassName="cl-ablock-btn"
                              triggerTitle="向当前复合分析区块新增分区"
                              trigger={
                                <>
                                  <LabPlusIcon size={11} />
                                  <span>分区</span>
                                  <LabChevronDownIcon size={9.5} />
                                </>
                              }
                            >
                              {(close) => (
                                <>
                                  <div className="cl-menu-section-label">
                                    新增分区
                                  </div>
                                  <CodeLabMenuItem
                                    label="SQL 查询分区"
                                    hint="SQL"
                                    icon={
                                      <CodeLanguageIcon
                                        language="sql"
                                        size={14}
                                      />
                                    }
                                    onSelect={() => {
                                      handleInsertSubBlockInGroup(
                                        item.groupId,
                                        item.title,
                                        'code',
                                        'sql',
                                      );
                                      close();
                                    }}
                                  />
                                  <CodeLabMenuItem
                                    label="Python 分析分区"
                                    hint="PY"
                                    icon={
                                      <CodeLanguageIcon
                                        language="python"
                                        size={14}
                                      />
                                    }
                                    onSelect={() => {
                                      handleInsertSubBlockInGroup(
                                        item.groupId,
                                        item.title,
                                        'code',
                                        'python',
                                      );
                                      close();
                                    }}
                                  />
                                  <CodeLabMenuItem
                                    label="R 统计分区"
                                    hint="R"
                                    icon={
                                      <CodeLanguageIcon
                                        language="r"
                                        size={14}
                                      />
                                    }
                                    onSelect={() => {
                                      handleInsertSubBlockInGroup(
                                        item.groupId,
                                        item.title,
                                        'code',
                                        'r',
                                      );
                                      close();
                                    }}
                                  />
                                  <div className="cl-menu-sep" />
                                  <CodeLabMenuItem
                                    label="Markdown 结论分区"
                                    hint="MD"
                                    icon={
                                      <CodeLanguageIcon
                                        language="markdown"
                                        size={14}
                                      />
                                    }
                                    onSelect={() => {
                                      handleInsertSubBlockInGroup(
                                        item.groupId,
                                        item.title,
                                        'markdown',
                                        'python',
                                      );
                                      close();
                                    }}
                                  />
                                </>
                              )}
                            </CodeLabDropdown>
                            <div className="is-hide-in-focus">
                              <CodeLabDropdown
                                align="right"
                                menuMinWidth={172}
                                triggerClassName="cl-ablock-btn is-icon-only"
                                triggerTitle="更多复合区块操作"
                                triggerAriaLabel="更多复合区块操作"
                                trigger={<LabMoreIcon size={12} />}
                              >
                                {(close) => (
                                  <>
                                    <CodeLabMenuItem
                                      label={
                                        isResultsOnly
                                          ? '展开块内源码'
                                          : '仅看结果与图表'
                                      }
                                      active={isResultsOnly}
                                      onSelect={() => {
                                        setBlockResultsOnly((prev) => ({
                                          ...prev,
                                          [item.groupId]: !prev[item.groupId],
                                        }));
                                        close();
                                      }}
                                    />
                                    <CodeLabMenuItem
                                      label="导出整块整合代码"
                                      icon={<LabDownloadIcon size={11} />}
                                      onSelect={() => {
                                        void handleExportCombinedCode(
                                          item.groupId,
                                          item.title,
                                          'block',
                                        );
                                        close();
                                      }}
                                    />
                                    <CodeLabMenuItem
                                      label="整块存入知识库"
                                      onSelect={() => {
                                        void handleExportAnalysisBlock(
                                          item.groupId,
                                          item.title,
                                          'knowledge',
                                        );
                                        close();
                                      }}
                                    />
                                    <div className="cl-menu-sep" />
                                    <CodeLabMenuItem
                                      label="删除整个复合区块"
                                      danger
                                      icon={<LabTrashIcon size={11} />}
                                      onSelect={() => {
                                        handleDeleteAnalysisBlock(item.groupId);
                                        close();
                                      }}
                                    />
                                  </>
                                )}
                              </CodeLabDropdown>
                            </div>
                          </div>
                        </header>

                        {(!item.collapsed ||
                          focusedGroupId === item.groupId) && (
                          <div className="codelab-ablock-body">
                            {item.cells.map(({ cell, index }) => (
                              <CodeLabCellRow
                                key={cell.id}
                                cell={cell}
                                index={index}
                                totalCells={cells.length}
                                isFocused={cell.id === focusedCellId}
                                isEditing={editingCellId === cell.id}
                                hydrated={
                                  cell.id === focusedCellId ||
                                  editingCellId === cell.id ||
                                  hydratedSet.has(cell.id)
                                }
                                theme={theme}
                                nested
                                hideSource={
                                  isResultsOnly &&
                                  focusedGroupId !== item.groupId
                                }
                                hideChartOutputs={
                                  focusedGroupId === item.groupId
                                }
                                canSendToShell={Boolean(onSendToShellPane)}
                                canSendToAgent={Boolean(onSendToAgentPane)}
                                liveSourceMapRef={liveSourceMapRef}
                                onSelectCell={handleSelectCell}
                                onRequestHydrate={handleRequestHydrate}
                                onCommitSource={handleCommitCellSource}
                                onChangeLanguage={handleChangeCellLanguage}
                                onChangeStdin={handleChangeCellStdin}
                                dbConnections={effectiveDbConnections}
                                onChangeSqlConfig={handleChangeCellSqlConfig}
                                onCancelSqlCell={handleCancelSqlCell}
                                onChangeSqlPage={handleChangeSqlPage}
                                onToggleMarkdownEdit={handleToggleMarkdownEdit}
                                onStartMarkdownEdit={handleStartMarkdownEdit}
                                onEditorFocus={handleEditorFocus}
                                onEditorBlur={handleEditorBlur}
                                onRunCell={runCellById}
                                onEscapeCommandMode={handleEscapeCommandMode}
                                onSendToShell={handleSendCellToShellById}
                                onSendToAgent={handleSendCellToAgentById}
                                onMoveCell={handleMoveCell}
                                onDeleteCell={deleteCellById}
                                onDuplicateCell={handleDuplicateCell}
                                onInsertCellBelow={handleInsertCellBelowById}
                                onExportCellToStudy={(cellId, target) => {
                                  void handleExportCellToStudy(cellId, target);
                                }}
                                onOpenCellLogicGraph={(cellId) =>
                                  handleOpenLogicGraph('cell', cellId)
                                }
                                highlightRange={
                                  hoverHighlight?.cellId === cell.id
                                    ? hoverHighlight
                                    : locateHighlight?.cellId === cell.id
                                      ? locateHighlight
                                      : null
                                }
                                onCursorLineChange={handleCursorLineChange}
                                onClearOutputs={handleClearCellOutputs}
                                onZoomImage={setZoomedImageSrc}
                                onChangeCellParams={handleChangeCellParams}
                                onInspectBusVar={setInspectedBusVar}
                                onPinOutput={(cellId) => {
                                  setPinnedCellId((current) =>
                                    current === cellId ? null : cellId,
                                  );
                                }}
                                pinnedOutputCellId={pinnedCellId}
                              />
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>

                {/* Editorial unified bottom append dock */}
                <div className="codelab-append-strip">
                  <div
                    className="codelab-append-dock"
                    role="group"
                    aria-label="新增笔记本单元格"
                  >
                    <button
                      type="button"
                      className="codelab-append-btn is-primary"
                      onClick={() => handleAddAnalysisBlock('empty')}
                      title="新建一个可嵌套 SQL / Python / R / 结论的复合分析区块"
                    >
                      <LabCellsIcon size={12.5} />
                      <span>新建复合分析区块</span>
                    </button>
                    <span className="codelab-append-sep" aria-hidden="true" />
                    <button
                      type="button"
                      className="codelab-append-btn"
                      onClick={() => insertCell('below', 'code')}
                    >
                      <LabPlusIcon size={12.5} />
                      <span>新增代码格</span>
                    </button>
                    <button
                      type="button"
                      className="codelab-append-btn"
                      onClick={() => insertCell('below', 'markdown')}
                    >
                      <LabNoteIcon size={12.5} />
                      <span>新增笔记格</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {pinnedCell &&
          pinnedCell.outputs.length > 0 &&
          (isLogicDockOpenForThisTab &&
          effectiveHostSlot === 'codelab-pinned-bottom' ? (
            <>
              <div
                className="lg-right-resizer-v"
                role="separator"
                aria-orientation="vertical"
                aria-label="拖动调整右侧面板宽度"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  event.preventDefault();
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId))
                    return;
                  const rect =
                    rootContainerRef.current?.getBoundingClientRect();
                  if (rect && rect.width > 0) {
                    setLogicGraphRightWidthPct(
                      ((rect.right - event.clientX) / rect.width) * 100,
                    );
                  }
                }}
              />
              <div
                ref={logicRightStackRef}
                className="lg-codelab-right-host lg-right-stack"
                style={{ width: `${logicDock.rightWidthPct}%` }}
              >
                <div className="lg-right-stack-top">
                  <aside
                    className="codelab-pinned-panel"
                    aria-label="固定的代码格输出"
                    style={{ width: '100%', height: '100%' }}
                  >
                    <div className="codelab-pinned-head">
                      <div>
                        <strong>固定输出</strong>
                        <span>
                          {activeFileTitle} · 格{' '}
                          {cells.findIndex(
                            (cell) => cell.id === pinnedCell.id,
                          ) + 1}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="codelab-ghost-icon-btn"
                        onClick={() => setPinnedCellId(null)}
                        title="关闭固定输出"
                        aria-label="关闭固定输出"
                      >
                        <LabCloseIcon size={12} />
                      </button>
                    </div>
                    <CellOutputList
                      cellId={pinnedCell.id}
                      outputs={pinnedCell.outputs}
                      durationMs={pinnedCell.durationMs}
                      stage={pinnedCell.stage}
                      theme={theme}
                      cellParams={pinnedCell.paramValues}
                      onClearOutputs={handleClearCellOutputs}
                      onZoomImage={setZoomedImageSrc}
                      onChangeCellParams={handleChangeCellParams}
                      onInspectBusVar={setInspectedBusVar}
                      stale={Boolean(
                        pinnedCell.lastExecutedSource !== undefined &&
                        pinnedCell.lastExecutedSource !== pinnedCell.source,
                      )}
                    />
                  </aside>
                </div>
                <div
                  className="lg-split-resizer-h"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="拖动调整逻辑图下窗口高度"
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    event.preventDefault();
                  }}
                  onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId))
                      return;
                    const rect =
                      logicRightStackRef.current?.getBoundingClientRect();
                    if (rect && rect.height > 0) {
                      setLogicGraphSplitBottomPct(
                        ((rect.bottom - event.clientY) / rect.height) * 100,
                      );
                    }
                  }}
                />
                <div
                  className="lg-right-stack-bottom"
                  style={{ height: `${logicDock.splitBottomPct}%` }}
                >
                  <CodeLogicDockPanel
                    theme={theme}
                    hostSlot="codelab-pinned-bottom"
                    provider={bridge?.provider}
                  />
                </div>
              </div>
            </>
          ) : (
            <aside
              className="codelab-pinned-panel"
              aria-label="固定的代码格输出"
            >
              <div className="codelab-pinned-head">
                <div>
                  <strong>固定输出</strong>
                  <span>
                    {activeFileTitle} · 格{' '}
                    {cells.findIndex((cell) => cell.id === pinnedCell.id) + 1}
                  </span>
                </div>
                <button
                  type="button"
                  className="codelab-ghost-icon-btn"
                  onClick={() => setPinnedCellId(null)}
                  title="关闭固定输出"
                  aria-label="关闭固定输出"
                >
                  <LabCloseIcon size={12} />
                </button>
              </div>
              <CellOutputList
                cellId={pinnedCell.id}
                outputs={pinnedCell.outputs}
                durationMs={pinnedCell.durationMs}
                stage={pinnedCell.stage}
                theme={theme}
                cellParams={pinnedCell.paramValues}
                onClearOutputs={handleClearCellOutputs}
                onZoomImage={setZoomedImageSrc}
                onChangeCellParams={handleChangeCellParams}
                onInspectBusVar={setInspectedBusVar}
                stale={Boolean(
                  pinnedCell.lastExecutedSource !== undefined &&
                  pinnedCell.lastExecutedSource !== pinnedCell.source,
                )}
              />
            </aside>
          ))}
        {!focusedGroupId &&
          isLogicDockOpenForThisTab &&
          effectiveHostSlot === 'codelab-right-sidebar' && (
            <>
              <div
                className="lg-right-resizer-v"
                role="separator"
                aria-orientation="vertical"
                aria-label="拖动调整代码逻辑图宽度"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  event.preventDefault();
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId))
                    return;
                  const rect =
                    rootContainerRef.current?.getBoundingClientRect();
                  if (rect && rect.width > 0) {
                    setLogicGraphRightWidthPct(
                      ((rect.right - event.clientX) / rect.width) * 100,
                    );
                  }
                }}
              />
              <div
                className="lg-codelab-right-host"
                style={{ width: `${logicDock.rightWidthPct}%` }}
              >
                <CodeLogicDockPanel
                  theme={theme}
                  hostSlot="codelab-right-sidebar"
                  provider={bridge?.provider}
                />
              </div>
            </>
          )}
        {focusAgentMounted && (
          <>
            <div
              className="codelab-focus-column-resizer"
              role="separator"
              aria-label="调整代码区和右侧面板宽度"
              aria-orientation="vertical"
              tabIndex={focusedGroupId ? 0 : -1}
              aria-valuenow={focusLeftRatio}
              aria-valuemin={35}
              aria-valuemax={75}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                event.preventDefault();
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId))
                  return;
                const rect = rootContainerRef.current?.getBoundingClientRect();
                if (rect) {
                  setFocusLeftRatio(
                    clampFocusRatio(
                      ((event.clientX - rect.left) / rect.width) * 100,
                      35,
                      75,
                    ),
                  );
                }
              }}
              onDoubleClick={() => setFocusLeftRatio(60)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                  event.preventDefault();
                  setFocusLeftRatio((current) =>
                    clampFocusRatio(
                      current + (event.key === 'ArrowRight' ? 2 : -2),
                      35,
                      75,
                    ),
                  );
                }
              }}
            />
            <AnalysisFocusPanels
              active={Boolean(focusedGroupId)}
              topTabs={
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusTopTab === 'agent'}
                    className={focusTopTab === 'agent' ? 'is-active' : ''}
                    onClick={() => setFocusTopTab('agent')}
                  >
                    Agent 对话
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusTopTab === 'data'}
                    className={focusTopTab === 'data' ? 'is-active' : ''}
                    onClick={() => setFocusTopTab('data')}
                  >
                    数据映射{' '}
                    <span>
                      {effectiveMountedFiles.length +
                        effectiveDbConnections.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusTopTab === 'player'}
                    className={focusTopTab === 'player' ? 'is-active' : ''}
                    onClick={() => {
                      setFocusPlayerMounted(true);
                      setFocusTopTab('player');
                    }}
                  >
                    播放器
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusTopTab === 'knowledge'}
                    className={focusTopTab === 'knowledge' ? 'is-active' : ''}
                    onClick={() => {
                      setFocusKnowledgeMounted(true);
                      setFocusTopTab('knowledge');
                    }}
                  >
                    知识库
                  </button>
                </>
              }
              topContent={
                <>
                  <div
                    className={`codelab-focus-agent${focusTopTab === 'agent' ? ' is-active' : ''}`}
                    role="tabpanel"
                    aria-label="Agent 对话"
                  >
                    <TerminalAgentView
                      tab={focusAgentTab}
                      theme={theme}
                      active={Boolean(
                        focusedGroupId && focusTopTab === 'agent',
                      )}
                      compact
                      bridge={bridge}
                      paneAccessor={focusPaneAccessor}
                      analysisContext={getAnalysisContext}
                    />
                  </div>
                  {focusTopTab === 'data' && (
                    <div
                      className="codelab-focus-data"
                      role="tabpanel"
                      aria-label="数据映射"
                    >
                      <CodeLabDataPanel
                        mountedFiles={effectiveMountedFiles}
                        dbConnections={effectiveDbConnections}
                        preferredPythonPath={selectedPyRuntime}
                        onUpdateFiles={(next) => {
                          if (onUpdateMountedFiles) onUpdateMountedFiles(next);
                          else {
                            setLocalMountedFiles(next);
                            saveDataLabFiles(next);
                          }
                        }}
                        onUpdateConnections={(next) => {
                          if (onUpdateDbConnections)
                            onUpdateDbConnections(next);
                          else {
                            setLocalDbConnections(next);
                            saveDataLabConnections(next);
                          }
                        }}
                        onInsertCell={handleInsertFocusedDataCell}
                        onNotify={showTempNotice}
                      />
                    </div>
                  )}
                  {focusPlayerMounted && (
                    <div
                      className={`codelab-focus-player${focusTopTab === 'player' ? ' is-active' : ''}`}
                      role="tabpanel"
                      aria-label="学习路径播放器"
                    >
                      <CodeLabLearningPlayer
                        active={Boolean(
                          active && focusedGroupId && focusTopTab === 'player',
                        )}
                      />
                    </div>
                  )}
                  {focusKnowledgeMounted && (
                    <div
                      className={`codelab-focus-knowledge${focusTopTab === 'knowledge' ? ' is-active' : ''}`}
                      role="tabpanel"
                      aria-label="知识库笔记"
                    >
                      <CodeLabKnowledgePanel
                        active={Boolean(
                          active &&
                          focusedGroupId &&
                          focusTopTab === 'knowledge',
                        )}
                        theme={theme}
                        activeDocumentPath={
                          bridge?.activeDocument?.kind === 'doc'
                            ? bridge.activeDocument.relativePath
                            : null
                        }
                        renderMarkdownPreview={bridge?.renderMarkdownPreview}
                        onOpenDocument={bridge?.onOpenDocument}
                      />
                    </div>
                  )}
                </>
              }
              bottomTabs={
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusBottomTab === 'logic'}
                    className={`lg-focus-bottom-tab${focusBottomTab === 'logic' ? ' is-active' : ''}`}
                    onClick={() => setFocusBottomTab('logic')}
                  >
                    代码逻辑图
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusBottomTab === 'er'}
                    className={`lg-focus-bottom-tab${focusBottomTab === 'er' ? ' is-active' : ''}`}
                    onClick={() => {
                      setFocusErMounted(true);
                      setFocusBottomTab('er');
                    }}
                  >
                    数据库 ER
                    {effectiveDbConnections.length > 0 && (
                      <span className="lg-focus-tab-count">
                        {effectiveDbConnections.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={focusBottomTab === 'charts'}
                    className={`lg-focus-bottom-tab${focusBottomTab === 'charts' ? ' is-active' : ''}`}
                    onClick={() => setFocusBottomTab('charts')}
                  >
                    分析图表
                    <span className="lg-focus-tab-count">
                      {focusedCharts.length}
                    </span>
                  </button>
                </>
              }
              bottomContent={
                <>
                  {focusBottomTab === 'logic' && (
                    <CodeLogicDockPanel
                      theme={theme}
                      hostSlot="codelab-focus-bottom"
                      provider={bridge?.provider}
                      embeddedInFocus
                    />
                  )}
                  {focusErMounted && (
                    <div
                      className={`lg-focus-er-pane${focusBottomTab === 'er' ? ' is-active' : ''}`}
                    >
                      <DbErStudioView
                        tab={focusErTab}
                        theme={theme}
                        active={Boolean(
                          active && focusedGroupId && focusBottomTab === 'er',
                        )}
                        embedded
                        bridge={bridge}
                        dbConnections={effectiveDbConnections}
                        mountedFiles={effectiveMountedFiles}
                        preferredPythonRuntime={selectedPyRuntime}
                        onUpdateDbConnections={(next) => {
                          if (onUpdateDbConnections)
                            onUpdateDbConnections(next);
                          else {
                            setLocalDbConnections(next);
                            saveDataLabConnections(next);
                          }
                        }}
                        onInsertDataCell={handleInsertFocusedDataCell}
                        onNotify={showTempNotice}
                      />
                    </div>
                  )}
                  {focusBottomTab === 'charts' && (
                    <AnalysisChartGallery
                      charts={focusedCharts}
                      blockTitle={focusedBlockTitle}
                      onNotify={showTempNotice}
                    />
                  )}
                </>
              }
            />
          </>
        )}
      </div>

      {/* Unified Resizable Bottom Console & Variables Drawer (Collapsed by Default) */}
      <section
        className={`codelab-bottom-drawer${bottomDrawerOpen ? ' is-open' : ''}`}
        aria-label="控制台与变量抽屉"
      >
        {bottomDrawerOpen && (
          <div
            className="codelab-bottom-drawer-resizer"
            role="separator"
            aria-orientation="horizontal"
            aria-label="拖动调整底部控制台与变量抽屉高度"
            onPointerDown={(event) => {
              event.preventDefault();
              const startY = event.clientY;
              const startHeight = bottomDrawerHeight;
              const onPointerMove = (moveEvent: PointerEvent) => {
                const nextHeight = Math.max(
                  120,
                  Math.min(380, startHeight + (startY - moveEvent.clientY)),
                );
                setBottomDrawerHeight(nextHeight);
              };
              const onPointerUp = (upEvent: PointerEvent) => {
                const finalHeight = Math.max(
                  120,
                  Math.min(380, startHeight + (startY - upEvent.clientY)),
                );
                try {
                  localStorage.setItem(
                    'seamind:codelab-drawer-height:v1',
                    String(finalHeight),
                  );
                } catch {
                  // ignore storage errors
                }
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
              };
              window.addEventListener('pointermove', onPointerMove);
              window.addEventListener('pointerup', onPointerUp, { once: true });
            }}
          />
        )}

        <div className="codelab-bottom-drawer-bar">
          <div className="codelab-bottom-drawer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={bottomDrawerOpen && activeBottomTab === 'console'}
              className={`codelab-bottom-tab-btn${bottomDrawerOpen && activeBottomTab === 'console' ? ' is-active' : ''}`}
              onClick={() => {
                if (bottomDrawerOpen && activeBottomTab === 'console') {
                  setReplOpen(false);
                  setShowVars(false);
                } else {
                  setBottomDrawerTab('console');
                  setReplOpen(true);
                  requestAnimationFrame(() => replInputRef.current?.focus());
                }
              }}
            >
              <span>
                控制台
                {replHistory.length > 0 ? ` (${replHistory.length})` : ''}
              </span>
            </button>

            {supportsVarsDrawer && (
              <button
                type="button"
                role="tab"
                aria-selected={bottomDrawerOpen && activeBottomTab === 'vars'}
                className={`codelab-bottom-tab-btn${bottomDrawerOpen && activeBottomTab === 'vars' ? ' is-active' : ''}`}
                onClick={() => {
                  if (bottomDrawerOpen && activeBottomTab === 'vars') {
                    setShowVars(false);
                    setReplOpen(false);
                  } else {
                    setBottomDrawerTab('vars');
                    setShowVars(true);
                  }
                }}
              >
                <LabVarsIcon size={11} />
                <span>变量 ({variables.length})</span>
              </button>
            )}
          </div>

          <div className="codelab-bottom-drawer-status" role="status">
            <span
              className={`codelab-bottom-status-item${dirty ? ' is-dirty' : ''}`}
            >
              {activeFileTitle || '未命名实验'} ·{' '}
              {activeFileId ? (dirty ? '未保存 ●' : '已保存') : '未归档'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`codelab-bottom-status-item${isAnyRunning ? ' is-running' : ''}`}
            >
              {kernelSummary.tag} ({kernelSummary.label}) ·{' '}
              {isAnyRunning
                ? `执行中 (${Math.max(1, runningCellsCount)} 格)`
                : '就绪'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={`codelab-mode-telemetry is-${interactionMode}`}>
              {interactionMode === 'edit' ? '编辑模式' : '命令模式'}
            </span>
            <button
              type="button"
              className="codelab-ghost-icon-btn"
              onClick={() => {
                if (bottomDrawerOpen) {
                  setReplOpen(false);
                  setShowVars(false);
                } else {
                  setReplOpen(true);
                }
              }}
              aria-label={bottomDrawerOpen ? '收起底部抽屉' : '展开底部抽屉'}
              title={bottomDrawerOpen ? '收起底部抽屉' : '展开底部抽屉'}
            >
              {bottomDrawerOpen ? '⌄' : '⌃'}
            </button>
          </div>
        </div>

        {bottomDrawerOpen && (
          <div
            id={`codelab-console-${tab.id}`}
            className="codelab-bottom-drawer-body"
            style={{ height: `${bottomDrawerHeight}px` }}
          >
            {activeBottomTab === 'console' ? (
              <div
                className={`codelab-console-content${replHistory.length === 0 ? ' is-empty' : ''}`}
                style={{ height: '100%', maxHeight: 'none', resize: 'none' }}
              >
                {replHistory.length > 0 && !replLogCollapsed && (
                  <div className="codelab-repl-log">
                    {replHistory.slice(-6).map((entry) => (
                      <div
                        key={entry.id}
                        className={`codelab-repl-entry${entry.ok ? '' : ' is-err'}`}
                      >
                        <div className="codelab-repl-in">
                          <code>
                            {entry.language === 'python'
                              ? '>>> '
                              : `${entry.language}> `}
                            {entry.code}
                          </code>
                          {entry.durationMs !== undefined && (
                            <span>
                              {formatDurationCompact(entry.durationMs)}
                            </span>
                          )}
                        </div>
                        <pre className="codelab-repl-out">{entry.text}</pre>
                        {entry.images?.map((src, idx) => (
                          <img
                            key={idx}
                            src={src}
                            alt="REPL 绘图"
                            className="codelab-repl-img"
                            onClick={() => setZoomedImageSrc(src)}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                )}

                <div className="codelab-repl-input-row">
                  <span className="codelab-repl-prompt">
                    {language === 'python' ? '>>>' : `${language}>`}
                  </span>
                  <input
                    ref={replInputRef}
                    type="text"
                    className="codelab-repl-input"
                    value={replInput}
                    onChange={(e) => setReplInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleRunQuickRepl();
                      }
                    }}
                    placeholder={
                      language === 'python'
                        ? '快速求值控制台（共享当前实验本内核变量）· Enter 执行'
                        : `快速执行单行 ${language.toUpperCase()} 语句（共享头文件前置）· Enter 执行`
                    }
                  />
                  {replHistory.length > 0 && (
                    <>
                      <button
                        type="button"
                        className="codelab-repl-action-btn"
                        onClick={() => setReplLogCollapsed((c) => !c)}
                        title={
                          replLogCollapsed ? '展开控制台记录' : '收起控制台记录'
                        }
                      >
                        {replLogCollapsed
                          ? `记录 (${replHistory.length})`
                          : '收起'}
                      </button>
                      <button
                        type="button"
                        className="codelab-ghost-icon-btn"
                        onClick={() => setReplHistory([])}
                        title="清空控制台记录"
                      >
                        <LabTrashIcon size={11} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="codelab-repl-exec-btn"
                    disabled={replBusy || !replInput.trim()}
                    onClick={() => void handleRunQuickRepl()}
                    title="执行控制台表达式 (Enter)"
                  >
                    <LabPlayIcon size={11} />
                    <span>{replBusy ? '运行中' : '求值'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="codelab-bottom-vars-body"
                aria-label="Python 内存变量监视表"
              >
                <div className="codelab-bottom-vars-toolbar">
                  <input
                    type="search"
                    className="codelab-vars-search"
                    value={varFilter}
                    onChange={(e) => setVarFilter(e.target.value)}
                    placeholder="筛选变量名、类型或值…"
                    aria-label="筛选变量"
                  />
                  <button
                    type="button"
                    className="codelab-float-btn"
                    onClick={() => setInspectedBusVar('__bus__')}
                    title="查看当前会话的共享 Parquet/CSV 数据总线表（SQL 与 Python 互通）"
                  >
                    <span>共享总线表</span>
                  </button>
                  <button
                    type="button"
                    className="codelab-float-btn"
                    onClick={() => void handleResetPythonKernel()}
                    title="清空并重置 Python 内核变量"
                  >
                    <LabResetIcon size={11} />
                    <span>重置内核变量</span>
                  </button>
                </div>

                <div className="codelab-vars-table-head" aria-hidden="true">
                  <span>NAME</span>
                  <span>TYPE</span>
                  <span>VALUE</span>
                </div>

                <div className="codelab-vars-list">
                  {filteredVariables.length === 0 ? (
                    <div className="codelab-vars-empty">
                      {variables.length === 0
                        ? '运行 Python 代码格后显示活跃变量'
                        : '无匹配变量'}
                    </div>
                  ) : (
                    filteredVariables.map((v) => {
                      const isExpanded = expandedVarName === v.name;
                      return (
                        <div
                          key={v.name}
                          className={`codelab-var-row${isExpanded ? ' is-expanded' : ''}`}
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          aria-label={`查看变量 ${v.name} 的详情`}
                          onClick={() =>
                            setExpandedVarName((curr) =>
                              curr === v.name ? null : v.name,
                            )
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setExpandedVarName((curr) =>
                                curr === v.name ? null : v.name,
                              );
                            }
                          }}
                        >
                          <div className="codelab-var-grid">
                            <strong className="codelab-var-name" title={v.name}>
                              {v.name}
                            </strong>
                            <span
                              className="codelab-var-type"
                              title={v.typeName}
                            >
                              {v.typeName}
                            </span>
                            <span className="codelab-var-val" title={v.preview}>
                              {v.preview}
                            </span>
                          </div>
                          {isExpanded && (
                            <div
                              className="codelab-var-detail"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <pre>{v.preview}</pre>
                              {variablePreview?.name === v.name && (
                                <pre className="codelab-var-sample">
                                  {variablePreview.text}
                                </pre>
                              )}
                              <div className="codelab-var-detail-actions">
                                <button
                                  type="button"
                                  className="codelab-float-btn"
                                  disabled={
                                    isAnyRunning || variablePreviewLoading
                                  }
                                  onClick={() =>
                                    void handleInspectVariable(v.name)
                                  }
                                >
                                  {variablePreviewLoading
                                    ? '正在读取…'
                                    : '预览前 20 行 / 元素'}
                                </button>
                                <button
                                  type="button"
                                  className="codelab-float-btn"
                                  onClick={() => {
                                    setReplInput(`print(repr(${v.name}))`);
                                    setBottomDrawerTab('console');
                                    setReplOpen(true);
                                    requestAnimationFrame(() =>
                                      replInputRef.current?.focus(),
                                    );
                                  }}
                                >
                                  在控制台查看
                                </button>
                                <button
                                  type="button"
                                  className="codelab-float-btn"
                                  onClick={() =>
                                    void navigator.clipboard
                                      ?.writeText(v.preview)
                                      .then(() =>
                                        showTempNotice(
                                          `已复制 ${v.name} 预览值`,
                                        ),
                                      )
                                  }
                                >
                                  复制值
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bus Dataset Variable Inspector Modal (P2) */}
      {inspectedBusVar && (
        <BusDatasetInspectorModal
          initialVarName={inspectedBusVar}
          pythonPath={
            selectedPyRuntime !== 'pyodide' ? selectedPyRuntime : null
          }
          onClose={() => setInspectedBusVar(null)}
        />
      )}

      {/* Institutional Chart Lightbox */}
      {zoomedImageSrc && (
        <div
          className="codelab-lightbox-backdrop"
          onClick={() => setZoomedImageSrc(null)}
          role="dialog"
          aria-modal="true"
          aria-label="实验图表放大预览"
        >
          <div
            className="codelab-lightbox-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="codelab-lightbox-head">
              <span>FIGURE INSPECTOR</span>
              <button
                type="button"
                className="codelab-ghost-icon-btn"
                onClick={() => setZoomedImageSrc(null)}
                aria-label="关闭预览"
              >
                <LabCloseIcon size={13} />
              </button>
            </div>
            <img src={zoomedImageSrc} alt="实验图表放大预览" />
          </div>
        </div>
      )}
    </div>
  );
});
