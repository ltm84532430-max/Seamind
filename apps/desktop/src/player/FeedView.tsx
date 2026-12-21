import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  isBilibiliVideoId,
  type BiliSearchOrder,
  type BiliSearchVideoItem,
} from './bilibili';
import { formatAgo, formatCount, formatDate, formatDuration } from './format';
import { usePlayerHost } from './host';
import { CheckIcon, ClockIcon, RefreshIcon, StarIcon } from './icons';
import { errorText, playerApi } from './player-api';
import { withOverlay } from './queue';
import type { PlayerSettings, VideoInput, VideoItem } from './types';
import type { FeedRefreshState } from './use-feed-refresh';
import { useLoad } from './use-load';
import { thumbnailUrl } from './video-links';
import { StateMessage } from './VideoList';
import { progressShare } from './watch-state';
import './feed-grid.css';

const PAGE_SIZE = 60;
const SEARCH_PAGE_SIZE = 20;
const THUMBNAIL_RETRIES = 2;

const SEARCH_ORDER_LABELS: { value: BiliSearchOrder; label: string }[] = [
  { value: 'totalrank', label: '综合' },
  { value: 'click', label: '最多播放' },
  { value: 'pubdate', label: '最新发布' },
];

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="7.2" cy="7.2" r="4.8" />
      <path d="m11 11 3.1 3.1" />
    </svg>
  );
}

function PlayStatIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinejoin="round"
    >
      <rect x="1.8" y="3" width="12.4" height="10" rx="2.2" />
      <path
        d="M6.6 5.8 10.4 8l-3.8 2.2V5.8Z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

function DanmakuStatIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="1.8" y="3" width="12.4" height="10" rx="2.2" />
      <path d="M4.5 6.5h4.2M4.5 9.5h7" />
    </svg>
  );
}

function searchItemToVideoInput(item: BiliSearchVideoItem): VideoInput {
  return {
    videoId: item.videoId,
    channelId: item.channelId ?? null,
    channelName: item.channelName ?? null,
    title: item.title,
    publishedAt: item.publishedAt ?? null,
    publishedApprox: item.publishedApprox ?? false,
    durationSeconds: item.durationSeconds ?? null,
    viewCount: item.viewCount ?? null,
    viewText: item.viewText ?? null,
    thumbnailUrl: item.thumbnailUrl ?? null,
  };
}

function searchItemToDisplayItem(item: BiliSearchVideoItem): VideoItem {
  return {
    videoId: item.videoId,
    channelId: item.channelId ?? null,
    channelName: item.channelName ?? null,
    title: item.title,
    publishedAt: item.publishedAt ?? null,
    publishedApprox: item.publishedApprox ?? false,
    durationSeconds: item.durationSeconds ?? null,
    viewCount: item.viewCount ?? null,
    viewText: item.viewText ?? null,
    thumbnailUrl: item.thumbnailUrl ?? null,
    progressSeconds: 0,
    finished: false,
    lastPlayedAt: null,
    favorite: false,
    watchLater: false,
  };
}

