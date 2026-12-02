import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { UIEvent } from 'react';
import { RailStarIcon } from '../components/WorkspaceSidebarRail';
import { hasFeedCover } from './feed-home-model';
import type { ArticleFilter, FeedArticle, FeedChannel } from './types';
import './feed-article-list.css';

type SortOrder = NonNullable<ArticleFilter['sortOrder']>;
type FilterMode = 'all' | 'unread' | 'starred' | 'audio';

const filters: { id: FilterMode; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'unread', label: '未读' },
  { id: 'starred', label: '星标' },
  { id: 'audio', label: '音频' },
];

interface FeedArticleListProps {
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
  const audioLabel = article.audioDuration
    ? Math.floor(article.audioDuration / 60) +
      ':' +
      String(Math.floor(article.audioDuration % 60)).padStart(2, '0')
    : '播客';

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
        <button
          type="button"
          className="feed-article-play"
          aria-label={'播放播客 ' + article.title}
          onClick={() => onPlay(article)}
        >
          播放 {audioLabel}
        </button>
      )}
    </li>
  );
});

export function FeedArticleList({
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
}: FeedArticleListProps) {
  const scroller = useRef<HTMLDivElement>(null);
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

  return (
    <section className="feed-article-pane" aria-label="文章列表">
      <div className="feed-article-header">
        <div
          className="feed-article-filters"
          role="group"
          aria-label="文章筛选"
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
      </div>

      <div className="feed-article-search-bar">
        <div className="feed-article-query-field" role="search">
          <input
            ref={searchInput}
            type="search"
            placeholder="搜索文章"
            aria-label="搜索标题或正文"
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
          <ul className="feed-article-items">
            {articles.map((article) => (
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
