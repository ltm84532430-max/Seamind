import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import type { Theme } from '../../app/app-storage';
import {
  TerminalSessionView,
  type TerminalSessionViewHandle,
} from '../TerminalSessionView';
import { terminalApi, type PythonEnvInfo } from '../terminal-api';
import type { TerminalTab } from '../terminal-types';
import { ideApi } from './ide-api';
import {
  detectIdeLanguage,
  detectInteractiveCells,
  extractInteractiveCellAtLine,
  fuzzyFilterPaths,
  ideLanguageLabel,
  loadRecentIdeProjects,
  ML_TENSOR_PROBE_PYTHON,
  parseTensorProbeStdout,
  projectFolderName,
  resolveActiveSymbolChain,
  saveRecentIdeProject,
} from './ide-model';
import { IdeCodeEditor, type IdeJumpRequest } from './IdeCodeEditor';
import {
  IdeChevronIcon,
  IdeCollapseAllIcon,
  IdeExplorerNavIcon,
  IdeFileIcon,
  IdeFlaskNavIcon,
  IdeFolderIcon,
  IdeFolderOpenIcon,
  IdeGitNavIcon,
  IdeNewFileIcon,
  IdeNewFolderIcon,
  IdeRefreshIcon,
  IdeSearchNavIcon,
  IdeSymbolGlyph,
  IdeTerminalNavIcon,
} from './IdeFileIcons';
import { IdeInteractivePanel } from './IdeInteractivePanel';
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
  IdeInteractiveRunEntry,
  IdeLspDetection,
  IdeOpenFileBuffer,
  IdeSearchResponse,
  IdeTensorInspectItem,
} from './ide-types';
import './project-ide.css';
import './git/ide-git.css';

export interface ProjectIdeWorkspaceProps {
  active: boolean;
  theme: Theme;
  initialRoot?: string;
}

