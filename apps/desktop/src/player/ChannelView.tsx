import { useCallback, useEffect, useMemo, useState } from 'react';
import Avatar from './Avatar';
import {
  isBilibiliChannelId,
  parseBilibiliChannelId,
  type BiliChannelCollectionItem,
} from './bilibili';
import { formatAgo } from './format';
import { usePlayerHost } from './host';
import { playerApi, errorText } from './player-api';
import {
  getChannelGroupId,
  loadSubscriptionGroups,
  onSubscriptionGroupsChanged,
  saveSubscriptionGroups,
  setChannelGroup,
} from './subscription-groups';
import type { SubscriptionGroup } from './subscription-groups';
import { channelUrl } from './video-links';
import type { VideoItem } from './types';
import { SLOW_LOOKUP_TEXT, useSlowHint } from './use-slow-hint';
import VideoList, { StateMessage } from './VideoList';
import {
  channelInputFromInfo,
  describeDataError,
  fetchChannel,
} from './youtube-data';
import type { ChannelInfo, ChannelListing } from './youtube-data';
import './feed-grid.css';

type ChannelTab = 'videos' | 'collections';

/**
 * A channel's page. The videos are read each time the page opens (and kept, so the feed and the
 * history can refer to them); Bilibili UP channels also expose a "合集与系列" tab with one-click
 * subscription into the sidebar's Courses list.
 */
