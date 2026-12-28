import { useVirtualWindow } from '../performance/virtual/use-virtual-window';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { UIEvent } from 'react';
import {
  RailAudioIcon,
  RailCheckCircleIcon,
  RailInboxIcon,
  RailListIcon,
  RailStarIcon,
  SidebarChevronIcon,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import { hasFeedCover } from './feed-home-model';
import type { FeedSection } from './feed-section-model';
import type { ArticleFilter, FeedArticle, FeedChannel } from './types';
import { FeedAudioEntry } from './FeedAudioEntry';
import './feed-article-list.css';

type SortOrder = NonNullable<ArticleFilter['sortOrder']>;
type FilterMode = 'all' | 'unread' | 'starred' | 'audio';

const ARTICLE_FILTERS: { id: FilterMode; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'unread', label: '未读' },
  { id: 'starred', label: '星标' },
];

const PODCAST_FILTERS: { id: FilterMode; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'unread', label: '未听' },
  { id: 'starred', label: '星标' },
];

interface FeedArticleListProps {
  section?: FeedSection;
  articles: FeedArticle[];
  sources?: Pick<FeedChannel, 'id' | 'icon'>[];
  scopeKey: string;
  markReadScope: string;
  selectedArticleId: string | null;
  filterMode: FilterMode;
  searchQuery: string;
  loading: boolean;
  failed: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  sortOrder?: SortOrder;
  hideDuplicates?: boolean;
  translatedIds?: ReadonlySet<string>;
  onSelectArticle(article: FeedArticle): void;
  onChangeFilterMode(mode: FilterMode): void;
  onChangeSearchQuery(query: string): void;
  onChangeSortOrder(order: SortOrder): void;
  onToggleHideDuplicates(): void;
  onLoadMore(): void;
  onRetry(): void;
  onMarkAllRead(): void;
  onToggleStar(articleId: string, starred: boolean): void;
  onPlayAudio(article: FeedArticle): void;
  onBackToHome?: () => void;
}

const fullDateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function articleTime(timestamp: number) {
  if (!timestamp) return null;
  const date = new Date(timestamp * 1000);
  if (!Number.isFinite(date.getTime())) return null;
  const now = new Date();
  const elapsed = (now.getTime() - date.getTime()) / 1000;
  const absolute = fullDateFormat.format(date);
  const monthDay = [date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  let label =
    date.getFullYear() === now.getFullYear()
      ? monthDay
      : date.getFullYear() + '-' + monthDay;
  if (elapsed >= 0 && elapsed < 60) label = '刚刚';
  else if (elapsed >= 0 && elapsed < 3600)
    label = Math.floor(elapsed / 60) + ' 分钟前';
  else if (elapsed >= 0 && elapsed < 86400)
    label = Math.floor(elapsed / 3600) + ' 小时前';
  else if (elapsed >= 0 && elapsed < 86400 * 30)
    label = Math.floor(elapsed / 86400) + ' 天前';
  return { label, absolute, iso: date.toISOString() };
}

const FeedArticleRow = memo(function FeedArticleRow({
  article,
  active,
  translated,
  sourceIcon,
  onSelect,
  onPlay,
  onStar,
}: {
  article: FeedArticle;
  active: boolean;
  translated: boolean;
  sourceIcon?: string;
  onSelect(article: FeedArticle): void;
  onPlay(article: FeedArticle): void;
  onStar(id: string, starred: boolean): void;
}) {
  const [failedIcon, setFailedIcon] = useState<string | undefined>();
  const [failedCover, setFailedCover] = useState<string | undefined>();
  const unread = article.readStatus === 'unread';
  const time = articleTime(article.publishedAt);
  const coverUrl =
    hasFeedCover(article.imageUrl) && failedCover !== article.imageUrl
      ? article.imageUrl
      : undefined;
  const summary = article.summary.trim();
  const metadata = [
    article.author?.trim(),
    article.readingTimeMin > 0 && article.readingTimeMin + ' 分钟',
    translated && '已译',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <li
      className={
        'feed-article-card' +
        (active ? ' is-active' : '') +
        (unread ? '' : ' is-read')
      }
      data-has-audio={Boolean(article.audioUrl)}
    >
      <button
        type="button"
        className="feed-article-open"
        aria-current={active ? 'true' : undefined}
        aria-label={
          article.title +
          (unread ? '，未读' : '，已读') +
          (translated ? '，已翻译' : '')
        }
        onClick={() => onSelect(article)}
      >
        <span className="feed-article-card-meta">
          <span
            className="feed-article-unread-dot"
            data-unread={unread}
            aria-hidden="true"
          />
          {sourceIcon && sourceIcon !== failedIcon && (
            <img
              className="feed-article-source-icon"
              src={sourceIcon}
              alt=""
              onError={() => setFailedIcon(sourceIcon)}
            />
          )}
          <span className="feed-card-channel-name" title={article.channelTitle}>
            {article.channelTitle}
          </span>
          {time && (
            <time dateTime={time.iso} title={time.absolute}>
              {time.label}
            </time>
          )}
        </span>
        <span className="feed-article-row-body">
          <span className="feed-article-row-copy">
            <span className="feed-article-card-title" title={article.title}>
              {article.title}
            </span>
            {summary && summary !== article.title.trim() && (
              <span className="feed-article-card-summary">{summary}</span>
            )}
          </span>
          {coverUrl && (
            <img
              className="feed-article-thumbnail"
              src={coverUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setFailedCover(coverUrl)}
            />
          )}
        </span>
        {(metadata || article.audioUrl) && (
          <span className="feed-card-footer" title={metadata}>
            {metadata}
          </span>
        )}
      </button>
      <button
        type="button"
        className="feed-article-star"
        aria-pressed={article.starred}
        aria-label={
          (article.starred ? '取消星标' : '添加星标') + ' ' + article.title
        }
        title={article.starred ? '取消星标' : '添加星标'}
        onClick={() => onStar(article.id, article.starred)}
      >
        <RailStarIcon filled={article.starred} />
      </button>
      {article.audioUrl && (
        <FeedAudioEntry compact article={article} onPlay={onPlay} />
      )}
    </li>
  );
});

export function FeedArticleList({
  section = 'articles',
  articles,
  sources,
  scopeKey,
  markReadScope,
  selectedArticleId,
  filterMode,
  searchQuery,
  loading,
  failed,
  loadingMore = false,
  hasMore = false,
  sortOrder = 'newest',
  hideDuplicates = false,
  translatedIds,
  onSelectArticle,
  onChangeFilterMode,
  onChangeSearchQuery,
  onChangeSortOrder,
  onToggleHideDuplicates,
  onLoadMore,
  onRetry,
  onMarkAllRead,
  onToggleStar,
  onPlayAudio,
  onBackToHome,
}: FeedArticleListProps) {
  const [collapsed, setCollapsed] = useState(false);
  const listId = useId();
  const toggleLabel = collapsed ? '展开文章列表' : '收起文章列表';
  const scroller = useRef<HTMLDivElement>(null);
  const articleWindow = useVirtualWindow(
    articles,
    scroller,
    96,
    0,
    undefined,
    !collapsed,
  );
  const searchInput = useRef<HTMLInputElement>(null);
  const icons = useMemo(() => {
    const byId = new Map<string, string>();
    for (const source of sources ?? []) {
      if (source.icon?.startsWith('data:image/'))
        byId.set(source.id, source.icon);
    }
    return byId;
  }, [sources]);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [scopeKey]);

  const resetSearch = () => {
    onChangeSearchQuery('');
    searchInput.current?.focus();
  };
  const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
    if (!hasMore || loadingMore || loading) return;
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < 180) onLoadMore();
  };

  const unreadInList = useMemo(
    () => articles.some((item) => item.readStatus === 'unread'),
    [articles],
  );
  const isPodcast = section === 'podcasts';
  const filters = isPodcast ? PODCAST_FILTERS : ARTICLE_FILTERS;
  const itemUnit = isPodcast ? '节目' : '文章';

  if (collapsed) {
    return (
      <section
        className="feed-article-pane is-rail"
        aria-label={`已收起的${itemUnit}列表`}
      >
        <WorkspaceSidebarRail
          ariaLabel={`已收起的${itemUnit}列表`}
          expandTitle={`展开${itemUnit}列表 (${articles.length} ${isPodcast ? '期' : '篇'})`}
          expandAriaLabel={`展开${itemUnit}列表`}
          headerHeight={48}
          onExpand={() => setCollapsed(false)}
          sections={[
            {
              key: 'filters',
              items: [
                {
                  key: 'all',
                  label: isPodcast ? '全部节目' : '全部文章',
                  active: filterMode === 'all',
                  icon: isPodcast ? <RailAudioIcon /> : <RailListIcon />,
                  onClick: () => onChangeFilterMode('all'),
                },
                {
                  key: 'unread',
                  label: isPodcast ? '未听节目' : '未读文章',
                  active: filterMode === 'unread',
                  icon: <RailInboxIcon />,
                  dot: unreadInList,
                  onClick: () => onChangeFilterMode('unread'),
                },
                {
                  key: 'starred',
                  label: '星标收藏',
                  active: filterMode === 'starred',
                  icon: <RailStarIcon filled={filterMode === 'starred'} />,
                  onClick: () => onChangeFilterMode('starred'),
                },
              ],
            },
            {
              key: 'articles',
              items: articles.map((article) => {
                const time = articleTime(article.publishedAt);
                const meta = [article.channelTitle, time?.label]
                  .filter(Boolean)
                  .join(' · ');
                return {
                  key: `art:${article.id}`,
                  label: meta ? `${article.title} (${meta})` : article.title,
                  active: article.id === selectedArticleId,
                  thumb: {
                    name: article.title,
                    shape: 'rounded' as const,
                    tone: 'index' as const,
                  },
                  dot: article.readStatus === 'unread',
                  onClick: () => onSelectArticle(article),
                };
              }),
            },
          ]}
          footerItems={[
            {
              key: 'mark-all-read',
              label: '将' + markReadScope + '全部标为已读',
              icon: <RailCheckCircleIcon />,
              disabled: loading,
              onClick: onMarkAllRead,
            },
          ]}
        />
      </section>
    );
  }

  return (
    <section className="feed-article-pane" aria-label={`${itemUnit}列表`}>
      <div className="feed-article-header">
        {!isPodcast && onBackToHome && (
          <button
            type="button"
            className="feed-article-home-btn"
            onClick={onBackToHome}
            aria-label="返回订阅图文首页"
            title="返回订阅图文首页"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M10.25 3.5L5.75 8L10.25 12.5" />
            </svg>
          </button>
        )}
        <div
          className="feed-article-filters"
          role="group"
          aria-label={`${itemUnit}筛选`}
        >
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              aria-pressed={filterMode === filter.id}
              onClick={() => onChangeFilterMode(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="feed-article-mark-all"
          aria-label={'将' + markReadScope + '全部标为已读'}
          title={'将' + markReadScope + '全部标为已读'}
          disabled={loading}
          onClick={onMarkAllRead}
        >
          全部已读
        </button>
        <button
          type="button"
          className="seamind-rail-collapse-btn feed-article-toggle"
          aria-controls={listId}
          aria-expanded={true}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => setCollapsed(true)}
        >
          <SidebarChevronIcon collapsed={false} size={13} />
        </button>
      </div>

      <div className="feed-article-search-bar">
        <div className="feed-article-query-field" role="search">
          <input
            ref={searchInput}
            type="search"
            placeholder={isPodcast ? '搜索播客节目' : '搜索文章'}
            aria-label={isPodcast ? '搜索节目标题或简介' : '搜索标题或正文'}
            autoComplete="off"
            spellCheck={false}
            value={searchQuery}
            onChange={(event) => onChangeSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Escape' &&
                searchQuery &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.stopPropagation();
                resetSearch();
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="feed-article-query-clear"
              onClick={resetSearch}
              title="清空搜索"
              aria-label="清空搜索"
            >
              ×
            </button>
          )}
        </div>
        <div className="feed-article-order">
          <select
            aria-label="文章排序"
            value={sortOrder}
            onChange={(event) =>
              onChangeSortOrder(event.target.value as SortOrder)
            }
          >
            <option value="newest">最新优先</option>
            <option value="oldest">最早优先</option>
            <option value="smart">智能排序</option>
          </select>
          <button
            type="button"
            aria-pressed={hideDuplicates}
            onClick={onToggleHideDuplicates}
            title={hideDuplicates ? '已折叠跨源重复文章' : '折叠跨源重复文章'}
          >
            去重
          </button>
        </div>
      </div>

      <div
        id={listId}
        ref={scroller}
        className="feed-article-scroll"
        onScroll={handleListScroll}
        aria-busy={loading}
      >
        {!loading && failed && (
          <div className="feed-article-empty feed-article-error" role="alert">
            <span>文章列表加载失败</span>
            <button type="button" className="feed-action-btn" onClick={onRetry}>
              重试
            </button>
          </div>
        )}
        {articles.length > 0 ? (
          <ul
            ref={articleWindow.ref}
            style={articleWindow.style}
            className="feed-article-items"
          >
            {articleWindow.rows.map((article) => (
              <FeedArticleRow
                key={article.id}
                article={article}
                active={selectedArticleId === article.id}
                translated={translatedIds?.has(article.id) ?? false}
                sourceIcon={icons.get(article.channelId)}
                onSelect={onSelectArticle}
                onPlay={onPlayAudio}
                onStar={onToggleStar}
              />
            ))}
          </ul>
        ) : (
          (!failed || loading) && (
            <p className="feed-article-empty" role="status">
              {loading
                ? '正在加载文章…'
                : searchQuery.trim()
                  ? '未找到匹配的文章'
                  : '此筛选下暂无文章'}
            </p>
          )
        )}
        {hasMore && articles.length > 0 && (
          <div className="feed-list-load-more">
            <button
              type="button"
              className="feed-action-btn"
              disabled={loading || loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? '正在加载更多…' : '加载更多文章'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
