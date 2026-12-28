import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { isTauri } from '@tauri-apps/api/core';
import { CodeLanguageIcon } from '../development/DevelopmentFileIcon';
import type { LibrarySnapshot } from '../library/library';
import { ideApi } from '../terminal/ide/ide-api';
import {
  IdeBackChevronGlyph,
  IdeChevronIcon,
  IdeCloseGlyph,
  IdeCollapseSidebarGlyph,
  IdeFileIcon,
  IdeFolderIcon,
  IdeFolderPlusGlyph,
  IdePlusGlyph,
  IdeRefreshIcon,
  IdeRenameGlyph,
  IdeSettingsGearGlyph,
  IdeTreeCollapseGlyph,
  IdeTreeSearchGlyph,
} from '../terminal/ide/IdeFileIcons';
import type { IdeGitHubAuthStatus } from '../terminal/ide/ide-types';
import { PublishGitPipelinePanel } from './PublishGitPipelinePanel';
import { PublishNewProjectModal } from './PublishNewProjectModal';
import { PublishPickerModal } from './PublishPickerModal';
import { PublishRepoHeatmapPanel } from './PublishRepoHeatmap';
import { publishApi } from './publish-api';
import {
  addPublishFolderPath,
  buildPublishExportPayloads,
  buildPublishFolderTree,
  computeFallbackPublishTargetPath,
  countPendingPublishItems,
  createPublishProject,
  deletePublishFolderPaths,
  detectCustomFileLanguage,
  expandPublishFolderAncestors,
  flattenPublishFolderTree,
  formatPublishCommitMessage,
  formatPublishFolderOptionLabel,
  formatPublishRelativeTime,
  loadPublishStore,
  movePublishManifestItem,
  normalizePublishFolderPath,
  PUBLISH_MANIFEST_CHANGED_EVENT,
  PUBLISH_PROJECT_TEMPLATES,
  PUBLISH_SITE_THEMES,
  renamePublishFolderPaths,
  resolveNewPublishFolderPath,
  sanitizeCustomRepoPath,
  savePublishStore,
  slugifyPublishName,
  suggestGitHubRepoSlug,
  type PublishFolderTreeNode,
  type PublishItemDropTarget,
} from './publish-model';
import type {
  PublishGitActionKind,
  PublishGitRepoState,
  PublishGitStep,
  PublishItemDiff,
  PublishManifestItem,
  PublishPagesStatus,
  PublishPreviewResult,
  PublishProject,
  PublishProjectTemplateId,
  PublishSourceKind,
  PublishStore,
  PublishSyncHistoryEntry,
} from './publish-types';
import './publish-workspace.css';

const EMPTY_PROJECT_PLACEHOLDER: PublishProject = createPublishProject({
  name: '公开知识站',
});

export interface PublishWorkspaceProps {
  active: boolean;
  librarySnapshot: LibrarySnapshot | null;
  activeProjectRoot?: string;
  renderDocumentPreview: (markdown: string) => { html: string; source: string };
  onClose?: () => void;
  onFlashNotice?: (msg: string) => void;
}

type SidebarFilter = 'all' | PublishSourceKind | 'pending';
type MainTab = 'manifest' | 'git' | 'site' | 'automation';
type ItemPreviewTab = 'edit' | 'rendered' | 'diff' | 'source';

interface DraggingPublishItem {
  itemId: string;
  title: string;
  sourceKind: PublishSourceKind;
  language?: string;
  iconPath: string;
  sourceFolder: string;
  x: number;
  y: number;
}

function sourceKindLabel(kind: PublishSourceKind): string {
  if (kind === 'jupyter') return 'Jupyter';
  if (kind === 'code') return '代码';
  if (kind === 'custom') return '自建';
  return '知识库';
}

function statusLabel(status?: string): string {
  switch (status) {
    case 'added':
      return '新增';
    case 'modified':
      return '已更新';
    case 'unchanged':
      return '已同步';
    case 'missing':
      return '缺失';
    default:
      return '待同步';
  }
}

function ExternalLinkGlyph() {
  return (
    <svg
      viewBox="0 0 14 14"
      width="11"
      height="11"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5.5 2.5h6v6" />
      <path d="M11.5 2.5 5 9" />
      <path d="M9.5 8.5v3h-7v-7h3" />
    </svg>
  );
}

function RepoBookGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.2 2.6h8.2a1.4 1.4 0 0 1 1.4 1.4v9.4H4.6a1.4 1.4 0 0 0-1.4 1.4V2.6Z" />
      <path d="M3.2 12.2a1.4 1.4 0 0 1 1.4-1.4h8.2" />
      <path d="M6 5.6h4.2" />
    </svg>
  );
}

