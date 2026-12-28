import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { WorkspaceMenu } from '../../components/WorkspaceMenu';
import {
  RailFolderIcon,
  RailPlusIcon,
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
  WorkspaceSidebarRail,
} from '../../components/WorkspaceSidebarRail';
import {
  MATH_DOMAIN_BY_KIND,
  MATH_DOMAIN_LIST,
  MATH_FAVORITE_DND_MIME,
  type MathDomainKind,
  type MathExperimentDoc,
  type MathFavoriteItem,
  type MathFolder,
  type MathStudioMiddleTab,
} from '../domain/math-studio-types';
import {
  MATH_OBJECT_KIND_BY_ID,
  type MathObjectKind,
} from '../scene-graph/math-scene-types';

export type MathSidebarTab = 'experiments' | 'favorites';

type FavoriteFilterCategory = 'all' | 'curve' | 'space3d' | 'linalg';

interface MathSidebarProps {
  active: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  sidebarTab: MathSidebarTab;
  onChangeSidebarTab: (tab: MathSidebarTab) => void;
  folders: MathFolder[];
  experiments: MathExperimentDoc[];
  activeExperimentId: string;
  favorites: MathFavoriteItem[];
  draggingFavoriteId: string | null;
  onSelectExperiment: (id: string) => void;
  onCreateExperiment: (opts: {
    domain: MathDomainKind;
    folderId?: string;
    middleTab?: MathStudioMiddleTab;
    title?: string;
  }) => void;
  onDuplicateExperiment: (id: string) => void;
  onDeleteExperiment: (id: string) => void;
  onMoveExperiment: (id: string, targetFolderId: string) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onFavoriteDragStart: (favoriteId: string) => void;
  onFavoriteDragEnd: () => void;
  onInsertFavorite: (favoriteId: string) => void;
  onCreateFavoriteFromRaw: (input: {
    raw: string;
    title?: string;
    note?: string;
  }) => void;
  onUpdateFavorite: (
    favoriteId: string,
    patch: { title?: string; note?: string },
  ) => void;
  onRemoveFavorite: (favoriteId: string) => void;
}

function renderFavoriteKatexSafe(tex: string): string {
  try {
    return katex.renderToString(tex, {
      throwOnError: false,
      displayMode: false,
    });
  } catch {
    return tex;
  }
}

function StarGlyph({
  filled = false,
  size = 13,
}: {
  filled?: boolean;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 1.9l1.85 3.75 4.15.6-3 2.92.7 4.13L8 11.35 4.3 13.3l.7-4.13-3-2.92 4.15-.6L8 1.9Z" />
    </svg>
  );
}

function DragGripGlyph() {
  return (
    <svg
      viewBox="0 0 12 16"
      width={10}
      height={13}
      fill="currentColor"
      className="math-fav-grip"
      aria-hidden="true"
    >
      <circle cx="3.5" cy="4" r="1.15" />
      <circle cx="8.5" cy="4" r="1.15" />
      <circle cx="3.5" cy="8" r="1.15" />
      <circle cx="8.5" cy="8" r="1.15" />
      <circle cx="3.5" cy="12" r="1.15" />
      <circle cx="8.5" cy="12" r="1.15" />
    </svg>
  );
}

function matchesFavoriteCategory(
  kind: MathObjectKind,
  filter: FavoriteFilterCategory,
): boolean {
  if (filter === 'all') return true;
  const cat = MATH_OBJECT_KIND_BY_ID[kind].category;
  if (filter === 'curve') return cat === 'curve';
  if (filter === 'space3d') return cat === 'space3d' || cat === 'dynamics';
  return cat === 'linalg';
}