export function ProjectIdeWorkspace({
  active,
  theme,
  initialRoot,
}: ProjectIdeWorkspaceProps) {
  const [recentProjects, setRecentProjects] = useState<string[]>(() =>
    loadRecentIdeProjects(),
  );
  const [projectRoot, setProjectRoot] = useState<string>(() => {
    const saved = loadRecentIdeProjects();
    if (saved.length > 0) return saved[0];
    return initialRoot?.trim() || '';
  });

  // Activity bar & resizable side panel
  const [activityPanel, setActivityPanel] =
    useState<IdeActivityPanel>('explorer');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(252);
  const sidebarDragRef = useRef<{ startX: number; startW: number } | null>(
    null,
  );

  // Explorer directory tree state & VS Code collapsible sections
  const [dirEntries, setDirEntries] = useState<Record<string, IdeDirEntry[]>>(
    {},
  );
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [rootSectionOpen, setRootSectionOpen] = useState(true);
  const [outlineSectionOpen, setOutlineSectionOpen] = useState(false);
  const [openEditorsSectionOpen, setOpenEditorsSectionOpen] = useState(false);
  const [creatingItem, setCreatingItem] = useState<{
    parentDir: string;
    isDir: boolean;
    draft: string;
  } | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Indexed paths for Ctrl+P Quick Open
  const [indexedFiles, setIndexedFiles] = useState<string[]>([]);

  // Open file buffers + primary / split pane tabs
  const [buffers, setBuffers] = useState<Record<string, IdeOpenFileBuffer>>({});
  const [openOrder, setOpenOrder] = useState<string[]>([]);
  const [primaryPath, setPrimaryPath] = useState<string | null>(null);
  const [secondaryPath, setSecondaryPath] = useState<string | null>(null);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [focusedPane, setFocusedPane] = useState<'primary' | 'secondary'>(
    'primary',
  );
  const [showMinimap, setShowMinimap] = useState(true);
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

  // Center-stage mode: code editor vs standalone Gitilla Commit Graph / Diff / Conflict Resolver
  const [centerMode, setCenterMode] = useState<
    'editor' | 'git-graph' | 'git-diff' | 'git-conflict'
  >('editor');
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

  // Bottom real PTY terminal & Problems drawer
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<'terminal' | 'problems'>(
    'terminal',
  );
  const [terminalHeight, setTerminalHeight] = useState(210);
  const terminalRef = useRef<TerminalSessionViewHandle | null>(null);
  const terminalDragRef = useRef<{ startY: number; startH: number } | null>(
    null,
  );

  // LSP status & active servers
  const [lspDetection, setLspDetection] = useState<IdeLspDetection | null>(
    null,
  );
  const [activeLspName, setActiveLspName] = useState<string | null>(null);
  const diagTimersRef = useRef<Map<string, number>>(new Map());

  // Right-side Interactive Execution & ML Tensor Microscope
  const [interactiveOpen, setInteractiveOpen] = useState(false);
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
        setDirEntries((prev) => ({ ...prev, [relativeDir]: entries }));
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '读取项目目录失败');
      }
    },
    [flashNotice],
  );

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
    try {
      const res = await ideApi.listAllFiles(root, 8000);
      setIndexedFiles(res.files);
    } catch {
      setIndexedFiles([]);
    }
  }, []);

  const openProjectRoot = useCallback((nextRoot: string) => {
    const clean = nextRoot.trim();
    if (!clean) return;
    setProjectRoot(clean);
    setRecentProjects(saveRecentIdeProject(clean));
    setDirEntries({});
    setExpandedDirs({});
    setBuffers({});
    setOpenOrder([]);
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
    void refreshDirectory(projectRoot, '');
    void refreshProjectIndex(projectRoot);
    void refreshGitStatus(projectRoot);
    void ideApi
      .lspDetect(projectRoot)
      .then(setLspDetection)
      .catch(() => setLspDetection(null));
    void terminalApi
      .detectPythonEnvs({ cwd: projectRoot })
      .then(setPythonEnvs)
      .catch(() => setPythonEnvs([]));
  }, [projectRoot, refreshDirectory, refreshGitStatus, refreshProjectIndex]);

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
          if (pane === 'secondary' && splitEditorOpen) {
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

      if (pane === 'secondary' && splitEditorOpen) {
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
    async (relativePath: string) => {
      if (!projectRoot || !isTauri()) return;
      const buf = buffers[relativePath];
      if (!buf || buf.isBinary) return;
      try {
        await ideApi.writeFile(projectRoot, relativePath, buf.content);
        setBuffers((prev) => {
          const cur = prev[relativePath];
          if (!cur) return prev;
          return {
            ...prev,
            [relativePath]: { ...cur, savedContent: cur.content },
          };
        });
        flashNotice(`已保存 ${buf.name}`);
        void refreshGitStatus(projectRoot);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '保存失败');
      }
    },
    [buffers, flashNotice, projectRoot, refreshGitStatus],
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

  // Active buffer for status bar, breadcrumbs, and symbol jump
  const activePath =
    focusedPane === 'secondary' && splitEditorOpen && secondaryPath
      ? secondaryPath
      : primaryPath;
  const activeBuffer = activePath ? (buffers[activePath] ?? null) : null;

  // Lazily fetch Git Blame for active file so status bar shows instant cursor-line attribution
  useEffect(() => {
    if (
      !blameEnabled ||
      !projectRoot ||
      !gitStatus?.isRepo ||
      !activeBuffer ||
      activeBuffer.isBinary ||
      !isTauri()
    ) {
      return;
    }
    const key = `${projectRoot}::${activeBuffer.relativePath}`;
    if (blameCache[key]) return;
    let cancelled = false;
    void ideApi
      .gitBlame(projectRoot, activeBuffer.relativePath)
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
    return () => {
      cancelled = true;
    };
  }, [activeBuffer, blameCache, blameEnabled, gitStatus?.isRepo, projectRoot]);

  const activeBlameLine = useMemo(() => {
    if (!blameEnabled || !projectRoot || !activeBuffer) return null;
    const key = `${projectRoot}::${activeBuffer.relativePath}`;
    const lines = blameCache[key];
    if (!lines || lines.length === 0) return null;
    return lines[activeBuffer.cursorLine - 1] ?? null;
  }, [activeBuffer, blameCache, blameEnabled, projectRoot]);

  const activeSymbolChain = useMemo(
    () =>
      activeBuffer
        ? resolveActiveSymbolChain(
            activeBuffer.symbols,
            activeBuffer.cursorLine,
          )
        : [],
    [activeBuffer],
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

  // Embedded bottom terminal tab model
  const terminalTab = useMemo<TerminalTab>(
    () => ({
      id: `ide-pty-${projectRoot || 'default'}`,
      kind: 'shell',
      title: '项目终端',
      shell: 'powershell',
      cwd: projectRoot || '.',
      status: 'starting',
      createdAt: 1,
    }),
    [projectRoot],
  );

  const handleRunActivePythonFile = useCallback(() => {
    if (!activeBuffer || activeBuffer.language !== 'python') return;
    if (activeBuffer.content !== activeBuffer.savedContent) {
      void handleSaveFile(activeBuffer.relativePath);
    }
    setBottomTab('terminal');
    setTerminalOpen(true);
    const cmd = `python "${activeBuffer.relativePath}"`;
    window.setTimeout(() => {
      terminalRef.current?.sendCommand(cmd, true);
      terminalRef.current?.focus();
    }, 180);
  }, [activeBuffer, handleSaveFile]);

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
      return id;
    } catch (err) {
      setKernelState('error');
      flashNotice(err instanceof Error ? err.message : '启动 Python 内核失败');
      return null;
    }
  }, [flashNotice, projectRoot, selectedPythonPath]);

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
        await probeKernelTensors(kernelId);
        setKernelState('ready');
      } catch (err) {
        setKernelState('error');
        flashNotice(err instanceof Error ? err.message : '交互执行失败');
      }
    },
    [activeBuffer?.name, ensurePythonKernel, flashNotice, probeKernelTensors],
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

  // Sidebar & terminal resize pointer handlers
  const startSidebarResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    sidebarDragRef.current = { startX: e.clientX, startW: sidebarWidth };
  };
  const moveSidebarResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = sidebarDragRef.current;
    if (!d) return;
    setSidebarWidth(
      Math.max(180, Math.min(440, d.startW + (e.clientX - d.startX))),
    );
  };
  const endSidebarResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    sidebarDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const startTerminalResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    terminalDragRef.current = { startY: e.clientY, startH: terminalHeight };
  };
  const moveTerminalResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = terminalDragRef.current;
    if (!d) return;
    setTerminalHeight(
      Math.max(120, Math.min(460, d.startH - (e.clientY - d.startY))),
    );
  };
  const endTerminalResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    terminalDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Recursive Explorer tree renderer (VS Code indent guides, colored file/folder SVGs, Git dots)
  const renderTreeLevel = (parentDir: string, depth: number) => {
    const items = dirEntries[parentDir] ?? [];
    const indentGuides = Array.from({ length: depth }, (_, i) => i);
    return (
      <>
        {creatingItem && creatingItem.parentDir === parentDir && (
          <div
            className="ide-tree-inline-form"
            style={{ paddingLeft: 12 + depth * 16 }}
          >
            <input
              type="text"
              className="ide-inline-input"
              placeholder={creatingItem.isDir ? '新文件夹名…' : '新文件名.py…'}
              value={creatingItem.draft}
              autoFocus
              onChange={(e) =>
                setCreatingItem({ ...creatingItem, draft: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitCreateEntry();
                if (e.key === 'Escape') setCreatingItem(null);
              }}
              onBlur={() => void commitCreateEntry()}
            />
          </div>
        )}
        {items.map((entry) => {
          const isExpanded = Boolean(expandedDirs[entry.relativePath]);
          const isCurrent = entry.relativePath === activePath;
          const gitBadge = entry.isDir
            ? undefined
            : gitChangeMap.get(entry.relativePath);
          const dirGitDot = entry.isDir
            ? gitDirStatusMap.get(entry.relativePath)
            : undefined;
          const gitTintClass =
            gitBadge === 'M' || dirGitDot === 'M'
              ? ' is-git-modified'
              : gitBadge === 'U' || gitBadge === 'A' || dirGitDot === 'U'
                ? ' is-git-added'
                : gitBadge === 'D'
                  ? ' is-git-deleted'
                  : '';
          const isRenaming = renamingPath === entry.relativePath;

          return (
            <div key={entry.relativePath}>
              <div
                className={`ide-tree-row${isCurrent ? ' is-active' : ''}${entry.isHidden ? ' is-muted' : ''}${gitTintClass}`}
                style={{ paddingLeft: 10 + depth * 16 }}
                onClick={() => {
                  if (entry.isDir) {
                    toggleExpandDir(entry.relativePath);
                  } else {
                    void openFile(entry.relativePath);
                  }
                }}
              >
                {indentGuides.map((lvl) => (
                  <span
                    key={lvl}
                    className="ide-tree-indent-guide"
                    style={{ left: 15 + lvl * 16 }}
                    aria-hidden="true"
                  />
                ))}
                <span className="ide-tree-chevron" aria-hidden="true">
                  {entry.isDir ? <IdeChevronIcon open={isExpanded} /> : null}
                </span>
                {entry.isDir ? (
                  <IdeFolderIcon name={entry.name} open={isExpanded} />
                ) : (
                  <IdeFileIcon path={entry.relativePath} />
                )}
                {isRenaming ? (
                  <input
                    type="text"
                    className="ide-inline-input"
                    value={renameDraft}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitRenameEntry();
                      if (e.key === 'Escape') setRenamingPath(null);
                    }}
                    onBlur={() => void commitRenameEntry()}
                  />
                ) : (
                  <span className="ide-tree-name" title={entry.relativePath}>
                    {entry.name}
                  </span>
                )}
                {dirGitDot && (
                  <span
                    className={`ide-git-dot is-${dirGitDot}`}
                    aria-hidden="true"
                  />
                )}
                {gitBadge && (
                  <span className={`ide-git-badge is-${gitBadge}`}>
                    {gitBadge}
                  </span>
                )}
                {!isRenaming && (
                  <span
                    className="ide-tree-row-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {entry.isDir && (
                      <button
                        type="button"
                        className="ide-tree-action-btn"
                        title="在此目录新建文件"
                        onClick={() => {
                          setExpandedDirs((p) => ({
                            ...p,
                            [entry.relativePath]: true,
                          }));
                          void refreshDirectory(
                            projectRoot,
                            entry.relativePath,
                          );
                          setCreatingItem({
                            parentDir: entry.relativePath,
                            isDir: false,
                            draft: '',
                          });
                        }}
                      >
                        +
                      </button>
                    )}
                    <button
                      type="button"
                      className="ide-tree-action-btn"
                      title="重命名"
                      onClick={() => {
                        setRenamingPath(entry.relativePath);
                        setRenameDraft(entry.name);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="ide-tree-action-btn is-danger"
                      title="删除"
                      onClick={() => void handleDeleteEntry(entry)}
                    >
                      ×
                    </button>
                  </span>
                )}
              </div>
              {entry.isDir &&
                isExpanded &&
                renderTreeLevel(entry.relativePath, depth + 1)}
            </div>
          );
        })}
      </>
    );
  };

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
                <button
                  key={dir}
                  type="button"
                  className="ide-recent-item"
                  onClick={() => openProjectRoot(dir)}
                >
                  <strong>{projectFolderName(dir)}</strong>
                  <span>{dir}</span>
                </button>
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

    return (
      <div
        className={`ide-pane-wrap${focusedPane === pane ? ' is-focused' : ''}`}
        onMouseDown={() => setFocusedPane(pane)}
      >
        <IdeCodeEditor
          fileKey={`${projectRoot}::${buf.relativePath}`}
          projectRoot={projectRoot}
          relativePath={buf.relativePath}
          value={buf.content}
          language={buf.language}
          theme={theme}
          diagnostics={buf.diagnostics}
          lspEnabled={Boolean(
            lspDetection?.servers.some(
              (s) =>
                s.available &&
                (s.language === buf.language ||
                  (s.language === 'cpp' &&
                    (buf.language === 'c' || buf.language === 'cuda')) ||
                  (s.language === 'typescript' &&
                    buf.language === 'javascript')),
            ),
          )}
          showMinimap={showMinimap}
          jumpRequest={
            jumpRequest?.path === buf.relativePath ? jumpRequest.req : null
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
          onSave={() => void handleSaveFile(buf.relativePath)}
          onFormat={() => void handleFormatActiveFile()}
          onGotoDefinition={handleGotoDefinition}
          onRunInteractiveCode={(title, code) =>
            void handleRunInteractiveCode(title, code)
          }
          onCursorChange={(line, col) => {
            setBuffers((prev) => {
              const cur = prev[buf.relativePath];
              if (!cur || (cur.cursorLine === line && cur.cursorCol === col)) {
                return prev;
              }
              return {
                ...prev,
                [buf.relativePath]: {
                  ...cur,
                  cursorLine: line,
                  cursorCol: col,
                },
              };
            });
          }}
        />
      </div>
    );
  };

  return (
    <section className="ide-workspace" aria-label="工程代码编辑器">
      {/* Unified Compact Top Workbench Bar */}
      <header className="ide-topbar">
        <div className="ide-topbar-left">
          <button
            type="button"
            className="ide-quickopen-pill"
            title="快速打开项目文件 (Ctrl+P) · 输入 @ 跳转符号"
            onClick={() => {
              setPaletteMode('files');
              setPaletteQuery('');
              setPaletteIdx(0);
            }}
          >
            <span className="ide-quickopen-root">
              {projectRoot ? projectFolderName(projectRoot) : '选择工程目录'}
            </span>
            <span className="ide-quickopen-hint">Ctrl+P</span>
          </button>
        </div>

        <div
          className="ide-tabs-strip"
          role="tablist"
          aria-label="已打开工程文件"
        >
          {openOrder.map((path) => {
            const buf = buffers[path];
            if (!buf) return null;
            const dirty = buf.content !== buf.savedContent;
            const isActive = centerMode === 'editor' && path === activePath;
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

        <div className="ide-topbar-right">
          {activeBuffer?.language === 'python' && (
            <>
              <button
                type="button"
                className="ide-btn is-primary"
                title="交互运行当前 # %% 区块 (Shift+Enter)"
                onClick={() => {
                  const cell = extractInteractiveCellAtLine(
                    activeBuffer.content,
                    activeBuffer.cursorLine,
                  );
                  void handleRunInteractiveCode(cell.title, cell.code);
                }}
              >
                ▶ 运行块
              </button>
              <button
                type="button"
                className="ide-btn"
                title="在底部项目终端中整文件运行当前 Python 脚本"
                onClick={handleRunActivePythonFile}
              >
                终端运行
              </button>
            </>
          )}
          {activeBuffer &&
            (activeBuffer.language === 'python' ||
              activeBuffer.language === 'rust' ||
              activeBuffer.language === 'cpp' ||
              activeBuffer.language === 'c') && (
              <button
                type="button"
                className="ide-btn"
                title="格式化当前代码 (Shift+Alt+F · Ruff / rustfmt / clang-format)"
                onClick={() => void handleFormatActiveFile()}
              >
                格式化
              </button>
            )}
          <button
            type="button"
            className={`ide-btn${interactiveOpen ? ' is-active' : ''}`}
            title="切换右侧交互执行输出与 ML 张量显微镜"
            onClick={() => setInteractiveOpen((v) => !v)}
          >
            交互台
          </button>
          {gitStatus?.isRepo && (
            <button
              type="button"
              className={`ide-btn${centerMode === 'git-graph' ? ' is-active' : ''}`}
              title="在编辑器主区切换 Gitilla 多分支提交历史图"
              onClick={() => {
                if (centerMode === 'git-graph') {
                  setCenterMode('editor');
                } else {
                  openGitGraph();
                }
              }}
            >
              Git 图
            </button>
          )}
          <button
            type="button"
            className={`ide-btn${splitEditorOpen ? ' is-active' : ''}`}
            title="左右分屏对照编辑两个文件"
            onClick={() => {
              setSplitEditorOpen((prev) => {
                const next = !prev;
                if (next && !secondaryPath) {
                  const other =
                    openOrder.find((p) => p !== primaryPath) ?? primaryPath;
                  setSecondaryPath(other ?? null);
                }
                return next;
              });
            }}
          >
            分屏
          </button>
          <button
            type="button"
            className={`ide-btn${showMinimap ? ' is-active' : ''}`}
            title="显示或隐藏右侧代码缩略图 Minimap"
            onClick={() => setShowMinimap((v) => !v)}
          >
            缩略图
          </button>
          <button
            type="button"
            className={`ide-btn${terminalOpen ? ' is-active' : ''}`}
            title="切换底部真实项目终端与问题面板 (Ctrl+`)"
            onClick={() => setTerminalOpen((v) => !v)}
          >
            终端
          </button>
        </div>
      </header>

      {/* Main VS Code-Aligned Shell: Activity Bar | Side Panel | Editor + Terminal */}
      <div className="ide-body">
        <aside className="ide-activity-bar" aria-label="工程活动栏">
          <div className="ide-activity-group">
            <button
              type="button"
              className={`ide-activity-btn${sidebarOpen && activityPanel === 'explorer' ? ' is-active' : ''}`}
              title="资源管理器（项目文件树）"
              onClick={() => {
                if (sidebarOpen && activityPanel === 'explorer') {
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
              className={`ide-activity-btn${sidebarOpen && activityPanel === 'search' ? ' is-active' : ''}`}
              title="搜索 (Ctrl+Shift+F)"
              onClick={() => {
                if (sidebarOpen && activityPanel === 'search') {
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
              className={`ide-activity-btn${sidebarOpen && activityPanel === 'git' ? ' is-active' : ''}`}
              title="源代码管理 (Git 变更)"
              onClick={() => {
                if (sidebarOpen && activityPanel === 'git') {
                  setSidebarOpen(false);
                } else {
                  setActivityPanel('git');
                  setSidebarOpen(true);
                  if (projectRoot) void refreshGitStatus(projectRoot);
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
              className={`ide-activity-btn${interactiveOpen ? ' is-active' : ''}`}
              title="ML 交互台与张量显微镜"
              onClick={() => setInteractiveOpen((v) => !v)}
            >
              <IdeFlaskNavIcon />
            </button>
          </div>
          <div className="ide-activity-bottom">
            <button
              type="button"
              className={`ide-activity-btn${terminalOpen ? ' is-active' : ''}`}
              title="项目终端与问题面板 (Ctrl+`)"
              onClick={() => setTerminalOpen((v) => !v)}
            >
              <IdeTerminalNavIcon />
            </button>
          </div>
        </aside>

        {sidebarOpen && (
          <aside
            className="ide-sidebar"
            style={{ width: sidebarWidth }}
            aria-label="工程侧栏"
          >
            {activityPanel === 'explorer' && (
              <div className="ide-panel ide-explorer-panel">
                <div className="ide-panel-head">
                  <span className="ide-panel-title">资源管理器</span>
                  <div className="ide-panel-actions">
                    <button
                      type="button"
                      className="ide-icon-action"
                      title="打开本地工程目录…"
                      onClick={() => void handleChooseProjectFolder()}
                    >
                      <IdeFolderOpenIcon />
                    </button>
                  </div>
                </div>

                {/* Primary Collapsible Workspace Root Tree */}
                <div className="ide-explorer-section is-primary">
                  <div className="ide-section-header">
                    <button
                      type="button"
                      className="ide-section-toggle"
                      onClick={() => setRootSectionOpen((v) => !v)}
                    >
                      <IdeChevronIcon open={rootSectionOpen} />
                      <span className="ide-section-title">
                        {projectRoot
                          ? projectFolderName(projectRoot)
                          : '未打开文件夹'}
                      </span>
                    </button>
                    {projectRoot && (
                      <div className="ide-section-actions">
                        <button
                          type="button"
                          className="ide-icon-action"
                          title="新建文件"
                          onClick={() => {
                            setRootSectionOpen(true);
                            setCreatingItem({
                              parentDir: '',
                              isDir: false,
                              draft: '',
                            });
                          }}
                        >
                          <IdeNewFileIcon />
                        </button>
                        <button
                          type="button"
                          className="ide-icon-action"
                          title="新建文件夹"
                          onClick={() => {
                            setRootSectionOpen(true);
                            setCreatingItem({
                              parentDir: '',
                              isDir: true,
                              draft: '',
                            });
                          }}
                        >
                          <IdeNewFolderIcon />
                        </button>
                        <button
                          type="button"
                          className="ide-icon-action"
                          title="刷新资源管理器"
                          onClick={() => {
                            void refreshDirectory(projectRoot, '');
                            void refreshProjectIndex(projectRoot);
                            void refreshGitStatus(projectRoot);
                          }}
                        >
                          <IdeRefreshIcon />
                        </button>
                        <button
                          type="button"
                          className="ide-icon-action"
                          title="在资源管理器中折叠全部文件夹"
                          onClick={() => setExpandedDirs({})}
                        >
                          <IdeCollapseAllIcon />
                        </button>
                      </div>
                    )}
                  </div>

                  {rootSectionOpen && (
                    <div className="ide-panel-scroll ide-tree-scroll">
                      {!projectRoot ? (
                        <div className="ide-panel-empty">
                          <p>尚未打开工程目录</p>
                          <button
                            type="button"
                            className="ide-btn is-primary"
                            onClick={() => void handleChooseProjectFolder()}
                          >
                            选择本地文件夹
                          </button>
                        </div>
                      ) : (
                        renderTreeLevel('', 0)
                      )}
                    </div>
                  )}
                </div>

                {/* Bottom Collapsible Accordion: 大纲 (Outline) */}
                <div className="ide-explorer-accordion">
                  <button
                    type="button"
                    className="ide-accordion-header"
                    onClick={() => setOutlineSectionOpen((v) => !v)}
                  >
                    <IdeChevronIcon open={outlineSectionOpen} />
                    <span>大纲</span>
                    {activeBuffer && activeBuffer.symbols.length > 0 && (
                      <em className="ide-accordion-count">
                        {activeBuffer.symbols.length}
                      </em>
                    )}
                  </button>
                  {outlineSectionOpen && (
                    <div className="ide-accordion-body">
                      {!activeBuffer || activeBuffer.symbols.length === 0 ? (
                        <div className="ide-accordion-empty">
                          当前文件暂无可解析符号
                        </div>
                      ) : (
                        activeBuffer.symbols.map((sym, idx) => (
                          <button
                            key={`${sym.kind}-${sym.name}-${sym.line}-${idx}`}
                            type="button"
                            className="ide-outline-row"
                            style={{ paddingLeft: sym.parent ? 24 : 12 }}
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
                            <span className="ide-outline-name">{sym.name}</span>
                            <span className="ide-outline-ln">{sym.line}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Bottom Collapsible Accordion: 已打开的编辑器 (Open Editors) */}
                <div className="ide-explorer-accordion">
                  <button
                    type="button"
                    className="ide-accordion-header"
                    onClick={() => setOpenEditorsSectionOpen((v) => !v)}
                  >
                    <IdeChevronIcon open={openEditorsSectionOpen} />
                    <span>已打开编辑</span>
                    {openOrder.length > 0 && (
                      <em className="ide-accordion-count">
                        {openOrder.length}
                      </em>
                    )}
                  </button>
                  {openEditorsSectionOpen && (
                    <div className="ide-accordion-body">
                      {openOrder.length === 0 ? (
                        <div className="ide-accordion-empty">暂未打开文件</div>
                      ) : (
                        openOrder.map((path) => {
                          const buf = buffers[path];
                          if (!buf) return null;
                          const dirty = buf.content !== buf.savedContent;
                          return (
                            <button
                              key={`oe-${path}`}
                              type="button"
                              className={`ide-outline-row${path === activePath ? ' is-active' : ''}`}
                              onClick={() => void openFile(path)}
                            >
                              <IdeFileIcon path={path} />
                              <span className="ide-outline-name">
                                {buf.name}
                              </span>
                              {dirty && <span className="ide-tab-dirty" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activityPanel === 'search' && (
              <div className="ide-panel">
                <div className="ide-panel-head">
                  <span className="ide-panel-title">全局搜索（Rust 引擎）</span>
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
                    <div key={group.relativePath} className="ide-search-group">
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
                          <span className="ide-search-text">{m.lineText}</span>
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
                onOpenDiff={(rel, staged) => void openWorkingDiff(rel, staged)}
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
                    () => ideApi.gitDiscardPaths(projectRoot, paths, untracked),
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
                    { reloadFiles: true, successMsg: `已创建并切换至 ${name}` },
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
                      ideApi.gitStashPush(projectRoot, msg || undefined, true),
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

        {/* Center Editor + Breadcrumbs + Optional Diff + Bottom Terminal */}
        <div className="ide-center">
          {/* VS Code Breadcrumbs Bar (hidden while full-stage Git Graph/Diff/Conflict is focused) */}
          {centerMode === 'editor' && activeBuffer && (
            <div className="ide-breadcrumbs" aria-label="文件路径与符号面包屑">
              <div className="ide-breadcrumbs-trail">
                {activeBuffer.relativePath.split('/').map((seg, idx, arr) => (
                  <span key={`${seg}-${idx}`} className="ide-crumb-seg">
                    {idx > 0 && <i className="ide-crumb-sep">&rsaquo;</i>}
                    <span
                      className={idx === arr.length - 1 ? 'is-file' : undefined}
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

          {/* Center Stage: Gitilla Commit Graph / Interactive Diff / Conflict Resolver / Code Editor */}
          <div
            className={`ide-editor-stage${centerMode === 'editor' && splitEditorOpen ? ' is-split' : ''}`}
          >
            {centerMode === 'git-graph' ? (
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
              </>
            )}
          </div>

          {/* Collapsible Bottom Drawer: Native Terminal + LSP/Ruff Problems */}
          {terminalOpen && (
            <div
              className="ide-terminal-drawer"
              style={{ height: terminalHeight }}
            >
              <div
                className="ide-terminal-resizer"
                onPointerDown={startTerminalResize}
                onPointerMove={moveTerminalResize}
                onPointerUp={endTerminalResize}
              />
              <div className="ide-terminal-head">
                <div className="ide-bottom-tabs">
                  <button
                    type="button"
                    className={`ide-bottom-tab${bottomTab === 'terminal' ? ' is-active' : ''}`}
                    onClick={() => setBottomTab('terminal')}
                  >
                    终端 ·{' '}
                    {projectRoot ? projectFolderName(projectRoot) : '本地'}
                  </button>
                  <button
                    type="button"
                    className={`ide-bottom-tab${bottomTab === 'problems' ? ' is-active' : ''}`}
                    onClick={() => setBottomTab('problems')}
                  >
                    问题 ({activeDiagnostics.length})
                  </button>
                </div>
                <div className="ide-panel-actions">
                  {bottomTab === 'terminal' && (
                    <button
                      type="button"
                      className="ide-panel-icon-btn"
                      onClick={() => terminalRef.current?.clear()}
                    >
                      清屏
                    </button>
                  )}
                  <button
                    type="button"
                    className="ide-panel-icon-btn"
                    onClick={() => setTerminalOpen(false)}
                  >
                    收起
                  </button>
                </div>
              </div>
              <div className="ide-terminal-body">
                {bottomTab === 'problems' ? (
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
                ) : (
                  <TerminalSessionView
                    ref={terminalRef}
                    tab={terminalTab}
                    theme={theme}
                    active={active && terminalOpen && bottomTab === 'terminal'}
                    isFocused
                  />
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Companion Interactive Execution & Tensor Microscope */}
        {interactiveOpen && (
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
          {(activeLspName || lspDetection?.ruffPath) && (
            <span className="ide-status-item is-accent">
              LSP:{' '}
              {[activeLspName, lspDetection?.ruffPath ? 'ruff' : null]
                .filter(Boolean)
                .join(' + ')}
            </span>
          )}
          <span className="ide-status-item">
            {indexedFiles.length > 0 ? `${indexedFiles.length} 文件` : '未索引'}
          </span>
          {interactiveCellCount > 0 && (
            <span className="ide-status-item is-accent">
              # %% {interactiveCellCount} 个交互区块
            </span>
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
              <span className="ide-status-item">
                Ln {activeBuffer.cursorLine}, Col {activeBuffer.cursorCol}
              </span>
              <span className="ide-status-item">Spaces: 4</span>
              <span className="ide-status-item">UTF-8</span>
              <span className="ide-status-item">
                {ideLanguageLabel(activeBuffer.language)}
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

      {notice && (
        <div className="ide-toast" role="status" aria-live="polite">
          {notice}
        </div>
      )}
    </section>
  );
}