export function PublishWorkspace({
  active,
  librarySnapshot,
  activeProjectRoot,
  renderDocumentPreview,
  onClose,
  onFlashNotice,
}: PublishWorkspaceProps) {
  const [store, setStore] = useState<PublishStore>(() => loadPublishStore());
  const activeProject = useMemo(
    () => store.projects.find((p) => p.id === store.activeProjectId) ?? null,
    [store],
  );
  const manifest: PublishProject = activeProject ?? EMPTY_PROJECT_PLACEHOLDER;
  const activeProjectIdRef = useRef<string | null>(store.activeProjectId);
  activeProjectIdRef.current = store.activeProjectId;

  const [projectSwitcherOpen, setProjectSwitcherOpen] = useState(false);
  const projectSwitcherRef = useRef<HTMLDivElement | null>(null);
  const [newProjectModal, setNewProjectModal] = useState<{
    open: boolean;
    templateId?: PublishProjectTemplateId;
    initialName?: string;
  }>({ open: false });
  const [hubSearch, setHubSearch] = useState('');
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<
    string | null
  >(null);
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(
    null,
  );
  const [renameProjectDraft, setRenameProjectDraft] = useState('');

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [creatingFolder, setCreatingFolder] = useState(false);
  /** When set alongside `creatingFolder`, opens the inline creator directly inside that parent folder. */
  const [creatingFolderAnchor, setCreatingFolderAnchor] = useState<
    string | null
  >(null);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [folderContextMenu, setFolderContextMenu] = useState<{
    path: string;
    name: string;
    x: number;
    y: number;
  } | null>(null);
  const folderContextMenuRef = useRef<HTMLDivElement | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');

  // Long-press & pointer drag-and-drop for moving/reordering files in the sidebar tree
  const treeScrollRef = useRef<HTMLDivElement | null>(null);
  const [draggingItem, setDraggingItem] = useState<DraggingPublishItem | null>(
    null,
  );
  const [dropTarget, setDropTarget] = useState<PublishItemDropTarget | null>(
    null,
  );
  const dropTargetRef = useRef<PublishItemDropTarget | null>(null);
  dropTargetRef.current = dropTarget;
  const collapsedFoldersRef = useRef(collapsedFolders);
  collapsedFoldersRef.current = collapsedFolders;
  const suppressFileClickUntilRef = useRef<number>(0);
  const cleanupActiveDragRef = useRef<(() => void) | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerFolder, setPickerFolder] = useState('');
  const [pickerInitialTab, setPickerInitialTab] =
    useState<PublishSourceKind>('knowledge');
  const [mainTab, setMainTab] = useState<MainTab>('manifest');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<ItemPreviewTab>('rendered');
  const [itemDiff, setItemDiff] = useState<PublishItemDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [undoRemoved, setUndoRemoved] = useState<PublishManifestItem | null>(
    null,
  );
  const customScanTimerRef = useRef<number | null>(null);

  const openPicker = useCallback(
    (folder: string, tab: PublishSourceKind = 'knowledge') => {
      setPickerFolder(folder);
      setPickerInitialTab(tab);
      setPickerOpen(true);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (customScanTimerRef.current !== null) {
        window.clearTimeout(customScanTimerRef.current);
      }
    };
  }, []);

  // GitHub auth & repo binding
  const [authStatus, setAuthStatus] = useState<IdeGitHubAuthStatus | null>(
    null,
  );
  const [patInput, setPatInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [repoFormOpen, setRepoFormOpen] = useState(false);
  const [repoFormMode, setRepoFormMode] = useState<'create' | 'bind'>('create');
  const [repoNameDraft, setRepoNameDraft] = useState('seamind-knowledge-site');
  const [repoDescDraft, setRepoDescDraft] = useState(
    '公开知识笔记、Jupyter 实验本与代码精选',
  );
  const [repoPrivate, setRepoPrivate] = useState(false);
  const [repoBusy, setRepoBusy] = useState(false);

  // Preview diff, security scan, Pages status & Sync state
  const [previewResult, setPreviewResult] =
    useState<PublishPreviewResult | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [pagesStatus, setPagesStatus] = useState<PublishPagesStatus | null>(
    null,
  );
  const [pagesBusy, setPagesBusy] = useState(false);
  const [commitDraft, setCommitDraft] = useState('');
  const [allowWarnings, setAllowWarnings] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [gitState, setGitState] = useState<PublishGitRepoState | null>(null);
  const [gitInspectBusy, setGitInspectBusy] = useState(false);
  const [gitActionBusy, setGitActionBusy] = useState<string | null>(null);
  const [heatmapRefreshNonce, setHeatmapRefreshNonce] = useState(0);
  const [lastPipelineSteps, setLastPipelineSteps] = useState<PublishGitStep[]>(
    [],
  );
  const [lastPipelineError, setLastPipelineError] = useState<{
    message: string;
    errorCode?: string | null;
    missingWorkflowScope?: boolean;
  } | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = useCallback(
    (msg: string) => {
      if (onFlashNotice) {
        onFlashNotice(msg);
      } else {
        setLocalNotice(msg);
        if (noticeTimerRef.current !== null) {
          window.clearTimeout(noticeTimerRef.current);
        }
        noticeTimerRef.current = window.setTimeout(() => {
          noticeTimerRef.current = null;
          setLocalNotice(null);
        }, 3200);
      }
    },
    [onFlashNotice],
  );

  const updateStore = useCallback(
    (updater: (prev: PublishStore) => PublishStore) => {
      setStore((prev) => {
        const next = updater(prev);
        savePublishStore(next);
        return next;
      });
    },
    [],
  );

  const updateManifest = useCallback(
    (updater: (prev: PublishProject) => PublishProject) => {
      setStore((prev) => {
        const targetId = prev.activeProjectId;
        if (!targetId) return prev;
        let touched = false;
        const projects = prev.projects.map((proj) => {
          if (proj.id !== targetId) return proj;
          touched = true;
          const updated = updater(proj);
          return { ...updated, updatedAt: Date.now() };
        });
        if (!touched) return prev;
        const next: PublishStore = { ...prev, projects };
        savePublishStore(next);
        return next;
      });
    },
    [],
  );

  // Sync with external updates (e.g. background auto-sync scheduler running in ProjectIdeWorkspace)
  useEffect(() => {
    const onChanged = () => setStore(loadPublishStore());
    window.addEventListener(PUBLISH_MANIFEST_CHANGED_EVENT, onChanged);
    return () =>
      window.removeEventListener(PUBLISH_MANIFEST_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    if (!projectSwitcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        projectSwitcherRef.current &&
        !projectSwitcherRef.current.contains(e.target as Node)
      ) {
        setProjectSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProjectSwitcherOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [projectSwitcherOpen]);

  const refreshAuthStatus = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const st = await ideApi.githubAuthStatus();
      setAuthStatus(st);
    } catch {
      // ignore
    }
  }, []);

  const runPreviewScan = useCallback(
    async (targetProject: PublishProject) => {
      if (!isTauri()) return;
      const targetId = targetProject.id;
      setPreviewBusy(true);
      try {
        const payloads = buildPublishExportPayloads(targetProject.items);
        const res = await publishApi.previewBuild(
          targetProject.siteConfig,
          payloads,
        );
        if (activeProjectIdRef.current === targetId) {
          setPreviewResult(res);
        }
      } catch (err) {
        if (activeProjectIdRef.current === targetId) {
          flashNotice(
            err instanceof Error ? err.message : '扫描待同步内容失败',
          );
        }
      } finally {
        if (activeProjectIdRef.current === targetId) {
          setPreviewBusy(false);
        }
      }
    },
    [flashNotice],
  );

  const refreshGitState = useCallback(async (targetProject: PublishProject) => {
    if (!isTauri()) return;
    const targetId = targetProject.id;
    setGitInspectBusy(true);
    try {
      const st = await publishApi.gitInspect(targetProject.siteConfig);
      if (activeProjectIdRef.current === targetId) {
        setGitState(st);
      }
    } catch {
      if (activeProjectIdRef.current === targetId) {
        setGitState(null);
      }
    } finally {
      if (activeProjectIdRef.current === targetId) {
        setGitInspectBusy(false);
      }
    }
  }, []);

  const refreshPagesStatus = useCallback(
    async (owner: string, repo: string, targetProjectId?: string) => {
      if (!isTauri() || !owner.trim() || !repo.trim()) return;
      setPagesBusy(true);
      try {
        const st = await publishApi.getPagesStatus(owner, repo);
        if (
          !targetProjectId ||
          activeProjectIdRef.current === targetProjectId
        ) {
          setPagesStatus(st);
        }
      } catch {
        if (
          !targetProjectId ||
          activeProjectIdRef.current === targetProjectId
        ) {
          setPagesStatus(null);
        }
      } finally {
        if (
          !targetProjectId ||
          activeProjectIdRef.current === targetProjectId
        ) {
          setPagesBusy(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!folderContextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        folderContextMenuRef.current &&
        !folderContextMenuRef.current.contains(e.target as Node)
      ) {
        setFolderContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFolderContextMenu(null);
    };
    const onScroll = () => setFolderContextMenu(null);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [folderContextMenu]);

  useEffect(() => {
    if (
      !active ||
      !selectedFolder ||
      folderContextMenu ||
      creatingFolder ||
      renamingFolder
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedFolder(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    active,
    creatingFolder,
    folderContextMenu,
    renamingFolder,
    selectedFolder,
  ]);

  const selectProject = useCallback(
    (projectId: string | null) => {
      setProjectSwitcherOpen(false);
      setSelectedItemId(null);
      setPreviewResult(null);
      setPagesStatus(null);
      setGitState(null);
      setLastPipelineSteps([]);
      setLastPipelineError(null);
      setItemDiff(null);
      setUndoRemoved(null);
      setRepoFormOpen(false);
      setCommitDraft('');
      setAllowWarnings(false);
      setCollapsedFolders({});
      setSearchQuery('');
      setSearchOpen(false);
      setCreatingFolder(false);
      setCreatingFolderAnchor(null);
      setSelectedFolder(null);
      setFolderContextMenu(null);
      setRenamingFolder(null);
      setConfirmDeleteProjectId(null);
      setMainTab('manifest');

      const latest = loadPublishStore();
      const target = projectId
        ? (latest.projects.find((p) => p.id === projectId) ?? null)
        : null;
      const nextStore: PublishStore = {
        ...latest,
        activeProjectId: target ? target.id : null,
      };
      activeProjectIdRef.current = nextStore.activeProjectId;
      setStore(nextStore);
      savePublishStore(nextStore);

      if (target) {
        setRepoNameDraft(
          target.siteConfig.repo.trim() || suggestGitHubRepoSlug(target.name),
        );
        setRepoDescDraft(
          target.description.trim() || target.siteConfig.siteDescription,
        );
        void runPreviewScan(target);
        void refreshGitState(target);
        if (target.siteConfig.owner && target.siteConfig.repo) {
          void refreshPagesStatus(
            target.siteConfig.owner,
            target.siteConfig.repo,
            target.id,
          );
        }
      }
    },
    [refreshGitState, refreshPagesStatus, runPreviewScan],
  );

  const handleProjectCreated = useCallback(
    (created: PublishProject, message: string) => {
      setNewProjectModal({ open: false });
      setProjectSwitcherOpen(false);
      setSelectedItemId(null);
      setPreviewResult(null);
      setPagesStatus(null);
      setGitState(null);
      setLastPipelineSteps([]);
      setLastPipelineError(null);
      setItemDiff(null);
      setUndoRemoved(null);
      setRepoFormOpen(false);
      setCommitDraft('');
      setAllowWarnings(false);
      setCollapsedFolders({});
      setSearchQuery('');
      setCreatingFolder(false);
      setCreatingFolderAnchor(null);
      setSelectedFolder(null);
      setFolderContextMenu(null);
      setMainTab('manifest');

      const latest = loadPublishStore();
      const nextStore: PublishStore = {
        ...latest,
        activeProjectId: created.id,
        projects: [...latest.projects, created],
      };
      activeProjectIdRef.current = created.id;
      setStore(nextStore);
      savePublishStore(nextStore);
      setRepoNameDraft(
        created.siteConfig.repo.trim() || suggestGitHubRepoSlug(created.name),
      );
      setRepoDescDraft(created.description);
      flashNotice(message);
      void runPreviewScan(created);
      void refreshGitState(created);
      if (created.siteConfig.owner && created.siteConfig.repo) {
        void refreshPagesStatus(
          created.siteConfig.owner,
          created.siteConfig.repo,
          created.id,
        );
      }
    },
    [flashNotice, refreshGitState, refreshPagesStatus, runPreviewScan],
  );

  const handleRenameProject = useCallback(
    (projectId: string, rawName: string) => {
      const clean = rawName.trim();
      setRenamingProjectId(null);
      if (!clean) return;
      updateStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const shouldSyncTitle =
            !p.siteConfig.siteTitle.trim() ||
            p.siteConfig.siteTitle.trim() === p.name.trim();
          return {
            ...p,
            name: clean,
            updatedAt: Date.now(),
            siteConfig: shouldSyncTitle
              ? { ...p.siteConfig, siteTitle: clean }
              : p.siteConfig,
          };
        }),
      }));
      flashNotice(`已重命名项目为「${clean}」`);
    },
    [flashNotice, updateStore],
  );

  const handleDeleteProject = useCallback(
    (projectId: string) => {
      const target = store.projects.find((p) => p.id === projectId);
      setConfirmDeleteProjectId(null);
      const leavingActive = store.activeProjectId === projectId;
      if (leavingActive) {
        setSelectedItemId(null);
        setPreviewResult(null);
        setPagesStatus(null);
        setItemDiff(null);
        setUndoRemoved(null);
      }
      updateStore((prev) => ({
        ...prev,
        activeProjectId:
          prev.activeProjectId === projectId ? null : prev.activeProjectId,
        projects: prev.projects.filter((p) => p.id !== projectId),
      }));
      flashNotice(
        `已移除项目「${target?.name ?? '未命名'}」（本地源文件与远端 GitHub 仓库均完好保留）`,
      );
    },
    [flashNotice, store.activeProjectId, store.projects, updateStore],
  );

  useEffect(() => {
    if (!active) return;
    const latestStore = loadPublishStore();
    setStore(latestStore);
    void refreshAuthStatus();
    const cur = latestStore.projects.find(
      (p) => p.id === latestStore.activeProjectId,
    );
    if (cur) {
      setRepoNameDraft(
        cur.siteConfig.repo.trim() || suggestGitHubRepoSlug(cur.name),
      );
      setRepoDescDraft(
        cur.description.trim() || cur.siteConfig.siteDescription,
      );
      void runPreviewScan(cur);
      void refreshGitState(cur);
      if (cur.siteConfig.owner && cur.siteConfig.repo) {
        void refreshPagesStatus(
          cur.siteConfig.owner,
          cur.siteConfig.repo,
          cur.id,
        );
      }
    }
  }, [
    active,
    refreshAuthStatus,
    refreshGitState,
    refreshPagesStatus,
    runPreviewScan,
  ]);

  // Load line-by-line diff when user switches to 'diff' tab for a selected file
  useEffect(() => {
    if (
      !activeProject ||
      !selectedItemId ||
      previewTab !== 'diff' ||
      !isTauri()
    )
      return;
    let cancelled = false;
    setDiffLoading(true);
    const payloads = buildPublishExportPayloads(activeProject.items);
    void publishApi
      .itemDiff(activeProject.siteConfig, payloads, selectedItemId)
      .then((res) => {
        if (!cancelled) setItemDiff(res);
      })
      .catch(() => {
        if (!cancelled) setItemDiff(null);
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject, previewTab, selectedItemId]);

  const statusByItemId = useMemo(() => {
    const map = new Map<string, PublishPreviewResult['items'][number]>();
    for (const st of previewResult?.items ?? []) {
      map.set(st.id, st);
    }
    return map;
  }, [previewResult]);

  const findingsByItemId = useMemo(() => {
    const map = new Map<string, PublishPreviewResult['findings']>();
    for (const f of previewResult?.findings ?? []) {
      const arr = map.get(f.itemId) ?? [];
      arr.push(f);
      map.set(f.itemId, arr);
    }
    return map;
  }, [previewResult]);

  const pendingChangeCount = useMemo(() => {
    if (previewResult) {
      return (
        previewResult.addedCount +
        previewResult.modifiedCount +
        previewResult.removedCount
      );
    }
    return manifest.items.filter((i) => !i.lastSyncedHash).length;
  }, [manifest.items, previewResult]);

  const secretBlockerCount = useMemo(
    () =>
      (previewResult?.findings ?? []).filter((f) => f.severity === 'secret')
        .length,
    [previewResult],
  );

  const filteredItemsByFolder = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, PublishManifestItem[]>();
    for (const rawFolder of manifest.folders) {
      const folder = normalizePublishFolderPath(rawFolder);
      if (folder && !map.has(folder)) {
        map.set(folder, []);
      }
    }
    for (const item of manifest.items) {
      const liveSt = statusByItemId.get(item.id)?.status;
      if (sidebarFilter === 'pending') {
        if (liveSt === 'unchanged') continue;
      } else if (sidebarFilter !== 'all' && item.sourceKind !== sidebarFilter) {
        continue;
      }
      const normFolder = normalizePublishFolderPath(item.folder) || item.folder;
      if (q) {
        const hay =
          `${item.title} ${normFolder} ${item.sourcePath ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const bucket = map.get(normFolder) ?? [];
      bucket.push(item);
      map.set(normFolder, bucket);
    }
    return map;
  }, [
    manifest.folders,
    manifest.items,
    searchQuery,
    sidebarFilter,
    statusByItemId,
  ]);

  const fullFolderTree = useMemo(() => {
    const emptyMap = new Map<string, PublishManifestItem[]>();
    for (const item of manifest.items) {
      const folder = normalizePublishFolderPath(item.folder) || item.folder;
      const arr = emptyMap.get(folder) ?? [];
      arr.push(item);
      emptyMap.set(folder, arr);
    }
    return buildPublishFolderTree(manifest.folders, emptyMap);
  }, [manifest.folders, manifest.items]);

  const folderOptions = useMemo(
    () => flattenPublishFolderTree(fullFolderTree),
    [fullFolderTree],
  );

  const visibleFolderTree = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return buildPublishFolderTree(manifest.folders, filteredItemsByFolder);
    }
    const matchingFolders: string[] = [];
    for (const opt of folderOptions) {
      const hasItems = (filteredItemsByFolder.get(opt.path)?.length ?? 0) > 0;
      if (hasItems || opt.path.toLowerCase().includes(q)) {
        matchingFolders.push(opt.path);
      }
    }
    return buildPublishFolderTree(matchingFolders, filteredItemsByFolder);
  }, [filteredItemsByFolder, folderOptions, manifest.folders, searchQuery]);

  const allTreeFolderPaths = useMemo(
    () => folderOptions.map((o) => o.path),
    [folderOptions],
  );

  const effectiveSelectedFolder = useMemo(() => {
    if (!selectedFolder) return null;
    const norm = normalizePublishFolderPath(selectedFolder);
    return norm && allTreeFolderPaths.includes(norm) ? norm : null;
  }, [allTreeFolderPaths, selectedFolder]);

  const selectedItem = useMemo(
    () => manifest.items.find((i) => i.id === selectedItemId) ?? null,
    [manifest.items, selectedItemId],
  );

  const selectedItemPreview = selectedItem
    ? (statusByItemId.get(selectedItem.id) ?? null)
    : null;

  const renderedPreviewHtml = useMemo(() => {
    if (!selectedItem) return '';
    const rawMd =
      selectedItem.sourceKind === 'custom'
        ? (selectedItem.inlineContent ??
          selectedItemPreview?.previewMarkdown ??
          '')
        : (selectedItemPreview?.previewMarkdown ?? '');
    if (!rawMd) return '';
    if (selectedItem.sourceKind === 'custom') {
      const lang =
        selectedItem.language ?? detectCustomFileLanguage(selectedItem.title);
      const isMd =
        lang === 'markdown' || /\.mdx?$|\.markdown$/i.test(selectedItem.title);
      if (!isMd) {
        const fence = rawMd.includes('```') ? '~~~~' : '```';
        return renderDocumentPreview(`${fence}${lang}\n${rawMd}\n${fence}`)
          .html;
      }
    }
    return renderDocumentPreview(rawMd).html;
  }, [
    renderDocumentPreview,
    selectedItem,
    selectedItemPreview?.previewMarkdown,
  ]);

  const allCollapsed =
    allTreeFolderPaths.length > 0 &&
    allTreeFolderPaths.every((f) => Boolean(collapsedFolders[f]));

  const isRepoBound = Boolean(
    manifest.siteConfig.owner.trim() && manifest.siteConfig.repo.trim(),
  );

  const computedPagesUrl = useMemo(() => {
    if (pagesStatus?.htmlUrl) return pagesStatus.htmlUrl;
    if (previewResult?.pagesUrl && isRepoBound) return previewResult.pagesUrl;
    if (!isRepoBound) return '';
    const custom = manifest.siteConfig.customDomain.trim();
    if (custom) {
      return custom.startsWith('http') ? custom : `https://${custom}`;
    }
    return `https://${manifest.siteConfig.owner.toLowerCase()}.github.io/${manifest.siteConfig.repo}/`;
  }, [
    isRepoBound,
    manifest.siteConfig,
    pagesStatus?.htmlUrl,
    previewResult?.pagesUrl,
  ]);

  const activeThemeMeta = useMemo(
    () =>
      PUBLISH_SITE_THEMES.find((t) => t.id === manifest.siteConfig.siteTheme) ??
      PUBLISH_SITE_THEMES[0],
    [manifest.siteConfig.siteTheme],
  );

  const previewCommitText = useMemo(
    () =>
      formatPublishCommitMessage(manifest.autoSync.commitTemplate, {
        added: previewResult?.addedCount ?? 0,
        modified: previewResult?.modifiedCount ?? 0,
        removed: previewResult?.removedCount ?? 0,
      }),
    [
      manifest.autoSync.commitTemplate,
      previewResult?.addedCount,
      previewResult?.modifiedCount,
      previewResult?.removedCount,
    ],
  );

  // Folder CRUD (supports arbitrary nested subfolders, matching Knowledge Base UX)
  const expandFolderChain = useCallback((folderPath: string) => {
    const ancestors = expandPublishFolderAncestors(folderPath);
    if (ancestors.length === 0) return;
    setCollapsedFolders((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const anc of ancestors) {
        if (next[anc]) {
          delete next[anc];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const openInlineSubfolderCreator = useCallback(
    (parentPath: string | null) => {
      const cleanParent = parentPath
        ? normalizePublishFolderPath(parentPath)
        : null;
      setFolderContextMenu(null);
      setRenamingFolder(null);
      setNewFolderDraft('');
      setCreatingFolder(true);
      setCreatingFolderAnchor(cleanParent);
      if (cleanParent) {
        setSelectedFolder(cleanParent);
        expandFolderChain(cleanParent);
      }
    },
    [expandFolderChain],
  );

  const cancelCreateFolder = useCallback(() => {
    setCreatingFolder(false);
    setCreatingFolderAnchor(null);
    setNewFolderDraft('');
  }, []);

  const handleCreateFolder = (overrideParent?: string | null) => {
    const parentScope =
      overrideParent !== undefined
        ? overrideParent
        : creatingFolderAnchor !== null
          ? creatingFolderAnchor
          : effectiveSelectedFolder;
    const targetPath = resolveNewPublishFolderPath(newFolderDraft, parentScope);
    if (!targetPath) {
      cancelCreateFolder();
      return;
    }
    updateManifest((prev) => ({
      ...prev,
      folders: addPublishFolderPath(prev.folders, targetPath),
    }));
    expandFolderChain(targetPath);
    setSelectedFolder(targetPath);
    cancelCreateFolder();
  };

  const handleRenameFolder = () => {
    if (!renamingFolder) return;
    const oldPath = renamingFolder;
    const result = renamePublishFolderPaths(
      manifest.folders,
      manifest.items,
      oldPath,
      renameFolderDraft,
    );
    if (!result.nextPath || result.nextPath === oldPath) {
      setRenamingFolder(null);
      return;
    }
    updateManifest((prev) => {
      const applied = renamePublishFolderPaths(
        prev.folders,
        prev.items,
        oldPath,
        renameFolderDraft,
      );
      return {
        ...prev,
        folders: applied.folders,
        items: applied.items,
      };
    });
    setSelectedFolder((prev) => {
      if (!prev) return prev;
      if (prev === oldPath) return result.nextPath;
      if (prev.startsWith(`${oldPath}/`)) {
        return `${result.nextPath}${prev.slice(oldPath.length)}`;
      }
      return prev;
    });
    setCollapsedFolders((prev) => {
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (k === oldPath) {
          next[result.nextPath] = v;
        } else if (k.startsWith(`${oldPath}/`)) {
          next[`${result.nextPath}${k.slice(oldPath.length)}`] = v;
        } else {
          next[k] = v;
        }
      }
      return next;
    });
    setRenamingFolder(null);
  };

  const handleDeleteFolder = (folder: string) => {
    const cleanTarget = normalizePublishFolderPath(folder);
    const preview = deletePublishFolderPaths(
      manifest.folders,
      manifest.items,
      cleanTarget,
    );
    updateManifest((prev) => {
      const applied = deletePublishFolderPaths(
        prev.folders,
        prev.items,
        cleanTarget,
      );
      return {
        ...prev,
        folders: applied.folders,
        items: applied.items,
      };
    });
    setSelectedFolder((prev) => {
      if (!prev) return prev;
      if (prev === cleanTarget || prev.startsWith(`${cleanTarget}/`)) {
        return null;
      }
      return prev;
    });
    setCollapsedFolders((prev) => {
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (k === cleanTarget || k.startsWith(`${cleanTarget}/`)) continue;
        next[k] = v;
      }
      return next;
    });
    flashNotice(
      `已删除文件夹「${cleanTarget}」（内部条目已移至「${preview.fallbackFolder}」）`,
    );
  };

  const handleAddItems = (newItems: PublishManifestItem[]) => {
    let updatedManifest: PublishProject | null = null;
    let addedUnique: PublishManifestItem[] = [];
    updateManifest((prev) => {
      const existingIds = new Set(prev.items.map((i) => i.id));
      const unique = newItems.filter((i) => !existingIds.has(i.id));
      addedUnique = unique;
      const next: PublishProject = {
        ...prev,
        items: [...prev.items, ...unique],
      };
      updatedManifest = next;
      return next;
    });
    if (addedUnique.length === 1 && addedUnique[0].sourceKind === 'custom') {
      setSelectedItemId(addedUnique[0].id);
      setPreviewTab('edit');
    }
    flashNotice(`已添加 ${newItems.length} 项文件至「${manifest.name}」`);
    if (updatedManifest) {
      void runPreviewScan(updatedManifest);
    }
  };

  const handleUpdateCustomItem = (
    id: string,
    patch: {
      title?: string;
      inlineContent?: string;
      customTargetPath?: string | undefined;
    },
  ) => {
    let updatedManifest: PublishProject | null = null;
    updateManifest((prev) => {
      const next: PublishProject = {
        ...prev,
        items: prev.items.map((item) => {
          if (item.id !== id || item.sourceKind !== 'custom') return item;
          const nextTitle =
            patch.title !== undefined ? patch.title : item.title;
          const nextCustomPath =
            'customTargetPath' in patch
              ? patch.customTargetPath
              : item.customTargetPath;
          return {
            ...item,
            title: nextTitle,
            slug: slugifyPublishName(nextTitle || item.title),
            language: detectCustomFileLanguage(nextTitle || item.title),
            inlineContent:
              patch.inlineContent !== undefined
                ? patch.inlineContent
                : item.inlineContent,
            customTargetPath: nextCustomPath,
          };
        }),
      };
      updatedManifest = next;
      return next;
    });

    if (customScanTimerRef.current !== null) {
      window.clearTimeout(customScanTimerRef.current);
    }
    const latest = updatedManifest;
    if (latest) {
      customScanTimerRef.current = window.setTimeout(() => {
        customScanTimerRef.current = null;
        void runPreviewScan(latest);
      }, 420);
    }
  };

  const handleRemoveItem = (id: string) => {
    const removedObj = manifest.items.find((i) => i.id === id) ?? null;
    let updatedManifest: PublishProject | null = null;
    updateManifest((prev) => {
      const next: PublishProject = {
        ...prev,
        items: prev.items.filter((i) => i.id !== id),
      };
      updatedManifest = next;
      return next;
    });
    if (selectedItemId === id) setSelectedItemId(null);
    if (removedObj) setUndoRemoved(removedObj);
    flashNotice('已撤回公开（本地源文件完好，下次推送将从远端移除）');
    if (updatedManifest) {
      void runPreviewScan(updatedManifest);
    }
  };

  const handleUndoRemove = () => {
    if (!undoRemoved) return;
    const restore = undoRemoved;
    setUndoRemoved(null);
    handleAddItems([restore]);
  };

  const handleMoveItemFolder = (id: string, nextFolder: string) => {
    let updatedManifest: PublishProject | null = null;
    updateManifest((prev) => {
      const next: PublishProject = {
        ...prev,
        items: prev.items.map((i) =>
          i.id === id ? { ...i, folder: nextFolder } : i,
        ),
      };
      updatedManifest = next;
      return next;
    });
    if (updatedManifest) {
      void runPreviewScan(updatedManifest);
    }
  };

  const handleDropPublishItem = useCallback(
    (
      itemId: string,
      itemTitle: string,
      sourceFolder: string,
      target: PublishItemDropTarget | null,
    ) => {
      if (!target) return;
      let updatedManifest: PublishProject | null = null;
      let changed = false;
      let nextFolder = '';
      updateManifest((prev) => {
        const res = movePublishManifestItem(prev.items, itemId, target);
        changed = res.changed;
        nextFolder = res.targetFolder;
        if (!res.changed) return prev;
        const next: PublishProject = {
          ...prev,
          items: res.items,
        };
        updatedManifest = next;
        return next;
      });
      if (!changed) return;
      const folderChanged =
        normalizePublishFolderPath(sourceFolder) !==
        normalizePublishFolderPath(nextFolder);
      if (nextFolder) {
        expandFolderChain(nextFolder);
      }
      flashNotice(
        folderChanged
          ? `已将「${itemTitle}」移入「${nextFolder}」`
          : `已调整「${itemTitle}」排序位置`,
      );
      if (updatedManifest && folderChanged) {
        void runPreviewScan(updatedManifest);
      }
    },
    [expandFolderChain, flashNotice, runPreviewScan, updateManifest],
  );

  const handleDropPublishItemRef = useRef(handleDropPublishItem);
  handleDropPublishItemRef.current = handleDropPublishItem;

  useEffect(() => {
    return () => {
      cleanupActiveDragRef.current?.();
      cleanupActiveDragRef.current = null;
    };
  }, []);

  const resolveDropTargetAtPoint = useCallback(
    (
      clientX: number,
      clientY: number,
      draggedItemId: string,
    ): PublishItemDropTarget | null => {
      const el = document.elementFromPoint(
        clientX,
        clientY,
      ) as HTMLElement | null;
      if (!el) return null;

      const fileEl = el.closest<HTMLElement>('[data-pub-file-id]');
      if (fileEl) {
        const targetItemId = fileEl.dataset.pubFileId ?? '';
        const folderPath = fileEl.dataset.pubFileFolder ?? '';
        if (!targetItemId || targetItemId === draggedItemId || !folderPath) {
          return null;
        }
        const rect = fileEl.getBoundingClientRect();
        const kind =
          clientY < rect.top + rect.height / 2 ? 'before-item' : 'after-item';
        return { kind, targetItemId, folderPath };
      }

      const folderEl = el.closest<HTMLElement>('[data-pub-folder-path]');
      if (folderEl) {
        const folderPath = folderEl.dataset.pubFolderPath ?? '';
        if (folderPath) {
          return { kind: 'into-folder', folderPath };
        }
      }

      return null;
    },
    [],
  );

  const handleFilePointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLButtonElement>,
      item: PublishManifestItem,
      folderPath: string,
    ) => {
      if (event.button !== 0) return;
      cleanupActiveDragRef.current?.();

      const iconPath =
        item.customTargetPath ??
        item.sourcePath ??
        (item.title.includes('.') ? item.title : `${item.slug}.md`);
      const baseDrag: DraggingPublishItem = {
        itemId: item.id,
        title: item.title,
        sourceKind: item.sourceKind,
        language: item.language,
        iconPath,
        sourceFolder: folderPath,
        x: event.clientX,
        y: event.clientY,
      };

      const startX = event.clientX;
      const startY = event.clientY;
      let lastX = startX;
      let lastY = startY;
      let active = false;
      let longPressTimer: number | null = null;
      let hoverExpandFolder: string | null = null;
      let hoverExpandTimer: number | null = null;
      let scrollRaf: number | null = null;

      const clearHoverExpand = () => {
        if (hoverExpandTimer !== null) {
          window.clearTimeout(hoverExpandTimer);
          hoverExpandTimer = null;
        }
        hoverExpandFolder = null;
      };

      const updateTargetAt = (cx: number, cy: number) => {
        const nextTarget = resolveDropTargetAtPoint(cx, cy, item.id);
        const prev = dropTargetRef.current;
        const same =
          prev === nextTarget ||
          (prev !== null &&
            nextTarget !== null &&
            prev.kind === nextTarget.kind &&
            prev.folderPath === nextTarget.folderPath &&
            ('targetItemId' in prev ? prev.targetItemId : '') ===
              ('targetItemId' in nextTarget ? nextTarget.targetItemId : ''));
        if (!same) {
          setDropTarget(nextTarget);
        }

        if (
          nextTarget?.kind === 'into-folder' &&
          collapsedFoldersRef.current[nextTarget.folderPath]
        ) {
          if (hoverExpandFolder !== nextTarget.folderPath) {
            clearHoverExpand();
            const pathToExpand = nextTarget.folderPath;
            hoverExpandFolder = pathToExpand;
            hoverExpandTimer = window.setTimeout(() => {
              hoverExpandTimer = null;
              setCollapsedFolders((prevCollapsed) =>
                prevCollapsed[pathToExpand]
                  ? { ...prevCollapsed, [pathToExpand]: false }
                  : prevCollapsed,
              );
            }, 420);
          }
        } else {
          clearHoverExpand();
        }
      };

      const runAutoScrollLoop = () => {
        if (!active) {
          scrollRaf = null;
          return;
        }
        const scroller = treeScrollRef.current;
        if (scroller) {
          const rect = scroller.getBoundingClientRect();
          const edge = 34;
          let delta = 0;
          if (lastY < rect.top + edge && lastY >= rect.top - 40) {
            delta = -Math.max(
              2,
              Math.round(((rect.top + edge - lastY) / edge) * 9),
            );
          } else if (lastY > rect.bottom - edge && lastY <= rect.bottom + 40) {
            delta = Math.max(
              2,
              Math.round(((lastY - (rect.bottom - edge)) / edge) * 9),
            );
          }
          if (delta !== 0) {
            const before = scroller.scrollTop;
            scroller.scrollTop += delta;
            if (scroller.scrollTop !== before) {
              updateTargetAt(lastX, lastY);
            }
          }
        }
        scrollRaf = window.requestAnimationFrame(runAutoScrollLoop);
      };

      const activateDrag = () => {
        if (active) return;
        active = true;
        if (longPressTimer !== null) {
          window.clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        setFolderContextMenu(null);
        setDraggingItem({ ...baseDrag, x: lastX, y: lastY });
        updateTargetAt(lastX, lastY);
        scrollRaf = window.requestAnimationFrame(runAutoScrollLoop);
      };

      const cleanup = () => {
        if (longPressTimer !== null) {
          window.clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        clearHoverExpand();
        if (scrollRaf !== null) {
          window.cancelAnimationFrame(scrollRaf);
          scrollRaf = null;
        }
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('blur', onPointerCancel);
        if (cleanupActiveDragRef.current === cleanup) {
          cleanupActiveDragRef.current = null;
        }
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        lastX = moveEvent.clientX;
        lastY = moveEvent.clientY;
        if (!active) {
          if (Math.hypot(lastX - startX, lastY - startY) >= 6) {
            activateDrag();
          }
          return;
        }
        setDraggingItem((prev) =>
          prev ? { ...prev, x: lastX, y: lastY } : prev,
        );
        updateTargetAt(lastX, lastY);
      };

      const onPointerUp = () => {
        const wasActive = active;
        const committedTarget = dropTargetRef.current;
        active = false;
        cleanup();
        if (wasActive) {
          suppressFileClickUntilRef.current = performance.now() + 260;
          setDraggingItem(null);
          setDropTarget(null);
          handleDropPublishItemRef.current(
            item.id,
            item.title,
            folderPath,
            committedTarget,
          );
        }
      };

      const onPointerCancel = () => {
        const wasActive = active;
        active = false;
        cleanup();
        if (wasActive) {
          suppressFileClickUntilRef.current = performance.now() + 260;
          setDraggingItem(null);
          setDropTarget(null);
        }
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          onPointerCancel();
        }
      };

      cleanupActiveDragRef.current = cleanup;
      longPressTimer = window.setTimeout(activateDrag, 200);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('blur', onPointerCancel);
    },
    [resolveDropTargetAtPoint],
  );

  const handleToggleEnableSite = (enableSite: boolean) => {
    let updatedManifest: PublishProject | null = null;
    updateManifest((prev) => {
      const next: PublishProject = {
        ...prev,
        siteConfig: {
          ...prev.siteConfig,
          enableSite,
        },
      };
      updatedManifest = next;
      return next;
    });
    if (updatedManifest) {
      void runPreviewScan(updatedManifest);
    }
    flashNotice(
      enableSite
        ? '已切换为「VitePress 在线知识站」模式（将生成 docs/ 与站点配置）'
        : '已切换为「纯净仓库 1:1」模式（下次同步将严格按左侧目录推送并清理多余脚手架）',
    );
  };

  const handleSavePat = async () => {
    if (!patInput.trim() || !isTauri()) return;
    setAuthBusy(true);
    try {
      const st = await ideApi.githubSaveToken(patInput.trim());
      setAuthStatus(st);
      setPatInput('');
      flashNotice('已安全保存 GitHub 访问令牌');
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : '保存 GitHub 令牌失败');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleBindOrCreateRepo = async () => {
    if (!repoNameDraft.trim() || !isTauri()) return;
    setRepoBusy(true);
    try {
      const bound = await publishApi.createOrBindRepo({
        repoName: repoNameDraft.trim(),
        description: repoDescDraft.trim(),
        isPrivate: repoPrivate,
        mode: repoFormMode,
      });
      let updatedManifest: PublishProject | null = null;
      updateManifest((prev) => {
        const next: PublishProject = {
          ...prev,
          siteConfig: {
            ...prev.siteConfig,
            owner: bound.owner,
            repo: bound.repo,
            branch: bound.defaultBranch || 'main',
            authorName: prev.siteConfig.authorName || bound.owner,
            siteTitle: prev.siteConfig.siteTitle.trim() || prev.name,
          },
        };
        updatedManifest = next;
        return next;
      });
      setRepoFormOpen(false);
      flashNotice(
        repoFormMode === 'create'
          ? `已创建仓库 ${bound.fullName}`
          : `已绑定仓库 ${bound.fullName}`,
      );
      if (updatedManifest) {
        void runPreviewScan(updatedManifest);
        void refreshGitState(updatedManifest);
      }
      setHeatmapRefreshNonce((n) => n + 1);
      void refreshPagesStatus(bound.owner, bound.repo, manifest.id);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : '操作 GitHub 仓库失败');
    } finally {
      setRepoBusy(false);
    }
  };

  const handleRunGitAction = async (
    action: PublishGitActionKind,
    opts?: { skipWorkflow?: boolean },
  ) => {
    if (!isTauri()) return;
    if (action !== 'grant_workflow_scope' && !isRepoBound) {
      setSelectedItemId(null);
      setMainTab('automation');
      setRepoFormOpen(true);
      flashNotice('请先在「自动同步与仓库」中创建或绑定 GitHub 仓库');
      return;
    }
    setGitActionBusy(action);
    try {
      const payloads = buildPublishExportPayloads(manifest.items);
      const effectiveMessage = commitDraft.trim() || previewCommitText;
      const report = await publishApi.gitAction({
        config: manifest.siteConfig,
        items: payloads,
        action,
        commitMessage: effectiveMessage,
        allowWarnings,
        skipWorkflow: opts?.skipWorkflow ?? false,
      });
      if (report.steps.length > 0) {
        setLastPipelineSteps(report.steps);
      }
      if (report.state) {
        setGitState(report.state);
      } else {
        void refreshGitState(manifest);
      }
      if (report.ok) {
        setLastPipelineError(null);
        if (action === 'commit') setCommitDraft('');
        if (
          action === 'push' ||
          action === 'commit' ||
          action === 'pull' ||
          action === 'reset_mirror'
        ) {
          setHeatmapRefreshNonce((n) => n + 1);
        }
        if (action === 'push' || action === 'reset_mirror') {
          void runPreviewScan(manifest);
        }
      } else {
        setLastPipelineError({
          message: report.message,
          errorCode: report.errorCode ?? null,
          missingWorkflowScope: report.errorCode === 'missing_workflow_scope',
        });
      }
      flashNotice(report.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Git 操作执行失败';
      setLastPipelineError({ message: msg });
      flashNotice(msg);
    } finally {
      setGitActionBusy(null);
    }
  };

  const handleSyncNow = async (opts?: { skipWorkflow?: boolean }) => {
    if (!isTauri()) return;
    if (!isRepoBound) {
      setSelectedItemId(null);
      setMainTab('automation');
      setRepoFormOpen(true);
      flashNotice('请先在「自动同步与仓库」中创建或绑定 GitHub 仓库');
      return;
    }
    if (manifest.items.length === 0) {
      setPickerFolder(manifest.folders[0] ?? '知识笔记');
      setPickerOpen(true);
      flashNotice('同步清单为空，请先选择要公开同步的文件');
      return;
    }
    setSyncBusy(true);
    try {
      const payloads = buildPublishExportPayloads(manifest.items);
      const effectiveMessage = commitDraft.trim() || previewCommitText;
      const res = await publishApi.syncNow({
        config: manifest.siteConfig,
        items: payloads,
        commitMessage: effectiveMessage,
        allowWarnings,
        skipWorkflow: opts?.skipWorkflow ?? false,
      });
      if (res.steps && res.steps.length > 0) {
        setLastPipelineSteps(res.steps);
      }
      const historyEntry: PublishSyncHistoryEntry = {
        id: `sync-${Date.now()}`,
        timestamp: Date.now(),
        trigger: 'manual',
        commitHash: res.commitHash ?? null,
        changedFiles: res.changedFiles,
        ok: res.pushed,
        message: res.message,
      };
      if (!res.pushed) {
        setLastPipelineError({
          message: res.message,
          errorCode: res.errorCode ?? null,
          missingWorkflowScope: Boolean(res.missingWorkflowScope),
        });
        updateManifest((prev) => ({
          ...prev,
          syncHistory: [historyEntry, ...prev.syncHistory].slice(0, 15),
        }));
        flashNotice(res.message);
        void refreshGitState(manifest);
        return;
      }
      setLastPipelineError(null);
      let updatedManifest: PublishProject | null = null;
      updateManifest((prev) => {
        const next: PublishProject = {
          ...prev,
          lastSyncedAt: Date.now(),
          lastCommitHash: res.commitHash ?? prev.lastCommitHash,
          syncHistory: [historyEntry, ...prev.syncHistory].slice(0, 15),
          items: prev.items.map((item) => ({
            ...item,
            lastSyncedHash: res.syncedHashes[item.id] ?? item.lastSyncedHash,
          })),
        };
        updatedManifest = next;
        return next;
      });
      setCommitDraft('');
      setUndoRemoved(null);
      flashNotice(
        res.pagesEnabled
          ? `${res.message} · 在线知识站部署已触发`
          : res.message,
      );
      if (updatedManifest) {
        void runPreviewScan(updatedManifest);
        void refreshGitState(updatedManifest);
      }
      setHeatmapRefreshNonce((n) => n + 1);
      void refreshPagesStatus(
        manifest.siteConfig.owner,
        manifest.siteConfig.repo,
        manifest.id,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '同步推送失败';
      setLastPipelineError({ message: msg });
      updateManifest((prev) => {
        const errEntry: PublishSyncHistoryEntry = {
          id: `sync-${Date.now()}`,
          timestamp: Date.now(),
          trigger: 'manual',
          commitHash: null,
          changedFiles: 0,
          ok: false,
          message: msg,
        };
        return {
          ...prev,
          syncHistory: [errEntry, ...prev.syncHistory].slice(0, 15),
        };
      });
      flashNotice(msg);
      void refreshGitState(manifest);
    } finally {
      setSyncBusy(false);
    }
  };

  const filteredHubProjects = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    if (!q) return store.projects;
    return store.projects.filter((p) => {
      const hay =
        `${p.name} ${p.description} ${p.siteConfig.owner}/${p.siteConfig.repo} ${p.folders.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [hubSearch, store.projects]);

  const hubTotals = useMemo(() => {
    let totalItems = 0;
    let totalPending = 0;
    let autoSyncProjects = 0;
    for (const p of store.projects) {
      totalItems += p.items.length;
      totalPending += countPendingPublishItems(p);
      if (p.autoSync.enabled) autoSyncProjects += 1;
    }
    return {
      projectCount: store.projects.length,
      totalItems,
      totalPending,
      autoSyncProjects,
    };
  }, [store.projects]);

  // ─── LEVEL 1: ALL OPEN-SOURCE PROJECTS HUB ────────────────────────────────
  if (!activeProject) {
    return (
      <div className="pub-workspace">
        {sidebarOpen && (
          <aside className="pub-sidebar" aria-label="开源项目列表">
            <div className="pub-sidebar-header">
              <span className="pub-sidebar-title">开源项目</span>
              <div className="pub-sidebar-head-actions">
                <button
                  type="button"
                  className="pub-icon-btn pub-plus-btn"
                  onClick={() => setNewProjectModal({ open: true })}
                  title="新建独立开源项目"
                  aria-label="新建独立开源项目"
                >
                  <IdePlusGlyph />
                </button>
                <button
                  type="button"
                  className="pub-icon-btn"
                  onClick={() => setSidebarOpen(false)}
                  title="收起项目栏"
                  aria-label="收起项目栏"
                >
                  <IdeCollapseSidebarGlyph />
                </button>
              </div>
            </div>

            {store.projects.length >= 4 && (
              <div className="pub-search-wrap">
                <input
                  type="search"
                  className="pub-search-input"
                  value={hubSearch}
                  onChange={(e) => setHubSearch(e.target.value)}
                  placeholder="筛选开源项目…"
                />
              </div>
            )}

            <div className="pub-tree-scroll">
              {filteredHubProjects.length === 0 ? (
                <div className="pub-hub-side-empty">
                  {store.projects.length === 0
                    ? '尚未创建开源项目'
                    : '没有匹配的项目'}
                </div>
              ) : (
                filteredHubProjects.map((proj) => {
                  const pending = countPendingPublishItems(proj);
                  return (
                    <div key={proj.id} className="pub-hub-side-row">
                      <button
                        type="button"
                        className="pub-hub-side-main"
                        onClick={() => selectProject(proj.id)}
                        title={
                          proj.siteConfig.owner && proj.siteConfig.repo
                            ? `${proj.name} · ${proj.siteConfig.owner}/${proj.siteConfig.repo}`
                            : `${proj.name} · 未绑定仓库`
                        }
                      >
                        <span className="pub-hub-side-icon">
                          <RepoBookGlyph size={14} />
                        </span>
                        <span className="pub-hub-side-name">{proj.name}</span>
                        {pending > 0 && (
                          <span
                            className="pub-status-dot is-added"
                            title={`${pending} 项待同步`}
                          />
                        )}
                        <span className="pub-folder-count">
                          {proj.items.length}
                        </span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pub-bottom-bar">
              <button
                type="button"
                className="pub-bottom-trigger"
                onClick={() => setNewProjectModal({ open: true })}
              >
                <IdePlusGlyph size={13} />
                <span>新建开源项目</span>
              </button>
              <span className="pub-bottom-status">
                {store.projects.length} 个项目
              </span>
            </div>
          </aside>
        )}

        <main className="pub-main">
          <header className="pub-masthead">
            <div className="pub-masthead-left">
              {!sidebarOpen && (
                <button
                  type="button"
                  className="pub-icon-btn"
                  onClick={() => setSidebarOpen(true)}
                  title="展开项目栏"
                >
                  <IdeChevronIcon open={false} />
                </button>
              )}
              <div className="pub-masthead-identity">
                <div className="pub-masthead-title-row">
                  <h1>开源项目与知识站</h1>
                  {authStatus?.authenticated && (
                    <span className="pub-mono-link">
                      GitHub 已授权（
                      {authStatus.source === 'gh_cli' ? 'gh CLI' : 'PAT'}）
                    </span>
                  )}
                </div>
                <div className="pub-masthead-meta">
                  <span>
                    每个项目绑定独立的 GitHub 仓库与 VitePress
                    在线知识站，内容与同步计划完全隔离
                  </span>
                </div>
              </div>
            </div>

            <div className="pub-masthead-actions">
              <button
                type="button"
                className="pub-ink-cta"
                onClick={() => setNewProjectModal({ open: true })}
              >
                + 新建开源项目
              </button>
              {onClose && (
                <button
                  type="button"
                  className="pub-ghost-btn"
                  onClick={onClose}
                >
                  返回代码
                </button>
              )}
            </div>
          </header>

          <div className="pub-stage-scroll">
            <div className="pub-overview-stage">
              <div className="pub-kpi-ruler">
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">开源项目</span>
                  <strong className="pub-kpi-num">
                    {hubTotals.projectCount}
                  </strong>
                  <span className="pub-kpi-sub">独立 GitHub 仓库与站点</span>
                </div>
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">公开内容总计</span>
                  <strong className="pub-kpi-num">
                    {hubTotals.totalItems}
                  </strong>
                  <span className="pub-kpi-sub">知识笔记 · Jupyter · 代码</span>
                </div>
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">待同步条目</span>
                  <strong className="pub-kpi-num">
                    {hubTotals.totalPending}
                  </strong>
                  <span className="pub-kpi-sub">跨全部项目汇总</span>
                </div>
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">后台自动同步</span>
                  <strong className="pub-kpi-num">
                    {hubTotals.autoSyncProjects}
                  </strong>
                  <span className="pub-kpi-sub">已开启定时静默推送</span>
                </div>
              </div>

              {store.projects.length === 0 ? (
                <div className="pub-hub-welcome">
                  <div className="pub-hub-welcome-head">
                    <h2>创建你的第一个开源知识项目</h2>
                    <p>
                      可按主题拆分多个公开仓库（如「机器学习从0到1」「数据分析实战」「算法笔记」），点开每个项目都是独立的目录树、文档清单与在线知识站。
                    </p>
                  </div>
                  <div className="pub-hub-starter-grid">
                    {PUBLISH_PROJECT_TEMPLATES.map((tpl) => {
                      const th =
                        PUBLISH_SITE_THEMES.find(
                          (t) => t.id === tpl.defaultTheme,
                        ) ?? PUBLISH_SITE_THEMES[0];
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          className="pub-hub-starter-item"
                          onClick={() =>
                            setNewProjectModal({
                              open: true,
                              templateId: tpl.id,
                              initialName:
                                tpl.id === 'blank' ? '' : tpl.sampleName,
                            })
                          }
                        >
                          <div className="pub-hub-starter-top">
                            <span className="pub-hub-swatch-pair">
                              <i style={{ background: th.canvas }} />
                              <i style={{ background: th.sidebar }} />
                              <i style={{ background: th.accent }} />
                            </span>
                            <span className="pub-hub-starter-action">
                              使用模板 →
                            </span>
                          </div>
                          <strong>{tpl.sampleName}</strong>
                          <p>{tpl.summary}</p>
                          <span className="pub-hub-starter-folders">
                            {tpl.folders.join(' · ')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="pub-hub-list">
                  <div className="pub-hub-list-head">
                    <span>全部开源项目（{filteredHubProjects.length}）</span>
                    <button
                      type="button"
                      className="pub-text-action"
                      onClick={() => setNewProjectModal({ open: true })}
                    >
                      + 新增项目
                    </button>
                  </div>
                  {filteredHubProjects.map((proj) => {
                    const bound = Boolean(
                      proj.siteConfig.owner.trim() &&
                      proj.siteConfig.repo.trim(),
                    );
                    const pending = countPendingPublishItems(proj);
                    const th =
                      PUBLISH_SITE_THEMES.find(
                        (t) => t.id === proj.siteConfig.siteTheme,
                      ) ?? PUBLISH_SITE_THEMES[0];
                    const pagesUrl = bound
                      ? proj.siteConfig.customDomain.trim()
                        ? proj.siteConfig.customDomain.startsWith('http')
                          ? proj.siteConfig.customDomain
                          : `https://${proj.siteConfig.customDomain}`
                        : `https://${proj.siteConfig.owner.toLowerCase()}.github.io/${proj.siteConfig.repo}/`
                      : '';
                    const isDeleting = confirmDeleteProjectId === proj.id;
                    const isRenaming = renamingProjectId === proj.id;

                    return (
                      <div key={proj.id} className="pub-hub-row">
                        <div
                          className="pub-hub-row-main"
                          onClick={() => {
                            if (!isRenaming && !isDeleting) {
                              selectProject(proj.id);
                            }
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (
                              (e.key === 'Enter' || e.key === ' ') &&
                              !isRenaming &&
                              !isDeleting
                            ) {
                              e.preventDefault();
                              selectProject(proj.id);
                            }
                          }}
                        >
                          <div className="pub-hub-row-titleline">
                            <span
                              className="pub-hub-swatch-pair"
                              title={`主题：${th.label}`}
                            >
                              <i style={{ background: th.canvas }} />
                              <i style={{ background: th.sidebar }} />
                              <i style={{ background: th.accent }} />
                            </span>
                            {isRenaming ? (
                              <form
                                className="pub-hub-rename-form"
                                onClick={(e) => e.stopPropagation()}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleRenameProject(
                                    proj.id,
                                    renameProjectDraft,
                                  );
                                }}
                              >
                                <input
                                  type="text"
                                  className="pub-underline-input"
                                  autoFocus
                                  value={renameProjectDraft}
                                  onChange={(e) =>
                                    setRenameProjectDraft(e.target.value)
                                  }
                                  onBlur={() =>
                                    handleRenameProject(
                                      proj.id,
                                      renameProjectDraft,
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setRenamingProjectId(null);
                                    }
                                  }}
                                />
                              </form>
                            ) : (
                              <strong className="pub-hub-row-title">
                                {proj.name}
                              </strong>
                            )}
                            {bound ? (
                              <span className="pub-hub-repo-pill">
                                {proj.siteConfig.owner}/{proj.siteConfig.repo}
                              </span>
                            ) : (
                              <span className="pub-hub-repo-pill is-unbound">
                                未绑定仓库
                              </span>
                            )}
                            {proj.autoSync.enabled && (
                              <span className="pub-pastel-tag is-mint">
                                自动同步 · {proj.autoSync.intervalMinutes}m
                              </span>
                            )}
                          </div>
                          <p className="pub-hub-row-desc">
                            {proj.description ||
                              proj.siteConfig.siteDescription}
                          </p>
                          <div className="pub-hub-row-meta">
                            <span>{proj.folders.join(' / ')}</span>
                            <span className="pub-meta-dot" />
                            <span>{proj.items.length} 篇公开内容</span>
                            {pending > 0 && (
                              <>
                                <span className="pub-meta-dot" />
                                <span className="pub-hub-pending-text">
                                  {pending} 待同步
                                </span>
                              </>
                            )}
                            <span className="pub-meta-dot" />
                            <span>
                              {formatPublishRelativeTime(proj.lastSyncedAt)}
                            </span>
                          </div>
                        </div>

                        <div className="pub-hub-row-actions">
                          {isDeleting ? (
                            <>
                              <button
                                type="button"
                                className="pub-text-action is-danger"
                                onClick={() => handleDeleteProject(proj.id)}
                              >
                                确认移除
                              </button>
                              <button
                                type="button"
                                className="pub-text-action"
                                onClick={() => setConfirmDeleteProjectId(null)}
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <>
                              {bound &&
                                proj.siteConfig.enableSite &&
                                pagesUrl && (
                                  <button
                                    type="button"
                                    className="pub-text-action"
                                    onClick={() =>
                                      void publishApi.openExternalUrl(pagesUrl)
                                    }
                                    title="访问在线知识站"
                                  >
                                    <span>站点</span>
                                    <ExternalLinkGlyph />
                                  </button>
                                )}
                              <button
                                type="button"
                                className="pub-text-action"
                                onClick={() => {
                                  setRenamingProjectId(proj.id);
                                  setRenameProjectDraft(proj.name);
                                }}
                              >
                                重命名
                              </button>
                              <button
                                type="button"
                                className="pub-text-action is-danger"
                                onClick={() =>
                                  setConfirmDeleteProjectId(proj.id)
                                }
                              >
                                移除
                              </button>
                              <button
                                type="button"
                                className="pub-ghost-btn is-strong"
                                onClick={() => selectProject(proj.id)}
                              >
                                进入 →
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </main>

        <PublishNewProjectModal
          open={newProjectModal.open}
          authStatus={authStatus}
          initialTemplateId={newProjectModal.templateId}
          initialName={newProjectModal.initialName}
          onClose={() => setNewProjectModal({ open: false })}
          onCreated={handleProjectCreated}
        />

        {localNotice && (
          <div className="pub-toast" role="status" aria-live="polite">
            {localNotice}
          </div>
        )}
      </div>
    );
  }

  // ─── LEVEL 2: INDEPENDENT ACTIVE PROJECT WORKSPACE ────────────────────────
  return (
    <div className="pub-workspace">
      {/* Left Warm Paper Folder Tree Sidebar (with Project Switcher + Back to Hub) */}
      {sidebarOpen && (
        <aside
          className={`pub-sidebar${draggingItem ? ' is-dragging-item' : ''}`}
          aria-label="同步内容目录树"
        >
          <div className="pub-sidebar-header">
            <div className="pub-switcher-wrap" ref={projectSwitcherRef}>
              <button
                type="button"
                className="pub-icon-btn"
                onClick={() => selectProject(null)}
                title="返回全部开源项目总览"
                aria-label="返回全部开源项目总览"
              >
                <IdeBackChevronGlyph size={12} />
              </button>
              <button
                type="button"
                className="pub-sidebar-title-btn is-switcher"
                onClick={() => setProjectSwitcherOpen((v) => !v)}
                aria-expanded={projectSwitcherOpen}
                title="点击切换其他开源项目或新建项目"
              >
                <span className="pub-sidebar-title">{manifest.name}</span>
                <span className="pub-switcher-caret">▾</span>
              </button>

              {projectSwitcherOpen && (
                <div className="pub-switcher-popover" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="pub-switcher-item is-hub"
                    onClick={() => selectProject(null)}
                  >
                    <span>← 全部开源项目（{store.projects.length}）</span>
                  </button>
                  <div className="pub-switcher-sep" />
                  <div className="pub-switcher-list">
                    {store.projects.map((proj) => {
                      const isCurrent = proj.id === manifest.id;
                      const pending = countPendingPublishItems(proj);
                      return (
                        <button
                          key={proj.id}
                          type="button"
                          role="menuitem"
                          className={`pub-switcher-item${isCurrent ? ' is-current' : ''}`}
                          onClick={() => {
                            if (isCurrent) {
                              setProjectSwitcherOpen(false);
                              setSelectedItemId(null);
                            } else {
                              selectProject(proj.id);
                            }
                          }}
                        >
                          <span className="pub-switcher-item-name">
                            {proj.name}
                          </span>
                          <span className="pub-switcher-item-meta">
                            {proj.items.length} 篇
                            {pending > 0 ? ` · ${pending}待推` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="pub-switcher-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="pub-switcher-item is-create"
                    onClick={() => {
                      setProjectSwitcherOpen(false);
                      setNewProjectModal({ open: true });
                    }}
                  >
                    <span>+ 新建独立开源项目…</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className="pub-icon-btn"
              onClick={() => setSidebarOpen(false)}
              title="收起目录栏"
              aria-label="收起目录栏"
            >
              <IdeCollapseSidebarGlyph />
            </button>
          </div>

          <div className="pub-toolbar">
            <div className="pub-toolbar-left">
              <button
                type="button"
                className="pub-icon-btn pub-plus-btn"
                onClick={() =>
                  openPicker(
                    effectiveSelectedFolder ??
                      (selectedItem
                        ? normalizePublishFolderPath(selectedItem.folder)
                        : null) ??
                      manifest.folders[0] ??
                      '知识笔记',
                    'knowledge',
                  )
                }
                title={
                  effectiveSelectedFolder
                    ? `向「${effectiveSelectedFolder}」添加同步文件`
                    : '添加同步文件（知识库 / Jupyter / 代码 / 自建文件）'
                }
                aria-label="添加同步文件"
              >
                <IdePlusGlyph />
              </button>
              <button
                type="button"
                className={`pub-icon-btn${creatingFolder ? ' is-active' : ''}`}
                onClick={() => {
                  if (creatingFolder && creatingFolderAnchor === null) {
                    cancelCreateFolder();
                  } else {
                    setFolderContextMenu(null);
                    setRenamingFolder(null);
                    setCreatingFolderAnchor(null);
                    setNewFolderDraft('');
                    setCreatingFolder(true);
                  }
                }}
                title={
                  effectiveSelectedFolder
                    ? `在「${effectiveSelectedFolder}」下新建子文件夹`
                    : '新建根目录文件夹（支持 a/b 多级路径）'
                }
                aria-label={
                  effectiveSelectedFolder
                    ? `在 ${effectiveSelectedFolder} 下新建子文件夹`
                    : '新建分类目录'
                }
              >
                <IdeFolderPlusGlyph />
              </button>
              <button
                type="button"
                className="pub-icon-btn"
                onClick={() => void runPreviewScan(manifest)}
                title="重新检测源文件变更"
                aria-label="刷新同步状态"
              >
                <IdeRefreshIcon />
              </button>
            </div>

            <div className="pub-toolbar-right">
              <select
                className="pub-filter-select"
                value={sidebarFilter}
                aria-label="按来源筛选同步文件"
                onChange={(e) =>
                  setSidebarFilter(e.target.value as SidebarFilter)
                }
              >
                <option value="all">全部</option>
                <option value="knowledge">知识库</option>
                <option value="jupyter">Jupyter</option>
                <option value="code">代码</option>
                <option value="custom">自建</option>
                <option value="pending">待同步</option>
              </select>
              <button
                type="button"
                className={`pub-icon-btn${searchOpen || searchQuery.trim() ? ' is-active' : ''}`}
                onClick={() => {
                  const next = !(searchOpen || searchQuery.trim());
                  setSearchOpen(next);
                  if (!next) setSearchQuery('');
                  else
                    requestAnimationFrame(() =>
                      searchInputRef.current?.focus(),
                    );
                }}
                title="筛选同步清单"
                aria-label="筛选同步清单"
              >
                <IdeTreeSearchGlyph />
              </button>
              <button
                type="button"
                className="pub-icon-btn"
                onClick={() => {
                  if (allCollapsed) {
                    setCollapsedFolders({});
                  } else {
                    const next: Record<string, boolean> = {};
                    for (const f of allTreeFolderPaths) next[f] = true;
                    setCollapsedFolders(next);
                  }
                }}
                title={allCollapsed ? '展开全部分类' : '折叠全部分类'}
                aria-label={allCollapsed ? '展开全部分类' : '折叠全部分类'}
              >
                <IdeTreeCollapseGlyph allCollapsed={allCollapsed} />
              </button>
            </div>
          </div>

          {creatingFolder && creatingFolderAnchor === null && (
            <div className="pub-create-folder-box">
              <div className="pub-create-folder-scope">
                <span className="pub-create-folder-prefix">
                  <IdeFolderPlusGlyph size={12} />
                  <span>
                    {effectiveSelectedFolder
                      ? `${effectiveSelectedFolder} /`
                      : '根目录 /'}
                  </span>
                </span>
                {effectiveSelectedFolder && (
                  <button
                    type="button"
                    className="pub-scope-clear"
                    title="切换为在根目录新建文件夹"
                    onClick={() => setSelectedFolder(null)}
                  >
                    改为根目录
                  </button>
                )}
              </div>
              <form
                className="pub-inline-form is-nested"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCreateFolder(effectiveSelectedFolder);
                }}
              >
                <IdeFolderIcon size={15} />
                <input
                  type="text"
                  className="pub-inline-input"
                  autoFocus
                  placeholder={
                    effectiveSelectedFolder
                      ? '输入子文件夹名称（支持 a/b）…'
                      : '输入根目录名称（支持 a/b）…'
                  }
                  value={newFolderDraft}
                  onChange={(e) => setNewFolderDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') cancelCreateFolder();
                  }}
                />
                <button type="submit" className="pub-inline-ok">
                  创建
                </button>
                <button
                  type="button"
                  className="pub-inline-cancel"
                  onClick={cancelCreateFolder}
                >
                  ×
                </button>
              </form>
            </div>
          )}

          {(searchOpen || searchQuery.trim()) && (
            <div className="pub-search-wrap">
              <input
                ref={searchInputRef}
                type="search"
                className="pub-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="筛选分类或文件名…"
              />
            </div>
          )}

          <div
            ref={treeScrollRef}
            className="pub-tree-scroll"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setSelectedFolder(null);
              }
            }}
          >
            {(() => {
              const renderFolderNode = (
                node: PublishFolderTreeNode,
              ): ReactNode => {
                const isCollapsed =
                  !searchQuery.trim() && Boolean(collapsedFolders[node.path]);
                const isRenaming = renamingFolder === node.path;
                const isSelected = effectiveSelectedFolder === node.path;
                const isDropIntoFolder =
                  Boolean(draggingItem) &&
                  dropTarget?.kind === 'into-folder' &&
                  dropTarget.folderPath === node.path &&
                  draggingItem?.sourceFolder !== node.path;
                const isCreatingInside =
                  creatingFolder && creatingFolderAnchor === node.path;
                const canDeleteFolder =
                  node.depth > 0 || fullFolderTree.length > 1;

                return (
                  <div
                    key={node.path}
                    className={`pub-folder-group${node.depth > 0 ? ' is-subfolder' : ''}`}
                  >
                    <div
                      data-pub-folder-path={node.path}
                      className={`pub-folder-row-wrap${isSelected ? ' is-selected' : ''}${isDropIntoFolder ? ' is-drop-target' : ''}`}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedFolder(node.path);
                        setFolderContextMenu({
                          path: node.path,
                          name: node.name,
                          x: Math.min(e.clientX, window.innerWidth - 220),
                          y: Math.min(e.clientY, window.innerHeight - 230),
                        });
                      }}
                    >
                      {isRenaming ? (
                        <form
                          className="pub-rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleRenameFolder();
                          }}
                        >
                          <IdeFolderIcon size={15} />
                          <input
                            type="text"
                            className="pub-rename-input"
                            autoFocus
                            value={renameFolderDraft}
                            onChange={(e) =>
                              setRenameFolderDraft(e.target.value)
                            }
                            onBlur={handleRenameFolder}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setRenamingFolder(null);
                            }}
                          />
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="pub-folder-row"
                            onClick={() => {
                              setSelectedFolder(node.path);
                              setCollapsedFolders((prev) => ({
                                ...prev,
                                [node.path]: !prev[node.path],
                              }));
                            }}
                            aria-expanded={!isCollapsed}
                            title={`${node.path}（点击选中或折叠 · 右键新建子文件夹或重命名）`}
                          >
                            <span className="pub-folder-chevron">
                              <IdeChevronIcon open={!isCollapsed} />
                            </span>
                            <span className="pub-folder-icon">
                              <IdeFolderIcon size={15} />
                            </span>
                            <span className="pub-folder-name">{node.name}</span>
                            <span className="pub-folder-count">
                              {node.totalItemsCount}
                            </span>
                          </button>

                          <div className="pub-row-actions">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedFolder(node.path);
                                openPicker(node.path, 'knowledge');
                              }}
                              title={`向「${node.path}」添加同步文件`}
                            >
                              <IdePlusGlyph size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openInlineSubfolderCreator(node.path);
                              }}
                              title={`在「${node.path}」下新建子文件夹`}
                            >
                              <IdeFolderPlusGlyph size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingFolder(node.path);
                                setRenameFolderDraft(node.name);
                              }}
                              title="重命名文件夹"
                            >
                              <IdeRenameGlyph />
                            </button>
                            {canDeleteFolder && (
                              <button
                                type="button"
                                className="is-danger"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteFolder(node.path);
                                }}
                                title="删除文件夹"
                              >
                                <IdeCloseGlyph size={10} />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {(!isCollapsed || isCreatingInside) && (
                      <div className="pub-folder-children">
                        {isCreatingInside && (
                          <form
                            className="pub-inline-form is-child"
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleCreateFolder(node.path);
                            }}
                          >
                            <IdeFolderIcon size={14} />
                            <input
                              type="text"
                              className="pub-inline-input"
                              autoFocus
                              placeholder="子文件夹名称（支持 a/b）…"
                              value={newFolderDraft}
                              onChange={(e) =>
                                setNewFolderDraft(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  cancelCreateFolder();
                                }
                              }}
                            />
                            <button type="submit" className="pub-inline-ok">
                              创建
                            </button>
                            <button
                              type="button"
                              className="pub-inline-cancel"
                              onClick={cancelCreateFolder}
                            >
                              ×
                            </button>
                          </form>
                        )}

                        {node.children.length > 0 &&
                          node.children.map((child) => renderFolderNode(child))}

                        {node.items.length === 0 &&
                        node.children.length === 0 &&
                        !isCreatingInside ? (
                          <div
                            data-pub-folder-path={node.path}
                            className={`pub-empty-folder-actions${isDropIntoFolder ? ' is-drop-target' : ''}`}
                          >
                            <button
                              type="button"
                              className="pub-empty-folder-btn"
                              onClick={() => openPicker(node.path, 'knowledge')}
                            >
                              + 添加同步文件
                            </button>
                            <button
                              type="button"
                              className="pub-empty-folder-btn"
                              onClick={() => openPicker(node.path, 'custom')}
                            >
                              + 新建自建文件
                            </button>
                            <button
                              type="button"
                              className="pub-empty-folder-btn"
                              onClick={() =>
                                openInlineSubfolderCreator(node.path)
                              }
                            >
                              + 新建子文件夹
                            </button>
                          </div>
                        ) : (
                          node.items.map((item) => {
                            const liveSt =
                              statusByItemId.get(item.id)?.status ??
                              (item.lastSyncedHash ? 'unchanged' : 'added');
                            const isCurrent = selectedItemId === item.id;
                            const isDragSource =
                              draggingItem?.itemId === item.id;
                            const isDropBefore =
                              Boolean(draggingItem) &&
                              dropTarget?.kind === 'before-item' &&
                              dropTarget.targetItemId === item.id;
                            const isDropAfter =
                              Boolean(draggingItem) &&
                              dropTarget?.kind === 'after-item' &&
                              dropTarget.targetItemId === item.id;
                            return (
                              <div
                                key={item.id}
                                data-pub-file-id={item.id}
                                data-pub-file-folder={node.path}
                                className={`pub-file-row${isCurrent ? ' is-active' : ''}${isDragSource ? ' is-drag-source' : ''}${isDropBefore ? ' is-drop-before' : ''}${isDropAfter ? ' is-drop-after' : ''}`}
                              >
                                <button
                                  type="button"
                                  className="pub-file-main"
                                  onPointerDown={(e) =>
                                    handleFilePointerDown(e, item, node.path)
                                  }
                                  onClick={() => {
                                    if (
                                      performance.now() <
                                      suppressFileClickUntilRef.current
                                    ) {
                                      return;
                                    }
                                    setSelectedItemId(item.id);
                                    setPreviewTab(
                                      item.sourceKind === 'custom'
                                        ? 'edit'
                                        : 'rendered',
                                    );
                                  }}
                                  title={`${item.title} · ${sourceKindLabel(item.sourceKind)} · ${statusLabel(liveSt)}（长按可拖动调整位置或移入文件夹）`}
                                >
                                  <span className="pub-file-icon">
                                    {item.sourceKind === 'jupyter' ? (
                                      <CodeLanguageIcon
                                        language={item.language ?? 'python'}
                                        size={15}
                                      />
                                    ) : (
                                      <IdeFileIcon
                                        path={
                                          item.customTargetPath ??
                                          item.sourcePath ??
                                          (item.title.includes('.')
                                            ? item.title
                                            : `${item.slug}.md`)
                                        }
                                        size={15}
                                      />
                                    )}
                                  </span>
                                  <span className="pub-file-name">
                                    {item.title}
                                  </span>
                                  <span
                                    className={`pub-status-dot is-${liveSt}`}
                                    title={statusLabel(liveSt)}
                                  />
                                </button>
                                <div className="pub-row-actions">
                                  <button
                                    type="button"
                                    className="is-danger"
                                    onClick={() => handleRemoveItem(item.id)}
                                    title="撤回公开（不删本地文件）"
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
                  </div>
                );
              };

              return visibleFolderTree.map((node) => renderFolderNode(node));
            })()}
          </div>

          {draggingItem &&
            createPortal(
              <div
                className="pub-drag-ghost"
                aria-hidden="true"
                style={{
                  left: `${Math.min(draggingItem.x + 14, window.innerWidth - 250)}px`,
                  top: `${Math.max(8, draggingItem.y - 16)}px`,
                }}
              >
                <div className="pub-drag-ghost-row">
                  <span className="pub-file-icon">
                    {draggingItem.sourceKind === 'jupyter' ? (
                      <CodeLanguageIcon
                        language={draggingItem.language ?? 'python'}
                        size={14}
                      />
                    ) : (
                      <IdeFileIcon path={draggingItem.iconPath} size={14} />
                    )}
                  </span>
                  <span className="pub-drag-ghost-title">
                    {draggingItem.title}
                  </span>
                </div>
                {dropTarget && (
                  <div className="pub-drag-ghost-hint">
                    {dropTarget.kind === 'into-folder'
                      ? dropTarget.folderPath === draggingItem.sourceFolder
                        ? `当前目录 · ${dropTarget.folderPath}`
                        : `移入目录 · ${dropTarget.folderPath}`
                      : dropTarget.kind === 'before-item'
                        ? `放置于「${manifest.items.find((i) => i.id === dropTarget.targetItemId)?.title ?? '目标文件'}」上方`
                        : `放置于「${manifest.items.find((i) => i.id === dropTarget.targetItemId)?.title ?? '目标文件'}」下方`}
                  </div>
                )}
              </div>,
              document.querySelector('.app-shell') ?? document.body,
            )}

          {folderContextMenu &&
            createPortal(
              <div
                ref={folderContextMenuRef}
                className="pub-folder-context-menu"
                role="menu"
                aria-label={`文件夹 ${folderContextMenu.path} 操作菜单`}
                style={{
                  left: `${folderContextMenu.x}px`,
                  top: `${folderContextMenu.y}px`,
                }}
              >
                <div className="pub-folder-context-head">
                  <IdeFolderIcon size={13} />
                  <span>{folderContextMenu.path}</span>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetPath = folderContextMenu.path;
                    setFolderContextMenu(null);
                    openInlineSubfolderCreator(targetPath);
                  }}
                >
                  <IdeFolderPlusGlyph size={13} />
                  <span>在此新建子文件夹…</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetPath = folderContextMenu.path;
                    setFolderContextMenu(null);
                    setSelectedFolder(targetPath);
                    openPicker(targetPath, 'knowledge');
                  }}
                >
                  <IdePlusGlyph size={12} />
                  <span>在此添加同步文件…</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetPath = folderContextMenu.path;
                    setFolderContextMenu(null);
                    setSelectedFolder(targetPath);
                    openPicker(targetPath, 'custom');
                  }}
                >
                  <IdePlusGlyph size={12} />
                  <span>在此新建自建文件…</span>
                </button>
                <div className="pub-folder-context-sep" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetPath = folderContextMenu.path;
                    const targetName = folderContextMenu.name;
                    setFolderContextMenu(null);
                    setRenamingFolder(targetPath);
                    setRenameFolderDraft(targetName);
                  }}
                >
                  <IdeRenameGlyph />
                  <span>重命名文件夹…</span>
                </button>
                {(folderContextMenu.path.includes('/') ||
                  fullFolderTree.length > 1) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="is-danger"
                    onClick={() => {
                      const targetPath = folderContextMenu.path;
                      setFolderContextMenu(null);
                      handleDeleteFolder(targetPath);
                    }}
                  >
                    <IdeCloseGlyph size={11} />
                    <span>删除文件夹</span>
                  </button>
                )}
                {effectiveSelectedFolder && (
                  <>
                    <div className="pub-folder-context-sep" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setFolderContextMenu(null);
                        setSelectedFolder(null);
                      }}
                    >
                      <span>取消选中（恢复根目录态）</span>
                    </button>
                  </>
                )}
              </div>,
              document.querySelector('.app-shell') ?? document.body,
            )}

          <div className="pub-bottom-bar">
            <button
              type="button"
              className={`pub-bottom-trigger${selectedItemId === null && mainTab === 'automation' ? ' is-active' : ''}`}
              onClick={() => {
                setSelectedItemId(null);
                setMainTab('automation');
              }}
              title="自动同步与远端仓库设置"
            >
              <IdeSettingsGearGlyph />
              <span>同步设置</span>
            </button>
            <span className="pub-bottom-status">
              {manifest.items.length} 篇
              {pendingChangeCount > 0 ? ` · ${pendingChangeCount} 待推` : ''}
            </span>
          </div>
        </aside>
      )}

      {/* Calm Editorial Main Canvas */}
      <main className="pub-main">
        {/* Minimal Hairline Masthead */}
        <header className="pub-masthead">
          <div className="pub-masthead-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="pub-icon-btn"
                onClick={() => setSidebarOpen(true)}
                title="展开同步目录树"
              >
                <IdeChevronIcon open={false} />
              </button>
            )}
            {selectedItem ? (
              <div className="pub-doc-crumb">
                <button
                  type="button"
                  className="pub-back-btn"
                  onClick={() => setSelectedItemId(null)}
                >
                  <IdeBackChevronGlyph size={12} />
                  <span>发布总览</span>
                </button>
                <span className="pub-crumb-sep">/</span>
                <span className="pub-crumb-muted">{selectedItem.folder}</span>
                <span className="pub-crumb-sep">/</span>
                <strong className="pub-crumb-title">
                  {selectedItem.title}
                </strong>
              </div>
            ) : (
              <div className="pub-masthead-identity">
                <div className="pub-masthead-title-row">
                  <h1>{manifest.siteConfig.siteTitle || '公开知识站'}</h1>
                  {isRepoBound ? (
                    <button
                      type="button"
                      className="pub-mono-link"
                      onClick={() =>
                        void publishApi.openExternalUrl(
                          `https://github.com/${manifest.siteConfig.owner}/${manifest.siteConfig.repo}`,
                        )
                      }
                    >
                      <span>
                        {manifest.siteConfig.owner}/{manifest.siteConfig.repo}
                      </span>
                      <ExternalLinkGlyph />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="pub-mono-link is-unbound"
                      onClick={() => {
                        setMainTab('automation');
                        setRepoFormOpen(true);
                      }}
                    >
                      未绑定 GitHub 仓库 · 点击配置
                    </button>
                  )}
                </div>
                <div className="pub-masthead-meta">
                  <span>
                    {formatPublishRelativeTime(manifest.lastSyncedAt)}
                    {manifest.lastCommitHash
                      ? ` · ${manifest.lastCommitHash}`
                      : ''}
                  </span>
                  {manifest.autoSync.enabled && (
                    <>
                      <span className="pub-meta-dot" />
                      <span>
                        自动同步 · 每 {manifest.autoSync.intervalMinutes} 分钟
                      </span>
                    </>
                  )}
                  {isRepoBound &&
                    manifest.siteConfig.enableSite &&
                    computedPagesUrl && (
                      <>
                        <span className="pub-meta-dot" />
                        <button
                          type="button"
                          className="pub-inline-link"
                          onClick={() =>
                            void publishApi.openExternalUrl(computedPagesUrl)
                          }
                        >
                          <span>
                            {computedPagesUrl.replace(/^https?:\/\//, '')}
                          </span>
                          <ExternalLinkGlyph />
                        </button>
                      </>
                    )}
                </div>
              </div>
            )}
          </div>

          <div className="pub-masthead-actions">
            {undoRemoved && (
              <button
                type="button"
                className="pub-ghost-btn"
                onClick={handleUndoRemove}
              >
                撤销移出「{undoRemoved.title}」
              </button>
            )}
            <button
              type="button"
              className="pub-ghost-btn"
              onClick={() =>
                openPicker(
                  selectedItem?.folder ??
                    effectiveSelectedFolder ??
                    manifest.folders[0] ??
                    '知识笔记',
                  'custom',
                )
              }
            >
              + 新建自建文件
            </button>
            <button
              type="button"
              className="pub-ghost-btn"
              onClick={() =>
                openPicker(
                  selectedItem?.folder ??
                    effectiveSelectedFolder ??
                    manifest.folders[0] ??
                    '知识笔记',
                  'knowledge',
                )
              }
            >
              + 添加文件
            </button>
            <button
              type="button"
              className="pub-ink-cta"
              disabled={syncBusy || (secretBlockerCount > 0 && !allowWarnings)}
              onClick={() => void handleSyncNow()}
            >
              {syncBusy
                ? '同步中…'
                : pendingChangeCount > 0
                  ? manifest.siteConfig.enableSite
                    ? `同步并部署 (${pendingChangeCount})`
                    : `同步到 GitHub (${pendingChangeCount})`
                  : '同步到 GitHub'}
            </button>
            {onClose && (
              <button
                type="button"
                className="pub-ghost-btn"
                onClick={onClose}
                title="返回代码编辑区"
              >
                返回代码
              </button>
            )}
          </div>
        </header>

        <div className="pub-stage-scroll">
          {lastPipelineError && (selectedItem || mainTab !== 'git') && (
            <div className="pub-stage-error-strip">
              <div className="pub-alert-line is-danger">
                <div className="pub-alert-head">
                  <strong>
                    {lastPipelineError.missingWorkflowScope
                      ? '同步推送被 GitHub 拦截：当前令牌缺少 workflow 权限'
                      : '同步推送失败'}
                  </strong>
                  <div className="pub-git-fix-actions">
                    {lastPipelineError.missingWorkflowScope &&
                      gitState?.canRefreshGhWorkflow && (
                        <button
                          type="button"
                          className="pub-ink-cta is-compact"
                          disabled={syncBusy || Boolean(gitActionBusy)}
                          onClick={() =>
                            void handleRunGitAction('grant_workflow_scope')
                          }
                        >
                          一键补充 workflow 权限
                        </button>
                      )}
                    {lastPipelineError.missingWorkflowScope && (
                      <button
                        type="button"
                        className="pub-ghost-btn"
                        disabled={syncBusy || Boolean(gitActionBusy)}
                        onClick={() =>
                          void handleSyncNow({ skipWorkflow: true })
                        }
                      >
                        跳过 Workflow 立即推送
                      </button>
                    )}
                    <button
                      type="button"
                      className="pub-inline-link"
                      onClick={() => {
                        setSelectedItemId(null);
                        setMainTab('git');
                      }}
                    >
                      查看 Git 流水线 →
                    </button>
                    <button
                      type="button"
                      className="pub-text-action"
                      onClick={() => setLastPipelineError(null)}
                    >
                      收起
                    </button>
                  </div>
                </div>
                <span className="pub-git-error-text">
                  {lastPipelineError.message}
                </span>
              </div>
            </div>
          )}

          {selectedItem ? (
            /* Single-Item Editorial Preview + Line-by-Line Diff + Raw Source */
            <div className="pub-doc-stage">
              <div className="pub-doc-subbar">
                <div className="pub-underline-tabs" role="tablist">
                  {selectedItem.sourceKind === 'custom' && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={previewTab === 'edit'}
                      className={previewTab === 'edit' ? 'is-active' : ''}
                      onClick={() => setPreviewTab('edit')}
                    >
                      编辑内容
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={
                      previewTab === 'rendered' ||
                      (previewTab === 'edit' &&
                        selectedItem.sourceKind !== 'custom')
                    }
                    className={
                      previewTab === 'rendered' ||
                      (previewTab === 'edit' &&
                        selectedItem.sourceKind !== 'custom')
                        ? 'is-active'
                        : ''
                    }
                    onClick={() => setPreviewTab('rendered')}
                  >
                    页面预览
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'diff'}
                    className={previewTab === 'diff' ? 'is-active' : ''}
                    onClick={() => setPreviewTab('diff')}
                  >
                    发布 Diff
                    {itemDiff &&
                      (itemDiff.additions > 0 || itemDiff.deletions > 0) && (
                        <em className="pub-tab-delta">
                          +{itemDiff.additions} -{itemDiff.deletions}
                        </em>
                      )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'source'}
                    className={previewTab === 'source' ? 'is-active' : ''}
                    onClick={() => setPreviewTab('source')}
                  >
                    导出源码
                  </button>
                </div>

                <div className="pub-doc-subbar-right">
                  <span className="pub-mono-path">
                    {selectedItemPreview?.targetDocPath ??
                      computeFallbackPublishTargetPath(
                        selectedItem,
                        manifest.siteConfig.enableSite,
                      )}
                  </span>
                  <select
                    className="pub-minimal-select"
                    value={normalizePublishFolderPath(selectedItem.folder)}
                    aria-label="调整分类目录"
                    onChange={(e) =>
                      handleMoveItemFolder(selectedItem.id, e.target.value)
                    }
                  >
                    {folderOptions.map((opt) => (
                      <option key={opt.path} value={opt.path}>
                        {formatPublishFolderOptionLabel(opt)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="pub-danger-text-btn"
                    onClick={() => handleRemoveItem(selectedItem.id)}
                  >
                    撤回公开
                  </button>
                </div>
              </div>

              {(findingsByItemId.get(selectedItem.id)?.length ?? 0) > 0 && (
                <div className="pub-alert-line is-warn">
                  <strong>安全预检提示</strong>
                  {findingsByItemId.get(selectedItem.id)!.map((f, i) => (
                    <span key={i}>
                      {f.rule}: <code>{f.snippet}</code>
                    </span>
                  ))}
                </div>
              )}

              {selectedItem.sourceKind === 'custom' &&
                previewTab === 'edit' && (
                  <div className="pub-custom-editor-pane">
                    <div className="pub-custom-editor-bar">
                      <label className="pub-custom-inline-field">
                        <span>文件名</span>
                        <input
                          type="text"
                          className="pub-input"
                          value={selectedItem.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            const isRootMode = Boolean(
                              selectedItem.customTargetPath,
                            );
                            const nextPath = isRootMode
                              ? sanitizeCustomRepoPath(val) || val.trim()
                              : undefined;
                            handleUpdateCustomItem(selectedItem.id, {
                              title: val,
                              customTargetPath: nextPath,
                            });
                          }}
                        />
                      </label>

                      <div className="pub-custom-loc-toggle" role="radiogroup">
                        <button
                          type="button"
                          className={`pub-custom-loc-btn${selectedItem.customTargetPath ? ' is-active' : ''}`}
                          onClick={() => {
                            const path =
                              sanitizeCustomRepoPath(selectedItem.title) ||
                              'README.md';
                            handleUpdateCustomItem(selectedItem.id, {
                              customTargetPath: path,
                            });
                          }}
                        >
                          仓库路径
                        </button>
                        <button
                          type="button"
                          className={`pub-custom-loc-btn${!selectedItem.customTargetPath ? ' is-active' : ''}`}
                          onClick={() =>
                            handleUpdateCustomItem(selectedItem.id, {
                              customTargetPath: undefined,
                            })
                          }
                        >
                          分类文档
                        </button>
                      </div>

                      {selectedItem.customTargetPath && (
                        <label className="pub-custom-inline-field is-path">
                          <span>仓库路径</span>
                          <input
                            type="text"
                            className="pub-input"
                            value={selectedItem.customTargetPath}
                            placeholder="如 README.md 或 scripts/run.py"
                            onChange={(e) =>
                              handleUpdateCustomItem(selectedItem.id, {
                                customTargetPath: e.target.value,
                              })
                            }
                          />
                        </label>
                      )}

                      <span className="pub-custom-editor-meta">
                        {(selectedItem.inlineContent ?? '').split('\n').length}{' '}
                        行 · {(selectedItem.inlineContent ?? '').length} 字 ·
                        自动保存
                      </span>
                    </div>

                    <textarea
                      className="pub-custom-workspace-editor"
                      value={selectedItem.inlineContent ?? ''}
                      placeholder="在此编写自建文件内容（支持 Markdown、公式、代码块或任意纯文本）…"
                      onChange={(e) =>
                        handleUpdateCustomItem(selectedItem.id, {
                          inlineContent: e.target.value,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Tab') {
                          e.preventDefault();
                          const el = e.currentTarget;
                          const cur = selectedItem.inlineContent ?? '';
                          const start = el.selectionStart;
                          const end = el.selectionEnd;
                          const next = `${cur.slice(0, start)}  ${cur.slice(end)}`;
                          handleUpdateCustomItem(selectedItem.id, {
                            inlineContent: next,
                          });
                          requestAnimationFrame(() => {
                            el.selectionStart = start + 2;
                            el.selectionEnd = start + 2;
                          });
                        }
                      }}
                    />
                  </div>
                )}

              {(previewTab === 'rendered' ||
                (previewTab === 'edit' &&
                  selectedItem.sourceKind !== 'custom')) && (
                <article
                  className="pub-editorial-prose"
                  dangerouslySetInnerHTML={{
                    __html:
                      renderedPreviewHtml ||
                      '<p class="pub-muted-note">正在生成导出预览…</p>',
                  }}
                />
              )}

              {previewTab === 'diff' && (
                <div className="pub-diff-view">
                  {diffLoading ? (
                    <div className="pub-empty-editorial">
                      正在对比上次已推送版本…
                    </div>
                  ) : !itemDiff ? (
                    <div className="pub-empty-editorial">
                      暂无可对比差异记录。
                    </div>
                  ) : (
                    <>
                      <div className="pub-diff-summary-line">
                        <span>
                          {itemDiff.hasPrevious
                            ? `对比上次提交 · ${itemDiff.targetPath}`
                            : `首次新增公开文件 · ${itemDiff.targetPath}`}
                        </span>
                        <span className="pub-diff-nums">
                          <em className="is-add">+{itemDiff.additions}</em>
                          <em className="is-del">-{itemDiff.deletions}</em>
                        </span>
                      </div>
                      <div className="pub-diff-table">
                        {itemDiff.lines.map((ln, idx) => (
                          <div
                            key={idx}
                            className={`pub-diff-line is-${ln.kind}`}
                          >
                            <span className="pub-diff-ln">
                              {ln.oldLine ?? ''}
                            </span>
                            <span className="pub-diff-ln">
                              {ln.newLine ?? ''}
                            </span>
                            <span className="pub-diff-mark">
                              {ln.kind === 'add'
                                ? '+'
                                : ln.kind === 'del'
                                  ? '-'
                                  : ' '}
                            </span>
                            <span className="pub-diff-code">
                              {ln.text || ' '}
                            </span>
                          </div>
                        ))}
                      </div>
                      {itemDiff.truncated && (
                        <div className="pub-muted-note">
                          差异超过 450 行，已截断显示前部变更。
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {previewTab === 'source' && (
                <pre className="pub-source-code">
                  {selectedItemPreview?.previewMarkdown ??
                    selectedItem.inlineContent ??
                    ''}
                </pre>
              )}
            </div>
          ) : (
            /* Editorial Overview: KPI Ruler + 3 Focused Underline Tabs */
            <div className="pub-editorial-container">
              {/* Borderless 4-Column Typographic KPI Strip */}
              <div className="pub-kpi-ruler">
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">收录篇目</span>
                  <strong className="pub-kpi-val">
                    {manifest.items.length}
                  </strong>
                  <span className="pub-kpi-sub">
                    {manifest.folders.length} 个分类目录
                  </span>
                </div>
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">待推送变更</span>
                  <strong className="pub-kpi-val">{pendingChangeCount}</strong>
                  <span className="pub-kpi-sub">
                    +{previewResult?.addedCount ?? 0} 新增 · ~
                    {previewResult?.modifiedCount ?? 0} 更新 · -
                    {previewResult?.removedCount ?? 0} 移除
                  </span>
                </div>
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">自动同步</span>
                  <strong className="pub-kpi-val">
                    {manifest.autoSync.enabled
                      ? `${manifest.autoSync.intervalMinutes}m`
                      : '手动'}
                  </strong>
                  <span className="pub-kpi-sub">
                    {manifest.autoSync.enabled
                      ? manifest.autoSync.idleDebounceMinutes > 0
                        ? `停笔 ${manifest.autoSync.idleDebounceMinutes}m 防抖`
                        : '定时后台同步'
                      : '可在同步设置中开启'}
                  </span>
                </div>
                <div className="pub-kpi-cell">
                  <span className="pub-kpi-label">
                    {manifest.siteConfig.enableSite ? '在线知识站' : '仓库结构'}
                  </span>
                  <strong className="pub-kpi-val">
                    {!manifest.siteConfig.enableSite
                      ? '纯净 1:1'
                      : pagesStatus?.status === 'built'
                        ? '已上线'
                        : pagesStatus?.status === 'building' ||
                            pagesStatus?.status === 'queued'
                          ? '构建中'
                          : isRepoBound
                            ? '待部署'
                            : '未绑定'}
                  </strong>
                  <span className="pub-kpi-sub">
                    {manifest.siteConfig.enableSite
                      ? `VitePress · ${activeThemeMeta.label}`
                      : '严格对应左侧目录，无多余文件'}
                  </span>
                </div>
              </div>

              {/* Clean Underline Tabs */}
              <div className="pub-main-tabbar">
                <div className="pub-underline-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mainTab === 'manifest'}
                    className={mainTab === 'manifest' ? 'is-active' : ''}
                    onClick={() => setMainTab('manifest')}
                  >
                    发布清单
                    <em>{manifest.items.length}</em>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mainTab === 'git'}
                    className={mainTab === 'git' ? 'is-active' : ''}
                    onClick={() => {
                      setMainTab('git');
                      void refreshGitState(manifest);
                    }}
                  >
                    Git 流水线
                    {gitState &&
                      (!gitState.isInitialized ? (
                        <em>未初始化</em>
                      ) : manifest.siteConfig.enableSite &&
                        gitState.authSource !== 'none' &&
                        !gitState.isFineGrainedToken &&
                        !gitState.hasWorkflowScope ? (
                        <em className="pub-tab-warn">缺权限</em>
                      ) : gitState.ahead > 0 ? (
                        <em>待推 {gitState.ahead}</em>
                      ) : null)}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mainTab === 'site'}
                    className={mainTab === 'site' ? 'is-active' : ''}
                    onClick={() => setMainTab('site')}
                  >
                    在线知识站
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mainTab === 'automation'}
                    className={mainTab === 'automation' ? 'is-active' : ''}
                    onClick={() => setMainTab('automation')}
                  >
                    自动同步与仓库
                  </button>
                </div>

                <div className="pub-tabbar-utils">
                  <button
                    type="button"
                    className="pub-text-action"
                    disabled={previewBusy}
                    onClick={() => {
                      void runPreviewScan(manifest);
                      void refreshGitState(manifest);
                    }}
                  >
                    {previewBusy ? '检测中…' : '检测变更'}
                  </button>
                </div>
              </div>

              {/* TAB: GIT PIPELINE WORKBENCH */}
              {mainTab === 'git' && (
                <PublishGitPipelinePanel
                  repoBound={isRepoBound}
                  owner={manifest.siteConfig.owner}
                  repo={manifest.siteConfig.repo}
                  branch={manifest.siteConfig.branch || 'main'}
                  siteEnabled={manifest.siteConfig.enableSite}
                  hasItems={manifest.items.length > 0}
                  secretBlocked={secretBlockerCount > 0 && !allowWarnings}
                  commitDraft={commitDraft}
                  commitPlaceholder={previewCommitText}
                  onChangeCommitDraft={setCommitDraft}
                  gitState={gitState}
                  inspectBusy={gitInspectBusy}
                  actionBusy={gitActionBusy}
                  syncBusy={syncBusy}
                  lastSteps={lastPipelineSteps}
                  lastError={lastPipelineError}
                  onRefreshInspect={() => void refreshGitState(manifest)}
                  onRunGitAction={(action, opts) =>
                    void handleRunGitAction(action, opts)
                  }
                  onRunFullPipeline={(opts) => void handleSyncNow(opts)}
                  onOpenRepoSettings={() => {
                    setMainTab('automation');
                    setRepoFormOpen(true);
                  }}
                />
              )}

              {/* TAB 1: MANIFEST & PRE-PUSH */}
              {mainTab === 'manifest' && (
                <div className="pub-tab-panel">
                  {authStatus && !authStatus.authenticated && (
                    <div className="pub-alert-line is-warn">
                      <strong>尚未连接 GitHub</strong>
                      <span>
                        前往「自动同步与仓库」粘贴 PAT 或在 GitHub
                        面板登录后即可一键推送。
                      </span>
                      <button
                        type="button"
                        className="pub-inline-link"
                        onClick={() => setMainTab('automation')}
                      >
                        去连接
                      </button>
                    </div>
                  )}

                  {(previewResult?.findings.length ?? 0) > 0 && (
                    <div className="pub-alert-line is-danger">
                      <div className="pub-alert-head">
                        <strong>
                          安全扫描拦截：发现 {previewResult!.findings.length}{' '}
                          项风险
                        </strong>
                        {secretBlockerCount > 0 && (
                          <label className="pub-switch-row">
                            <input
                              type="checkbox"
                              className="pub-switch"
                              checked={allowWarnings}
                              onChange={(e) =>
                                setAllowWarnings(e.target.checked)
                              }
                            />
                            <span>确认无真实密钥并放行</span>
                          </label>
                        )}
                      </div>
                      <div className="pub-finding-rows">
                        {previewResult!.findings.map((f, idx) => (
                          <div
                            key={`${f.itemId}-${idx}`}
                            className="pub-finding-row"
                          >
                            <span className={`pub-pastel-tag is-${f.severity}`}>
                              {f.severity === 'secret' ? '密钥' : '路径'}
                            </span>
                            <strong>{f.itemTitle}</strong>
                            <span>
                              {f.rule} · <code>{f.snippet}</code>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Single-Repository 2D/3D Commit Contribution Heatmap */}
                  <PublishRepoHeatmapPanel
                    projectId={manifest.id}
                    siteConfig={manifest.siteConfig}
                    repoBound={isRepoBound}
                    refreshNonce={heatmapRefreshNonce}
                    onFlashNotice={flashNotice}
                    onBindRepo={() => {
                      setMainTab('automation');
                      setRepoFormOpen(true);
                    }}
                  />

                  {/* Minimal Hairline Commit Bar + Repository Structure Switcher */}
                  <div className="pub-mode-strip">
                    <div className="pub-mode-strip-info">
                      <strong>仓库结构</strong>
                      <span>
                        {manifest.siteConfig.enableSite
                          ? 'VitePress 站点模式：会额外生成 docs/、raw/、package.json 与自动部署工作流'
                          : '纯净 1:1 仓库：GitHub 仓库严格只包含你左侧列出的文件，不生成任何多余脚手架'}
                      </span>
                    </div>
                    <div
                      className="pub-seg-minimal"
                      role="group"
                      aria-label="仓库导出结构"
                    >
                      <button
                        type="button"
                        className={
                          !manifest.siteConfig.enableSite ? 'is-active' : ''
                        }
                        onClick={() => {
                          if (manifest.siteConfig.enableSite) {
                            handleToggleEnableSite(false);
                          }
                        }}
                      >
                        纯净仓库 1:1
                      </button>
                      <button
                        type="button"
                        className={
                          manifest.siteConfig.enableSite ? 'is-active' : ''
                        }
                        onClick={() => {
                          if (!manifest.siteConfig.enableSite) {
                            handleToggleEnableSite(true);
                          }
                        }}
                      >
                        VitePress 知识站
                      </button>
                    </div>
                  </div>

                  {/* Minimal Hairline Commit Bar (no heavy gray box!) */}
                  <div className="pub-commit-line">
                    <span className="pub-commit-label">提交说明</span>
                    <input
                      type="text"
                      className="pub-underline-input"
                      value={commitDraft}
                      onChange={(e) => setCommitDraft(e.target.value)}
                      placeholder={previewCommitText}
                    />
                  </div>

                  {manifest.items.length === 0 ? (
                    <div className="pub-empty-editorial">
                      <h3>清单中还没有待公开文件</h3>
                      <p>
                        按「文档知识库 / Jupyter 实验本 /
                        编辑器代码」自由勾选需要分享的内容，或直接新建独立的
                        README、说明文档与配置文件。所有文件在独立镜像目录转换，绝不修改本地原文件。
                      </p>
                      <div className="pub-empty-cta-row">
                        <button
                          type="button"
                          className="pub-ghost-btn"
                          onClick={() =>
                            openPicker(
                              manifest.folders[0] ?? '知识笔记',
                              'knowledge',
                            )
                          }
                        >
                          + 挑选已有文件
                        </button>
                        <button
                          type="button"
                          className="pub-ghost-btn"
                          onClick={() =>
                            openPicker(
                              manifest.folders[0] ?? '知识笔记',
                              'custom',
                            )
                          }
                        >
                          + 新建 README / 自建文件
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="pub-table-wrap">
                      <table className="pub-table">
                        <thead>
                          <tr>
                            <th>分类</th>
                            <th>标题</th>
                            <th>来源</th>
                            <th>目标路径</th>
                            <th>状态</th>
                            <th className="is-right">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {manifest.items.map((item) => {
                            const st = statusByItemId.get(item.id);
                            const liveStatus =
                              st?.status ??
                              (item.lastSyncedHash ? 'unchanged' : 'added');
                            return (
                              <tr
                                key={item.id}
                                onClick={() => {
                                  setSelectedItemId(item.id);
                                  setPreviewTab(
                                    item.sourceKind === 'custom'
                                      ? 'edit'
                                      : 'rendered',
                                  );
                                }}
                              >
                                <td className="pub-td-muted">{item.folder}</td>
                                <td>
                                  <span className="pub-td-title">
                                    {item.sourceKind === 'jupyter' ? (
                                      <CodeLanguageIcon
                                        language={item.language ?? 'python'}
                                        size={14}
                                      />
                                    ) : (
                                      <IdeFileIcon
                                        path={
                                          item.customTargetPath ??
                                          item.sourcePath ??
                                          (item.title.includes('.')
                                            ? item.title
                                            : `${item.slug}.md`)
                                        }
                                        size={14}
                                      />
                                    )}
                                    <span>{item.title}</span>
                                  </span>
                                </td>
                                <td>
                                  <span className="pub-pastel-tag is-neutral">
                                    {sourceKindLabel(item.sourceKind)}
                                  </span>
                                </td>
                                <td className="pub-td-mono">
                                  {st?.targetDocPath ??
                                    computeFallbackPublishTargetPath(
                                      item,
                                      manifest.siteConfig.enableSite,
                                    )}
                                </td>
                                <td>
                                  <span
                                    className={`pub-pastel-tag is-${liveStatus}`}
                                  >
                                    {statusLabel(liveStatus)}
                                  </span>
                                </td>
                                <td
                                  className="is-right"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    className="pub-text-action"
                                    onClick={() => {
                                      setSelectedItemId(item.id);
                                      setPreviewTab('diff');
                                    }}
                                  >
                                    Diff
                                  </button>
                                  <button
                                    type="button"
                                    className="pub-danger-text-btn"
                                    onClick={() => handleRemoveItem(item.id)}
                                  >
                                    撤回
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: ONLINE KNOWLEDGE SITE (VitePress Customizer + Live Preview) */}
              {mainTab === 'site' && (
                <div className="pub-site-layout">
                  <div className="pub-site-editor">
                    <div className="pub-setting-row">
                      <div>
                        <strong>开启 VitePress 在线知识站</strong>
                        <span>
                          关闭时为「纯净 1:1
                          仓库」模式（只推送左侧列出的文件，无
                          docs/、raw/、package.json）；开启后会生成 VitePress
                          工程与 GitHub Pages 部署工作流
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        className="pub-switch"
                        checked={manifest.siteConfig.enableSite}
                        onChange={(e) =>
                          handleToggleEnableSite(e.target.checked)
                        }
                      />
                    </div>

                    {manifest.siteConfig.enableSite && (
                      <>
                        <div className="pub-field-block">
                          <label className="pub-field">
                            <span>站点标题</span>
                            <input
                              type="text"
                              className="pub-underline-input"
                              value={manifest.siteConfig.siteTitle}
                              onChange={(e) =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  siteConfig: {
                                    ...prev.siteConfig,
                                    siteTitle: e.target.value,
                                  },
                                }))
                              }
                            />
                          </label>
                          <label className="pub-field">
                            <span>副标题与简介</span>
                            <input
                              type="text"
                              className="pub-underline-input"
                              value={manifest.siteConfig.siteDescription}
                              onChange={(e) =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  siteConfig: {
                                    ...prev.siteConfig,
                                    siteDescription: e.target.value,
                                  },
                                }))
                              }
                            />
                          </label>
                          <div className="pub-field-two-col">
                            <label className="pub-field">
                              <span>首页主按钮文案</span>
                              <input
                                type="text"
                                className="pub-underline-input"
                                value={manifest.siteConfig.heroCtaText}
                                onChange={(e) =>
                                  updateManifest((prev) => ({
                                    ...prev,
                                    siteConfig: {
                                      ...prev.siteConfig,
                                      heroCtaText: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </label>
                            <label className="pub-field">
                              <span>页脚署名</span>
                              <input
                                type="text"
                                className="pub-underline-input"
                                value={manifest.siteConfig.footerText}
                                onChange={(e) =>
                                  updateManifest((prev) => ({
                                    ...prev,
                                    siteConfig: {
                                      ...prev.siteConfig,
                                      footerText: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </label>
                          </div>
                          <label className="pub-field">
                            <span>自定义域名（可选 CNAME）</span>
                            <input
                              type="text"
                              className="pub-underline-input"
                              placeholder="如 notes.yourdomain.com（留空则使用 github.io）"
                              value={manifest.siteConfig.customDomain}
                              onChange={(e) =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  siteConfig: {
                                    ...prev.siteConfig,
                                    customDomain: e.target.value,
                                  },
                                }))
                              }
                            />
                          </label>
                        </div>

                        <div className="pub-theme-picker">
                          <span className="pub-group-kicker">站点视觉主题</span>
                          <div className="pub-theme-grid">
                            {PUBLISH_SITE_THEMES.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                className={`pub-theme-option${manifest.siteConfig.siteTheme === t.id ? ' is-selected' : ''}`}
                                onClick={() =>
                                  updateManifest((prev) => ({
                                    ...prev,
                                    siteConfig: {
                                      ...prev.siteConfig,
                                      siteTheme: t.id,
                                    },
                                  }))
                                }
                              >
                                <span
                                  className="pub-theme-swatch"
                                  style={{ background: t.canvas }}
                                >
                                  <i style={{ background: t.sidebar }} />
                                  <em style={{ background: t.accent }} />
                                </span>
                                <span className="pub-theme-info">
                                  <strong>{t.label}</strong>
                                  <span>{t.tagline}</span>
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="pub-toggle-list">
                          <div className="pub-setting-row is-compact">
                            <span>启用 KaTeX / MathJax 数学公式渲染</span>
                            <input
                              type="checkbox"
                              className="pub-switch"
                              checked={manifest.siteConfig.enableMath}
                              onChange={(e) =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  siteConfig: {
                                    ...prev.siteConfig,
                                    enableMath: e.target.checked,
                                  },
                                }))
                              }
                            />
                          </div>
                          <div className="pub-setting-row is-compact">
                            <span>启用本地中文全文检索</span>
                            <input
                              type="checkbox"
                              className="pub-switch"
                              checked={manifest.siteConfig.enableSearch}
                              onChange={(e) =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  siteConfig: {
                                    ...prev.siteConfig,
                                    enableSearch: e.target.checked,
                                  },
                                }))
                              }
                            />
                          </div>
                          <div className="pub-setting-row is-compact">
                            <span>文章底部显示 Git 最近更新时间</span>
                            <input
                              type="checkbox"
                              className="pub-switch"
                              checked={manifest.siteConfig.showLastUpdated}
                              onChange={(e) =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  siteConfig: {
                                    ...prev.siteConfig,
                                    showLastUpdated: e.target.checked,
                                  },
                                }))
                              }
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Right Column: Minimalist Faux-Browser Live Site Mockup + Deploy Status */}
                  <div className="pub-site-preview-col">
                    <div
                      className="pub-mini-browser"
                      style={{
                        background: activeThemeMeta.canvas,
                        color: activeThemeMeta.ink,
                      }}
                    >
                      <div
                        className="pub-mini-browser-bar"
                        style={{ background: activeThemeMeta.sidebar }}
                      >
                        <span className="pub-mini-dots">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span className="pub-mini-url">
                          {computedPagesUrl
                            ? computedPagesUrl.replace(/^https?:\/\//, '')
                            : 'username.github.io/knowledge-site/'}
                        </span>
                      </div>
                      <div className="pub-mini-browser-body">
                        <div className="pub-mini-hero">
                          <strong style={{ color: activeThemeMeta.ink }}>
                            {manifest.siteConfig.siteTitle || '公开知识站'}
                          </strong>
                          <p>
                            {manifest.siteConfig.siteDescription ||
                              '由 Seamind 自动同步维护的公开知识库'}
                          </p>
                          <div className="pub-mini-actions">
                            <span
                              className="pub-mini-cta"
                              style={{ background: activeThemeMeta.accent }}
                            >
                              {manifest.siteConfig.heroCtaText || '开始阅读'}
                            </span>
                            <span className="pub-mini-cta-alt">GitHub</span>
                          </div>
                        </div>
                        <div className="pub-mini-grid">
                          {fullFolderTree.slice(0, 3).map((node) => (
                            <div
                              key={node.path}
                              className="pub-mini-card"
                              style={{ background: activeThemeMeta.sidebar }}
                            >
                              <strong>{node.name}</strong>
                              <span>{node.totalItemsCount} 篇</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {isRepoBound && (
                      <div className="pub-deploy-status-block">
                        <div className="pub-deploy-head">
                          <span className="pub-group-kicker">
                            GitHub Pages 部署状态
                          </span>
                          <button
                            type="button"
                            className="pub-text-action"
                            disabled={pagesBusy}
                            onClick={() =>
                              void refreshPagesStatus(
                                manifest.siteConfig.owner,
                                manifest.siteConfig.repo,
                              )
                            }
                          >
                            {pagesBusy ? '查询中…' : '刷新状态'}
                          </button>
                        </div>
                        <div className="pub-deploy-line">
                          <span
                            className={`pub-pages-dot is-${pagesStatus?.status ?? 'unknown'}`}
                          />
                          <span>
                            {pagesStatus?.message ??
                              '完成首次同步后将自动开通 GitHub Pages 并触发构建'}
                          </span>
                        </div>
                        <div className="pub-deploy-links">
                          {computedPagesUrl && (
                            <button
                              type="button"
                              className="pub-inline-link"
                              onClick={() =>
                                void publishApi.openExternalUrl(
                                  computedPagesUrl,
                                )
                              }
                            >
                              <span>访问在线站点</span>
                              <ExternalLinkGlyph />
                            </button>
                          )}
                          {pagesStatus?.workflowRunUrl && (
                            <button
                              type="button"
                              className="pub-inline-link"
                              onClick={() =>
                                void publishApi.openExternalUrl(
                                  pagesStatus.workflowRunUrl!,
                                )
                              }
                            >
                              <span>查看 Actions 构建日志</span>
                              <ExternalLinkGlyph />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: OBSIDIAN-GIT AUTOMATION, REPO & SYNC HISTORY */}
              {mainTab === 'automation' && (
                <div className="pub-tab-panel pub-auto-panel">
                  {/* Independent Project Identity & Safe Removal */}
                  <div className="pub-band">
                    <div className="pub-band-head">
                      <div>
                        <h3>当前开源项目信息</h3>
                        <span>
                          此项目的目录树、清单与配置完全独立于其他项目。
                        </span>
                      </div>
                      {confirmDeleteProjectId === manifest.id ? (
                        <div className="pub-inline-confirm">
                          <button
                            type="button"
                            className="pub-text-action is-danger"
                            onClick={() => handleDeleteProject(manifest.id)}
                          >
                            确认移除项目
                          </button>
                          <button
                            type="button"
                            className="pub-text-action"
                            onClick={() => setConfirmDeleteProjectId(null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="pub-text-action is-danger"
                          onClick={() => setConfirmDeleteProjectId(manifest.id)}
                        >
                          移除此项目
                        </button>
                      )}
                    </div>

                    <div className="pub-field-two-col">
                      <label className="pub-field">
                        <span>项目名称（支持中文）</span>
                        <input
                          type="text"
                          className="pub-underline-input"
                          value={manifest.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateManifest((prev) => ({
                              ...prev,
                              name: val,
                              siteConfig:
                                !prev.siteConfig.siteTitle.trim() ||
                                prev.siteConfig.siteTitle === prev.name
                                  ? { ...prev.siteConfig, siteTitle: val }
                                  : prev.siteConfig,
                            }));
                          }}
                        />
                      </label>
                      <label className="pub-field">
                        <span>项目简介</span>
                        <input
                          type="text"
                          className="pub-underline-input"
                          value={manifest.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateManifest((prev) => ({
                              ...prev,
                              description: val,
                              siteConfig: {
                                ...prev.siteConfig,
                                siteDescription: val,
                              },
                            }));
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {/* GitHub Auth & Repo Binding */}
                  <div className="pub-band">
                    <div className="pub-band-head">
                      <div>
                        <h3>GitHub 账号与目标仓库</h3>
                        <span>
                          与编辑器 GitHub 面板共享凭据管理器 Token，推送通过临时
                          Header 鉴权绝不落盘。
                        </span>
                      </div>
                      {isRepoBound && (
                        <button
                          type="button"
                          className="pub-text-action"
                          onClick={() => setRepoFormOpen((v) => !v)}
                        >
                          {repoFormOpen ? '收起' : '更换仓库'}
                        </button>
                      )}
                    </div>

                    {authStatus && !authStatus.authenticated && (
                      <div className="pub-inline-row">
                        <input
                          type="password"
                          className="pub-underline-input"
                          placeholder="粘贴 GitHub PAT（需 repo + workflow 权限）…"
                          value={patInput}
                          onChange={(e) => setPatInput(e.target.value)}
                        />
                        <button
                          type="button"
                          className="pub-ghost-btn"
                          disabled={authBusy || !patInput.trim()}
                          onClick={() => void handleSavePat()}
                        >
                          {authBusy ? '验证中…' : '保存并连接'}
                        </button>
                      </div>
                    )}

                    {isRepoBound && !repoFormOpen ? (
                      <div className="pub-kv-line">
                        <span>
                          已绑定{' '}
                          <code>
                            {manifest.siteConfig.owner}/
                            {manifest.siteConfig.repo}
                          </code>
                        </span>
                        <span>分支 {manifest.siteConfig.branch || 'main'}</span>
                        <button
                          type="button"
                          className="pub-inline-link"
                          onClick={() =>
                            void publishApi.openExternalUrl(
                              `https://github.com/${manifest.siteConfig.owner}/${manifest.siteConfig.repo}`,
                            )
                          }
                        >
                          <span>在 GitHub 打开</span>
                          <ExternalLinkGlyph />
                        </button>
                      </div>
                    ) : (
                      <div className="pub-repo-bind-area">
                        <div className="pub-seg-minimal">
                          <button
                            type="button"
                            className={
                              repoFormMode === 'create' ? 'is-active' : ''
                            }
                            onClick={() => setRepoFormMode('create')}
                          >
                            新建公开仓库
                          </button>
                          <button
                            type="button"
                            className={
                              repoFormMode === 'bind' ? 'is-active' : ''
                            }
                            onClick={() => setRepoFormMode('bind')}
                          >
                            绑定已有仓库
                          </button>
                        </div>

                        <div className="pub-field-two-col">
                          <label className="pub-field">
                            <span>
                              {repoFormMode === 'create'
                                ? '新仓库名称'
                                : '已有仓库名或 owner/repo'}
                            </span>
                            <input
                              type="text"
                              className="pub-underline-input"
                              value={repoNameDraft}
                              onChange={(e) => setRepoNameDraft(e.target.value)}
                              placeholder="my-knowledge-garden"
                            />
                          </label>
                          {repoFormMode === 'create' && (
                            <label className="pub-field">
                              <span>仓库简介</span>
                              <input
                                type="text"
                                className="pub-underline-input"
                                value={repoDescDraft}
                                onChange={(e) =>
                                  setRepoDescDraft(e.target.value)
                                }
                              />
                            </label>
                          )}
                        </div>

                        <div className="pub-bind-foot">
                          {repoFormMode === 'create' ? (
                            <label className="pub-switch-row">
                              <input
                                type="checkbox"
                                className="pub-switch"
                                checked={!repoPrivate}
                                onChange={(e) =>
                                  setRepoPrivate(!e.target.checked)
                                }
                              />
                              <span>公开仓库（支持免费 GitHub Pages）</span>
                            </label>
                          ) : (
                            <span className="pub-muted-note">
                              将校验仓库读写权限并绑定为镜像远端
                            </span>
                          )}
                          <button
                            type="button"
                            className="pub-ghost-btn is-strong"
                            disabled={repoBusy || !repoNameDraft.trim()}
                            onClick={() => void handleBindOrCreateRepo()}
                          >
                            {repoBusy
                              ? '处理中…'
                              : repoFormMode === 'create'
                                ? '创建并绑定'
                                : '校验并绑定'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Obsidian-Git Style Background Auto-Sync */}
                  <div className="pub-band">
                    <div className="pub-setting-row">
                      <div>
                        <h3>后台自动同步（Obsidian-Git 模式）</h3>
                        <span>
                          在编辑器后台静默监测已收录的笔记、Jupyter
                          与代码变动；仅在安全扫描无密钥告警时自动提交并推送。
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        className="pub-switch"
                        checked={manifest.autoSync.enabled}
                        onChange={(e) =>
                          updateManifest((prev) => ({
                            ...prev,
                            autoSync: {
                              ...prev.autoSync,
                              enabled: e.target.checked,
                            },
                          }))
                        }
                      />
                    </div>

                    <div className="pub-auto-controls">
                      <div className="pub-control-line">
                        <span className="pub-control-label">定时巡检周期</span>
                        <div className="pub-seg-minimal">
                          {[5, 15, 30, 60].map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              className={
                                manifest.autoSync.intervalMinutes === mins
                                  ? 'is-active'
                                  : ''
                              }
                              onClick={() =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  autoSync: {
                                    ...prev.autoSync,
                                    intervalMinutes: mins,
                                  },
                                }))
                              }
                            >
                              {mins} 分钟
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="pub-control-line">
                        <span className="pub-control-label">停笔防抖等待</span>
                        <div className="pub-seg-minimal">
                          {[
                            [0, '立即'],
                            [2, '2 分钟'],
                            [5, '5 分钟'],
                            [10, '10 分钟'],
                          ].map(([mins, label]) => (
                            <button
                              key={mins}
                              type="button"
                              className={
                                manifest.autoSync.idleDebounceMinutes === mins
                                  ? 'is-active'
                                  : ''
                              }
                              onClick={() =>
                                updateManifest((prev) => ({
                                  ...prev,
                                  autoSync: {
                                    ...prev.autoSync,
                                    idleDebounceMinutes: Number(mins),
                                  },
                                }))
                              }
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="pub-field">
                        <span>
                          自动提交说明模板（支持 {'{{date}}'} {'{{added}}'}{' '}
                          {'{{modified}}'} {'{{removed}}'} {'{{count}}'}）
                        </span>
                        <input
                          type="text"
                          className="pub-underline-input pub-mono-input"
                          value={manifest.autoSync.commitTemplate}
                          onChange={(e) =>
                            updateManifest((prev) => ({
                              ...prev,
                              autoSync: {
                                ...prev.autoSync,
                                commitTemplate: e.target.value,
                              },
                            }))
                          }
                        />
                        <em className="pub-template-preview">
                          预览：{previewCommitText}
                        </em>
                      </label>
                    </div>
                  </div>

                  {/* Sync History Timeline */}
                  <div className="pub-band">
                    <div className="pub-band-head">
                      <div>
                        <h3>最近同步记录</h3>
                        <span>保留最近 15 次手动与自动发布日志</span>
                      </div>
                    </div>
                    {manifest.syncHistory.length === 0 ? (
                      <div className="pub-muted-note">暂无同步记录。</div>
                    ) : (
                      <div className="pub-history-list">
                        {manifest.syncHistory.map((h) => (
                          <div key={h.id} className="pub-history-row">
                            <span
                              className={`pub-status-dot ${h.ok ? 'is-unchanged' : 'is-missing'}`}
                            />
                            <span className="pub-pastel-tag is-neutral">
                              {h.trigger === 'auto' ? '自动' : '手动'}
                            </span>
                            <span className="pub-history-msg">{h.message}</span>
                            {h.commitHash && (
                              <code className="pub-history-hash">
                                {h.commitHash}
                              </code>
                            )}
                            <span className="pub-history-time">
                              {formatPublishRelativeTime(h.timestamp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <PublishPickerModal
        open={pickerOpen}
        initialTab={pickerInitialTab}
        folders={manifest.folders}
        defaultFolder={pickerFolder}
        defaultProjectRoot={activeProjectRoot}
        projectName={manifest.name}
        projectDescription={manifest.description}
        authorName={manifest.siteConfig.authorName || manifest.siteConfig.owner}
        existingItems={manifest.items}
        librarySnapshot={librarySnapshot}
        onClose={() => setPickerOpen(false)}
        onAddItems={handleAddItems}
      />

      <PublishNewProjectModal
        open={newProjectModal.open}
        authStatus={authStatus}
        initialTemplateId={newProjectModal.templateId}
        initialName={newProjectModal.initialName}
        onClose={() => setNewProjectModal({ open: false })}
        onCreated={handleProjectCreated}
      />

      {localNotice && (
        <div className="pub-toast" role="status" aria-live="polite">
          {localNotice}
        </div>
      )}
    </div>
  );
}