function DomainGlyph({ domain }: { domain: MathDomainKind }) {
  const props = {
    viewBox: '0 0 16 16',
    width: 13.5,
    height: 13.5,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.35,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'math-kb-svg',
    'aria-hidden': true,
  };
  switch (domain) {
    case 'calculus':
      return (
        <svg {...props}>
          <path d="M2.5 12.5c2-6.5 4.2-8.2 5.7-4.4s3 3.8 5.3-4.6" />
        </svg>
      );
    case 'linear-algebra':
      return (
        <svg {...props}>
          <path d="M4.2 2.8H2.8v10.4h1.4M11.8 2.8h1.4v10.4h-1.4" />
          <circle cx="6.2" cy="6" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="9.8" cy="6" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="6.2" cy="10" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="9.8" cy="10" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'gradient-3d':
      return (
        <svg {...props}>
          <path d="M2.5 11.2 8 13.8l5.5-2.6V4.8L8 2.2 2.5 4.8v6.4Z" />
          <path d="M2.5 4.8 8 7.4l5.5-2.6M8 7.4v6.4" />
        </svg>
      );
    case 'probability':
      return (
        <svg {...props}>
          <path d="M2 12.6c2.2 0 3.2-8.8 6-8.8s3.8 8.8 6 8.8" />
          <path d="M2 12.6h12" />
        </svg>
      );
    case 'graph-theory':
      return (
        <svg {...props}>
          <circle cx="4" cy="4.2" r="1.6" />
          <circle cx="12" cy="4.2" r="1.6" />
          <circle cx="8" cy="12" r="1.6" />
          <path d="M5.5 4.2h5M4.8 5.6l2.4 4.8M11.2 5.6l-2.4 4.8" />
        </svg>
      );
    case 'vector-field-3d':
      return (
        <svg {...props}>
          <path d="M3 12.5 7 8.5m0 0H4.5m2.5 0V11" />
          <path d="M8.5 7.5 12.5 3.5m0 0H10m2.5 0V6" />
        </svg>
      );
  }
}

function FolderGlyph({ open }: { open: boolean }) {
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
      className="math-kb-svg"
      aria-hidden="true"
    >
      {open ? (
        <path d="M2 4.4A1.2 1.2 0 0 1 3.2 3.2h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.8v5.8a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.6V4.4Z" />
      ) : (
        <path d="M2 4.4A1.2 1.2 0 0 1 3.2 3.2h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.8v5.8a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.6V4.4Z" />
      )}
    </svg>
  );
}

