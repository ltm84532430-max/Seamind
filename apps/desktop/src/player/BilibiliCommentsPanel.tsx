import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  parseBilibiliVideoId,
  type BiliCommentEmote,
  type BiliCommentItem,
  type BiliCommentSortMode,
} from './bilibili';
import { formatAgo } from './format';
import { errorText, playerApi } from './player-api';
import './bilibili-comments.css';

interface SubReplyState {
  expanded: boolean;
  loading: boolean;
  error: string | null;
  items: BiliCommentItem[];
  page: number;
  totalCount: number;
  hasMore: boolean;
}

function formatCompactCount(count: number): string {
  if (count <= 0) return '';
  if (count >= 10_000) {
    return `${(count / 10_000).toFixed(count >= 100_000 ? 0 : 1)}万`;
  }
  return String(count);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function CommentText({
  message,
  emotes,
}: {
  message: string;
  emotes: BiliCommentEmote[];
}) {
  const parts = useMemo(() => {
    if (!emotes.length) return [message];
    const map = new Map<string, string>();
    for (const e of emotes) {
      if (e.text && e.url) map.set(e.text, e.url);
    }
    if (map.size === 0) return [message];
    const pattern = new RegExp(
      `(${[...map.keys()]
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp)
        .join('|')})`,
      'g',
    );
    return message.split(pattern).map((segment, index) => {
      const emoteUrl = map.get(segment);
      if (!emoteUrl) return segment;
      return (
        <img
          key={`${segment}-${index}`}
          className="bili-comment-emote"
          src={emoteUrl}
          alt={segment}
          title={segment}
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      );
    });
  }, [message, emotes]);

  return <p className="bili-comment-body">{parts}</p>;
}

function CommentAvatar({
  src,
  name,
  small = false,
}: {
  src: string | null;
  name: string;
  small?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const initial = (name.trim()[0] || 'B').toUpperCase();
  return (
    <span
      className={`bili-comment-avatar${small ? ' is-small' : ''}`}
      aria-hidden="true"
    >
      {src && !broken ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
        />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}

function ThumbUpIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5.2 7.2V13.5H2.8A.8.8 0 0 1 2 12.7V8a.8.8 0 0 1 .8-.8h2.4Zm0 0 2.5-4.3a1.1 1.1 0 0 1 2 .55v2.75h3.1a1.1 1.1 0 0 1 1.08 1.3l-.72 4.1a1.5 1.5 0 0 1-1.48 1.25H5.2" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
      <path d="M13.5 2.5v2.8h-2.8" />
    </svg>
  );
}

function SubReplyRow({
  reply,
  nowMs,
  onPreviewImage,
}: {
  reply: BiliCommentItem;
  nowMs: number;
  onPreviewImage(src: string): void;
}) {
  const timeText =
    reply.timeDesc || (reply.ctime > 0 ? formatAgo(reply.ctime, nowMs) : '');
  const likeText = formatCompactCount(reply.likeCount);

  return (
    <div className="bili-subreply-item">
      <CommentAvatar src={reply.avatar} name={reply.uname} small />
      <div className="bili-subreply-main">
        <div className="bili-comment-author-row">
          <span className="bili-comment-author" title={reply.uname}>
            {reply.uname}
          </span>
          {reply.isUp && <span className="bili-comment-badge is-up">UP</span>}
        </div>
        <CommentText message={reply.message} emotes={reply.emotes} />
        {reply.pictures.length > 0 && (
          <div className="bili-comment-pics">
            {reply.pictures.map((pic) => (
              <button
                key={pic.src}
                type="button"
                className="bili-comment-pic-btn"
                onClick={() => onPreviewImage(pic.src)}
                title="点击查看大图"
              >
                <img
                  src={pic.src}
                  alt="评论配图"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              </button>
            ))}
          </div>
        )}
        <div className="bili-comment-meta">
          {timeText && <span>{timeText}</span>}
          {reply.location && <span>{reply.location}</span>}
          {likeText && (
            <span className="bili-comment-likes">
              <ThumbUpIcon />
              {likeText}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function CommentCard({
  item,
  nowMs,
  subState,
  onExpandReplies,
  onLoadMoreReplies,
  onCollapseReplies,
  onPreviewImage,
}: {
  item: BiliCommentItem;
  nowMs: number;
  subState?: SubReplyState;
  onExpandReplies(item: BiliCommentItem): void;
  onLoadMoreReplies(item: BiliCommentItem): void;
  onCollapseReplies(rpid: string): void;
  onPreviewImage(src: string): void;
}) {
  const timeText =
    item.timeDesc || (item.ctime > 0 ? formatAgo(item.ctime, nowMs) : '');
  const likeText = formatCompactCount(item.likeCount);
  const isExpanded = Boolean(subState?.expanded);
  const displayedSubReplies = isExpanded
    ? (subState?.items ?? [])
    : item.previewReplies;
  const hasSubSection = item.replyCount > 0 || displayedSubReplies.length > 0;
  const totalReplies = Math.max(
    item.replyCount,
    subState?.totalCount ?? 0,
    displayedSubReplies.length,
  );

  return (
    <article className={`bili-comment-card${item.isTop ? ' is-top' : ''}`}>
      <CommentAvatar src={item.avatar} name={item.uname} />
      <div className="bili-comment-main">
        <div className="bili-comment-author-row">
          <span className="bili-comment-author" title={item.uname}>
            {item.uname}
          </span>
          {item.isUp && <span className="bili-comment-badge is-up">UP</span>}
          {item.isTop && (
            <span className="bili-comment-badge is-top">置顶</span>
          )}
        </div>

        <CommentText message={item.message} emotes={item.emotes} />

        {item.pictures.length > 0 && (
          <div className="bili-comment-pics">
            {item.pictures.map((pic) => (
              <button
                key={pic.src}
                type="button"
                className="bili-comment-pic-btn"
                onClick={() => onPreviewImage(pic.src)}
                title="点击查看大图"
              >
                <img
                  src={pic.src}
                  alt="评论配图"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              </button>
            ))}
          </div>
        )}

        <div className="bili-comment-meta">
          {timeText && <span>{timeText}</span>}
          {item.location && <span>{item.location}</span>}
          <span className="bili-comment-likes">
            <ThumbUpIcon />
            {likeText || '0'}
          </span>
          {item.upLiked && (
            <span className="bili-comment-upliked">UP主觉得很赞</span>
          )}
        </div>

        {hasSubSection && (
          <div className="bili-subreplies">
            {displayedSubReplies.map((sub) => (
              <SubReplyRow
                key={sub.rpid}
                reply={sub}
                nowMs={nowMs}
                onPreviewImage={onPreviewImage}
              />
            ))}

            {subState?.error && (
              <p className="bili-subreply-error" role="alert">
                {subState.error}
              </p>
            )}

            <div className="bili-subreplies-actions">
              {!isExpanded && totalReplies > displayedSubReplies.length && (
                <button
                  type="button"
                  className="bili-comment-link-btn"
                  disabled={subState?.loading}
                  onClick={() => onExpandReplies(item)}
                >
                  {subState?.loading
                    ? '加载回复中…'
                    : `共 ${totalReplies} 条回复，点击查看`}
                </button>
              )}
              {isExpanded && subState?.hasMore && (
                <button
                  type="button"
                  className="bili-comment-link-btn"
                  disabled={subState.loading}
                  onClick={() => onLoadMoreReplies(item)}
                >
                  {subState.loading ? '加载中…' : '加载更多回复'}
                </button>
              )}
              {isExpanded && (
                <button
                  type="button"
                  className="bili-comment-link-btn is-muted"
                  onClick={() => onCollapseReplies(item.rpid)}
                >
                  收起回复
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

export default function BilibiliCommentsPanel({
  videoId,
  active,
}: {
  videoId: string;
  active: boolean;
}) {
  const parsed = useMemo(() => parseBilibiliVideoId(videoId), [videoId]);
  const bvid = parsed?.bvid ?? '';

  const [mode, setMode] = useState<BiliCommentSortMode>('hot');
  const [aid, setAid] = useState<number>(0);
  const [upMid, setUpMid] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [topComments, setTopComments] = useState<BiliCommentItem[]>([]);
  const [items, setItems] = useState<BiliCommentItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isEnd, setIsEnd] = useState<boolean>(false);
  const [loggedIn, setLoggedIn] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [subReplies, setSubReplies] = useState<Record<string, SubReplyState>>(
    {},
  );
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const loadedKeyRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const nowMs = Date.now();

  const loadFirstPage = useCallback(
    async (
      targetBvid: string,
      targetMode: BiliCommentSortMode,
      force = false,
    ) => {
      if (!targetBvid) return;
      const cacheKey = `${targetBvid}:${targetMode}`;
      if (!force && loadedKeyRef.current === cacheKey) return;

      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await playerApi.bilibiliComments({
          bvid: targetBvid,
          mode: targetMode,
          cursor: null,
        });
        if (seq !== reqSeqRef.current) return;
        loadedKeyRef.current = cacheKey;
        setAid(res.aid);
        setUpMid(res.upMid);
        setTotalCount(res.totalCount);
        setTopComments(res.topComments);
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setIsEnd(res.isEnd);
        setLoggedIn(res.loggedIn);
        setSubReplies({});
        listRef.current?.scrollTo({ top: 0 });
      } catch (reason) {
        if (seq !== reqSeqRef.current) return;
        setError(errorText(reason, '获取 B 站评论失败'));
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  // Reset state whenever the Bilibili video changes (BV change; P1/P2 share the same BV & comments).
  useEffect(() => {
    reqSeqRef.current += 1;
    loadedKeyRef.current = null;
    setAid(0);
    setUpMid(null);
    setTotalCount(0);
    setTopComments([]);
    setItems([]);
    setNextCursor(null);
    setIsEnd(false);
    setError(null);
    setSubReplies({});
  }, [bvid]);

  // Lazy load only when the user actually views the Comments tab.
  useEffect(() => {
    if (!active || !bvid) return;
    void loadFirstPage(bvid, mode);
  }, [active, bvid, mode, loadFirstPage]);

  useEffect(() => {
    if (!previewSrc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPreviewSrc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewSrc]);

  const handleLoadMore = useCallback(async () => {
    if (loading || loadingMore || isEnd || !nextCursor || !aid) return;
    const seq = reqSeqRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await playerApi.bilibiliComments({
        bvid,
        aid,
        mode,
        cursor: nextCursor,
      });
      if (seq !== reqSeqRef.current) return;
      setItems((prev) => {
        const seen = new Set([
          ...topComments.map((c) => c.rpid),
          ...prev.map((c) => c.rpid),
        ]);
        const fresh = res.items.filter((c) => !seen.has(c.rpid));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      setNextCursor(res.nextCursor);
      setIsEnd(res.isEnd || res.items.length === 0);
      setLoggedIn(res.loggedIn);
      if (res.totalCount > 0) setTotalCount(res.totalCount);
    } catch (reason) {
      if (seq !== reqSeqRef.current) return;
      setError(errorText(reason, '加载更多评论失败'));
    } finally {
      if (seq === reqSeqRef.current) {
        setLoadingMore(false);
      }
    }
  }, [loading, loadingMore, isEnd, nextCursor, aid, bvid, mode, topComments]);

  const fetchSubRepliesPage = useCallback(
    async (item: BiliCommentItem, page: number, append: boolean) => {
      if (!aid) return;
      const rpid = item.rpid;
      setSubReplies((prev) => {
        const curr = prev[rpid];
        return {
          ...prev,
          [rpid]: {
            expanded: true,
            loading: true,
            error: null,
            items: append
              ? (curr?.items ?? item.previewReplies)
              : (curr?.items ?? []),
            page: curr?.page ?? 0,
            totalCount: curr?.totalCount ?? item.replyCount,
            hasMore: curr?.hasMore ?? true,
          },
        };
      });

      try {
        const res = await playerApi.bilibiliCommentReplies({
          aid,
          root: rpid,
          page,
          pageSize: 15,
          upMid,
        });
        setSubReplies((prev) => {
          const curr = prev[rpid];
          const existing = append ? (curr?.items ?? []) : [];
          const seen = new Set(existing.map((c) => c.rpid));
          const merged = [
            ...existing,
            ...res.items.filter((c) => !seen.has(c.rpid)),
          ];
          return {
            ...prev,
            [rpid]: {
              expanded: true,
              loading: false,
              error: null,
              items: merged,
              page: res.page,
              totalCount: res.totalCount || item.replyCount,
              hasMore: res.hasMore,
            },
          };
        });
      } catch (reason) {
        setSubReplies((prev) => {
          const curr = prev[rpid];
          return {
            ...prev,
            [rpid]: {
              expanded: true,
              loading: false,
              error: errorText(reason, '加载楼中楼回复失败'),
              items: curr?.items ?? item.previewReplies,
              page: curr?.page ?? 0,
              totalCount: curr?.totalCount ?? item.replyCount,
              hasMore: curr?.hasMore ?? false,
            },
          };
        });
      }
    },
    [aid, upMid],
  );

  const handleExpandReplies = useCallback(
    (item: BiliCommentItem) => {
      void fetchSubRepliesPage(item, 1, false);
    },
    [fetchSubRepliesPage],
  );

  const handleLoadMoreReplies = useCallback(
    (item: BiliCommentItem) => {
      const curr = subReplies[item.rpid];
      const nextPage = (curr?.page ?? 1) + 1;
      void fetchSubRepliesPage(item, nextPage, true);
    },
    [subReplies, fetchSubRepliesPage],
  );

  const handleCollapseReplies = useCallback((rpid: string) => {
    setSubReplies((prev) => {
      const curr = prev[rpid];
      if (!curr) return prev;
      return {
        ...prev,
        [rpid]: { ...curr, expanded: false },
      };
    });
  }, []);

  const allDisplayed = useMemo(
    () => [...topComments, ...items],
    [topComments, items],
  );

  return (
    <div className="bili-comments-panel" aria-label="Bilibili 视频评论区">
      <div className="bili-comments-toolbar">
        <span className="bili-comments-count">
          {totalCount > 0 ? `${totalCount.toLocaleString()} 条评论` : '评论区'}
        </span>
        <div className="bili-comments-controls">
          <div
            className="bili-comments-sort"
            role="group"
            aria-label="评论排序"
          >
            <button
              type="button"
              className={`bili-comments-sort-btn${mode === 'hot' ? ' is-active' : ''}`}
              aria-pressed={mode === 'hot'}
              onClick={() => setMode('hot')}
            >
              最热
            </button>
            <button
              type="button"
              className={`bili-comments-sort-btn${mode === 'latest' ? ' is-active' : ''}`}
              aria-pressed={mode === 'latest'}
              onClick={() => setMode('latest')}
            >
              最新
            </button>
          </div>
          <button
            type="button"
            className="bili-comments-refresh-btn"
            disabled={loading}
            onClick={() => void loadFirstPage(bvid, mode, true)}
            title="刷新评论"
            aria-label="刷新评论"
          >
            <RefreshIcon />
          </button>
        </div>
      </div>

      <div ref={listRef} className="bili-comments-scroll">
        {loading && allDisplayed.length === 0 && (
          <div className="bili-comments-status" role="status">
            正在加载 B 站评论…
          </div>
        )}

        {error && allDisplayed.length === 0 && (
          <div className="bili-comments-status is-error" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="bili-comments-more-btn"
              onClick={() => void loadFirstPage(bvid, mode, true)}
            >
              重试
            </button>
          </div>
        )}

        {!loading && !error && allDisplayed.length === 0 && (
          <div className="bili-comments-status">暂无评论</div>
        )}

        {allDisplayed.map((comment) => (
          <CommentCard
            key={comment.rpid}
            item={comment}
            nowMs={nowMs}
            subState={subReplies[comment.rpid]}
            onExpandReplies={handleExpandReplies}
            onLoadMoreReplies={handleLoadMoreReplies}
            onCollapseReplies={handleCollapseReplies}
            onPreviewImage={setPreviewSrc}
          />
        ))}

        {error && allDisplayed.length > 0 && (
          <div className="bili-comments-footer-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="bili-comment-link-btn"
              onClick={() => void handleLoadMore()}
            >
              重试
            </button>
          </div>
        )}

        {allDisplayed.length > 0 && (
          <div className="bili-comments-footer">
            {!isEnd && nextCursor ? (
              <button
                type="button"
                className="bili-comments-more-btn"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
              >
                {loadingMore ? '加载更多评论…' : '加载更多评论'}
              </button>
            ) : !loggedIn && totalCount > allDisplayed.length ? (
              <p className="bili-comments-hint">
                未登录状态仅展示部分热评；在播放器「设置」中扫码登录 B
                站可浏览完整评论。
              </p>
            ) : (
              <span className="bili-comments-end">已加载全部评论</span>
            )}
          </div>
        )}
      </div>

      {previewSrc &&
        createPortal(
          <div
            className="bili-comment-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label="评论配图预览"
            onClick={() => setPreviewSrc(null)}
          >
            <img
              src={previewSrc}
              alt="评论配图大图"
              referrerPolicy="no-referrer"
              onClick={(event) => event.stopPropagation()}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