export default function ChannelView({ channelId }: { channelId: string }) {
  const host = usePlayerHost();
  const isBili = isBilibiliChannelId(channelId);
  const biliMid = isBili ? parseBilibiliChannelId(channelId) : null;
  const followed = host.channels.find(
    (channel) => channel.channelId === channelId,
  );
  const [activeTab, setActiveTab] = useState<ChannelTab>('videos');
  const [info, setInfo] = useState<ChannelInfo | null>(null);
  const [items, setItems] = useState<VideoItem[]>([]);
  const [more, setMore] = useState<ChannelListing['more']>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const slow = useSlowHint(loading);

  // Bilibili collections state
  const [collections, setCollections] = useState<BiliChannelCollectionItem[]>(
    [],
  );
  const [collectionsLoaded, setCollectionsLoaded] = useState(false);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [collectionsLoadingMore, setCollectionsLoadingMore] = useState(false);
  const [collectionsError, setCollectionsError] = useState('');
  const [collectionsPage, setCollectionsPage] = useState(1);
  const [collectionsHasMore, setCollectionsHasMore] = useState(false);
  const [collectionsTotal, setCollectionsTotal] = useState(0);
  const [subscribingListId, setSubscribingListId] = useState<string | null>(
    null,
  );

  const [groups, setGroups] = useState<SubscriptionGroup[]>(() =>
    loadSubscriptionGroups(),
  );

  useEffect(() => {
    return onSubscriptionGroupsChanged(() => {
      setGroups(loadSubscriptionGroups());
    });
  }, []);

  const currentGroupId = useMemo(
    () => getChannelGroupId(groups, channelId),
    [groups, channelId],
  );

  const savedCoursesByRemoteId = useMemo(() => {
    const map = new Map<string, string>();
    for (const pl of host.playlists) {
      if (pl.kind === 'course' && pl.remoteId) {
        map.set(pl.remoteId, pl.playlistId);
      }
    }
    return map;
  }, [host.playlists]);

  useEffect(() => {
    setActiveTab('videos');
    setCollections([]);
    setCollectionsLoaded(false);
    setCollectionsError('');
    setCollectionsPage(1);
    setCollectionsHasMore(false);
    setCollectionsTotal(0);
  }, [channelId]);

  useEffect(() => {
    let current = true;
    (async () => {
      const stored = await playerApi
        .feed({ channelId, limit: 60 })
        .catch(() => [] as VideoItem[]);
      if (current && stored.length > 0) setItems(stored);
      try {
        let live: ChannelListing;
        if (isBili && biliMid) {
          const loadBiliPage = async (
            pageNum: number,
          ): Promise<ChannelListing> => {
            const res = await playerApi.bilibiliChannelVideos({
              mid: biliMid,
              page: pageNum,
              pageSize: 30,
            });
            return {
              info: {
                channelId: res.info.channelId,
                name: res.info.name,
                handle: res.info.handle,
                avatarUrl: res.info.avatarUrl,
                description: res.info.description,
              },
              videos: res.videos,
              more: res.hasMore ? () => loadBiliPage(pageNum + 1) : null,
            };
          };
          live = await loadBiliPage(1);
        } else {
          live = await fetchChannel(channelId);
        }
        const fresh = await playerApi.storeVideos(live.videos);
        if (!current) return;
        setInfo(live.info);
        setItems(fresh);
        setMore(() => live.more);
        setError('');
        if (followed) {
          // The pictures and handles of channels that were imported fill in by themselves.
          await playerApi.updateChannel(channelInputFromInfo(live.info));
          if (current) await host.reloadOverview();
        }
      } catch (reason) {
        if (current) setError(describeDataError(reason));
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => {
      current = false;
    };
    // The followed state is read once; subscribing from this page must not load the page again.
  }, [channelId]);

  const loadCollectionsPage = useCallback(
    async (pageNum: number, append: boolean) => {
      if (!biliMid) return;
      if (append) {
        setCollectionsLoadingMore(true);
      } else {
        setCollectionsLoading(true);
        setCollectionsError('');
      }
      try {
        const res = await playerApi.bilibiliChannelCollections({
          mid: biliMid,
          page: pageNum,
          pageSize: 20,
        });
        setCollections((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((c) => c.listId));
          return [...prev, ...res.items.filter((c) => !seen.has(c.listId))];
        });
        setCollectionsPage(res.page);
        setCollectionsHasMore(res.hasMore);
        setCollectionsTotal(res.total);
        setCollectionsLoaded(true);
        setCollectionsError('');
      } catch (reason) {
        setCollectionsError(errorText(reason, '无法获取 UP 主合集列表'));
      } finally {
        setCollectionsLoading(false);
        setCollectionsLoadingMore(false);
      }
    },
    [biliMid],
  );

  // Lazily load Bilibili collections when the user switches to the "合集与系列" tab.
  useEffect(() => {
    if (
      !isBili ||
      activeTab !== 'collections' ||
      collectionsLoaded ||
      collectionsLoading
    )
      return;
    void loadCollectionsPage(1, false);
  }, [
    isBili,
    activeTab,
    collectionsLoaded,
    collectionsLoading,
    loadCollectionsPage,
  ]);

  const name = info?.name ?? followed?.name ?? channelId;
  const avatarUrl = info?.avatarUrl ?? followed?.avatarUrl ?? null;
  const handle = info?.handle ?? followed?.handle ?? null;
  const description = info?.description ?? followed?.description ?? null;

  const loadMore = async () => {
    if (!more || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await more();
      const stored = await playerApi.storeVideos(next.videos);
      setItems((previous) => {
        const known = new Set(previous.map((item) => item.videoId));
        return [
          ...previous,
          ...stored.filter((item) => !known.has(item.videoId)),
        ];
      });
      setMore(() => next.more);
    } catch (reason) {
      host.notify(describeDataError(reason), 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleFollow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (followed) {
        if (
          !window.confirm(
            `取消订阅“${followed.name}”？已收藏和看过的视频会保留。`,
          )
        )
          return;
        await playerApi.unsubscribe(channelId);
        host.notify(`已取消订阅 ${followed.name}`);
      } else {
        await playerApi.subscribe(
          info
            ? channelInputFromInfo(info)
            : { channelId, name, handle, avatarUrl, description },
        );
        host.notify(`已订阅 ${name}`);
      }
      await host.reloadOverview();
    } catch (reason) {
      host.notify(errorText(reason, '操作失败'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubscribeCollection = async (col: BiliChannelCollectionItem) => {
    const existingCourseId = savedCoursesByRemoteId.get(col.listId);
    if (existingCourseId) {
      host.go({ kind: 'course', playlistId: existingCourseId });
      return;
    }
    if (subscribingListId) return;
    setSubscribingListId(col.listId);
    try {
      const res = await playerApi.bilibiliCollectionVideos({
        kind: col.kind,
        id: col.id,
        mid: col.mid,
      });
      if (res.videos.length === 0) {
        host.notify('该合集暂无可播放的视频。', 'error');
        return;
      }
      const saved = await playerApi.saveCourse(
        col.listId,
        res.title || col.title,
        res.channelName || name,
        res.videos,
      );
      await host.reloadOverview();
      host.notify(
        `已订阅合集「${saved.name}」（共 ${res.videos.length} 集），已加入左侧课程列表`,
        'info',
        {
          label: '打开合集',
          onClick: () =>
            host.go({ kind: 'course', playlistId: saved.playlistId }),
        },
      );
    } catch (reason) {
      host.notify(errorText(reason, '订阅合集失败'), 'error');
    } finally {
      setSubscribingListId(null);
    }
  };

  return (
    <section className="player-view" aria-label={`频道：${name}`}>
      <header className="player-view-header is-channel">
        <Avatar name={name} url={avatarUrl} size={48} />
        <div className="player-view-heading">
          <h2 title={name}>{name}</h2>
          <p>
            {[handle, followed ? '已订阅' : '未订阅']
              .filter(Boolean)
              .join(' · ')}
          </p>
          {description && (
            <p className="player-channel-description" title={description}>
              {description}
            </p>
          )}
        </div>
        <div className="player-view-actions">
          {followed && (
            <select
              className="player-button"
              value={currentGroupId ?? ''}
              title="设置订阅分组"
              aria-label="设置订阅分组"
              style={{ maxWidth: 130 }}
              onChange={(e) => {
                const target = e.target.value || null;
                const next = setChannelGroup(groups, channelId, target);
                setGroups(next);
                saveSubscriptionGroups(next);
              }}
            >
              <option value="">未分组</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <a
            className="player-button"
            href={channelUrl(channelId)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {isBili ? '在 Bilibili 打开' : '在 YouTube 打开'}
          </a>
          <button
            type="button"
            className={`player-button${followed ? '' : ' is-primary'}`}
            disabled={busy || (!followed && !info && loading)}
            onClick={() => void toggleFollow()}
          >
            {followed ? '取消订阅' : '订阅'}
          </button>
        </div>
      </header>

      {isBili && (
        <div
          className="player-channel-tabs"
          role="tablist"
          aria-label="频道内容切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'videos'}
            className={`player-channel-tab${activeTab === 'videos' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('videos')}
          >
            投稿视频
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'collections'}
            className={`player-channel-tab${activeTab === 'collections' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('collections')}
          >
            合集与系列
            {collectionsTotal > 0 && (
              <span className="player-channel-tab-count">
                {collectionsTotal}
              </span>
            )}
          </button>
        </div>
      )}

      <div className="player-view-body">
        {activeTab === 'collections' && isBili ? (
          <>
            {collectionsLoading && collections.length === 0 && (
              <StateMessage kind="loading" title="正在读取 UP 主合集与系列…" />
            )}
            {collectionsError && collections.length === 0 && (
              <StateMessage
                kind="error"
                title="无法读取合集列表"
                action={
                  <button
                    type="button"
                    className="player-button"
                    onClick={() => void loadCollectionsPage(1, false)}
                  >
                    重试
                  </button>
                }
              >
                {collectionsError}
              </StateMessage>
            )}
            {!collectionsLoading &&
              !collectionsError &&
              collectionsLoaded &&
              collections.length === 0 && (
                <StateMessage
                  kind="empty"
                  title="这位 UP 主暂未创建公开合集或视频列表"
                />
              )}
            {collections.length > 0 && (
              <>
                <div className="player-channel-collections-grid">
                  {collections.map((col) => {
                    const savedCourseId = savedCoursesByRemoteId.get(
                      col.listId,
                    );
                    const isSubscribing = subscribingListId === col.listId;
                    const updatedText = col.updatedAt
                      ? formatAgo(col.updatedAt, host.now)
                      : '';
                    return (
                      <article
                        key={col.listId}
                        className="player-channel-collection-card"
                      >
                        <button
                          type="button"
                          className="player-channel-collection-cover"
                          onClick={() =>
                            host.go({
                              kind: 'remote-playlist',
                              listId: col.listId,
                            })
                          }
                          title={`查看合集：${col.title}`}
                        >
                          {col.coverUrl ? (
                            <img
                              src={col.coverUrl}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="player-channel-collection-nocover">
                              ▶
                            </span>
                          )}
                          <span className="player-channel-collection-badge">
                            {col.kind === 'series' ? '系列' : '合集'} ·{' '}
                            {col.total} 集
                          </span>
                        </button>
                        <div className="player-channel-collection-body">
                          <button
                            type="button"
                            className="player-channel-collection-title"
                            onClick={() =>
                              host.go({
                                kind: 'remote-playlist',
                                listId: col.listId,
                              })
                            }
                            title={col.title}
                          >
                            {col.title}
                          </button>
                          {col.description && (
                            <p
                              className="player-channel-collection-desc"
                              title={col.description}
                            >
                              {col.description}
                            </p>
                          )}
                          <div className="player-channel-collection-foot">
                            <span className="player-channel-collection-meta">
                              {updatedText
                                ? `更新于 ${updatedText}`
                                : `${col.total} 个视频`}
                            </span>
                            <div className="player-channel-collection-actions">
                              <button
                                type="button"
                                className="player-channel-col-btn"
                                onClick={() =>
                                  host.go({
                                    kind: 'remote-playlist',
                                    listId: col.listId,
                                  })
                                }
                              >
                                查看
                              </button>
                              <button
                                type="button"
                                className={`player-channel-col-btn${savedCourseId ? ' is-saved' : ' is-primary'}`}
                                disabled={isSubscribing}
                                onClick={() =>
                                  void handleSubscribeCollection(col)
                                }
                              >
                                {isSubscribing
                                  ? '订阅中…'
                                  : savedCourseId
                                    ? '已订阅 · 打开'
                                    : '订阅合集'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {collectionsHasMore && (
                  <div className="player-more">
                    <button
                      type="button"
                      className="player-button"
                      disabled={collectionsLoadingMore}
                      onClick={() =>
                        void loadCollectionsPage(collectionsPage + 1, true)
                      }
                    >
                      {collectionsLoadingMore ? '正在读取…' : '加载更多合集'}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            {error && (
              <StateMessage kind="error" title="无法读取频道">
                {items.length > 0
                  ? `${error} 下面显示的是之前保存的视频。`
                  : error}
              </StateMessage>
            )}
            {!error && loading && items.length === 0 && (
              <StateMessage kind="loading" title="正在读取频道…">
                {slow ? SLOW_LOOKUP_TEXT : undefined}
              </StateMessage>
            )}
            {!error && loading && items.length > 0 && slow && (
              <p className="player-inline-hint" role="status">
                {SLOW_LOOKUP_TEXT}下面先显示之前保存的视频。
              </p>
            )}
            {!error && !loading && items.length === 0 && (
              <StateMessage kind="empty" title="这个频道没有公开视频" />
            )}
            {items.length > 0 && (
              <VideoList items={items} queueTitle={name} showChannel={false} />
            )}
            {more && (
              <div className="player-more">
                <button
                  type="button"
                  className="player-button"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore ? '正在读取…' : '加载更多'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