function ChevronSvg({ expanded }: { expanded: boolean }) {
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
      className={`math-kb-chevron${expanded ? ' is-expanded' : ''}`}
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

export function MathSidebar({
  active,
  collapsed,
  onToggleCollapse,
  sidebarTab,
  onChangeSidebarTab,
  folders,
  experiments,
  activeExperimentId,
  favorites,
  draggingFavoriteId,
  onSelectExperiment,
  onCreateExperiment,
  onDuplicateExperiment,
  onDeleteExperiment,
  onMoveExperiment,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onFavoriteDragStart,
  onFavoriteDragEnd,
  onInsertFavorite,
  onCreateFavoriteFromRaw,
  onUpdateFavorite,
  onRemoveFavorite,
}: MathSidebarProps) {
  const [domainFilter, setDomainFilter] = useState<MathDomainKind | 'all'>(
    'all',
  );
  const [query, setQuery] = useState('');
  const [favQuery, setFavQuery] = useState('');
  const [favCategory, setFavCategory] = useState<FavoriteFilterCategory>('all');
  const [addingFav, setAddingFav] = useState(false);
  const [newFavRaw, setNewFavRaw] = useState('');
  const [newFavTitle, setNewFavTitle] = useState('');
  const [newFavNote, setNewFavNote] = useState('');
  const [editingFavId, setEditingFavId] = useState<string | null>(null);
  const [editFavTitle, setEditFavTitle] = useState('');
  const [editFavNote, setEditFavNote] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(
    new Set(),
  );
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [dragExpId, setDragExpId] = useState<string | null>(null);
  const [dropFolderId, setDropFolderId] = useState<string | null>(null);

  // FAB popover state
  const [fabOpen, setFabOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const fabRef = useRef<HTMLDivElement | null>(null);

  // Context menu & rename state
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    folderId: string;
    folderName: string;
  } | null>(null);

  useSidebarCollapseShortcut(onToggleCollapse, active, 'math');

  // Close FAB & context menu on outside click
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (fabRef.current && !fabRef.current.contains(e.target as Node)) {
        setFabOpen(false);
        setCreatingFolder(false);
      }
      setCtxMenu(null);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  const countsByDomain = useMemo(() => {
    const map: Record<string, number> = { all: experiments.length };
    for (const d of MATH_DOMAIN_LIST) map[d.kind] = 0;
    for (const e of experiments) map[e.domain] = (map[e.domain] ?? 0) + 1;
    return map;
  }, [experiments]);

  const filteredExperiments = useMemo(() => {
    const q = query.trim().toLowerCase();
    return experiments.filter((exp) => {
      if (domainFilter !== 'all' && exp.domain !== domainFilter) return false;
      if (!q) return true;
      const domainLabel = MATH_DOMAIN_BY_KIND[exp.domain].label.toLowerCase();
      return (
        exp.title.toLowerCase().includes(q) ||
        exp.notes.toLowerCase().includes(q) ||
        domainLabel.includes(q) ||
        exp.calculus.expression.toLowerCase().includes(q) ||
        exp.gradient3d.expression.toLowerCase().includes(q)
      );
    });
  }, [experiments, domainFilter, query]);

  const filteredFavorites = useMemo(() => {
    const q = favQuery.trim().toLowerCase();
    return favorites.filter((fav) => {
      if (!matchesFavoriteCategory(fav.kind, favCategory)) return false;
      if (!q) return true;
      const meta = MATH_OBJECT_KIND_BY_ID[fav.kind];
      return (
        fav.title.toLowerCase().includes(q) ||
        fav.object.raw.toLowerCase().includes(q) ||
        (fav.note ?? '').toLowerCase().includes(q) ||
        meta.label.toLowerCase().includes(q) ||
        meta.shortTag.toLowerCase().includes(q)
      );
    });
  }, [favorites, favCategory, favQuery]);

  const handleSubmitQuickFavorite = () => {
    if (!newFavRaw.trim()) return;
    onCreateFavoriteFromRaw({
      raw: newFavRaw.trim(),
      title: newFavTitle.trim() || undefined,
      note: newFavNote.trim() || undefined,
    });
    setNewFavRaw('');
    setNewFavTitle('');
    setNewFavNote('');
    setAddingFav(false);
  };

  const handleSaveFavoriteEdit = (favoriteId: string) => {
    onUpdateFavorite(favoriteId, {
      title: editFavTitle,
      note: editFavNote,
    });
    setEditingFavId(null);
  };

  const allCollapsed =
    collapsedFolders.size >= folders.length && folders.length > 0;
  const toggleAllFolders = () => {
    if (allCollapsed) {
      setCollapsedFolders(new Set());
    } else {
      setCollapsedFolders(new Set(folders.map((f) => f.id)));
    }
  };

  const selectedFolder = folders.find((f) => f.id === selectedFolderId) ?? null;

  const handleSubmitFolder = () => {
    if (newFolderName.trim()) {
      onCreateFolder(newFolderName.trim());
    }
    setNewFolderName('');
    setCreatingFolder(false);
    setFabOpen(false);
  };

  if (collapsed) {
    return (
      <aside className="math-kb-rail" aria-label="Math 工坊收起导航栏">
        <WorkspaceSidebarRail
          ariaLabel="Math 工坊收起导航栏"
          headerHeight={36}
          expandTitle="展开 Math 工坊侧栏 (Ctrl+B)"
          expandAriaLabel="展开侧栏"
          onExpand={onToggleCollapse}
          sections={[
            {
              key: 'actions',
              items: [
                {
                  key: 'new-formula',
                  label: '新建公式工坊画板',
                  icon: <RailPlusIcon />,
                  onClick: () =>
                    onCreateExperiment({
                      domain: 'calculus',
                      middleTab: 'formula',
                      title: '公式探索画板',
                    }),
                },
                {
                  key: 'open-favorites',
                  label: `函数收藏库 (${favorites.length})`,
                  icon: (
                    <StarGlyph filled={sidebarTab === 'favorites'} size={15} />
                  ),
                  active: sidebarTab === 'favorites',
                  onClick: () => {
                    onChangeSidebarTab('favorites');
                    onToggleCollapse();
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
                active: experiments.some(
                  (e) => e.id === activeExperimentId && e.folderId === f.id,
                ),
                onClick: () => {
                  onChangeSidebarTab('experiments');
                  onToggleCollapse();
                  setSelectedFolderId(f.id);
                },
              })),
            },
          ]}
        />
      </aside>
    );
  }

  return (
    <aside className="math-kb-sidebar" aria-label="Math 工坊独立文件区">
      {/* 1. Knowledge-style 36px Header Strip */}
      <header
        className="math-kb-head"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setSelectedFolderId(null);
        }}
      >
        <div className="math-kb-head-tabs">
          {sidebarTab === 'experiments' ? (
            <WorkspaceMenu
              label="按数学领域筛选实验"
              align="start"
              triggerClassName="math-kb-filter-trigger is-active"
              panelClassName="math-kb-filter-menu"
              trigger={
                <>
                  <span>
                    {domainFilter === 'all'
                      ? '实验'
                      : MATH_DOMAIN_BY_KIND[domainFilter].shortLabel}
                  </span>
                  <small className="math-kb-count-pill">
                    {query.trim() || domainFilter !== 'all'
                      ? `${filteredExperiments.length}/${experiments.length}`
                      : experiments.length}
                  </small>
                  <svg
                    viewBox="0 0 16 16"
                    width={10}
                    height={10}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </>
              }
            >
              <button
                type="button"
                role="menuitemradio"
                aria-checked={domainFilter === 'all'}
                className="math-kb-menu-option"
                onClick={() => setDomainFilter('all')}
              >
                <span>{domainFilter === 'all' ? '✓' : ''}</span>
                <span>全部领域</span>
                <small>{countsByDomain.all}</small>
              </button>
              {MATH_DOMAIN_LIST.map((d) => (
                <button
                  key={d.kind}
                  type="button"
                  role="menuitemradio"
                  aria-checked={domainFilter === d.kind}
                  className="math-kb-menu-option"
                  onClick={() => setDomainFilter(d.kind)}
                >
                  <span>{domainFilter === d.kind ? '✓' : ''}</span>
                  <span>{d.label}</span>
                  <small>{countsByDomain[d.kind] ?? 0}</small>
                </button>
              ))}
            </WorkspaceMenu>
          ) : (
            <button
              type="button"
              className="math-kb-tab-btn"
              onClick={() => onChangeSidebarTab('experiments')}
              title="切换到 Math 实验目录"
            >
              <span>实验</span>
              <small className="math-kb-count-pill">{experiments.length}</small>
            </button>
          )}

          <button
            type="button"
            className={`math-kb-tab-btn${sidebarTab === 'favorites' ? ' is-active' : ''}`}
            onClick={() => onChangeSidebarTab('favorites')}
            title="打开函数收藏库（支持拖拽到右侧可视化和计算）"
          >
            <StarGlyph filled={sidebarTab === 'favorites'} size={12} />
            <span>收藏</span>
            <small className="math-kb-count-pill">{favorites.length}</small>
          </button>
        </div>

        <div className="math-kb-head-tools">
          {sidebarTab === 'experiments' ? (
            <button
              type="button"
              className="math-kb-icon-btn"
              title={allCollapsed ? '展开全部目录' : '折叠全部目录'}
              aria-label={allCollapsed ? '展开全部目录' : '折叠全部目录'}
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
          ) : (
            <button
              type="button"
              className={`math-kb-icon-btn${addingFav ? ' is-active' : ''}`}
              title={addingFav ? '收起快速收藏录入' : '手动录入并收藏函数'}
              aria-label="手动录入并收藏函数"
              onClick={() => setAddingFav((v) => !v)}
            >
              <svg
                viewBox="0 0 16 16"
                width={14}
                height={14}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
              >
                <path d="M8 3.2v9.6M3.2 8h9.6" />
              </svg>
            </button>
          )}
          <SidebarCollapseButton
            collapsed={false}
            onClick={onToggleCollapse}
            title="收起侧边栏 (Ctrl+B)"
            ariaLabel="收起侧边栏"
          />
        </div>
      </header>

      {sidebarTab === 'favorites' ? (
        <div className="math-fav-panel" aria-label="函数收藏库">
          {/* Favorites Search Box */}
          <div className="math-kb-toolbar">
            <div className="math-kb-search">
              <svg
                viewBox="0 0 16 16"
                width={13}
                height={13}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                className="math-kb-search-icon"
                aria-hidden="true"
              >
                <circle cx="7" cy="7" r="4.5" />
                <path d="m10.5 10.5 3 3" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={favQuery}
                onChange={(e) => setFavQuery(e.target.value)}
                placeholder="搜索收藏函数、公式或备注…"
                aria-label="搜索收藏函数"
              />
              {favQuery && (
                <button
                  type="button"
                  className="math-kb-search-clear"
                  aria-label="清除搜索"
                  onClick={() => setFavQuery('')}
                >
                  ×
                </button>
              )}
            </div>

            <div
              className="math-fav-filter-row"
              role="tablist"
              aria-label="收藏分类筛选"
            >
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'curve', label: '曲线' },
                  { id: 'space3d', label: '3D' },
                  { id: 'linalg', label: '线代' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={favCategory === cat.id}
                  className={`math-fav-filter-chip${favCategory === cat.id ? ' is-active' : ''}`}
                  onClick={() => setFavCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          {/* Drag Hint + Quick Manual Add Trigger */}
          <div className="math-fav-hint-bar">
            <span>拖到右侧公式区或画布即可计算</span>
            <button
              type="button"
              className="math-fav-add-link"
              onClick={() => setAddingFav((v) => !v)}
            >
              {addingFav ? '收起' : '+ 录入'}
            </button>
          </div>

          {/* Optional Inline Quick-Add Form */}
          {addingFav && (
            <div className="math-fav-quick-form">
              <input
                type="text"
                className="math-input math-mono"
                placeholder="输入公式，如 sin(x)/x 或 A=[[1,2],[3,4]]"
                value={newFavRaw}
                autoFocus
                onChange={(e) => setNewFavRaw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSubmitQuickFavorite();
                  if (e.key === 'Escape') setAddingFav(false);
                }}
              />
              <input
                type="text"
                className="math-input"
                placeholder="名称（可选，如 Sinc 采样函数）"
                value={newFavTitle}
                onChange={(e) => setNewFavTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSubmitQuickFavorite();
                }}
              />
              <input
                type="text"
                className="math-input"
                placeholder="备注（可选）"
                value={newFavNote}
                onChange={(e) => setNewFavNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSubmitQuickFavorite();
                }}
              />
              <div className="math-fav-quick-actions">
                <button
                  type="button"
                  className="math-ghost-btn"
                  onClick={() => setAddingFav(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="math-primary-btn"
                  disabled={!newFavRaw.trim()}
                  onClick={handleSubmitQuickFavorite}
                >
                  保存收藏
                </button>
              </div>
            </div>
          )}

          {/* Draggable Favorites List */}
          <div className="math-fav-list">
            {filteredFavorites.map((fav) => {
              const meta = MATH_OBJECT_KIND_BY_ID[fav.kind];
              const isEditingFav = editingFavId === fav.id;
              const isDraggingThis = draggingFavoriteId === fav.id;

              return (
                <div
                  key={fav.id}
                  draggable={!isEditingFav}
                  onDragStart={(e) => {
                    if (isEditingFav) {
                      e.preventDefault();
                      return;
                    }
                    e.dataTransfer.effectAllowed = 'copy';
                    e.dataTransfer.setData(MATH_FAVORITE_DND_MIME, fav.id);
                    e.dataTransfer.setData('text/plain', fav.object.raw);
                    onFavoriteDragStart(fav.id);
                  }}
                  onDragEnd={() => onFavoriteDragEnd()}
                  onDoubleClick={() => {
                    if (!isEditingFav) onInsertFavorite(fav.id);
                  }}
                  className={`math-fav-card${isDraggingThis ? ' is-dragging' : ''}${isEditingFav ? ' is-editing' : ''}`}
                  title="拖拽到公式列表或画布即可直接可视化与计算（双击快捷添加）"
                >
                  {isEditingFav ? (
                    <div
                      className="math-fav-edit-box"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        className="math-input"
                        value={editFavTitle}
                        placeholder="收藏名称"
                        autoFocus
                        onChange={(e) => setEditFavTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveFavoriteEdit(fav.id);
                          if (e.key === 'Escape') setEditingFavId(null);
                        }}
                      />
                      <input
                        type="text"
                        className="math-input"
                        value={editFavNote}
                        placeholder="备注说明（可选）"
                        onChange={(e) => setEditFavNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveFavoriteEdit(fav.id);
                          if (e.key === 'Escape') setEditingFavId(null);
                        }}
                      />
                      <div className="math-fav-quick-actions">
                        <button
                          type="button"
                          className="math-ghost-btn"
                          onClick={() => setEditingFavId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="math-primary-btn"
                          onClick={() => handleSaveFavoriteEdit(fav.id)}
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="math-fav-card-head">
                        <DragGripGlyph />
                        <span
                          className="math-fav-dot"
                          style={{ backgroundColor: fav.object.color }}
                        />
                        <span className="math-fav-kind-tag">
                          {meta.shortTag}
                        </span>
                        <span className="math-fav-title" title={fav.title}>
                          {fav.title}
                        </span>
                        <div className="math-fav-actions">
                          <button
                            type="button"
                            className="math-fav-act-btn is-add"
                            title="添加到当前画布并计算"
                            aria-label={`添加 ${fav.title} 到画布`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onInsertFavorite(fav.id);
                            }}
                          >
                            +
                          </button>
                          <button
                            type="button"
                            className="math-fav-act-btn"
                            title="重命名或编辑备注"
                            aria-label={`编辑 ${fav.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingFavId(fav.id);
                              setEditFavTitle(fav.title);
                              setEditFavNote(fav.note ?? '');
                            }}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="math-fav-act-btn is-danger"
                            title="移出收藏库"
                            aria-label={`删除收藏 ${fav.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveFavorite(fav.id);
                            }}
                          >
                            ×
                          </button>
                        </div>
                      </div>

                      <div
                        className="math-fav-katex"
                        dangerouslySetInnerHTML={{
                          __html: renderFavoriteKatexSafe(
                            fav.latex || fav.object.raw,
                          ),
                        }}
                      />

                      {(fav.note || (fav.params && fav.params.length > 0)) && (
                        <div className="math-fav-meta">
                          {fav.note && (
                            <span className="math-fav-note" title={fav.note}>
                              {fav.note}
                            </span>
                          )}
                          {fav.params && fav.params.length > 0 && (
                            <span className="math-fav-params">
                              {fav.params.map((p) => (
                                <span
                                  key={p.name}
                                  className="math-fav-param-chip"
                                >
                                  {p.name}={p.value}
                                </span>
                              ))}
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}

            {filteredFavorites.length === 0 && (
              <div className="math-kb-empty">
                {favorites.length === 0 ? (
                  <>
                    <p>暂无收藏函数</p>
                    <span className="math-fav-empty-tip">
                      点击对象工坊任意公式卡片上的 ☆
                      即可收藏，下次拖到画布直接可视化与计算
                    </span>
                    <button
                      type="button"
                      className="math-chip-btn"
                      onClick={() => setAddingFav(true)}
                    >
                      + 手动录入收藏
                    </button>
                  </>
                ) : (
                  <>
                    <p>没有匹配的收藏函数</p>
                    <button
                      type="button"
                      className="math-chip-btn"
                      onClick={() => {
                        setFavQuery('');
                        setFavCategory('all');
                      }}
                    >
                      清除筛选
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 2. Persistent Knowledge-style Search Box */}
          <div className="math-kb-toolbar">
            <div className="math-kb-search">
              <svg
                viewBox="0 0 16 16"
                width={13}
                height={13}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                className="math-kb-search-icon"
                aria-hidden="true"
              >
                <circle cx="7" cy="7" r="4.5" />
                <path d="m10.5 10.5 3 3" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索标题、公式或领域…"
                aria-label="搜索 Math 工坊实验"
              />
              {query && (
                <button
                  type="button"
                  className="math-kb-search-clear"
                  aria-label="清除搜索"
                  onClick={() => setQuery('')}
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {/* 3. Architectural Folder Tree */}
          <div
            className="math-kb-groups"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSelectedFolderId(null);
            }}
          >
            {folders.map((folder) => {
              const items = filteredExperiments.filter(
                (e) => e.folderId === folder.id,
              );
              if (
                (query.trim() || domainFilter !== 'all') &&
                items.length === 0
              ) {
                return null;
              }
              const isCollapsed = collapsedFolders.has(folder.id);
              const isSelected = selectedFolderId === folder.id;
              const isDropTarget = dropFolderId === folder.id;

              return (
                <div
                  key={folder.id}
                  className={`math-kb-group${isDropTarget ? ' is-drop-target' : ''}`}
                  onDragOver={(e) => {
                    if (!dragExpId) return;
                    e.preventDefault();
                    setDropFolderId(folder.id);
                  }}
                  onDragLeave={() => {
                    if (dropFolderId === folder.id) setDropFolderId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragExpId) onMoveExperiment(dragExpId, folder.id);
                    setDragExpId(null);
                    setDropFolderId(null);
                  }}
                >
                  <div
                    className={`math-kb-folder-row${isSelected ? ' is-selected' : ''}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setCtxMenu({
                        x: e.clientX,
                        y: e.clientY,
                        folderId: folder.id,
                        folderName: folder.name,
                      });
                    }}
                  >
                    {renamingFolderId === folder.id ? (
                      <input
                        type="text"
                        className="math-kb-inline-rename"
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
                          className="math-kb-folder-toggle"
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
                          <ChevronSvg expanded={!isCollapsed} />
                          <FolderGlyph open={!isCollapsed} />
                          <span className="math-kb-folder-name">
                            {folder.name}
                          </span>
                          <span className="math-kb-folder-count">
                            {items.length}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="math-kb-folder-add"
                          title={`在「${folder.name}」下新建实验`}
                          onClick={() =>
                            onCreateExperiment({
                              domain: folder.domainHint ?? 'calculus',
                              folderId: folder.id,
                            })
                          }
                        >
                          +
                        </button>
                      </>
                    )}
                  </div>

                  {!isCollapsed && (
                    <div className="math-kb-folder-items">
                      {items.map((exp) => {
                        const isActive = exp.id === activeExperimentId;
                        const meta = MATH_DOMAIN_BY_KIND[exp.domain];
                        const modeTag =
                          exp.middleTab === 'formula'
                            ? '公式工坊'
                            : exp.middleTab === 'python'
                              ? 'Python'
                              : meta.shortLabel;
                        return (
                          <div
                            key={exp.id}
                            draggable
                            onDragStart={() => setDragExpId(exp.id)}
                            onDragEnd={() => {
                              setDragExpId(null);
                              setDropFolderId(null);
                            }}
                            className={`math-kb-item${isActive ? ' is-active' : ''}`}
                          >
                            <button
                              type="button"
                              className="math-kb-item-main"
                              onClick={() => onSelectExperiment(exp.id)}
                            >
                              <span className="math-kb-item-line">
                                <DomainGlyph domain={exp.domain} />
                                <span
                                  className="math-kb-item-title"
                                  title={exp.title}
                                >
                                  {exp.title}
                                </span>
                              </span>
                              <span className="math-kb-item-meta">
                                {modeTag} · {formatShortTime(exp.updatedAt)}
                              </span>
                            </button>
                            <div className="math-kb-item-actions">
                              <button
                                type="button"
                                className="math-kb-item-act-btn"
                                title="复制实验"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDuplicateExperiment(exp.id);
                                }}
                              >
                                ⧉
                              </button>
                              {experiments.length > 1 && (
                                <button
                                  type="button"
                                  className="math-kb-item-act-btn is-danger"
                                  title="删除实验"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteExperiment(exp.id);
                                  }}
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {filteredExperiments.length === 0 && (
              <div className="math-kb-empty">
                <p>没有匹配的数学实验</p>
                <button
                  type="button"
                  className="math-chip-btn"
                  onClick={() => {
                    setQuery('');
                    setDomainFilter('all');
                  }}
                >
                  清除筛选
                </button>
              </div>
            )}
          </div>

          {/* Folder Context Menu */}
          {ctxMenu && (
            <div
              className="math-kb-ctx-menu"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  const target = folders.find((f) => f.id === ctxMenu.folderId);
                  onCreateExperiment({
                    domain: target?.domainHint ?? 'calculus',
                    folderId: ctxMenu.folderId,
                  });
                  setCtxMenu(null);
                }}
              >
                在此分区新建实验
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingFolderId(ctxMenu.folderId);
                  setRenameDraft(ctxMenu.folderName);
                  setCtxMenu(null);
                }}
              >
                重命名分区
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
                  删除分区
                </button>
              )}
            </div>
          )}

          {/* 4. Knowledge-style Bottom-Right Glassmorphic Floating Action Button */}
          <div className="math-kb-fab-container" ref={fabRef}>
            {(fabOpen || creatingFolder) && (
              <div
                className="math-kb-fab-popover"
                role="dialog"
                aria-label="新建数学实验或分区"
              >
                <div className="math-kb-fab-context">
                  <span
                    className={`math-kb-fab-dot${selectedFolder ? ' is-scoped' : ''}`}
                  />
                  <span className="math-kb-fab-context-label">
                    {selectedFolder ? (
                      <>
                        分区 · <strong>{selectedFolder.name}</strong>
                      </>
                    ) : (
                      <>
                        位置 · <strong>按学科自动归档</strong>
                      </>
                    )}
                  </span>
                  {selectedFolder && (
                    <button
                      type="button"
                      className="math-kb-fab-clear"
                      onClick={() => setSelectedFolderId(null)}
                    >
                      置空
                    </button>
                  )}
                </div>

                {creatingFolder ? (
                  <div className="math-kb-fab-folder-form">
                    <input
                      type="text"
                      className="math-input"
                      placeholder="输入新分区名称后回车…"
                      value={newFolderName}
                      autoFocus
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSubmitFolder();
                        if (e.key === 'Escape') setCreatingFolder(false);
                      }}
                    />
                    <div className="math-kb-fab-folder-actions">
                      <button
                        type="button"
                        className="math-ghost-btn"
                        onClick={() => setCreatingFolder(false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="math-primary-btn"
                        onClick={handleSubmitFolder}
                      >
                        创建
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="math-kb-fab-actions">
                      <button
                        type="button"
                        className="math-kb-fab-action"
                        onClick={() => {
                          onCreateExperiment({
                            domain:
                              selectedFolder?.domainHint ?? 'linear-algebra',
                            folderId: selectedFolder?.id,
                            middleTab: 'process',
                            title: '分步数学推演实验',
                          });
                          setFabOpen(false);
                        }}
                      >
                        <strong>新建分步推演实验</strong>
                        <span>矩阵乘法 · 定积分 · 泰勒 · 高斯消元</span>
                      </button>
                      <button
                        type="button"
                        className="math-kb-fab-action"
                        onClick={() => {
                          onCreateExperiment({
                            domain: selectedFolder?.domainHint ?? 'calculus',
                            folderId: selectedFolder?.id,
                            middleTab: 'formula',
                            title: '自由公式探索画板',
                          });
                          setFabOpen(false);
                        }}
                      >
                        <strong>新建公式工坊画板</strong>
                        <span>多公式叠加 · LaTeX · 自动参数滑块</span>
                      </button>
                      <button
                        type="button"
                        className="math-kb-fab-action"
                        onClick={() => setCreatingFolder(true)}
                      >
                        <strong>新建分区文件夹</strong>
                        <span>自定义数学课程或专题分类</span>
                      </button>
                    </div>

                    <div className="math-kb-fab-templates">
                      <span className="math-kb-fab-templates-head">
                        按学科新建交互实验
                      </span>
                      <div className="math-kb-fab-template-grid">
                        {MATH_DOMAIN_LIST.map((d) => (
                          <button
                            key={d.kind}
                            type="button"
                            className="math-kb-fab-chip"
                            onClick={() => {
                              onCreateExperiment({
                                domain: d.kind,
                                folderId: selectedFolder?.id,
                                middleTab: 'lab',
                              });
                              setFabOpen(false);
                            }}
                          >
                            {d.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            <button
              type="button"
              className={`math-kb-fab-btn${fabOpen || creatingFolder ? ' is-open' : ''}`}
              title="新建数学实验或分区"
              aria-label="新建数学实验或分区"
              onClick={() => {
                if (creatingFolder) {
                  setCreatingFolder(false);
                  setFabOpen(false);
                } else {
                  setFabOpen((v) => !v);
                }
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width={15}
                height={15}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                className="math-kb-fab-plus"
                aria-hidden="true"
              >
                <path d="M8 3v10M3 8h10" />
              </svg>
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
