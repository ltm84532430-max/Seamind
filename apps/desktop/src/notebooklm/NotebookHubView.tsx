import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  collectAvailableHubCategories,
  filterAndSortHubNotebooks,
  formatNotebookCardDate,
  inferNotebookTopicKind,
  isUntitledNotebookIdTitle,
  resolveNotebookDisplayTitle,
  type NotebookHubMetaEntry,
  type NotebookHubMetaMap,
  type NotebookHubSortMode,
  type NotebookTopicKind,
} from './notebooklm-hub-model';
import type { NotebookEnvironment, NotebookSummary } from './types';

export interface NotebookHubViewProps {
  notebooks: readonly NotebookSummary[];
  loading: boolean;
  ready: boolean;
  busy: boolean;
  env: NotebookEnvironment | null;
  metaMap: NotebookHubMetaMap;
  categories: readonly string[];
  onOpenNotebook: (notebookId: string) => void;
  onCreateNotebook: (title: string, category?: string) => Promise<void>;
  onUpdateMeta: (
    notebookId: string,
    patch: Partial<NotebookHubMetaEntry>,
  ) => void;
  onAddCategory: (category: string) => void;
  onCopyText: (text: string, label: string) => void;
  onImportCookies: () => void;
  onLaunchLogin: () => void;
  onToggleCdp: () => void;
}

const SORT_LABELS: Record<NotebookHubSortMode, string> = {
  recent: '最近打开',
  updated: '最近更新',
  sources: '来源最多',
  title: '名称排序',
};

