import { GalaxyIcon } from './PrereqGalaxyTools';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  RailFolderIcon,
  RailPlusIcon,
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import type {
  PrereqGalaxyDoc,
  PrereqGalaxyFolder,
} from './prerequisite-galaxy-types';

export interface PrereqGalaxySidebarProps {
  active: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  folders: readonly PrereqGalaxyFolder[];
  galaxies: readonly PrereqGalaxyDoc[];
  activeGalaxyId: string;
  selectedNodeId?: string | null;
  onSelectGalaxy: (galaxyId: string, nodeId?: string) => void;
  onCreateGalaxy: (opts: { title: string; folderId?: string }) => void;
  onRenameGalaxy: (galaxyId: string, title: string) => void;
  onDuplicateGalaxy: (galaxyId: string) => void;
  onDeleteGalaxy: (galaxyId: string) => void;
  onMoveGalaxy: (galaxyId: string, targetFolderId: string) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onExportJson: () => void;
  onImportJson: (raw: string) => void;
}

function GalaxyGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width={13.5}
      height={13.5}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="pg-sb-svg"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="2.1" />
      <circle cx="3.2" cy="4.2" r="1.2" />
      <circle cx="13" cy="4.8" r="1.2" />
      <circle cx="12.2" cy="12.6" r="1.2" />
      <path d="M6.4 6.7 4.2 5M9.8 6.8l2.2-1.4M9.4 9.6l2 2.1" />
    </svg>
  );
}

function FolderGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width={14}
      height={14}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="pg-sb-svg"
      aria-hidden="true"
    >
      <path d="M2 4.4A1.2 1.2 0 0 1 3.2 3.2h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.8v5.8a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.6V4.4Z" />
    </svg>
  );
}

