import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import {
  RailPlusIcon,
  SidebarCollapseButton,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import type {
  LogicChainFolder,
  LogicChainMap,
  LogicChainNode,
} from './logic-chain-types';

export interface LogicChainDocMeta {
  title: string;
  folder: string;
  updatedAt: number;
}

export interface LogicChainSidebarProps {
  collapsed: boolean;
  width: number;
  onToggleCollapse: () => void;
  folders: readonly LogicChainFolder[];
  chains: readonly LogicChainMap[];
  activeChainId: string;
  selectedNodeId: string | null;
  docMetaByPath: ReadonlyMap<string, LogicChainDocMeta>;
  onSelectChain: (chainId: string) => void;
  onFocusNode: (chainId: string, nodeId: string) => void;
  onOpenNodeDocument?: (docPath: string) => void;
  onCreateChain: (title: string, folderId?: string) => void;
  onRenameChain: (chainId: string, title: string) => void;
  onDuplicateChain: (chainId: string) => void;
  onTogglePinChain: (chainId: string) => void;
  onDeleteChain: (chainId: string) => void;
  onMoveChainToFolder: (chainId: string, folderId?: string) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onExportChainMarkdown: (chain: LogicChainMap) => void;
}

function formatRelativeDate(rawTs: number): string {
  if (!rawTs || !Number.isFinite(rawTs)) return '';
  const ts = rawTs < 1e12 ? rawTs * 1000 : rawTs;
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}小时前`;
  const days = Math.floor(hrs / 24);
  if (days <= 7) return `${days}天前`;
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function SvgIcon({
  size = 14,
  children,
  className,
}: {
  size?: number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

/** Matches the left Knowledge Base file icon */
function NoteFileGlyph() {
  return (
    <SvgIcon size={13.5} className="lc-sb-file-icon">
      <path d="M4 2.2h5.4L12.6 5.4v8.4a.8.8 0 0 1-.8.8H4a.8.8 0 0 1-.8-.8V3a.8.8 0 0 1 .8-.8Z" />
      <path d="M9.2 2.4v3.1h3.1M5.5 8h5M5.5 10.6h3.4" />
    </SvgIcon>
  );
}

function ConceptCardGlyph() {
  return (
    <SvgIcon size={13.5} className="lc-sb-file-icon">
      <rect x="2.6" y="3" width="10.8" height="10" rx="1.6" />
      <path d="M5.2 6.6h5.6M5.2 9.4h3.6" />
    </SvgIcon>
  );
}

function ChainGlyph() {
  return (
    <SvgIcon size={14} className="lc-sb-glyph">
      <rect x="2" y="3.2" width="4.4" height="3.6" rx="0.9" />
      <rect x="9.6" y="9.2" width="4.4" height="3.6" rx="0.9" />
      <path d="M6.4 5h2a1.6 1.6 0 0 1 1.6 1.6v2.6" />
    </SvgIcon>
  );
}

function FolderGlyph({ open = false }: { open?: boolean }) {
  return (
    <SvgIcon size={14} className="lc-sb-glyph">
      {open ? (
        <path d="M2 4.5A1.2 1.2 0 0 1 3.2 3.3h3l1.2 1.3h5.4A1.2 1.2 0 0 1 14 5.8v1H2V4.5Zm0 2.3h12l-1 5.6a1.1 1.1 0 0 1-1.1.9H4.1a1.1 1.1 0 0 1-1.1-.9L2 6.8Z" />
      ) : (
        <path d="M2 4.4A1.2 1.2 0 0 1 3.2 3.2h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.8v5.8a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.6V4.4Z" />
      )}
    </SvgIcon>
  );
}

function ChevronGlyph({ expanded }: { expanded: boolean }) {
  return (
    <SvgIcon
      size={11}
      className={`lc-sb-chevron${expanded ? ' is-expanded' : ''}`}
    >
      <path d="M6 3.8L10.2 8 6 12.2" />
    </SvgIcon>
  );
}

function SearchGlyph() {
  return (
    <SvgIcon size={13} className="lc-sb-search-icon">
      <circle cx="7.1" cy="7.1" r="4.1" />
      <path d="M10.3 10.3l3.1 3.1" />
    </SvgIcon>
  );
}

function PlusGlyph() {
  return (
    <SvgIcon size={13}>
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </SvgIcon>
  );
}

function FolderPlusGlyph() {
  return (
    <SvgIcon size={13.5}>
      <path d="M2 4.4A1.2 1.2 0 0 1 3.2 3.2h3l1.2 1.4h5.4A1.2 1.2 0 0 1 14 5.8v5.8a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.6V4.4Z" />
      <path d="M8 7v3.6M6.2 8.8h3.6" />
    </SvgIcon>
  );
}

function MoreGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="3.6" cy="8" r="1.15" />
      <circle cx="8" cy="8" r="1.15" />
      <circle cx="12.4" cy="8" r="1.15" />
    </svg>
  );
}

function OpenExternalGlyph() {
  return (
    <SvgIcon size={12}>
      <path d="M5 11l6-6M6.4 5H11v4.6" />
    </SvgIcon>
  );
}

export const LogicChainSidebar = memo(function LogicChainSidebar({
  collapsed,
  width,
  onToggleCollapse,
  folders,
  chains,
  activeChainId,
  selectedNodeId,
  docMetaByPath,
  onSelectChain,
  onFocusNode,
  onOpenNodeDocument,
  onCreateChain,
  onRenameChain,
  onDuplicateChain,
  onTogglePinChain,
  onDeleteChain,
  onMoveChainToFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onExportChainMarkdown,
}: LogicChainSidebarProps) {
  const [query, setQuery] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const [expandedChains, setExpandedChains] = useState<Record<string, boolean>>(
    {},
  );
  const [creatingMode, setCreatingMode] = useState<
    null | { kind: 'chain'; folderId?: string } | { kind: 'folder' }
  >(null);
  const [createDraft, setCreateDraft] = useState('');
  const [renaming, setRenaming] = useState<null | {
    kind: 'chain' | 'folder';
    id: string;
  }>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [openMenu, setOpenMenu] = useState<null | {
    kind: 'chain' | 'folder';
    id: string;
  }>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        menuContainerRef.current &&
        target &&
        !menuContainerRef.current.contains(target)
      ) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const q = query.trim().toLowerCase();

  const nodeTitleOf = (node: LogicChainNode) =>
    (node.docPath && docMetaByPath.get(node.docPath)?.title) || node.title;

  const filteredChains = useMemo(() => {
    if (!q) return chains;
    return chains.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.nodes.some((n) => nodeTitleOf(n).toLowerCase().includes(q)),
    );
  }, [chains, q, docMetaByPath]);

  const pinnedChains = useMemo(
    () => filteredChains.filter((c) => c.pinned),
    [filteredChains],
  );
  const rootChains = useMemo(
    () => filteredChains.filter((c) => !c.folderId && !c.pinned),
    [filteredChains],
  );

  const handleDragStartChain = (
    e: ReactDragEvent<HTMLDivElement>,
    chainId: string,
  ) => {
    e.dataTransfer.setData('application/x-seamind-logic-chain', chainId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnFolder = (
    e: ReactDragEvent<HTMLElement>,
    folderId?: string,
  ) => {
    const chainId = e.dataTransfer.getData('application/x-seamind-logic-chain');
    if (!chainId) return;
    e.preventDefault();
    setDragOverFolderId(null);
    onMoveChainToFolder(chainId, folderId);
  };

  if (collapsed) {
    return (
      <WorkspaceSidebarRail
        ariaLabel="逻辑传导链目录栏"
        expandTitle="展开逻辑传导链目录栏"
        expandAriaLabel="展开逻辑传导链目录栏"
        headerHeight={42}
        className="lc-sidebar-rail"
        onExpand={onToggleCollapse}
        sections={[
          {
            key: 'chains',
            items: chains.slice(0, 14).map((chain) => ({
              key: chain.id,
              label: `${chain.title} (${chain.nodes.length} 节点)`,
              active: chain.id === activeChainId,
              thumb: {
                name: chain.title,
                shape: 'rounded',
                tone: 'index',
              },
              onClick: () => onSelectChain(chain.id),
            })),
          },
        ]}
        footerItems={[
          {
            key: 'new-chain',
            label: '新建逻辑传导链',
            icon: <RailPlusIcon />,
            onClick: () => {
              onToggleCollapse();
              setCreatingMode({ kind: 'chain' });
              setCreateDraft('');
            },
          },
        ]}
      />
    );
  }

  function renderChainTreeItem(chain: LogicChainMap, indented = false) {
    const isActive = chain.id === activeChainId;
    const isRenaming = renaming?.kind === 'chain' && renaming.id === chain.id;
    const isMenuOpen = openMenu?.kind === 'chain' && openMenu.id === chain.id;
    const isExpanded =
      expandedChains[chain.id] !== undefined
        ? expandedChains[chain.id]
        : isActive && chain.nodes.length > 0;

    return (
      <div
        key={chain.id}
        className={`lc-sb-chain-block${indented ? ' is-indented' : ''}`}
      >
        <div
          className={`lc-sb-item${isActive ? ' is-active' : ''}${isMenuOpen ? ' is-menu-open' : ''}`}
          draggable={!isRenaming}
          onDragStart={(e) => handleDragStartChain(e, chain.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenMenu({ kind: 'chain', id: chain.id });
          }}
        >
          {isRenaming ? (
            <form
              className="lc-sb-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                onRenameChain(chain.id, renameDraft);
                setRenaming(null);
              }}
            >
              <input
                type="text"
                className="lc-input"
                value={renameDraft}
                autoFocus
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => {
                  onRenameChain(chain.id, renameDraft);
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setRenaming(null);
                }}
              />
            </form>
          ) : (
            <>
              <button
                type="button"
                className="lc-sb-disclosure"
                disabled={chain.nodes.length === 0}
                aria-label={isExpanded ? '收起节点列表' : '展开节点列表'}
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedChains((prev) => ({
                    ...prev,
                    [chain.id]: !isExpanded,
                  }));
                }}
              >
                {chain.nodes.length > 0 ? (
                  <ChevronGlyph expanded={isExpanded} />
                ) : (
                  <span className="lc-sb-dot-spacer" />
                )}
              </button>

              <button
                type="button"
                className="lc-sb-item-main"
                title={`${chain.title} · ${chain.nodes.length} 节点 · ${chain.edges.length} 传导`}
                onClick={() => {
                  onSelectChain(chain.id);
                  if (chain.nodes.length > 0 && isActive) {
                    setExpandedChains((prev) => ({
                      ...prev,
                      [chain.id]: !isExpanded,
                    }));
                  }
                }}
              >
                <ChainGlyph />
                <span className="lc-sb-item-title">{chain.title}</span>
                {chain.pinned && (
                  <span className="lc-sb-pin-dot" title="已置顶" />
                )}
                <span className="lc-sb-item-count">{chain.nodes.length}</span>
              </button>

              <div
                className="lc-sb-more-anchor"
                ref={isMenuOpen ? menuContainerRef : undefined}
              >
                <button
                  type="button"
                  className="lc-sb-more-btn"
                  title="更多操作（右键也可打开）"
                  aria-label="传导链操作菜单"
                  aria-expanded={isMenuOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu(
                      isMenuOpen ? null : { kind: 'chain', id: chain.id },
                    );
                  }}
                >
                  <MoreGlyph />
                </button>

                {isMenuOpen && (
                  <div className="lc-sb-menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        setRenaming({ kind: 'chain', id: chain.id });
                        setRenameDraft(chain.title);
                      }}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        onTogglePinChain(chain.id);
                      }}
                    >
                      {chain.pinned ? '取消置顶' : '置顶传导链'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        onDuplicateChain(chain.id);
                      }}
                    >
                      复制传导链
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        onExportChainMarkdown(chain);
                      }}
                    >
                      复制 Markdown 大纲
                    </button>
                    {folders.length > 0 && (
                      <>
                        <div className="lc-sb-menu-sep" role="separator" />
                        {chain.folderId && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenu(null);
                              onMoveChainToFolder(chain.id, undefined);
                            }}
                          >
                            移回根目录
                          </button>
                        )}
                        {folders
                          .filter((f) => f.id !== chain.folderId)
                          .map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenu(null);
                                onMoveChainToFolder(chain.id, f.id);
                              }}
                            >
                              移入「{f.name}」
                            </button>
                          ))}
                      </>
                    )}
                    {chains.length > 1 && (
                      <>
                        <div className="lc-sb-menu-sep" role="separator" />
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          onClick={() => {
                            setOpenMenu(null);
                            onDeleteChain(chain.id);
                          }}
                        >
                          删除传导链
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* File-Explorer 2-Line Document Label List inside each Chain */}
        {isExpanded && chain.nodes.length > 0 && (
          <div className="lc-sb-nodes">
            {chain.nodes.map((node) => {
              const meta = node.docPath
                ? docMetaByPath.get(node.docPath)
                : undefined;
              const title = meta?.title || node.title;
              const isNodeSelected = isActive && selectedNodeId === node.id;
              const dateLabel = formatRelativeDate(
                meta?.updatedAt || node.updatedAt,
              );
              const subFolder =
                node.kind === 'doc'
                  ? meta?.folder?.split('/').pop() || ''
                  : '结论卡';
              const subText = [node.stageTag?.trim(), dateLabel, subFolder]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={node.id}
                  className={`lc-sb-node-row${isNodeSelected ? ' is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="lc-sb-node-main"
                    title={`${title}${meta?.folder ? `\n${meta.folder}` : ''}\n点击在画布中居中定位`}
                    onClick={() => onFocusNode(chain.id, node.id)}
                  >
                    <div className="lc-sb-node-line">
                      {node.kind === 'doc' ? (
                        <NoteFileGlyph />
                      ) : (
                        <ConceptCardGlyph />
                      )}
                      <strong className="lc-sb-node-title">{title}</strong>
                    </div>
                    {subText && (
                      <div className="lc-sb-node-sub">
                        <span
                          className={`lc-sb-tone-pip tone-${node.tone}`}
                          aria-hidden="true"
                        />
                        <span>{subText}</span>
                      </div>
                    )}
                  </button>
                  {node.kind === 'doc' &&
                    node.docPath &&
                    onOpenNodeDocument && (
                      <button
                        type="button"
                        className="lc-sb-node-open"
                        title="打开此文档"
                        aria-label={`打开 ${title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenNodeDocument(node.docPath!);
                        }}
                      >
                        <OpenExternalGlyph />
                      </button>
                    )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <aside
      className="lc-sidebar"
      style={{ width }}
      aria-label="逻辑传导链文件栏"
    >
      <header className="lc-sb-header">
        <div className="lc-sb-header-title">
          <strong>逻辑传导链</strong>
          <span className="lc-sb-total">{chains.length}</span>
        </div>
        <div className="lc-sb-header-actions">
          <button
            type="button"
            className="lc-sb-icon-btn"
            title="新建传导链"
            aria-label="新建传导链"
            onClick={() => {
              setCreatingMode({ kind: 'chain' });
              setCreateDraft('');
            }}
          >
            <PlusGlyph />
          </button>
          <button
            type="button"
            className="lc-sb-icon-btn"
            title="新建分组文件夹"
            aria-label="新建分组文件夹"
            onClick={() => {
              setCreatingMode({ kind: 'folder' });
              setCreateDraft('');
            }}
          >
            <FolderPlusGlyph />
          </button>
          <SidebarCollapseButton
            collapsed={false}
            onClick={onToggleCollapse}
            title="收起传导链目录栏"
            ariaLabel="收起传导链目录栏"
          />
        </div>
      </header>

      <div className="lc-sb-search-wrap">
        <SearchGlyph />
        <input
          type="search"
          className="lc-sb-search"
          placeholder="搜索传导链或节点…"
          aria-label="搜索逻辑传导链"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {creatingMode && (
        <form
          className="lc-sb-create-bar"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = createDraft.trim();
            if (creatingMode.kind === 'folder') {
              onCreateFolder(clean || `分组 ${folders.length + 1}`);
            } else {
              onCreateChain(
                clean || `传导链 ${chains.length + 1}`,
                creatingMode.folderId,
              );
              if (creatingMode.folderId) {
                setExpandedFolders((prev) => ({
                  ...prev,
                  [creatingMode.folderId!]: true,
                }));
              }
            }
            setCreatingMode(null);
            setCreateDraft('');
          }}
        >
          <input
            type="text"
            className="lc-input"
            autoFocus
            placeholder={
              creatingMode.kind === 'folder'
                ? '分组名称（如：数学推导）…'
                : '传导链名称（如：线性代数主线）…'
            }
            value={createDraft}
            onChange={(e) => setCreateDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setCreatingMode(null);
            }}
          />
          <button type="submit" className="lc-btn is-primary">
            确定
          </button>
        </form>
      )}

      <div
        className={`lc-sb-scroll${dragOverFolderId === '__root__' ? ' is-drop-target' : ''}`}
        onDragOver={(e) => {
          if (
            e.dataTransfer.types.includes('application/x-seamind-logic-chain')
          ) {
            e.preventDefault();
            setDragOverFolderId('__root__');
          }
        }}
        onDragLeave={() => setDragOverFolderId(null)}
        onDrop={(e) => handleDropOnFolder(e, undefined)}
      >
        {pinnedChains.length > 0 && (
          <div className="lc-sb-section">
            <div className="lc-sb-section-label">已置顶</div>
            {pinnedChains.map((chain) => renderChainTreeItem(chain, false))}
          </div>
        )}

        {folders.length > 0 && (
          <div className="lc-sb-section">
            {folders.map((folder) => {
              const items = filteredChains.filter(
                (c) => c.folderId === folder.id && !c.pinned,
              );
              const isOpen =
                expandedFolders[folder.id] !== undefined
                  ? expandedFolders[folder.id]
                  : true;
              const isRenamingFolder =
                renaming?.kind === 'folder' && renaming.id === folder.id;
              const isFolderMenuOpen =
                openMenu?.kind === 'folder' && openMenu.id === folder.id;

              return (
                <div
                  key={folder.id}
                  className={`lc-sb-folder${dragOverFolderId === folder.id ? ' is-drop-target' : ''}`}
                  onDragOver={(e) => {
                    if (
                      e.dataTransfer.types.includes(
                        'application/x-seamind-logic-chain',
                      )
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverFolderId(folder.id);
                    }
                  }}
                  onDragLeave={(e) => {
                    e.stopPropagation();
                    setDragOverFolderId(null);
                  }}
                  onDrop={(e) => {
                    e.stopPropagation();
                    handleDropOnFolder(e, folder.id);
                  }}
                >
                  <div
                    className={`lc-sb-folder-row${isFolderMenuOpen ? ' is-menu-open' : ''}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setOpenMenu({ kind: 'folder', id: folder.id });
                    }}
                  >
                    {isRenamingFolder ? (
                      <form
                        className="lc-sb-inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          onRenameFolder(folder.id, renameDraft);
                          setRenaming(null);
                        }}
                      >
                        <input
                          type="text"
                          className="lc-input"
                          value={renameDraft}
                          autoFocus
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => {
                            onRenameFolder(folder.id, renameDraft);
                            setRenaming(null);
                          }}
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="lc-sb-item-main"
                          onClick={() =>
                            setExpandedFolders((prev) => ({
                              ...prev,
                              [folder.id]: !isOpen,
                            }))
                          }
                        >
                          <ChevronGlyph expanded={isOpen} />
                          <FolderGlyph open={isOpen} />
                          <span className="lc-sb-item-title">
                            {folder.name}
                          </span>
                          <span className="lc-sb-item-count">
                            {items.length}
                          </span>
                        </button>
                        <div
                          className="lc-sb-more-anchor"
                          ref={isFolderMenuOpen ? menuContainerRef : undefined}
                        >
                          <button
                            type="button"
                            className="lc-sb-more-btn"
                            title="分组操作"
                            aria-label="分组操作菜单"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenu(
                                isFolderMenuOpen
                                  ? null
                                  : { kind: 'folder', id: folder.id },
                              );
                            }}
                          >
                            <MoreGlyph />
                          </button>
                          {isFolderMenuOpen && (
                            <div className="lc-sb-menu" role="menu">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenu(null);
                                  setCreatingMode({
                                    kind: 'chain',
                                    folderId: folder.id,
                                  });
                                  setCreateDraft('');
                                }}
                              >
                                在此新建传导链
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenu(null);
                                  setRenaming({
                                    kind: 'folder',
                                    id: folder.id,
                                  });
                                  setRenameDraft(folder.name);
                                }}
                              >
                                重命名分组
                              </button>
                              <div
                                className="lc-sb-menu-sep"
                                role="separator"
                              />
                              <button
                                type="button"
                                role="menuitem"
                                className="is-danger"
                                onClick={() => {
                                  setOpenMenu(null);
                                  onDeleteFolder(folder.id);
                                }}
                              >
                                删除分组
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                  {isOpen && (
                    <div className="lc-sb-folder-children">
                      {items.length === 0 ? (
                        <div className="lc-sb-folder-empty">
                          拖拽传导链到此分组
                        </div>
                      ) : (
                        items.map((chain) => renderChainTreeItem(chain, true))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="lc-sb-section">
          {rootChains.map((chain) => renderChainTreeItem(chain, false))}
          {filteredChains.length === 0 && (
            <div className="lc-sb-empty">没有匹配的传导链或节点</div>
          )}
        </div>
      </div>
    </aside>
  );
});