export function NotebookHubView({
  notebooks,
  loading,
  ready,
  busy,
  env,
  metaMap,
  categories,
  onOpenNotebook,
  onCreateNotebook,
  onUpdateMeta,
  onAddCategory,
  onCopyText,
  onImportCookies,
  onLaunchLogin,
  onToggleCdp,
}: NotebookHubViewProps) {
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<NotebookHubSortMode>('recent');
  const [activeCategory, setActiveCategory] = useState<string>('__all__');
  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createCategory, setCreateCategory] = useState('');

  const [catPopoverId, setCatPopoverId] = useState<string | null>(null);
  const [customCatDraft, setCustomCatDraft] = useState('');
  const [menuNotebookId, setMenuNotebookId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const hubRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!catPopoverId && !menuNotebookId) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('.nlm-hub-cat-popover') ||
        target?.closest('.nlm-hub-cat-pill') ||
        target?.closest('.nlm-hub-card-menu') ||
        target?.closest('.nlm-hub-card-more')
      ) {
        return;
      }
      setCatPopoverId(null);
      setMenuNotebookId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCatPopoverId(null);
        setMenuNotebookId(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [catPopoverId, menuNotebookId]);

  const availableCategories = useMemo(
    () => collectAvailableHubCategories(categories, metaMap),
    [categories, metaMap],
  );

  const usedCategories = useMemo(() => {
    const counts = new Map<string, number>();
    let uncategorized = 0;
    for (const nb of notebooks) {
      const c = metaMap[nb.id]?.category?.trim() ?? '';
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
      else uncategorized += 1;
    }
    return { counts, uncategorized };
  }, [metaMap, notebooks]);

  const visibleNotebooks = useMemo(
    () =>
      filterAndSortHubNotebooks(notebooks, metaMap, {
        query,
        category: activeCategory,
        sort: sortMode,
      }),
    [activeCategory, metaMap, notebooks, query, sortMode],
  );

  const handleCreateSubmit = async () => {
    const title = createTitle.trim();
    if (!title || busy) return;
    const cleanCat = createCategory.trim();
    if (cleanCat) onAddCategory(cleanCat);
    await onCreateNotebook(title, cleanCat || undefined);
    setCreateTitle('');
    setCreateCategory('');
    setCreateOpen(false);
  };

  const assignCategory = (nbId: string, cat: string) => {
    const clean = cat.trim();
    if (clean) onAddCategory(clean);
    onUpdateMeta(nbId, { category: clean || undefined });
    setCatPopoverId(null);
    setCustomCatDraft('');
  };

  const commitRename = (nb: NotebookSummary) => {
    const clean = renameDraft.trim();
    const originalClean = isUntitledNotebookIdTitle(nb.title, nb.id)
      ? ''
      : nb.title.trim();
    onUpdateMeta(nb.id, {
      alias: !clean || clean === originalClean ? undefined : clean,
    });
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <div className="nlm-hub" ref={hubRef} aria-label="研究笔记本入口卡片总览">
      <div className="nlm-hub-inner">
        {/* Section Header Bar (inspired by NotebookLM Home) */}
        <div className="nlm-hub-head">
          <div className="nlm-hub-head-left">
            <h2 className="nlm-hub-title">最近打开过的笔记本</h2>
            {notebooks.length > 0 && (
              <span className="nlm-hub-count">{notebooks.length}</span>
            )}
            <label className="nlm-hub-sort-wrap" title="排序方式">
              <SortBarsGlyph />
              <select
                className="nlm-hub-sort-select"
                aria-label="笔记本排序方式"
                value={sortMode}
                onChange={(e) =>
                  setSortMode(e.target.value as NotebookHubSortMode)
                }
              >
                {(Object.keys(SORT_LABELS) as NotebookHubSortMode[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {SORT_LABELS[key]}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>

          <div className="nlm-hub-head-right">
            <div className="nlm-hub-search">
              <SearchGlyph />
              <input
                type="search"
                className="nlm-hub-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索笔记本名称或分类…"
                aria-label="搜索研究笔记本"
              />
            </div>
            <button
              type="button"
              className="nlm-hub-create-cta"
              disabled={!ready || busy}
              onClick={() => setCreateOpen((v) => !v)}
            >
              <PlusGlyph />
              <span>新建笔记本</span>
            </button>
          </div>
        </div>

        {/* Category Filter Pills (shown once user has categorized notebooks) */}
        {usedCategories.counts.size > 0 && (
          <div
            className="nlm-hub-filters"
            role="tablist"
            aria-label="按分类筛选笔记本"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === '__all__'}
              className={`nlm-hub-filter-pill${activeCategory === '__all__' ? ' is-active' : ''}`}
              onClick={() => setActiveCategory('__all__')}
            >
              <span>全部</span>
              <em>{notebooks.length}</em>
            </button>
            {Array.from(usedCategories.counts.entries()).map(([cat, count]) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat}
                className={`nlm-hub-filter-pill${activeCategory === cat ? ' is-active' : ''}`}
                onClick={() => setActiveCategory(cat)}
              >
                <span>{cat}</span>
                <em>{count}</em>
              </button>
            ))}
            {usedCategories.uncategorized > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeCategory === '__uncategorized__'}
                className={`nlm-hub-filter-pill${activeCategory === '__uncategorized__' ? ' is-active' : ''}`}
                onClick={() => setActiveCategory('__uncategorized__')}
              >
                <span>未分类</span>
                <em>{usedCategories.uncategorized}</em>
              </button>
            )}
          </div>
        )}

        {/* Inline Quick Create Strip */}
        {createOpen && (
          <form
            className="nlm-hub-create-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateSubmit();
            }}
          >
            <input
              type="text"
              className="nlm-hub-create-input"
              autoFocus
              value={createTitle}
              onChange={(e) => setCreateTitle(e.target.value)}
              placeholder="输入新研究笔记本标题，例如「深度学习论文精读」…"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setCreateOpen(false);
              }}
            />
            <select
              className="nlm-hub-create-select"
              aria-label="新笔记本分类"
              value={createCategory}
              onChange={(e) => setCreateCategory(e.target.value)}
            >
              <option value="">未分类</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="nlm-ws-pill-btn is-primary"
              disabled={!ready || busy || !createTitle.trim()}
            >
              {busy ? '创建中…' : '创建并进入'}
            </button>
            <button
              type="button"
              className="nlm-ws-pill-btn"
              onClick={() => setCreateOpen(false)}
            >
              取消
            </button>
          </form>
        )}

        {/* Main Card Grid / States */}
        {!ready && notebooks.length === 0 && !loading ? (
          <div className="nlm-hub-empty-panel">
            <div className="nlm-hub-empty-icon">
              <TopicGlyph kind="book" />
            </div>
            <h3>
              {env?.installed
                ? '连接 Google NotebookLM 账号以载入你的笔记本'
                : '尚未安装本地 NotebookLM CLI（nlm）'}
            </h3>
            <p>
              {env?.installed
                ? '登录完成后，这里将以卡片方式展示你的全部研究笔记本，点击任意卡片即可进入三栏研究工作区。'
                : '安装 nlm CLI 并登录后，即可在此直接浏览笔记本卡片、提问对话与生成音频/思维导图。'}
            </p>
            <div className="nlm-hub-empty-actions">
              {env?.installed ? (
                <>
                  <button
                    type="button"
                    className="nlm-ws-pill-btn is-primary"
                    disabled={busy}
                    onClick={onImportCookies}
                  >
                    导入 Cookie 文件
                  </button>
                  <button
                    type="button"
                    className="nlm-ws-pill-btn"
                    disabled={busy}
                    onClick={onLaunchLogin}
                  >
                    独立 Chrome 登录
                  </button>
                  <button
                    type="button"
                    className="nlm-ws-pill-btn"
                    disabled={busy}
                    onClick={onToggleCdp}
                  >
                    连接 CDP
                  </button>
                </>
              ) : (
                env?.installCommand && (
                  <button
                    type="button"
                    className="nlm-ws-pill-btn is-primary"
                    onClick={() => onCopyText(env.installCommand, '安装命令')}
                  >
                    复制安装命令
                  </button>
                )
              )}
            </div>
          </div>
        ) : loading && notebooks.length === 0 ? (
          <div className="nlm-hub-grid" aria-busy="true">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="nlm-hub-card is-skeleton">
                <div className="nlm-hub-skeleton-icon" />
                <div className="nlm-hub-skeleton-pill" />
                <div className="nlm-hub-skeleton-title" />
                <div className="nlm-hub-skeleton-meta" />
              </div>
            ))}
          </div>
        ) : visibleNotebooks.length === 0 ? (
          <div className="nlm-hub-empty-panel">
            <h3>
              {notebooks.length === 0
                ? '还没有研究笔记本'
                : '没有符合筛选条件的笔记本'}
            </h3>
            <p>
              {notebooks.length === 0
                ? '点击右上角「新建笔记本」，添加电子书、论文或网页来源即可开始研究。'
                : '可清空搜索词或切换全部分类查看所有笔记本。'}
            </p>
            <div className="nlm-hub-empty-actions">
              {notebooks.length === 0 ? (
                <button
                  type="button"
                  className="nlm-ws-pill-btn is-primary"
                  disabled={!ready || busy}
                  onClick={() => setCreateOpen(true)}
                >
                  + 新建第一个笔记本
                </button>
              ) : (
                <button
                  type="button"
                  className="nlm-ws-pill-btn"
                  onClick={() => {
                    setQuery('');
                    setActiveCategory('__all__');
                  }}
                >
                  重置筛选
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="nlm-hub-grid" role="list" aria-label="研究笔记本卡片">
            {visibleNotebooks.map((nb) => {
              const meta = metaMap[nb.id];
              const displayTitle = resolveNotebookDisplayTitle(nb, meta);
              const topic = inferNotebookTopicKind(displayTitle);
              const catLabel = meta?.category?.trim() || '未分类';
              const dateLabel = formatNotebookCardDate(nb.updatedAt);
              const sourceLabel = `${nb.sourceCount ?? 0} 个来源`;
              const isPinned = Boolean(meta?.pinned);
              const isCatOpen = catPopoverId === nb.id;
              const isMenuOpen = menuNotebookId === nb.id;
              const isRenaming = renamingId === nb.id;

              const handleCardClick = (e: ReactMouseEvent<HTMLDivElement>) => {
                const target = e.target as HTMLElement | null;
                if (
                  isRenaming ||
                  target?.closest('button') ||
                  target?.closest('input') ||
                  target?.closest('.nlm-hub-cat-popover') ||
                  target?.closest('.nlm-hub-card-menu')
                ) {
                  return;
                }
                onOpenNotebook(nb.id);
              };

              return (
                <div
                  key={nb.id}
                  role="listitem"
                  tabIndex={0}
                  className={`nlm-hub-card is-topic-${topic}${isPinned ? ' is-pinned' : ''}${isCatOpen || isMenuOpen ? ' is-elevated' : ''}`}
                  onClick={handleCardClick}
                  onKeyDown={(e) => {
                    if (
                      (e.key === 'Enter' || e.key === ' ') &&
                      !isRenaming &&
                      e.target === e.currentTarget
                    ) {
                      e.preventDefault();
                      onOpenNotebook(nb.id);
                    }
                  }}
                >
                  {/* Card Top: Topic Icon + Pin + Overflow Menu */}
                  <div className="nlm-hub-card-top">
                    <span
                      className={`nlm-hub-topic-icon is-topic-${topic}`}
                      aria-hidden="true"
                    >
                      <TopicGlyph kind={topic} />
                    </span>

                    <div className="nlm-hub-card-tools">
                      {isPinned && (
                        <span
                          className="nlm-hub-pin-dot"
                          title="已置顶"
                          aria-label="已置顶"
                        >
                          <PinGlyph />
                        </span>
                      )}
                      <button
                        type="button"
                        className={`nlm-hub-card-more${isMenuOpen ? ' is-open' : ''}`}
                        title="更多操作"
                        aria-label={`笔记本「${displayTitle}」更多操作`}
                        aria-expanded={isMenuOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCatPopoverId(null);
                          setMenuNotebookId((cur) =>
                            cur === nb.id ? null : nb.id,
                          );
                        }}
                      >
                        <MoreDotsGlyph />
                      </button>
                    </div>
                  </div>

                  {/* Category Pill (mirrors NotebookLM's compact category tag) */}
                  <div className="nlm-hub-cat-wrap">
                    <button
                      type="button"
                      className={`nlm-hub-cat-pill${meta?.category ? ' is-assigned' : ''}`}
                      title="点击设置本地分类标签"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuNotebookId(null);
                        setCustomCatDraft('');
                        setCatPopoverId((cur) =>
                          cur === nb.id ? null : nb.id,
                        );
                      }}
                    >
                      <span className="nlm-hub-cat-caret" aria-hidden="true">
                        ▾
                      </span>
                      <span>{catLabel}</span>
                    </button>

                    {isCatOpen && (
                      <div
                        className="nlm-hub-cat-popover"
                        role="menu"
                        aria-label="选择笔记本分类"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className={`nlm-hub-cat-option${!meta?.category ? ' is-active' : ''}`}
                          onClick={() => assignCategory(nb.id, '')}
                        >
                          <span>未分类</span>
                          {!meta?.category && <em>✓</em>}
                        </button>
                        {availableCategories.map((cat) => {
                          const selected = meta?.category === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              role="menuitem"
                              className={`nlm-hub-cat-option${selected ? ' is-active' : ''}`}
                              onClick={() => assignCategory(nb.id, cat)}
                            >
                              <span>{cat}</span>
                              {selected && <em>✓</em>}
                            </button>
                          );
                        })}
                        <form
                          className="nlm-hub-cat-add"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (customCatDraft.trim()) {
                              assignCategory(nb.id, customCatDraft);
                            }
                          }}
                        >
                          <input
                            type="text"
                            value={customCatDraft}
                            onChange={(e) => setCustomCatDraft(e.target.value)}
                            placeholder="自定义分类…"
                            aria-label="输入自定义分类名称"
                          />
                          <button
                            type="submit"
                            disabled={!customCatDraft.trim()}
                          >
                            确定
                          </button>
                        </form>
                      </div>
                    )}
                  </div>

                  {/* Card Title (or inline local alias edit) */}
                  <div className="nlm-hub-card-body">
                    {isRenaming ? (
                      <form
                        className="nlm-hub-rename-form"
                        onClick={(e) => e.stopPropagation()}
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitRename(nb);
                        }}
                      >
                        <input
                          type="text"
                          className="nlm-hub-rename-input"
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => commitRename(nb)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setRenamingId(null);
                            }
                          }}
                          placeholder="输入本地显示名称…"
                        />
                      </form>
                    ) : (
                      <h3
                        className="nlm-hub-card-title"
                        title={
                          displayTitle !== nb.title
                            ? `${displayTitle}（ID: ${nb.title}）`
                            : displayTitle
                        }
                      >
                        {displayTitle}
                      </h3>
                    )}
                  </div>

                  {/* Card Footer: Date · Source Count */}
                  <div className="nlm-hub-card-meta">
                    {dateLabel ? (
                      <>
                        <span>{dateLabel}</span>
                        <span className="nlm-hub-meta-dot" aria-hidden="true">
                          ·
                        </span>
                      </>
                    ) : null}
                    <span>{sourceLabel}</span>
                  </div>

                  {/* Overflow Menu */}
                  {isMenuOpen && (
                    <div
                      className="nlm-hub-card-menu"
                      role="menu"
                      aria-label="笔记本操作菜单"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuNotebookId(null);
                          onOpenNotebook(nb.id);
                        }}
                      >
                        打开笔记本
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuNotebookId(null);
                          onUpdateMeta(nb.id, { pinned: !isPinned });
                        }}
                      >
                        {isPinned ? '取消置顶' : '置顶此卡片'}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuNotebookId(null);
                          setRenamingId(nb.id);
                          setRenameDraft(
                            displayTitle === '未命名的笔记本'
                              ? ''
                              : displayTitle,
                          );
                        }}
                      >
                        设置显示别名…
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuNotebookId(null);
                          setCatPopoverId(nb.id);
                        }}
                      >
                        调整分类标签…
                      </button>
                      <div className="nlm-hub-menu-sep" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuNotebookId(null);
                          onCopyText(nb.id, '笔记本 ID');
                        }}
                      >
                        复制笔记本 ID
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function PlusGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" />
    </svg>
  );
}

function SortBarsGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2.5 4.2h11M2.5 8h7.5M2.5 11.8h4.5" />
    </svg>
  );
}

function MoreDotsGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="8" cy="3.5" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="8" cy="12.5" r="1.2" />
    </svg>
  );
}

function PinGlyph() {
  return (
    <svg
      width={11}
      height={11}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M9.8 2.2a.75.75 0 0 1 1.06 0l2.94 2.94a.75.75 0 0 1-.27 1.24l-2.06.75-2.16 2.16.43 1.98a.75.75 0 0 1-1.26.69L6.4 9.88l-3.12 3.12a.6.6 0 0 1-.85-.85l3.12-3.12-2.08-2.08a.75.75 0 0 1 .69-1.26l1.98.43 2.16-2.16.75-2.06a.75.75 0 0 1 .75-.7Z" />
    </svg>
  );
}

function TopicGlyph({ kind }: { kind: NotebookTopicKind }) {
  const props = {
    width: 20,
    height: 20,
    viewBox: '0 0 20 20',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.55,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (kind) {
    case 'ai':
      return (
        <svg {...props}>
          <rect x="4" y="6" width="12" height="9.5" rx="3" />
          <path d="M10 3v3M7.5 10.5h.01M12.5 10.5h.01M7.8 13.2h4.4" />
        </svg>
      );
    case 'code':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="14" height="10" rx="2" />
          <path d="M6.8 8.2 5.2 9.5l1.6 1.3M13.2 8.2l1.6 1.3-1.6 1.3M10.8 7.5l-1.6 4M6.5 16.5h7" />
        </svg>
      );
    case 'finance':
      return (
        <svg {...props}>
          <rect x="3" y="3.5" width="14" height="13" rx="2" />
          <path d="m5.5 13 3-3.2 2.4 2 3.6-4.3" />
          <path d="M12.2 7.5h2.3v2.3" />
        </svg>
      );
    case 'video':
      return (
        <svg {...props}>
          <rect x="3" y="4.5" width="14" height="11" rx="2.4" />
          <path d="M8.4 7.8 12.6 10l-4.2 2.2V7.8Z" fill="currentColor" />
        </svg>
      );
    case 'book':
      return (
        <svg {...props}>
          <path d="M3.2 5.2c1.8-.8 4.4-.8 6.8.6 2.4-1.4 5-1.4 6.8-.6v10c-1.8-.8-4.4-.8-6.8.6-2.4-1.4-5-1.4-6.8-.6v-10Z" />
          <path d="M10 5.8v10" />
        </svg>
      );
    case 'science':
      return (
        <svg {...props}>
          <circle cx="10" cy="10" r="1.6" fill="currentColor" />
          <ellipse cx="10" cy="10" rx="7" ry="3" transform="rotate(30 10 10)" />
          <ellipse
            cx="10"
            cy="10"
            rx="7"
            ry="3"
            transform="rotate(-30 10 10)"
          />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <rect x="4" y="3" width="12" height="14" rx="2.2" />
          <path d="M7.2 7.2h5.6M7.2 10.2h5.6M7.2 13.2h3.6" />
        </svg>
      );
  }
}