function ChevronGlyph({ expanded }: { expanded: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={12}
      height={12}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`pg-sb-chevron${expanded ? ' is-expanded' : ''}`}
      aria-hidden="true"
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

function formatShortTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}小时前`;
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function PrereqGalaxySidebar({
  active,
  collapsed,
  onToggleCollapse,
  folders,
  galaxies,
  activeGalaxyId,
  selectedNodeId,
  onSelectGalaxy,
  onCreateGalaxy,
  onRenameGalaxy,
  onDuplicateGalaxy,
  onDeleteGalaxy,
  onMoveGalaxy,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onExportJson,
  onImportJson,
}: PrereqGalaxySidebarProps) {
  const [query, setQuery] = useState('');
  const [normalFolders, setNormalFolders] = useState(new Set<string>());
  const [searchFolders, setSearchFolders] = useState(new Set<string>());
  const collapsedFolders = query.trim() ? searchFolders : normalFolders;
  const setCollapsedFolders = query.trim()
    ? setSearchFolders
    : setNormalFolders;
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [dragGalaxyId, setDragGalaxyId] = useState<string | null>(null);
  const [dropFolderId, setDropFolderId] = useState<string | null>(null);

  const [fabOpen, setFabOpen] = useState(false);
  const [fabMode, setFabMode] = useState<
    'menu' | 'galaxy' | 'folder' | 'import'
  >('menu');
  const [draftName, setDraftName] = useState('');
  const [importDraft, setImportDraft] = useState('');
  const fabRef = useRef<HTMLDivElement | null>(null);

  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingGalaxyId, setRenamingGalaxyId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [ctxMenu, setCtxMenu] = useState<
    | ({ x: number; y: number } & (
        | { folderId: string; folderName: string }
        | { galaxyId: string; title: string }
      ))
    | null
  >(null);
  useSidebarCollapseShortcut(onToggleCollapse, active, 'knowledge');

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (fabRef.current && !fabRef.current.contains(e.target as Node)) {
        setFabOpen(false);
        setFabMode('menu');
      }
      setCtxMenu(null);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCtxMenu(null);
        setFabOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, []);

  const term = query.trim().toLowerCase();
  const { filteredGalaxies, nodeMatches } = useMemo(() => {
    const nodeMatches = new Map<string, PrereqGalaxyDoc['nodes']>();
    const filteredGalaxies = term
      ? galaxies.filter((g) => {
          const matches: PrereqGalaxyDoc['nodes'] = [];
          const summaries: PrereqGalaxyDoc['nodes'] = [];
          for (const n of g.nodes) {
            if (n.title.toLowerCase().includes(term)) matches.push(n);
            else if (n.summaryMarkdown.toLowerCase().includes(term))
              summaries.push(n);
          }
          nodeMatches.set(g.id, matches.concat(summaries));
          return (
            matches.length + summaries.length > 0 ||
            g.title.toLowerCase().includes(term) ||
            g.description.toLowerCase().includes(term)
          );
        })
      : galaxies;
    return { filteredGalaxies, nodeMatches };
  }, [term, galaxies]);

  const allCollapsed =
    folders.length > 0 &&
    folders.every((folder) => collapsedFolders.has(folder.id));
  const toggleAllFolders = () => {
    if (allCollapsed) {
      setCollapsedFolders(new Set());
    } else {
      setCollapsedFolders(new Set(folders.map((f) => f.id)));
    }
  };

  const selectedFolder = folders.find((f) => f.id === selectedFolderId) ?? null;

  const submitNewGalaxy = () => {
    const name = draftName.trim();
    if (!name) return;
    const folderId = selectedFolder?.id ?? folders[0]?.id;
    if (folderId)
      setNormalFolders((prev) => {
        const next = new Set(prev);
        next.delete(folderId);
        return next;
      });
    setQuery('');
    onCreateGalaxy({ title: name, folderId });
    setDraftName('');
    setFabMode('menu');
    setFabOpen(false);
  };

  const submitNewFolder = () => {
    const name = draftName.trim();
    if (!name) return;
    setQuery('');
    onCreateFolder(name);
    setDraftName('');
    setFabMode('menu');
    setFabOpen(false);
  };

  if (collapsed) {
    return (
      <aside className="pg-sb-rail" aria-label="知识星系收起导航栏">
        <WorkspaceSidebarRail
          ariaLabel="知识星系收起导航栏"
          headerHeight={36}
          expandTitle="展开知识星系侧栏 (Ctrl+B)"
          expandAriaLabel="展开知识星系侧栏"
          onExpand={onToggleCollapse}
          sections={[
            {
              key: 'actions',
              items: [
                {
                  key: 'new-galaxy',
                  label: '新建知识前置星系',
                  icon: <RailPlusIcon />,
                  onClick: () => {
                    onToggleCollapse();
                    setFabOpen(true);
                    setFabMode('galaxy');
                  },
                },
              ],
            },
            {
              key: 'folders',
              items: folders.slice(0, 7).map((f) => ({
                key: f.id,
                label: f.name,
                icon: <RailFolderIcon />,
                active: galaxies.some(
                  (g) => g.id === activeGalaxyId && g.folderId === f.id,
                ),
                onClick: () => {
                  onToggleCollapse();
                  setSelectedFolderId(f.id);
                  setCollapsedFolders((prev) => {
                    const next = new Set(prev);
                    next.delete(f.id);
                    return next;
                  });
                },
              })),
            },
          ]}
        />
      </aside>
    );
  }

  return (
    <aside className="pg-sidebar" aria-label="知识前置星系目录">
      {/* 1. 36px Knowledge-style Header */}
      <header
        className="pg-sb-head"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setSelectedFolderId(null);
        }}
      >
        <div className="pg-sb-head-title">
          <GalaxyGlyph />
          <span>知识星系</span>
          <small className="pg-sb-count">{galaxies.length}</small>
        </div>

        <div className="pg-sb-head-tools">
          <div className="pg-sb-fab-wrap" ref={fabRef}>
            {fabOpen && (
              <div
                className="pg-sb-fab-popover"
                role="dialog"
                aria-label="新建知识星系或分组"
              >
                <div className="pg-sb-fab-context">
                  <span
                    className={`pg-sb-fab-dot${selectedFolder ? ' is-scoped' : ''}`}
                  />
                  <span className="pg-sb-fab-context-label">
                    {selectedFolder ? (
                      <>
                        分组 · <strong>{selectedFolder.name}</strong>
                      </>
                    ) : (
                      <>
                        默认 · <strong>{folders[0]?.name ?? '学科分组'}</strong>
                      </>
                    )}
                  </span>
                  {selectedFolder && (
                    <button
                      type="button"
                      className="pg-sb-fab-clear"
                      onClick={() => setSelectedFolderId(null)}
                    >
                      置空
                    </button>
                  )}
                </div>

                {fabMode === 'galaxy' ? (
                  <div className="pg-sb-fab-form">
                    <input
                      type="text"
                      className="pg-input"
                      placeholder="主题名称，如微积分"
                      value={draftName}
                      autoFocus
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') submitNewGalaxy();
                        if (e.key === 'Escape') setFabMode('menu');
                      }}
                    />
                    <div className="pg-sb-fab-form-actions">
                      <button
                        type="button"
                        className="pg-ghost-btn"
                        onClick={() => setFabMode('menu')}
                      >
                        返回
                      </button>
                      <button
                        type="button"
                        className="pg-primary-btn"
                        disabled={!draftName.trim()}
                        onClick={submitNewGalaxy}
                      >
                        创建星系
                      </button>
                    </div>
                  </div>
                ) : fabMode === 'folder' ? (
                  <div className="pg-sb-fab-form">
                    <input
                      type="text"
                      className="pg-input"
                      placeholder="分组名称"
                      value={draftName}
                      autoFocus
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') submitNewFolder();
                        if (e.key === 'Escape') setFabMode('menu');
                      }}
                    />
                    <div className="pg-sb-fab-form-actions">
                      <button
                        type="button"
                        className="pg-ghost-btn"
                        onClick={() => setFabMode('menu')}
                      >
                        返回
                      </button>
                      <button
                        type="button"
                        className="pg-primary-btn"
                        disabled={!draftName.trim()}
                        onClick={submitNewFolder}
                      >
                        创建分组
                      </button>
                    </div>
                  </div>
                ) : fabMode === 'import' ? (
                  <div className="pg-sb-fab-form">
                    <textarea
                      className="pg-textarea"
                      rows={4}
                      placeholder="粘贴导出的知识星系 JSON 备份…"
                      value={importDraft}
                      autoFocus
                      onChange={(e) => setImportDraft(e.target.value)}
                    />
                    <div className="pg-sb-fab-form-actions">
                      <button
                        type="button"
                        className="pg-ghost-btn"
                        onClick={() => setFabMode('menu')}
                      >
                        返回
                      </button>
                      <button
                        type="button"
                        className="pg-primary-btn"
                        disabled={!importDraft.trim()}
                        onClick={() => {
                          onImportJson(importDraft);
                          setImportDraft('');
                          setFabMode('menu');
                          setFabOpen(false);
                        }}
                      >
                        导入恢复
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pg-sb-fab-actions">
                    <button
                      type="button"
                      className="pg-sb-fab-action"
                      onClick={() => {
                        setDraftName('');
                        setFabMode('galaxy');
                      }}
                    >
                      <strong>新建星系</strong>
                      <span>从一个中心主题开始</span>
                    </button>
                    <button
                      type="button"
                      className="pg-sb-fab-action"
                      onClick={() => {
                        setDraftName('');
                        setFabMode('folder');
                      }}
                    >
                      <strong>新建分组</strong>
                      <span>按学科或研究方向归类</span>
                    </button>
                    <div className="pg-sb-fab-backup-row">
                      <button
                        type="button"
                        className="pg-ghost-btn"
                        onClick={() => {
                          onExportJson();
                          setFabOpen(false);
                        }}
                      >
                        复制 JSON
                      </button>
                      <button
                        type="button"
                        className="pg-ghost-btn"
                        onClick={() => setFabMode('import')}
                      >
                        导入 JSON
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className={`pg-sb-icon-btn pg-sb-fab-btn${fabOpen ? ' is-open' : ''}`}
              aria-expanded={fabOpen}
              title="新建星系或分组"
              aria-label="新建知识前置星系或分组"
              onClick={() => {
                setFabMode('menu');
                setFabOpen((v) => !v);
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width={15}
                height={15}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.65}
                strokeLinecap="round"
                className="pg-sb-fab-plus"
                aria-hidden="true"
              >
                <path d="M8 3.2v9.6M3.2 8h9.6" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="pg-sb-icon-btn"
            title={allCollapsed ? '展开全部分组' : '折叠全部分组'}
            aria-label={allCollapsed ? '展开全部分组' : '折叠全部分组'}
            onClick={toggleAllFolders}
          >
            <svg
              viewBox="0 0 16 16"
              width={14}
              height={14}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {allCollapsed ? (
                <path d="M4 6l4-3 4 3M4 10l4 3 4-3" />
              ) : (
                <path d="M4 4l4 3 4-3M4 12l4-3 4 3" />
              )}
            </svg>
          </button>
          <SidebarCollapseButton
            collapsed={false}
            onClick={onToggleCollapse}
            title="收起侧边栏 (Ctrl+B)"
            ariaLabel="收起侧边栏"
          />
        </div>
      </header>

      {/* 2. Search Bar */}
      <div className="pg-sb-toolbar">
        <div className="pg-sb-search">
          <svg
            viewBox="0 0 16 16"
            width={13}
            height={13}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            className="pg-sb-search-icon"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchFolders(new Set());
            }}
            placeholder="搜索星系或知识点"
            aria-label="搜索星系或知识点"
          />
          {query && (
            <button
              type="button"
              className="pg-sb-search-clear"
              aria-label="清除搜索"
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* 3. Folder Tree */}
      <div
        className="pg-sb-groups"
        onScroll={() => {
          if (ctxMenu) setCtxMenu(null);
        }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setSelectedFolderId(null);
        }}
      >
        {folders.map((folder) => {
          const items = filteredGalaxies.filter(
            (g) => g.folderId === folder.id,
          );
          if (query.trim() && items.length === 0) return null;
          const isCollapsed = collapsedFolders.has(folder.id);
          const isSelected = selectedFolderId === folder.id;
          const isDropTarget = dropFolderId === folder.id;

          return (
            <div
              key={folder.id}
              className={`pg-sb-group${isDropTarget ? ' is-drop-target' : ''}`}
              onDragOver={(e) => {
                if (!dragGalaxyId) return;
                e.preventDefault();
                setDropFolderId(folder.id);
              }}
              onDragLeave={() => {
                if (dropFolderId === folder.id) setDropFolderId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragGalaxyId) onMoveGalaxy(dragGalaxyId, folder.id);
                setDragGalaxyId(null);
                setDropFolderId(null);
              }}
            >
              <div
                className={`pg-sb-folder-row${isSelected ? ' is-selected' : ''}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtxMenu({
                    x: Math.max(
                      4,
                      Math.min(e.clientX, window.innerWidth - 182),
                    ),
                    y: Math.max(
                      4,
                      Math.min(e.clientY, window.innerHeight - 116),
                    ),
                    folderId: folder.id,
                    folderName: folder.name,
                  });
                }}
              >
                {renamingFolderId === folder.id ? (
                  <input
                    type="text"
                    className="pg-sb-inline-rename"
                    value={renameDraft}
                    autoFocus
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => {
                      if (renameDraft.trim()) {
                        onRenameFolder(folder.id, renameDraft.trim());
                      }
                      setRenamingFolderId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (renameDraft.trim()) {
                          onRenameFolder(folder.id, renameDraft.trim());
                        }
                        setRenamingFolderId(null);
                      } else if (e.key === 'Escape') {
                        setRenamingFolderId(null);
                      }
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="pg-sb-folder-toggle"
                      aria-expanded={!isCollapsed}
                      title={folder.name}
                      onClick={() => {
                        setSelectedFolderId(folder.id);
                        setCollapsedFolders((prev) => {
                          const next = new Set(prev);
                          if (next.has(folder.id)) next.delete(folder.id);
                          else next.add(folder.id);
                          return next;
                        });
                      }}
                    >
                      <ChevronGlyph expanded={!isCollapsed} />
                      <FolderGlyph />
                      <span className="pg-sb-folder-name">{folder.name}</span>
                      <span className="pg-sb-folder-count">{items.length}</span>
                    </button>
                    <button
                      type="button"
                      className="pg-sb-folder-add"
                      title={`在「${folder.name}」下新建星系`}
                      onClick={() => {
                        setSelectedFolderId(folder.id);
                        setDraftName('');
                        setFabMode('galaxy');
                        setFabOpen(true);
                      }}
                    >
                      +
                    </button>
                  </>
                )}
              </div>

              {!isCollapsed && (
                <div className="pg-sb-folder-items">
                  {items.map((galaxy) => {
                    const isActive = galaxy.id === activeGalaxyId;
                    const boundDocTotal = galaxy.nodes.reduce(
                      (acc, n) => acc + n.boundDocPaths.length,
                      0,
                    );
                    const isRenamingThis = renamingGalaxyId === galaxy.id;

                    return (
                      <Fragment key={galaxy.id}>
                        <div
                          draggable={!isRenamingThis}
                          onDragStart={() => setDragGalaxyId(galaxy.id)}
                          onDragEnd={() => {
                            setDragGalaxyId(null);
                            setDropFolderId(null);
                          }}
                          className={`pg-sb-item${isActive ? ' is-active' : ''}`}
                        >
                          {isRenamingThis ? (
                            <input
                              type="text"
                              className="pg-sb-inline-rename"
                              value={renameDraft}
                              autoFocus
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onBlur={() => {
                                if (renameDraft.trim()) {
                                  onRenameGalaxy(galaxy.id, renameDraft.trim());
                                }
                                setRenamingGalaxyId(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  if (renameDraft.trim()) {
                                    onRenameGalaxy(
                                      galaxy.id,
                                      renameDraft.trim(),
                                    );
                                  }
                                  setRenamingGalaxyId(null);
                                } else if (e.key === 'Escape') {
                                  setRenamingGalaxyId(null);
                                }
                              }}
                            />
                          ) : (
                            <>
                              <button
                                type="button"
                                className="pg-sb-item-main"
                                aria-current={isActive ? 'true' : undefined}
                                onClick={() => onSelectGalaxy(galaxy.id)}
                              >
                                <span className="pg-sb-item-line">
                                  <GalaxyGlyph />
                                  <span
                                    className="pg-sb-item-title"
                                    title={galaxy.title}
                                  >
                                    {galaxy.title}
                                  </span>
                                </span>
                                <span className="pg-sb-item-meta">
                                  {galaxy.nodes.length} 节点
                                  {boundDocTotal > 0
                                    ? ` · ${boundDocTotal} 文档`
                                    : ''}{' '}
                                  · {formatShortTime(galaxy.updatedAt)}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="pg-sb-icon-btn pg-item-more"
                                title="更多操作"
                                aria-label={'管理星系 ' + galaxy.title}
                                aria-expanded={
                                  !!ctxMenu &&
                                  'galaxyId' in ctxMenu &&
                                  ctxMenu.galaxyId === galaxy.id
                                }
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  const rect =
                                    e.currentTarget.getBoundingClientRect();
                                  setFabOpen(false);
                                  setCtxMenu((prev) =>
                                    prev &&
                                    'galaxyId' in prev &&
                                    prev.galaxyId === galaxy.id
                                      ? null
                                      : {
                                          galaxyId: galaxy.id,
                                          title: galaxy.title,
                                          x: Math.max(4, rect.right - 170),
                                          y: Math.max(
                                            4,
                                            Math.min(
                                              rect.bottom + 2,
                                              window.innerHeight - 116,
                                            ),
                                          ),
                                        },
                                  );
                                }}
                              >
                                <GalaxyIcon name="more" />
                              </button>
                            </>
                          )}
                        </div>
                        {nodeMatches.get(galaxy.id)?.map((n) => (
                          <button
                            type="button"
                            className="pg-node-match"
                            aria-current={
                              isActive && selectedNodeId === n.id
                                ? 'true'
                                : undefined
                            }
                            key={n.id}
                            title={n.title}
                            onClick={() => onSelectGalaxy(galaxy.id, n.id)}
                          >
                            <i className={'pg-legend-dot is-' + n.kind} />
                            <span>{n.title}</span>
                          </button>
                        ))}
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {filteredGalaxies.length === 0 && (
          <div className="pg-sb-empty">
            <p>没有匹配的知识星系</p>
            <button
              type="button"
              className="pg-ghost-btn"
              onClick={() => setQuery('')}
            >
              清除搜索
            </button>
          </div>
        )}
      </div>

      {ctxMenu && 'galaxyId' in ctxMenu && (
        <div
          className="pg-sb-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setCtxMenu(null)}
        >
          <button
            type="button"
            onClick={() => {
              setRenamingGalaxyId(ctxMenu.galaxyId);
              setRenameDraft(ctxMenu.title);
            }}
          >
            重命名星系
          </button>
          <button
            type="button"
            onClick={() => onDuplicateGalaxy(ctxMenu.galaxyId)}
          >
            复制星系
          </button>
          {galaxies.length > 1 && (
            <button
              type="button"
              className="is-danger"
              onClick={() => onDeleteGalaxy(ctxMenu.galaxyId)}
            >
              删除星系
            </button>
          )}
        </div>
      )}
      {ctxMenu && 'folderId' in ctxMenu && (
        <div
          className="pg-sb-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              setSelectedFolderId(ctxMenu.folderId);
              setDraftName('');
              setFabMode('galaxy');
              setFabOpen(true);
              setCtxMenu(null);
            }}
          >
            在此分组新建星系
          </button>
          <button
            type="button"
            onClick={() => {
              setRenamingFolderId(ctxMenu.folderId);
              setRenameDraft(ctxMenu.folderName);
              setCtxMenu(null);
            }}
          >
            重命名分组
          </button>
          {folders.length > 1 && (
            <button
              type="button"
              className="is-danger"
              onClick={() => {
                onDeleteFolder(ctxMenu.folderId);
                setCtxMenu(null);
              }}
            >
              删除分组
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
