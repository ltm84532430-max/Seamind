import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FeedRefreshProgress } from './feed-api';
import type { FeedChannelWithStats, FeedOverview } from './types';
import {
  buildSectionOverview,
  getOverviewSectionTotals,
  type FeedSection,
} from './feed-section-model';
import {
  RailAudioIcon,
  RailInboxIcon,
  RailPlusIcon,
  RailRssIcon,
  RailStarIcon,
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';

const COLLAPSED_CATEGORIES_KEY = 'seamind:feed-collapsed-categories:v1';
const DEFAULT_CATEGORY = '默认分类';

function FeedSourceIcon({
  channel,
  syncing,
}: {
  channel: FeedChannelWithStats;
  syncing: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const icon =
    channel.icon?.startsWith('data:image/') && channel.icon !== failed
      ? channel.icon
      : null;
  return (
    <span className="feed-channel-symbol" aria-hidden="true">
      {icon ? (
        <img
          className="feed-channel-favicon"
          src={icon}
          alt=""
          onError={() => setFailed(icon)}
        />
      ) : (
        <RailRssIcon />
      )}
      {syncing ? (
        <span className="feed-channel-sync-mark" />
      ) : (
        channel.syncStatus === 'error' && (
          <span className="feed-channel-error-dot" />
        )
      )}
    </span>
  );
}

function FeedSourceTitle({ title }: { title: string }) {
  const separator = title.indexOf(' · ');
  if (separator < 1 || separator + 3 >= title.length)
    return <span className="feed-channel-name">{title}</span>;
  return (
    <span className="feed-channel-name is-qualified">
      <span className="feed-channel-publisher">
        {title.slice(0, separator)}
      </span>
      <span className="feed-channel-separator" aria-hidden="true">
        ·
      </span>
      <span className="feed-channel-topic">{title.slice(separator + 3)}</span>
    </span>
  );
}

function menuCoordinates(event: React.MouseEvent<HTMLElement>, height: number) {
  const anchor = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.max(
      8,
      Math.min(event.clientX || anchor.left, window.innerWidth - 234),
    ),
    y: Math.max(
      8,
      Math.min(event.clientY || anchor.bottom, window.innerHeight - height - 8),
    ),
  };
}

// 从本机偏好恢复已收起的分类，避免每次打开订阅页都重新整理列表。
function readCollapsedCategories(): Set<string> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(COLLAPSED_CATEGORIES_KEY) ?? '[]',
    );
    return new Set(
      Array.isArray(value)
        ? value.filter(
            (category): category is string => typeof category === 'string',
          )
        : [],
    );
  } catch {
    return new Set();
  }
}

interface FeedSidebarProps {
  section?: FeedSection;
  podcastChannelHints?: ReadonlySet<string>;
  podcastCategoryHints?: ReadonlySet<string>;
  overview: FeedOverview | null;
  active: boolean;
  listActive: boolean;
  onReturnHome?: () => void;
  selectedChannelId: string | null;
  selectedCategory: string | null;
  currentFilterMode: 'all' | 'unread' | 'starred' | 'audio';
  onSelectAll: () => void;
  onSelectUnread: () => void;
  onSelectStarred: () => void;
  onSelectAudio?: () => void;
  onSelectCategory: (category: string) => void;
  onSelectChannel: (channelId: string) => void;
  onOpenAddDialog: () => void;
  onOpenCreateCategory: () => void;
  onOpenImportOpml: () => void;
  onOpenExportOpml: () => void;
  onOpenStorage?: () => void;
  onRefreshAll: () => void;
  onCancelRefresh?: () => void;
  onRefreshChannel?: (channelId: string) => void;
  onUpdateChannel?: (
    channelId: string,
    title: string,
    category?: string,
  ) => Promise<void>;
  onSetChannelOptions?: (
    channelId: string,
    options: {
      pinned?: boolean;
      alwaysLoadFull?: boolean;
      keepLimit?: number;
    },
  ) => Promise<void>;
  onMarkChannelRead?: (channelId: string) => Promise<void>;
  onDeleteChannel: (channelId: string) => void;
  onMarkCategoryRead?: (category: string) => void;
  onDeleteCategory?: (category: string) => Promise<void>;
  onRenameCategory?: (category: string, title: string) => Promise<void>;
  onRestoreDefaultFeeds?: () => void;
  isRestoring?: boolean;
  isRefreshing?: boolean;
  refreshProgress?: FeedRefreshProgress | null;
  refreshingChannelId?: string | null;
}

