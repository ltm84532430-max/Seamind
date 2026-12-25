import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { PublishPickerModal } from './PublishPickerModal';
import { publishApi } from './publish-api';
import {
  buildPublishExportPayloads,
  formatPublishCommitMessage,
  formatPublishRelativeTime,
  loadPublishManifest,
  PUBLISH_MANIFEST_CHANGED_EVENT,
  PUBLISH_SITE_THEMES,
  savePublishManifest,
} from './publish-model';
import type {
  PublishItemDiff,
  PublishManifest,
  PublishManifestItem,
  PublishPagesStatus,
  PublishPreviewResult,
  PublishSourceKind,
  PublishSyncHistoryEntry,
} from './publish-types';
import './publish-workspace.css';

export interface PublishWorkspaceProps {
  active: boolean;
  librarySnapshot: LibrarySnapshot | null;
  activeProjectRoot?: string;
  renderDocumentPreview: (markdown: string) => { html: string; source: string };
  onClose?: () => void;
  onFlashNotice?: (msg: string) => void;
}

type SidebarFilter = 'all' | PublishSourceKind | 'pending';
type MainTab = 'manifest' | 'site' | 'automation';
type ItemPreviewTab = 'rendered' | 'diff' | 'source';

function sourceKindLabel(kind: PublishSourceKind): string {
  if (kind === 'jupyter') return 'Jupyter';
  if (kind === 'code') return '代码';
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

export function PublishWorkspace({
  active,
  librarySnapshot,
  activeProjectRoot,
  renderDocumentPreview,
  onClose,
  onFlashNotice,
}: PublishWorkspaceProps) {
  const [manifest, setManifest] = useState<PublishManifest>(() =>
    loadPublishManifest(),
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerFolder, setPickerFolder] = useState('');
  const [mainTab, setMainTab] = useState<MainTab>('manifest');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<ItemPreviewTab>('rendered');
  const [itemDiff, setItemDiff] = useState<PublishItemDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [undoRemoved, setUndoRemoved] = useState<PublishManifestItem | null>(
    null,
  );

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

  const updateManifest = useCallback(
    (updater: (prev: PublishManifest) => PublishManifest) => {
      setManifest((prev) => {
        const next = updater(prev);
        savePublishManifest(next);
        return next;
      });
    },
    [],
  );

  // Sync with external updates (e.g. background auto-sync scheduler running in ProjectIdeWorkspace)
  useEffect(() => {
    const onChanged = () => setManifest(loadPublishManifest());
    window.addEventListener(PUBLISH_MANIFEST_CHANGED_EVENT, onChanged);
    return () =>
      window.removeEventListener(PUBLISH_MANIFEST_CHANGED_EVENT, onChanged);
  }, []);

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
    async (targetManifest: PublishManifest) => {
      if (!isTauri()) return;
      setPreviewBusy(true);
      try {
        const payloads = buildPublishExportPayloads(targetManifest.items);
        const res = await publishApi.previewBuild(
          targetManifest.siteConfig,
          payloads,
        );
        setPreviewResult(res);
      } catch (err) {
        flashNotice(err instanceof Error ? err.message : '扫描待同步内容失败');
      } finally {
        setPreviewBusy(false);
      }
    },
    [flashNotice],
  );

  const refreshPagesStatus = useCallback(
    async (owner: string, repo: string) => {
      if (!isTauri() || !owner.trim() || !repo.trim()) return;
      setPagesBusy(true);
      try {
        const st = await publishApi.getPagesStatus(owner, repo);
        setPagesStatus(st);
      } catch {
        setPagesStatus(null);
      } finally {
        setPagesBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!active) return;
    const latest = loadPublishManifest();
    setManifest(latest);
    void refreshAuthStatus();
    void runPreviewScan(latest);
    if (latest.siteConfig.owner && latest.siteConfig.repo) {
      void refreshPagesStatus(latest.siteConfig.owner, latest.siteConfig.repo);
    }
  }, [active, refreshAuthStatus, refreshPagesStatus, runPreviewScan]);

  // Load line-by-line diff when user switches to 'diff' tab for a selected file
  useEffect(() => {
    if (!selectedItemId || previewTab !== 'diff' || !isTauri()) return;
    let cancelled = false;
    setDiffLoading(true);
    const payloads = buildPublishExportPayloads(manifest.items);
    void publishApi
      .itemDiff(manifest.siteConfig, payloads, selectedItemId)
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
  }, [manifest.items, manifest.siteConfig, previewTab, selectedItemId]);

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
    for (const folder of manifest.folders) {
      map.set(folder, []);
    }
    for (const item of manifest.items) {
      const liveSt = statusByItemId.get(item.id)?.status;
      if (sidebarFilter === 'pending') {
        if (liveSt === 'unchanged') continue;
      } else if (sidebarFilter !== 'all' && item.sourceKind !== sidebarFilter) {
        continue;
      }
      if (q) {
        const hay =
          `${item.title} ${item.folder} ${item.sourcePath ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const bucket = map.get(item.folder) ?? [];
      bucket.push(item);
      map.set(item.folder, bucket);
    }
    return map;
  }, [
    manifest.folders,
    manifest.items,
    searchQuery,
    sidebarFilter,
    statusByItemId,
  ]);

  const selectedItem = useMemo(
    () => manifest.items.find((i) => i.id === selectedItemId) ?? null,
    [manifest.items, selectedItemId],
  );

  const selectedItemPreview = selectedItem
    ? (statusByItemId.get(selectedItem.id) ?? null)
    : null;

  const renderedPreviewHtml = useMemo(() => {
    if (!selectedItemPreview?.previewMarkdown) return '';
    return renderDocumentPreview(selectedItemPreview.previewMarkdown).html;
  }, [renderDocumentPreview, selectedItemPreview?.previewMarkdown]);

  const allCollapsed =
    manifest.folders.length > 0 &&
    manifest.folders.every((f) => Boolean(collapsedFolders[f]));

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

  // Folder CRUD
  const handleCreateFolder = () => {
    const clean = newFolderDraft.trim();
    if (!clean) {
      setCreatingFolder(false);
      return;
    }
    if (!manifest.folders.includes(clean)) {
      updateManifest((prev) => ({
        ...prev,
        folders: [...prev.folders, clean],
      }));
    }
    setNewFolderDraft('');
    setCreatingFolder(false);
  };

  const handleRenameFolder = () => {
    if (!renamingFolder) return;
    const clean = renameFolderDraft.trim();
    if (!clean || clean === renamingFolder) {
      setRenamingFolder(null);
      return;
    }
    updateManifest((prev) => ({
      ...prev,
      folders: prev.folders.map((f) => (f === renamingFolder ? clean : f)),
      items: prev.items.map((item) =>
        item.folder === renamingFolder ? { ...item, folder: clean } : item,
      ),
    }));
    setRenamingFolder(null);
  };

  const handleDeleteFolder = (folder: string) => {
    const fallback = manifest.folders.find((f) => f !== folder) ?? '精选内容';
    updateManifest((prev) => {
      const remaining = prev.folders.filter((f) => f !== folder);
      const nextFolders = remaining.length > 0 ? remaining : [fallback];
      return {
        ...prev,
        folders: nextFolders,
        items: prev.items.map((item) =>
          item.folder === folder ? { ...item, folder: nextFolders[0] } : item,
        ),
      };
    });
  };

  const handleAddItems = (newItems: PublishManifestItem[]) => {
    let updatedManifest: PublishManifest | null = null;
    updateManifest((prev) => {
      const existingIds = new Set(prev.items.map((i) => i.id));
      const unique = newItems.filter((i) => !existingIds.has(i.id));
      const next: PublishManifest = {
        ...prev,
        items: [...prev.items, ...unique],
      };
      updatedManifest = next;
      return next;
    });
    flashNotice(`已添加 ${newItems.length} 项文件至同步清单`);
    if (updatedManifest) {
      void runPreviewScan(updatedManifest);
    }
  };

  const handleRemoveItem = (id: string) => {
    const removedObj = manifest.items.find((i) => i.id === id) ?? null;
    let updatedManifest: PublishManifest | null = null;
    updateManifest((prev) => {
      const next: PublishManifest = {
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
    let updatedManifest: PublishManifest | null = null;
    updateManifest((prev) => {
      const next: PublishManifest = {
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
      let updatedManifest: PublishManifest | null = null;
      updateManifest((prev) => {
        const next: PublishManifest = {
          ...prev,
          siteConfig: {
            ...prev.siteConfig,
            owner: bound.owner,
            repo: bound.repo,
            branch: bound.defaultBranch || 'main',
            authorName: prev.siteConfig.authorName || bound.owner,
            siteTitle:
              prev.siteConfig.siteTitle === 'Seamind 公开知识站'
                ? `${bound.owner} 的知识站`
                : prev.siteConfig.siteTitle,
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
      }
      void refreshPagesStatus(bound.owner, bound.repo);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : '操作 GitHub 仓库失败');
    } finally {
      setRepoBusy(false);
    }
  };

  const handleSyncNow = async () => {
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
      });
      const historyEntry: PublishSyncHistoryEntry = {
        id: `sync-${Date.now()}`,
        timestamp: Date.now(),
        trigger: 'manual',
        commitHash: res.commitHash ?? null,
        changedFiles: res.changedFiles,
        ok: true,
        message: res.message,
      };
      let updatedManifest: PublishManifest | null = null;
      updateManifest((prev) => {
        const next: PublishManifest = {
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
      }
      void refreshPagesStatus(
        manifest.siteConfig.owner,
        manifest.siteConfig.repo,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '同步推送失败';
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
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="pub-workspace">
      {/* Left Warm Paper Folder Tree Sidebar (exact Jupyter / IDE aesthetic) */}
      {sidebarOpen && (
        <aside className="pub-sidebar" aria-label="同步内容目录树">
          <div className="pub-sidebar-header">
            <button
              type="button"
              className="pub-sidebar-title-btn"
              onClick={() => setSelectedItemId(null)}
              title="回到发布总览"
            >
              <span className="pub-sidebar-title">
                {manifest.siteConfig.repo || '知识发布'}
              </span>
            </button>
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
                onClick={() => {
                  setPickerFolder(manifest.folders[0] ?? '知识笔记');
                  setPickerOpen(true);
                }}
                title="添加同步文件（知识库 / Jupyter / 代码）"
                aria-label="添加同步文件"
              >
                <IdePlusGlyph />
              </button>
              <button
                type="button"
                className={`pub-icon-btn${creatingFolder ? ' is-active' : ''}`}
                onClick={() => {
                  setCreatingFolder(true);
                  setNewFolderDraft('');
                }}
                title="新建同步分类目录"
                aria-label="新建同步分类目录"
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
                    for (const f of manifest.folders) next[f] = true;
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

          {creatingFolder && (
            <form
              className="pub-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleCreateFolder();
              }}
            >
              <IdeFolderIcon size={15} />
              <input
                type="text"
                className="pub-inline-input"
                autoFocus
                placeholder="输入分类名称…"
                value={newFolderDraft}
                onChange={(e) => setNewFolderDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setCreatingFolder(false);
                }}
              />
              <button type="submit" className="pub-inline-ok">
                创建
              </button>
              <button
                type="button"
                className="pub-inline-cancel"
                onClick={() => setCreatingFolder(false)}
              >
                ×
              </button>
            </form>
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

          <div className="pub-tree-scroll">
            {manifest.folders.map((folder) => {
              const items = filteredItemsByFolder.get(folder) ?? [];
              const isCollapsed =
                !searchQuery.trim() && Boolean(collapsedFolders[folder]);
              const isRenaming = renamingFolder === folder;

              return (
                <div key={folder} className="pub-folder-group">
                  <div className="pub-folder-row-wrap">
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
                          onChange={(e) => setRenameFolderDraft(e.target.value)}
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
                          onClick={() =>
                            setCollapsedFolders((prev) => ({
                              ...prev,
                              [folder]: !prev[folder],
                            }))
                          }
                          aria-expanded={!isCollapsed}
                        >
                          <span className="pub-folder-chevron">
                            <IdeChevronIcon open={!isCollapsed} />
                          </span>
                          <span className="pub-folder-icon">
                            <IdeFolderIcon size={15} />
                          </span>
                          <span className="pub-folder-name" title={folder}>
                            {folder}
                          </span>
                          <span className="pub-folder-count">
                            {items.length}
                          </span>
                        </button>

                        <div className="pub-row-actions">
                          <button
                            type="button"
                            onClick={() => {
                              setPickerFolder(folder);
                              setPickerOpen(true);
                            }}
                            title={`向「${folder}」添加同步文件`}
                          >
                            <IdePlusGlyph size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingFolder(folder);
                              setRenameFolderDraft(folder);
                            }}
                            title="重命名分类"
                          >
                            <IdeRenameGlyph />
                          </button>
                          {manifest.folders.length > 1 && (
                            <button
                              type="button"
                              className="is-danger"
                              onClick={() => handleDeleteFolder(folder)}
                              title="删除分类"
                            >
                              <IdeCloseGlyph size={10} />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {!isCollapsed && (
                    <div className="pub-folder-children">
                      {items.length === 0 ? (
                        <button
                          type="button"
                          className="pub-empty-folder-btn"
                          onClick={() => {
                            setPickerFolder(folder);
                            setPickerOpen(true);
                          }}
                        >
                          + 添加同步文件
                        </button>
                      ) : (
                        items.map((item) => {
                          const liveSt =
                            statusByItemId.get(item.id)?.status ??
                            (item.lastSyncedHash ? 'unchanged' : 'added');
                          const isCurrent = selectedItemId === item.id;
                          return (
                            <div
                              key={item.id}
                              className={`pub-file-row${isCurrent ? ' is-active' : ''}`}
                            >
                              <button
                                type="button"
                                className="pub-file-main"
                                onClick={() => {
                                  setSelectedItemId(item.id);
                                  setPreviewTab('rendered');
                                }}
                                title={`${item.title} · ${sourceKindLabel(item.sourceKind)} · ${statusLabel(liveSt)}`}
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
                                        item.sourcePath ?? `${item.slug}.md`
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
            })}
          </div>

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
              onClick={() => {
                setPickerFolder(
                  selectedItem?.folder ?? manifest.folders[0] ?? '知识笔记',
                );
                setPickerOpen(true);
              }}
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
                  ? `同步并部署 (${pendingChangeCount})`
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
          {selectedItem ? (
            /* Single-Item Editorial Preview + Line-by-Line Diff + Raw Source */
            <div className="pub-doc-stage">
              <div className="pub-doc-subbar">
                <div className="pub-underline-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'rendered'}
                    className={previewTab === 'rendered' ? 'is-active' : ''}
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
                      `docs/${selectedItem.folder}/${selectedItem.slug}.md`}
                  </span>
                  <select
                    className="pub-minimal-select"
                    value={selectedItem.folder}
                    aria-label="调整分类目录"
                    onChange={(e) =>
                      handleMoveItemFolder(selectedItem.id, e.target.value)
                    }
                  >
                    {manifest.folders.map((f) => (
                      <option key={f} value={f}>
                        {f}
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

              {previewTab === 'rendered' && (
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
                  {selectedItemPreview?.previewMarkdown ?? ''}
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
                  <span className="pub-kpi-label">在线知识站</span>
                  <strong className="pub-kpi-val">
                    {!manifest.siteConfig.enableSite
                      ? '未启用'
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
                    VitePress · {activeThemeMeta.label}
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
                    onClick={() => void runPreviewScan(manifest)}
                  >
                    {previewBusy ? '检测中…' : '检测变更'}
                  </button>
                </div>
              </div>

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
                        编辑器代码」自由勾选需要分享的内容。所有文件在独立镜像目录转换，绝不修改本地原文件。
                      </p>
                      <button
                        type="button"
                        className="pub-ghost-btn"
                        onClick={() => {
                          setPickerFolder(manifest.folders[0] ?? '知识笔记');
                          setPickerOpen(true);
                        }}
                      >
                        + 挑选第一批同步文件
                      </button>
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
                                  setPreviewTab('rendered');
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
                                          item.sourcePath ?? `${item.slug}.md`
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
                                    `docs/${item.folder}/${item.slug}.md`}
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
                          推送时自动生成站点工程与 GitHub Actions 自动部署流程
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        className="pub-switch"
                        checked={manifest.siteConfig.enableSite}
                        onChange={(e) =>
                          updateManifest((prev) => ({
                            ...prev,
                            siteConfig: {
                              ...prev.siteConfig,
                              enableSite: e.target.checked,
                            },
                          }))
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
                          {manifest.folders.slice(0, 3).map((folder) => (
                            <div
                              key={folder}
                              className="pub-mini-card"
                              style={{ background: activeThemeMeta.sidebar }}
                            >
                              <strong>{folder}</strong>
                              <span>
                                {
                                  manifest.items.filter(
                                    (i) => i.folder === folder,
                                  ).length
                                }{' '}
                                篇
                              </span>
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
        folders={manifest.folders}
        defaultFolder={pickerFolder}
        defaultProjectRoot={activeProjectRoot}
        existingItems={manifest.items}
        librarySnapshot={librarySnapshot}
        onClose={() => setPickerOpen(false)}
        onAddItems={handleAddItems}
      />

      {localNotice && (
        <div className="pub-toast" role="status" aria-live="polite">
          {localNotice}
        </div>
      )}
    </div>
  );
}