function FeedVideoCard({
  item,
  danmakuCount,
  now,
  showQuickActions,
  onOpen,
  onOpenChannel,
  onToggleFavorite,
  onToggleWatchLater,
  onToggleWatched,
}: {
  item: VideoItem;
  danmakuCount?: number | null;
  now: number;
  showQuickActions: boolean;
  onOpen(): void;
  onOpenChannel?(channelId: string): void;
  onToggleFavorite?(item: VideoItem): void;
  onToggleWatchLater?(item: VideoItem): void;
  onToggleWatched?(item: VideoItem): void;
}) {
  const [pictureFailed, setPictureFailed] = useState(false);
  const [pictureTries, setPictureTries] = useState(0);

  const share = progressShare(item);
  const duration = formatDuration(item.durationSeconds);
  const published = formatAgo(item.publishedAt, now, item.publishedApprox);
  const playLabel =
    item.viewCount !== null && item.viewCount !== undefined
      ? formatCount(item.viewCount)
      : item.viewText || '';
  const dmLabel =
    danmakuCount !== null && danmakuCount !== undefined && danmakuCount >= 0
      ? formatCount(danmakuCount)
      : '';
  const isBili = isBilibiliVideoId(item.videoId);
  const coverUrl = item.thumbnailUrl || thumbnailUrl(item.videoId);
  const coverSrc =
    coverUrl && pictureTries > 0
      ? `${coverUrl}${coverUrl.includes('?') ? '&' : '?'}retry=${pictureTries}`
      : coverUrl;

  return (
    <li className={`player-feed-card${item.finished ? ' is-finished' : ''}`}>
      <div className="player-feed-card-cover-wrap">
        <button
          type="button"
          className="player-feed-card-cover"
          onClick={onOpen}
          title={`播放：${item.title}`}
        >
          {pictureFailed || !coverSrc ? (
            <span className="player-feed-card-nopicture" aria-hidden="true">
              ▶
            </span>
          ) : (
            <img
              src={coverSrc}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => {
                if (pictureTries >= THUMBNAIL_RETRIES) setPictureFailed(true);
                else
                  window.setTimeout(
                    () => setPictureTries((tries) => tries + 1),
                    1500 * (pictureTries + 1),
                  );
              }}
            />
          )}

          {item.finished && (
            <span className="player-feed-card-watched-tag">已看完</span>
          )}

          {(playLabel || dmLabel || duration) && (
            <span className="player-feed-card-scrim" aria-hidden="true">
              <span className="player-feed-card-stats">
                {playLabel && (
                  <span className="player-feed-card-stat">
                    <PlayStatIcon />
                    {playLabel}
                  </span>
                )}
                {dmLabel && (
                  <span className="player-feed-card-stat">
                    <DanmakuStatIcon />
                    {dmLabel}
                  </span>
                )}
              </span>
              {duration && (
                <span className="player-feed-card-duration">{duration}</span>
              )}
            </span>
          )}

          {share > 0 && !item.finished && (
            <span className="player-feed-card-progress" aria-hidden="true">
              <span style={{ width: `${Math.round(share * 100)}%` }} />
            </span>
          )}
        </button>

        {showQuickActions && (
          <span className="player-feed-card-quick">
            {onToggleFavorite && (
              <button
                type="button"
                className={`player-feed-card-quick-btn${item.favorite ? ' is-on' : ''}`}
                aria-pressed={item.favorite}
                title={item.favorite ? '取消收藏' : '收藏'}
                aria-label={item.favorite ? '取消收藏' : '收藏'}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleFavorite(item);
                }}
              >
                <StarIcon filled={item.favorite} />
              </button>
            )}
            {onToggleWatchLater && (
              <button
                type="button"
                className={`player-feed-card-quick-btn${item.watchLater ? ' is-on' : ''}`}
                aria-pressed={item.watchLater}
                title={item.watchLater ? '从稍后看移除' : '稍后看'}
                aria-label={item.watchLater ? '从稍后看移除' : '稍后看'}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleWatchLater(item);
                }}
              >
                <ClockIcon filled={item.watchLater} />
              </button>
            )}
            {onToggleWatched && (
              <button
                type="button"
                className={`player-feed-card-quick-btn${item.finished ? ' is-on' : ''}`}
                aria-pressed={item.finished}
                title={item.finished ? '标记为未看' : '标记为已看'}
                aria-label={item.finished ? '标记为未看' : '标记为已看'}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleWatched(item);
                }}
              >
                <CheckIcon filled={item.finished} />
              </button>
            )}
          </span>
        )}
      </div>

      <div className="player-feed-card-info">
        <button
          type="button"
          className="player-feed-card-title"
          onClick={onOpen}
          title={item.title}
        >
          {item.title}
        </button>

        <div className="player-feed-card-meta">
          {isBili && <span className="player-feed-up-badge">UP</span>}
          {item.channelName &&
            (item.channelId && onOpenChannel ? (
              <button
                type="button"
                className="player-feed-card-channel"
                onClick={() => onOpenChannel(item.channelId as string)}
                title={`打开频道：${item.channelName}`}
              >
                {item.channelName}
              </button>
            ) : (
              <span className="player-feed-card-channel is-static">
                {item.channelName}
              </span>
            ))}
          {published && (
            <span
              className="player-feed-card-date"
              title={
                item.publishedAt && !item.publishedApprox
                  ? formatDate(item.publishedAt)
                  : undefined
              }
            >
              · {published}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

/** The newest videos of everyone the user follows, plus top-center Bilibili search in a 4-column card grid. */
export default function FeedView({
  refresh,
  reloadToken,
  onRefresh,
  onCancel,
  onSettingsChange,
  onImport,
}: {
  refresh: FeedRefreshState;
  /** Counts up when new videos have been stored, so the list is read again. */
  reloadToken: number;
  onRefresh(force: boolean): void;
  onCancel(): void;
  onSettingsChange(settings: PlayerSettings): void;
  onImport(): void;
}) {
  const host = usePlayerHost();
  const hideFinished = host.settings.hideFinishedInFeed;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const list = useLoad(() => playerApi.feed({ hideFinished, limit }));
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    list.reload();
  }, [reloadToken, hideFinished]);

  // Bilibili search state
  const [searchInput, setSearchInput] = useState('');
  const [activeKeyword, setActiveKeyword] = useState('');
  const [searchOrder, setSearchOrder] = useState<BiliSearchOrder>('totalrank');
  const [searchItems, setSearchItems] = useState<BiliSearchVideoItem[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openingSearchId, setOpeningSearchId] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const isSearchMode = activeKeyword.length > 0;

  const runSearch = useCallback(
    async (
      keyword: string,
      order: BiliSearchOrder,
      page: number,
      append: boolean,
    ) => {
      const kw = keyword.trim();
      if (!kw) return;
      const seq = ++searchSeqRef.current;
      if (append) {
        setLoadingMoreSearch(true);
      } else {
        setSearching(true);
        setSearchError(null);
      }
      try {
        const res = await playerApi.bilibiliSearchVideos({
          keyword: kw,
          order,
          page,
          pageSize: SEARCH_PAGE_SIZE,
        });
        if (seq !== searchSeqRef.current) return;
        setSearchItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((x) => x.videoId));
          return [...prev, ...res.items.filter((x) => !seen.has(x.videoId))];
        });
        setSearchPage(res.page);
        setSearchHasMore(res.hasMore);
        setSearchTotal(res.numResults);
        setSearchError(null);
      } catch (reason) {
        if (seq !== searchSeqRef.current) return;
        setSearchError(errorText(reason, '搜索 B 站视频失败'));
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
          setLoadingMoreSearch(false);
        }
      }
    },
    [],
  );

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    const kw = searchInput.trim();
    if (!kw) {
      searchSeqRef.current += 1;
      setActiveKeyword('');
      setSearchItems([]);
      setSearchError(null);
      return;
    }
    setActiveKeyword(kw);
    void runSearch(kw, searchOrder, 1, false);
  };

  const handleClearSearch = () => {
    searchSeqRef.current += 1;
    setSearchInput('');
    setActiveKeyword('');
    setSearchItems([]);
    setSearchError(null);
    setSearching(false);
    setLoadingMoreSearch(false);
  };

  const handleChangeSearchOrder = (nextOrder: BiliSearchOrder) => {
    if (nextOrder === searchOrder) return;
    setSearchOrder(nextOrder);
    if (activeKeyword) {
      void runSearch(activeKeyword, nextOrder, 1, false);
    }
  };

  const handleOpenSearchVideo = useCallback(
    async (clicked: BiliSearchVideoItem) => {
      if (openingSearchId) return;
      setOpeningSearchId(clicked.videoId);
      try {
        const stored = await playerApi.storeVideos(
          searchItems.map(searchItemToVideoInput),
        );
        const chosen =
          stored.find((v) => v.videoId === clicked.videoId) ??
          searchItemToDisplayItem(clicked);
        const queueItems =
          stored.length > 0 ? stored : searchItems.map(searchItemToDisplayItem);
        host.openVideo(chosen, {
          title: `B站搜索：${activeKeyword}`,
          items: queueItems,
        });
      } catch (reason) {
        host.notify(errorText(reason, '打开 B 站视频失败'), 'error');
      } finally {
        setOpeningSearchId(null);
      }
    },
    [openingSearchId, searchItems, activeKeyword, host],
  );

  const rawFeedItems = list.data ?? [];
  const feedItems = useMemo(
    () => withOverlay(rawFeedItems, host.overlay),
    [rawFeedItems, host.overlay],
  );
  const failed = refresh.report?.failed ?? [];
  const channelCount = host.channels.length;

  const lastChecked = host.channels.reduce(
    (latest, channel) => Math.max(latest, channel.lastCheckedAt ?? 0),
    0,
  );
  let subtitle = `${channelCount} 个订阅`;
  if (lastChecked > 0)
    subtitle += ` · 上次检查：${formatAgo(lastChecked, host.now)}`;
  if (refresh.running) {
    subtitle = refresh.lastChannel
      ? `正在更新 ${refresh.done}/${refresh.total} · ${refresh.lastChannel}`
      : '正在检查需要更新的频道…';
  } else if (refresh.report?.cancelled) {
    subtitle += ' · 更新已停止';
  } else if (failed.length > 0) {
    subtitle += ` · ${failed.length} 个频道更新失败`;
  }

  return (
    <section className="player-view" aria-label="动态">
      <header className="player-feed-header">
        <div className="player-feed-header-left">
          <div className="player-feed-title-row">
            <h2>{isSearchMode ? 'B站搜索' : '动态'}</h2>
            {isSearchMode && (
              <button
                type="button"
                className="player-feed-back-btn"
                onClick={handleClearSearch}
              >
                返回动态
              </button>
            )}
          </div>
          <p className="player-feed-subtitle">
            {isSearchMode
              ? searching
                ? `正在搜索「${activeKeyword}」…`
                : `「${activeKeyword}」 · 共约 ${searchTotal.toLocaleString()} 条视频`
              : subtitle}
          </p>
        </div>

        <form
          className="player-feed-search-form"
          role="search"
          onSubmit={handleSearchSubmit}
        >
          <input
            type="text"
            className="player-feed-search-input"
            value={searchInput}
            placeholder="搜索你感兴趣的 B 站视频…"
            aria-label="搜索 B 站视频"
            spellCheck={false}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              className="player-feed-search-clear"
              onClick={handleClearSearch}
              title="清除搜索"
              aria-label="清除搜索"
            >
              ×
            </button>
          )}
          <button
            type="submit"
            className="player-feed-search-submit"
            disabled={!searchInput.trim() || searching}
            title="搜索 B 站视频"
            aria-label="搜索"
          >
            <SearchIcon />
          </button>
        </form>

        <div className="player-feed-header-right">
          {isSearchMode ? (
            <div
              className="player-feed-sort-tabs"
              role="group"
              aria-label="搜索结果排序"
            >
              {SEARCH_ORDER_LABELS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`player-feed-sort-btn${searchOrder === opt.value ? ' is-active' : ''}`}
                  aria-pressed={searchOrder === opt.value}
                  onClick={() => handleChangeSearchOrder(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          ) : (
            <>
              <label className="player-check">
                <input
                  type="checkbox"
                  checked={hideFinished}
                  onChange={(event) =>
                    onSettingsChange({
                      ...host.settings,
                      hideFinishedInFeed: event.target.checked,
                    })
                  }
                />
                隐藏已看
              </label>
              <button
                type="button"
                className="player-button"
                disabled={channelCount === 0}
                onClick={() => (refresh.running ? onCancel() : onRefresh(true))}
                title={
                  refresh.running
                    ? '停止更新'
                    : '检查所有订阅的频道是否有新视频'
                }
              >
                <RefreshIcon spinning={refresh.running} />
                {refresh.running ? '停止' : '更新'}
              </button>
            </>
          )}
        </div>
      </header>

      <div className="player-view-body player-feed-grid-body">
        {isSearchMode ? (
          <>
            {searching && searchItems.length === 0 && (
              <StateMessage
                kind="loading"
                title={`正在搜索 B 站「${activeKeyword}」…`}
              />
            )}

            {searchError && searchItems.length === 0 && (
              <StateMessage
                kind="error"
                title="B 站搜索失败"
                action={
                  <button
                    type="button"
                    className="player-button"
                    onClick={() =>
                      void runSearch(activeKeyword, searchOrder, 1, false)
                    }
                  >
                    重试
                  </button>
                }
              >
                {searchError}
              </StateMessage>
            )}

            {!searching && !searchError && searchItems.length === 0 && (
              <StateMessage
                kind="empty"
                title={`没有找到与「${activeKeyword}」相关的 B 站视频`}
              >
                可以换个关键词，或者切换排序方式再试。
              </StateMessage>
            )}

            {searchItems.length > 0 && (
              <>
                <ul className="player-feed-grid">
                  {searchItems.map((entry) => {
                    const displayItem = searchItemToDisplayItem(entry);
                    return (
                      <FeedVideoCard
                        key={entry.videoId}
                        item={displayItem}
                        danmakuCount={entry.danmakuCount}
                        now={host.now}
                        showQuickActions={false}
                        onOpen={() => void handleOpenSearchVideo(entry)}
                        onOpenChannel={host.openChannel}
                      />
                    );
                  })}
                </ul>
                {searchHasMore && (
                  <div className="player-more">
                    <button
                      type="button"
                      className="player-button"
                      disabled={loadingMoreSearch}
                      onClick={() =>
                        void runSearch(
                          activeKeyword,
                          searchOrder,
                          searchPage + 1,
                          true,
                        )
                      }
                    >
                      {loadingMoreSearch ? '正在加载…' : '加载更多视频'}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            {failed.length > 0 && !refresh.running && (
              <details className="player-failures">
                <summary>
                  {failed.length} 个频道没有更新成功
                  <button
                    type="button"
                    className="player-text-button"
                    onClick={(event) => {
                      event.preventDefault();
                      onRefresh(false);
                    }}
                  >
                    重试
                  </button>
                  <button
                    type="button"
                    className="player-text-button"
                    onClick={async (event) => {
                      event.preventDefault();
                      await playerApi.clearChannelErrors();
                      void host.reloadOverview();
                    }}
                  >
                    清除提示
                  </button>
                </summary>
                <ul>
                  {failed.map((failure) => (
                    <li key={failure.channelId}>
                      <button
                        type="button"
                        className="player-text-button"
                        onClick={() => host.openChannel(failure.channelId)}
                      >
                        {failure.name}
                      </button>
                      <span>{failure.message}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {list.error && (
              <StateMessage
                kind="error"
                title="无法读取动态"
                action={
                  <button
                    type="button"
                    className="player-button"
                    onClick={list.reload}
                  >
                    重试
                  </button>
                }
              >
                {list.error}
              </StateMessage>
            )}
            {!list.error && list.data === null && (
              <StateMessage kind="loading" title="正在读取动态…" />
            )}
            {!list.error && list.data !== null && feedItems.length === 0 && (
              <StateMessage
                kind="empty"
                title={
                  channelCount === 0
                    ? '还没有订阅任何频道'
                    : refresh.running
                      ? '正在获取第一批视频…'
                      : hideFinished
                        ? '没有未看的新视频'
                        : '暂时没有视频'
                }
                action={
                  channelCount === 0 ? (
                    <button
                      type="button"
                      className="player-button is-primary"
                      onClick={onImport}
                    >
                      导入订阅
                    </button>
                  ) : undefined
                }
              >
                {channelCount === 0
                  ? '可以在上方直接搜索 B 站视频，或在左侧粘贴频道链接订阅。'
                  : undefined}
              </StateMessage>
            )}
            {feedItems.length > 0 && (
              <>
                <ul className="player-feed-grid">
                  {feedItems.map((item) => (
                    <FeedVideoCard
                      key={item.videoId}
                      item={item}
                      now={host.now}
                      showQuickActions
                      onOpen={() =>
                        host.openVideo(item, {
                          title: '动态',
                          items: rawFeedItems,
                        })
                      }
                      onOpenChannel={host.openChannel}
                      onToggleFavorite={host.toggleFavorite}
                      onToggleWatchLater={host.toggleWatchLater}
                      onToggleWatched={(chosen) => {
                        void host.toggleWatched(chosen);
                      }}
                    />
                  ))}
                </ul>
                {feedItems.length >= limit && (
                  <div className="player-more">
                    <button
                      type="button"
                      className="player-button"
                      onClick={() => {
                        setLimit((value) => value + PAGE_SIZE);
                        list.reload();
                      }}
                      disabled={list.loading}
                    >
                      {list.loading ? '正在读取…' : '加载更多'}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