export const FeedSidebar: React.FC<FeedSidebarProps> = ({
  section = 'articles',
  podcastChannelHints,
  podcastCategoryHints,
  overview,
  active,
  listActive,
  onReturnHome,
  selectedChannelId,
  selectedCategory,
  currentFilterMode,
  onSelectAll,
  onSelectUnread,
  onSelectStarred,
  onSelectCategory,
  onSelectChannel,
  onOpenAddDialog,
  onOpenCreateCategory,
  onOpenImportOpml,
  onOpenExportOpml,
  onOpenStorage,
  onRefreshAll,
  onCancelRefresh,
  onRefreshChannel,
  onUpdateChannel,
  onSetChannelOptions,
  onMarkChannelRead,
  onDeleteChannel,
  onMarkCategoryRead,
  onDeleteCategory,
  onRenameCategory,
  onRestoreDefaultFeeds,
  isRestoring = false,
  isRefreshing = false,
  refreshProgress = null,
  refreshingChannelId = null,
}) => {
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    channel: FeedChannelWithStats;
  } | null>(null);
  const [categoryMenu, setCategoryMenu] = useState<{
    x: number;
    y: number;
    name: string;
  } | null>(null);
  const [menuError, setMenuError] = useState('');
  const treeId = useId();
  const menuElement = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!contextMenu && !categoryMenu) return;
    menuElement.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')
      ?.focus({ preventScroll: true });
    const dismiss = () => {
      setContextMenu(null);
      setCategoryMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
        menuTrigger.current?.focus({ preventScroll: true });
        return;
      }
      if (!menuElement.current?.contains(document.activeElement)) return;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = Array.from(
        menuElement.current.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]:enabled',
        ),
      );
      const current = items.findIndex(
        (item) => item === document.activeElement,
      );
      const index =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? items.length - 1
            : e.key === 'ArrowDown'
              ? (current + 1) % items.length
              : (current + items.length - 1) % items.length;
      e.preventDefault();
      items[index]?.focus();
    };
    window.addEventListener('click', dismiss);
    window.addEventListener('contextmenu', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('contextmenu', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu, categoryMenu]);

  const openChannelMenu = (
    event: React.MouseEvent<HTMLElement>,
    channel: FeedChannelWithStats,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    menuTrigger.current =
      event.currentTarget instanceof HTMLButtonElement
        ? event.currentTarget
        : event.currentTarget.querySelector('button[data-feed-select]');
    setCategoryMenu(null);
    setContextMenu({ ...menuCoordinates(event, 340), channel });
  };

  const openCategoryMenu = (
    event: React.MouseEvent<HTMLElement>,
    name: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    menuTrigger.current =
      event.currentTarget instanceof HTMLButtonElement
        ? event.currentTarget
        : event.currentTarget.querySelector('button[data-feed-select]');
    setContextMenu(null);
    setCategoryMenu({
      name,
      ...menuCoordinates(event, 112),
    });
  };

  const runMenuAction = (action: () => void | Promise<void>) => {
    setMenuError('');
    void Promise.resolve()
      .then(action)
      .catch((error) => setMenuError(String(error)));
  };
  // 进入订阅页时默认显示订阅源列表，避免旧版本收起状态造成数据已丢失的错觉。
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState(
    readCollapsedCategories,
  );
  const isPodcast = section === 'podcasts';
  const sectionOverview = useMemo(
    () =>
      buildSectionOverview(
        overview,
        section,
        podcastChannelHints,
        podcastCategoryHints,
      ),
    [overview, section, podcastChannelHints, podcastCategoryHints],
  );
  const categories = sectionOverview.categories;
  const sectionChannels = sectionOverview.channels;
  const sectionTotals = useMemo(
    () => getOverviewSectionTotals(overview, section),
    [overview, section],
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        COLLAPSED_CATEGORIES_KEY,
        JSON.stringify([...collapsedCategories]),
      );
    } catch {
      // 本机存储不可用时仍保留当前会话中的折叠状态。
    }
  }, [collapsedCategories]);

  const toggleSidebar = useCallback(() => {
    setContextMenu(null);
    setCategoryMenu(null);
    setSidebarCollapsed((current) => !current);
  }, []);

  useSidebarCollapseShortcut(toggleSidebar, active, 'feed');

  const toggleCategoryCollapse = (categoryName: string) => {
    setCollapsedCategories((current) => {
      const next = new Set(current);
      if (next.has(categoryName)) next.delete(categoryName);
      else next.add(categoryName);
      return next;
    });
  };

  // Group channels by category
  const channelsByCategory = useMemo(() => {
    const grouped = new Map<string, FeedChannelWithStats[]>();
    for (const ch of sectionChannels) {
      const name = ch.category || DEFAULT_CATEGORY;
      const channels = grouped.get(name);
      if (channels) channels.push(ch);
      else grouped.set(name, [ch]);
    }
    for (const channels of grouped.values()) {
      channels.sort(
        (first, second) =>
          Number(Boolean(second.pinned)) - Number(Boolean(first.pinned)),
      );
    }
    return grouped;
  }, [sectionChannels]);

  const visibleCategories = categories;
  const expandables = visibleCategories.filter((category) =>
    channelsByCategory.has(category.name),
  );
  const allCategoriesCollapsed = expandables.every((category) =>
    collapsedCategories.has(category.name),
  );
  const scopeItems = [
    {
      key: 'all',
      label: isPodcast ? '全部节目' : '全部文章',
      count: sectionTotals.all,
      icon: isPodcast ? <RailAudioIcon /> : <RailRssIcon />,
      select: onSelectAll,
    },
    {
      key: 'unread',
      label: isPodcast ? '未听节目' : '未读文章',
      count: sectionTotals.unread,
      icon: <RailInboxIcon />,
      select: onSelectUnread,
    },
    {
      key: 'starred',
      label: '星标收藏',
      count: sectionTotals.starred,
      icon: <RailStarIcon />,
      select: onSelectStarred,
    },
  ].map((scope) => ({
    ...scope,
    active:
      listActive &&
      currentFilterMode === scope.key &&
      !selectedChannelId &&
      !selectedCategory,
  }));

  if (sidebarCollapsed) {
    return (
      <aside
        className="feed-sidebar is-rail"
        aria-label={isPodcast ? '收起的播客导航' : '收起的订阅导航'}
      >
        <WorkspaceSidebarRail
          ariaLabel={isPodcast ? '已收起的播客导航' : '已收起的订阅导航'}
          expandTitle={`展开${isPodcast ? '播客' : '订阅'}导航 (${sectionChannels.length} 个${isPodcast ? '播客源' : '订阅源'} · 快捷键 Ctrl+B)`}
          expandAriaLabel={`展开${isPodcast ? '播客' : '订阅'}导航`}
          headerHeight={48}
          onExpand={toggleSidebar}
          sections={[
            {
              key: 'filters',
              items: scopeItems.map((scope) => ({
                key: scope.key,
                label:
                  scope.label +
                  (scope.count
                    ? ' (' + scope.count.toLocaleString('zh-CN') + ')'
                    : ''),
                active: scope.active,
                icon: scope.icon,
                dot: scope.key === 'unread' && scope.count > 0,
                onClick: scope.select,
              })),
            },
            {
              key: 'channels',
              items: sectionChannels.map((channel) => {
                const count =
                  isPodcast && currentFilterMode !== 'unread'
                    ? channel.audioCount
                    : channel.unreadCount;
                return {
                  key: `ch:${channel.id}`,
                  label: `${channel.title}${count > 0 ? ` (${count} ${isPodcast && currentFilterMode !== 'unread' ? '期' : isPodcast ? '期未听' : '未读'})` : ''}`,
                  active: listActive && selectedChannelId === channel.id,
                  thumb: {
                    name: channel.title,
                    shape: 'square' as const,
                    tone: 'index' as const,
                  },
                  dot: channel.unreadCount > 0,
                  onClick: () => onSelectChannel(channel.id),
                };
              }),
            },
          ]}
          footerItems={[
            {
              key: 'add-feed',
              label: isPodcast ? '添加播客源' : '添加订阅源',
              icon: <RailPlusIcon />,
              onClick: onOpenAddDialog,
            },
          ]}
        />
      </aside>
    );
  }

  return (
    <aside className="feed-sidebar">
      {/* 侧边栏头部 */}
      <div className="feed-sidebar-header">
        {!isPodcast && listActive && onReturnHome ? (
          <button
            type="button"
            className="feed-sidebar-title-btn"
            onClick={onReturnHome}
            title="返回订阅图文首页"
          >
            博客与 RSS
          </button>
        ) : (
          <span className="feed-sidebar-title">
            {isPodcast ? '播客与音频' : '博客与 RSS'}
          </span>
        )}
        <div className="feed-sidebar-actions">
          <button
            type="button"
            className="feed-header-btn is-primary"
            onClick={onOpenAddDialog}
            title={isPodcast ? '添加新播客订阅源' : '添加新订阅源'}
          >
            {isPodcast ? '+ 播客' : '+ 订阅'}
          </button>
          <button
            type="button"
            className={`feed-header-btn ${isRefreshing ? 'is-refreshing' : ''}`}
            onClick={
              isRefreshing && onCancelRefresh ? onCancelRefresh : onRefreshAll
            }
            disabled={isRefreshing && !onCancelRefresh}
            title={
              isRefreshing
                ? '正在并发刷新，点击立即停止'
                : isPodcast
                  ? '刷新全部播客源'
                  : '按优先级并发刷新全部订阅源'
            }
          >
            {isRefreshing
              ? refreshProgress && refreshProgress.total > 0
                ? `停止 ${refreshProgress.done}/${refreshProgress.total}`
                : '停止刷新'
              : '刷新'}
          </button>
          <SidebarCollapseButton
            collapsed={false}
            onClick={toggleSidebar}
            title={`收起${isPodcast ? '播客' : '订阅'}导航 (快捷键 Ctrl+B)`}
            ariaLabel={`收起${isPodcast ? '播客' : '订阅'}导航`}
          />
        </div>
      </div>

      <div className="feed-sidebar-scroll">
        {/* 阅读 / 收听导航区 */}
        <div className="feed-section-header">
          <span className="feed-section-label">
            {isPodcast ? '收听导航' : '阅读导航'}
          </span>
        </div>

        <nav
          className="feed-nav-list"
          aria-label={isPodcast ? '播客视图导航' : '阅读视图导航'}
        >
          {scopeItems.map((scope) => (
            <button
              key={scope.key}
              type="button"
              className={'feed-nav-row' + (scope.active ? ' is-active' : '')}
              aria-current={scope.active ? 'true' : undefined}
              onClick={scope.select}
            >
              <span className="feed-nav-icon" aria-hidden="true">
                {scope.icon}
              </span>
              <span className="feed-nav-label">{scope.label}</span>
              <span className="feed-nav-count">
                {scope.count > 0 ? scope.count.toLocaleString('zh-CN') : ''}
              </span>
            </button>
          ))}
        </nav>

        {/* 当前模式对应的分类导航 */}
        <div className="feed-section-header is-collapsible">
          <span className="feed-section-label">
            {isPodcast ? '播客订阅' : '订阅源'}
          </span>
          <div className="feed-section-controls">
            {expandables.length > 0 && (
              <button
                type="button"
                className="feed-mini-btn"
                onClick={() =>
                  setCollapsedCategories((previous) => {
                    const next = new Set(previous);
                    for (const { name } of expandables) {
                      if (allCategoriesCollapsed) next.delete(name);
                      else next.add(name);
                    }
                    return next;
                  })
                }
                title={allCategoriesCollapsed ? '展开全部分类' : '收起全部分类'}
                aria-label={
                  allCategoriesCollapsed ? '展开全部分类' : '收起全部分类'
                }
              >
                {allCategoriesCollapsed ? '全部展开' : '全部收起'}
              </button>
            )}
            <button
              type="button"
              className="feed-mini-btn is-add"
              onClick={onOpenCreateCategory}
              title="新建分类"
            >
              新建分类
            </button>
          </div>
        </div>

        {visibleCategories.length === 0 && (
          <div
            className="feed-empty-tip"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              alignItems: 'center',
              padding: '16px 12px',
            }}
          >
            <span>
              {isPodcast
                ? '暂无包含可播放节目的播客分类'
                : '暂无文档分类或订阅源'}
            </span>
            {onRestoreDefaultFeeds && (
              <button
                type="button"
                className="feed-header-btn is-primary"
                style={{ padding: '4px 12px', fontSize: '12px' }}
                onClick={onRestoreDefaultFeeds}
                disabled={isRestoring}
                title="一键恢复所有官方金融、军事与技术订阅源及播客"
              >
                {isRestoring
                  ? '正在恢复推荐源...'
                  : isPodcast
                    ? '恢复推荐播客源'
                    : '恢复推荐订阅源'}
              </button>
            )}
          </div>
        )}

        <nav
          className="feed-category-scroll"
          aria-label={isPodcast ? '播客分类' : '订阅源分类'}
          onScroll={() => {
            if (contextMenu) setContextMenu(null);
            if (categoryMenu) setCategoryMenu(null);
          }}
        >
          <ul className="feed-category-tree">
            {visibleCategories.map((category) => {
              const channels = channelsByCategory.get(category.name) ?? [];
              const active =
                listActive &&
                selectedCategory === category.name &&
                !selectedChannelId;
              const current =
                active ||
                (listActive &&
                  channels.some((channel) => channel.id === selectedChannelId));
              const expanded =
                channels.length > 0 && !collapsedCategories.has(category.name);
              const panelId = treeId + '-' + encodeURIComponent(category.name);
              const podcastsOnly = isPodcast;
              const count = podcastsOnly
                ? currentFilterMode === 'unread'
                  ? (category.audioUnreadCount ?? 0)
                  : category.audioCount
                : category.unreadCount;
              const countLabel = podcastsOnly
                ? currentFilterMode === 'unread'
                  ? count + ' 期未听节目'
                  : count + ' 个播客节目'
                : count + ' 篇未读';
              return (
                <li className="feed-category-group" key={category.name}>
                  <div
                    className={
                      'feed-category-row' + (active ? ' is-active' : '')
                    }
                    data-current-branch={current}
                    onContextMenu={(event) =>
                      openCategoryMenu(event, category.name)
                    }
                  >
                    {channels.length > 0 ? (
                      <button
                        type="button"
                        className="feed-category-expander"
                        aria-expanded={expanded}
                        aria-controls={panelId}
                        aria-label={
                          (expanded ? '折叠' : '展开') +
                          '「' +
                          category.name +
                          '」'
                        }
                        onClick={() => toggleCategoryCollapse(category.name)}
                      >
                        <svg
                          className="feed-chevron-icon"
                          viewBox="0 0 16 16"
                          width="13"
                          height="13"
                          aria-hidden="true"
                        >
                          <path
                            d="M6 4.5 9.5 8 6 11.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.65"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    ) : (
                      <span className="feed-category-expander-placeholder" />
                    )}
                    <button
                      className="feed-category-select"
                      type="button"
                      data-feed-select
                      aria-current={active ? 'true' : undefined}
                      aria-label={category.name + '，' + countLabel}
                      title={category.name + ' · ' + countLabel}
                      onClick={() => onSelectCategory(category.name)}
                      onDoubleClick={() => {
                        if (channels.length)
                          toggleCategoryCollapse(category.name);
                      }}
                      onKeyDown={(event) => {
                        if (!channels.length) return;
                        if (
                          event.key === 'ArrowRight' ||
                          event.key === 'ArrowLeft'
                        ) {
                          event.preventDefault();
                          if (expanded !== (event.key === 'ArrowRight'))
                            toggleCategoryCollapse(category.name);
                        }
                      }}
                    >
                      <span className="feed-category-name">
                        {category.name}
                      </span>
                      <span
                        className="feed-subscription-count"
                        aria-hidden="true"
                      >
                        {count > 0 ? count.toLocaleString('zh-CN') : ''}
                      </span>
                    </button>
                    <button
                      className="feed-subscription-more"
                      type="button"
                      aria-label={'管理「' + category.name + '」'}
                      aria-haspopup="menu"
                      aria-expanded={categoryMenu?.name === category.name}
                      title="分类操作"
                      onClick={(event) =>
                        openCategoryMenu(event, category.name)
                      }
                    >
                      ⋯
                    </button>
                  </div>
                  {channels.length > 0 && (
                    <ul
                      className="feed-category-channels"
                      id={panelId}
                      hidden={!expanded}
                    >
                      {expanded &&
                        channels.map((channel) => {
                          const channelActive =
                            listActive && selectedChannelId === channel.id;
                          const syncing =
                            channel.syncStatus === 'syncing' ||
                            refreshingChannelId === channel.id;
                          const error =
                            !syncing && channel.syncStatus === 'error';
                          const channelCount = podcastsOnly
                            ? currentFilterMode === 'unread'
                              ? channel.unreadCount
                              : channel.audioCount
                            : channel.unreadCount;
                          const title = channel.title || '未命名订阅源';
                          const detail =
                            (podcastsOnly
                              ? currentFilterMode === 'unread'
                                ? channelCount + ' 期未听节目'
                                : channelCount + ' 个播客节目'
                              : channelCount + ' 篇未读') +
                            (channel.pinned ? '，已置顶' : '') +
                            (syncing
                              ? '，正在同步'
                              : error
                                ? '，同步失败'
                                : '');
                          const tooltip =
                            title +
                            ' · ' +
                            detail +
                            '\n' +
                            channel.url +
                            (error
                              ? '\n' +
                                (channel.errorMessage || '网络或格式异常')
                              : '');
                          return (
                            <li
                              className={
                                'feed-channel-row' +
                                (channelActive ? ' is-active' : '')
                              }
                              key={channel.id}
                              data-sync={
                                syncing ? 'syncing' : error ? 'error' : 'idle'
                              }
                              onContextMenu={(event) =>
                                openChannelMenu(event, channel)
                              }
                            >
                              <button
                                className="feed-channel-select"
                                type="button"
                                data-feed-select
                                aria-current={
                                  channelActive ? 'true' : undefined
                                }
                                aria-label={title + '，' + detail}
                                onClick={() => onSelectChannel(channel.id)}
                                title={tooltip}
                              >
                                <FeedSourceIcon
                                  channel={channel}
                                  syncing={syncing}
                                />
                                <FeedSourceTitle title={title} />
                                {channel.pinned && (
                                  <span
                                    className="feed-channel-pin-mark"
                                    aria-hidden="true"
                                  >
                                    置顶
                                  </span>
                                )}
                                <span
                                  className="feed-subscription-count"
                                  aria-hidden="true"
                                >
                                  {channelCount > 0
                                    ? channelCount.toLocaleString('zh-CN')
                                    : ''}
                                </span>
                              </button>
                              <button
                                className="feed-subscription-more"
                                type="button"
                                aria-label={'管理「' + title + '」'}
                                aria-haspopup="menu"
                                aria-expanded={
                                  contextMenu?.channel.id === channel.id
                                }
                                title={
                                  error
                                    ? '同步失败，可打开菜单重试'
                                    : '订阅源操作'
                                }
                                onClick={(event) =>
                                  openChannelMenu(event, channel)
                                }
                              >
                                ⋯
                              </button>
                            </li>
                          );
                        })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
      <footer className="feed-sidebar-footer" aria-label="订阅管理">
        <button
          type="button"
          className="feed-footer-btn"
          onClick={onOpenImportOpml}
          title="导入 OPML 订阅清单"
        >
          导入 OPML
        </button>
        <button
          type="button"
          className="feed-footer-btn"
          onClick={onOpenExportOpml}
          title="导出 OPML 订阅清单"
        >
          导出 OPML
        </button>
        {onOpenStorage && (
          <button
            type="button"
            className="feed-footer-btn"
            onClick={onOpenStorage}
            title="存储空间治理、过期清理与后台自动同步设置"
          >
            存储
          </button>
        )}
      </footer>

      {menuError && (
        <div role="alert" className="feed-menu-notice">
          <span>{menuError}</span>
          <button
            type="button"
            className="feed-action-btn"
            onClick={() => setMenuError('')}
          >
            关闭
          </button>
        </div>
      )}
      {categoryMenu && (
        <div
          ref={menuElement}
          className="feed-context-menu"
          role="menu"
          aria-label={'分类 ' + categoryMenu.name}
          style={{ left: categoryMenu.x, top: categoryMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          {onMarkCategoryRead && (
            <button
              type="button"
              role="menuitem"
              className="feed-context-item"
              onClick={() => {
                const name = categoryMenu.name;
                setCategoryMenu(null);
                runMenuAction(() => onMarkCategoryRead(name));
              }}
            >
              将分类标为已读
            </button>
          )}
          {categoryMenu.name !== DEFAULT_CATEGORY && onRenameCategory && (
            <button
              type="button"
              role="menuitem"
              className="feed-context-item"
              onClick={() => {
                const name = categoryMenu.name;
                setCategoryMenu(null);
                const title = window.prompt('重命名分类', name)?.trim();
                if (title && title !== name)
                  runMenuAction(() => onRenameCategory(name, title));
              }}
            >
              重命名分类
            </button>
          )}
          {categoryMenu.name !== DEFAULT_CATEGORY && onDeleteCategory && (
            <button
              type="button"
              role="menuitem"
              className="feed-context-item is-danger"
              onClick={() => {
                const name = categoryMenu.name;
                setCategoryMenu(null);
                if (
                  window.confirm('删除「' + name + '」并将订阅移至默认分类？')
                )
                  runMenuAction(() => onDeleteCategory(name));
              }}
            >
              删除分类
            </button>
          )}
        </div>
      )}

      {contextMenu && (
        <div
          ref={menuElement}
          className="feed-context-menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          role="menu"
          aria-label={'订阅源 ' + contextMenu.channel.title}
          onClick={(e) => e.stopPropagation()}
        >
          {onRefreshChannel && (
            <button
              type="button"
              role="menuitem"
              className="feed-context-item"
              disabled={
                contextMenu.channel.syncStatus === 'syncing' ||
                refreshingChannelId === contextMenu.channel.id
              }
              onClick={() => {
                const id = contextMenu.channel.id;
                setContextMenu(null);
                onRefreshChannel(id);
              }}
            >
              <span>
                {contextMenu.channel.syncStatus === 'error'
                  ? '重试刷新此源'
                  : '立即刷新此源'}
              </span>
            </button>
          )}
          {onMarkChannelRead && (
            <button
              type="button"
              role="menuitem"
              className="feed-context-item"
              onClick={() => {
                const id = contextMenu.channel.id;
                setContextMenu(null);
                runMenuAction(() => onMarkChannelRead(id));
              }}
            >
              <span>标为此源全部已读</span>
            </button>
          )}
          {onSetChannelOptions && (
            <>
              <div className="feed-context-sep" />
              <button
                type="button"
                role="menuitem"
                className="feed-context-item"
                onClick={() => {
                  const ch = contextMenu.channel;
                  setContextMenu(null);
                  runMenuAction(() =>
                    onSetChannelOptions(ch.id, { pinned: !ch.pinned }),
                  );
                }}
              >
                <span>
                  {contextMenu.channel.pinned ? '取消置顶' : '置顶此源'}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="feed-context-item"
                onClick={() => {
                  const ch = contextMenu.channel;
                  setContextMenu(null);
                  runMenuAction(() =>
                    onSetChannelOptions(ch.id, {
                      alwaysLoadFull: !ch.alwaysLoadFull,
                    }),
                  );
                }}
              >
                <span>始终自动提取全文</span>
                {contextMenu.channel.alwaysLoadFull && <em>✓</em>}
              </button>
              <button
                type="button"
                role="menuitem"
                className="feed-context-item"
                onClick={() => {
                  const ch = contextMenu.channel;
                  setContextMenu(null);
                  const current = ch.keepLimit ?? 0;
                  const input = window.prompt(
                    `设置「${ch.title}」保留文章上限（0 表示不限，星标文章永不删除）：`,
                    String(current),
                  );
                  if (input === null) return;
                  const parsed = Number(input.trim());
                  if (
                    !/^\d+$/.test(input.trim()) ||
                    !Number.isSafeInteger(parsed)
                  ) {
                    setMenuError('保留篇数请输入 0 或正整数。');
                    return;
                  }
                  runMenuAction(() =>
                    onSetChannelOptions(ch.id, { keepLimit: parsed }),
                  );
                }}
              >
                <span>保留篇数上限</span>
                <em>
                  {contextMenu.channel.keepLimit
                    ? `${contextMenu.channel.keepLimit}`
                    : '不限'}
                </em>
              </button>
            </>
          )}
          {onUpdateChannel && (
            <>
              <div className="feed-context-sep" />
              <button
                type="button"
                role="menuitem"
                className="feed-context-item"
                onClick={() => {
                  const ch = contextMenu.channel;
                  setContextMenu(null);
                  const nextTitle = window.prompt('重命名订阅源：', ch.title);
                  if (!nextTitle || !nextTitle.trim()) return;
                  runMenuAction(() =>
                    onUpdateChannel(ch.id, nextTitle.trim(), ch.category),
                  );
                }}
              >
                <span>重命名订阅源</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="feed-context-item"
                onClick={() => {
                  const ch = contextMenu.channel;
                  setContextMenu(null);
                  const nextCat = window.prompt(
                    '移动到分类（输入已有或新分类名）：',
                    ch.category,
                  );
                  if (!nextCat || !nextCat.trim()) return;
                  runMenuAction(() =>
                    onUpdateChannel(ch.id, ch.title, nextCat.trim()),
                  );
                }}
              >
                <span>移动到分类...</span>
              </button>
            </>
          )}
          {onDeleteCategory &&
            contextMenu.channel.category &&
            contextMenu.channel.category !== DEFAULT_CATEGORY && (
              <button
                type="button"
                role="menuitem"
                className="feed-context-item"
                onClick={() => {
                  const cat = contextMenu.channel.category;
                  setContextMenu(null);
                  if (
                    window.confirm(
                      `确认删除分类「${cat}」？该分类下的订阅源将移回「默认分类」。`,
                    )
                  ) {
                    runMenuAction(() => onDeleteCategory(cat));
                  }
                }}
              >
                <span>删除所在分类「{contextMenu.channel.category}」</span>
              </button>
            )}
          <div className="feed-context-sep" />
          <button
            type="button"
            role="menuitem"
            className="feed-context-item is-danger"
            onClick={() => {
              const ch = contextMenu.channel;
              setContextMenu(null);
              if (window.confirm(`确认退订「${ch.title}」？`)) {
                onDeleteChannel(ch.id);
              }
            }}
          >
            <span>退订此源</span>
          </button>
        </div>
      )}
    </aside>
  );
};
