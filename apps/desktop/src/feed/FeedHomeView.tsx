import { useWorkspacePhase } from '../performance/lifecycle/use-workspace-runtime';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { feedApi, type FeedRefreshProgress } from './feed-api';
import {
  clampFeedHomeColumns,
  feedHomeDensityForColumns,
  feedHomeFallback,
  feedHomeRanges as ranges,
  filterCoverItems,
  getFeedHomeDates,
  hasFeedCover,
  MAX_FEED_HOME_COLUMNS,
  MIN_FEED_HOME_COLUMNS,
  readFeedHomeColumns,
  saveFeedHomeColumns,
  saveFeedHomeRules,
} from './feed-home-model';
import type {
  FeedHomeItem,
  FeedHomeRules,
  FeedHomeSnapshot,
  FeedHomeWindow,
} from './feed-home-model';
import type { FeedArticle, FeedOverview } from './types';

const rangeKeys = Object.keys(ranges) as FeedHomeWindow[];
const publicationFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'long',
  timeStyle: 'medium',
});
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});
const shortDate = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
});

function ArticleCard({
  item,
  density,
  coverBroken,
  onOpen,
  onCoverBroken,
}: {
  item: FeedHomeItem;
  density: 'normal' | 'compact' | 'dense';
  coverBroken: boolean;
  onOpen(article: FeedArticle): void;
  onCoverBroken(articleId: string): void;
}) {
  const { article, why } = item;
  const unread = article.readStatus === 'unread';
  const timeText = why[0] ?? '';
  const published = publicationFormat.format(article.publishedAt * 1000);
  const cover =
    !coverBroken && hasFeedCover(article.imageUrl) ? article.imageUrl : null;
  const marker = unread && (
    <span className="feed-home-unread-dot" aria-label="未读" />
  );

  return (
    <button
      type="button"
      className={`feed-home-card${unread ? ' is-unread' : ''}${cover ? '' : ' is-text'}`}
      onClick={() => onOpen(article)}
      title={`${article.title}\n${article.channelTitle} · ${published} 发布`}
    >
      {cover && (
        <span className="feed-home-cover">
          <img
            src={cover}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => onCoverBroken(article.id)}
          />
          {marker}
        </span>
      )}
      <span className="feed-home-card-text">
        <span className="feed-home-card-meta">
          {!cover && marker}
          <span className="feed-home-source">{article.channelTitle}</span>
          <span className="feed-home-time" title={published}>
            {timeText || published}
          </span>
        </span>
        <strong>{article.title}</strong>
        {(!cover || density === 'normal') && article.summary && (
          <span className="feed-home-summary">{article.summary}</span>
        )}
      </span>
    </button>
  );
}

function RuleDrawer({
  initial,
  onClose,
  onApply,
}: {
  initial: FeedHomeRules;
  onClose(): void;
  onApply(rules: FeedHomeRules): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(initial);
  const [validated, setValidated] = useState<FeedHomeRules | null>(null);
  const [error, setError] = useState('');
  const isValidated = validated === draft;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void feedApi
        .validateHomeRules({ interests: draft.interests, mutes: draft.mutes })
        .then(() => {
          if (!active) return;
          setValidated(draft);
          setError('');
        })
        .catch((reason) => {
          if (!active) return;
          setError(String(reason));
        });
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [draft]);

  const edit = (field: 'interests' | 'mutes', value: string) => {
    setError('');
    setDraft((previous) => ({ ...previous, [field]: value }));
  };

  return (
    <dialog
      ref={dialog}
      className="feed-home-drawer"
      aria-labelledby="feed-home-rules-heading"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form
        className="feed-home-rules"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isValidated) return;
          try {
            saveFeedHomeRules(draft);
            onApply(draft);
          } catch {
            setError('无法保存本地设置，请重试。');
          }
        }}
      >
        <header>
          <h2 id="feed-home-rules-heading">简报偏好</h2>
          <button type="button" className="feed-action-btn" onClick={onClose}>
            关闭
          </button>
        </header>
        <label className="feed-home-cover-option">
          <input
            type="checkbox"
            checked={draft.requireCover === true}
            onChange={(event) =>
              setDraft({ ...draft, requireCover: event.target.checked })
            }
          />
          仅显示有封面的文章
        </label>
        <p>每行一个关键词。可用 /表达式/ 或 /表达式/i，i 表示忽略大小写。</p>
        <label>
          关注词{' '}
          <textarea
            value={draft.interests}
            rows={7}
            maxLength={16384}
            onChange={(event) => edit('interests', event.target.value)}
            placeholder={'大模型\n/agent\\s+benchmark/i'}
          />
        </label>
        <label>
          静音词{' '}
          <textarea
            value={draft.mutes}
            rows={7}
            maxLength={16384}
            onChange={(event) => edit('mutes', event.target.value)}
            placeholder="命中的文章会在简报中降序显示"
          />
        </label>
        {error && (
          <p role="alert" className="feed-phase-error">
            {error}
          </p>
        )}
        <button
          className="feed-primary-btn"
          type="submit"
          disabled={!isValidated}
        >
          保存偏好
        </button>
      </form>
    </dialog>
  );
}

export function FeedHomeView({
  overview,
  homeRevision,
  rules,
  range,
  onChangeRules,
  onChangeRange,
  onOpenArticle,
  onOpenChannel,
  onRefresh,
  onCancelRefresh,
  onOpenShortcuts,
  refreshing,
  refreshProgress,
}: {
  overview: FeedOverview | null;
  homeRevision: number;
  rules: FeedHomeRules;
  range: FeedHomeWindow;
  onChangeRules(rules: FeedHomeRules): void;
  onChangeRange(range: FeedHomeWindow): void;
  onOpenArticle(article: FeedArticle): void;
  onOpenChannel(id: string): void;
  onRefresh(): void;
  onCancelRefresh?: () => void;
  onOpenShortcuts?: () => void;
  refreshing: boolean;
  refreshProgress?: FeedRefreshProgress | null;
}) {
  const [now, setNow] = useState(() => new Date());
  const [columns, setColumns] = useState<number>(() => readFeedHomeColumns());
  const [editingRules, setEditingRules] = useState(false);
  const ruleOpener = useRef<HTMLButtonElement>(null);
  const userPickedRangeRef = useRef(false);
  const [result, setResult] = useState<{
    snapshot: FeedHomeSnapshot;
    range: FeedHomeWindow;
    rules: FeedHomeRules;
    localDay: string;
  } | null>(null);
  const [brokenCoverIds, setBrokenCoverIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const localDay = now.toDateString();
  const dates = useMemo(() => getFeedHomeDates(now), [now]);
  // Counts and the 14-day trend apply to every range. Only reuse cards for
  // the requested period so rapid switches never show the previous period.
  const overviewData =
    result?.rules === rules && result.localDay === localDay
      ? result.snapshot
      : null;
  const snapshot = result?.range === range ? overviewData : null;

  const viewActive = useWorkspacePhase('feed') === 'active';
  useEffect(() => {
    if (!viewActive) return;
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [viewActive]);

  useEffect(() => {
    let active = true;
    setError('');
    void feedApi
      .getHome({
        ...getFeedHomeDates(new Date()),
        ...rules,
        window: range,
        requireCover: rules.requireCover === true,
      })
      .then((value) => {
        if (!active) return;
        const fallback = feedHomeFallback(value.counts);
        if (range === 'today' && !userPickedRangeRef.current && fallback) {
          onChangeRange(fallback);
          return;
        }
        setResult({ snapshot: value, range, rules, localDay });
        setBrokenCoverIds(new Set());
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [localDay, homeRevision, range, rules, revision, onChangeRange]);

  const handleColumnsChange = useCallback((nextValue: number) => {
    const clamped = clampFeedHomeColumns(nextValue);
    setColumns(clamped);
    saveFeedHomeColumns(clamped);
  }, []);

  const handleCoverBroken = useCallback((articleId: string) => {
    setBrokenCoverIds((prev) => {
      if (prev.has(articleId)) return prev;
      const next = new Set(prev);
      next.add(articleId);
      return next;
    });
  }, []);

  const pinned = useMemo(
    () =>
      (overview?.channels ?? [])
        .filter((channel) => channel.pinned)
        .sort(
          (left, right) =>
            (right.pinnedAt ?? 0) - (left.pinnedAt ?? 0) ||
            left.title.localeCompare(right.title),
        ),
    [overview],
  );

  const visibleBands = useMemo(() => {
    if (!snapshot) return [];
    if (!rules.requireCover) return snapshot.bands;
    return snapshot.bands
      .map((band) => ({
        ...band,
        items: filterCoverItems(band.items, brokenCoverIds),
      }))
      .filter((band) => band.items.length > 0);
  }, [snapshot, brokenCoverIds, rules.requireCover]);

  const shownCount = visibleBands.reduce(
    (total, band) => total + band.items.length,
    0,
  );
  const totalCount = snapshot?.counts[range] ?? 0;
  const trendMax = Math.max(
    1,
    ...(overviewData?.trend.map((bucket) => bucket.count) ?? []),
  );
  const archiveUntil = snapshot?.archiveUntil;
  const density = feedHomeDensityForColumns(columns);
  const gridStyle = useMemo(
    () => ({ '--feed-home-cols': String(columns) }) as CSSProperties,
    [columns],
  );

  const dismissRules = () => {
    setEditingRules(false);
    requestAnimationFrame(() => ruleOpener.current?.focus());
  };

  const selectRangeManually = useCallback(
    (nextRange: FeedHomeWindow) => {
      userPickedRangeRef.current = true;
      onChangeRange(nextRange);
    },
    [onChangeRange],
  );

  const isInitialLoading = !snapshot && !error;
  const refreshLabel = refreshing
    ? refreshProgress && refreshProgress.total > 0
      ? `刷新中 ${refreshProgress.done}/${refreshProgress.total}`
      : '刷新中…'
    : '刷新';

  return (
    <main className="feed-home-scroll" aria-label="订阅图文简报">
      <div className="feed-home-content">
        <div className="feed-home-toolbar">
          <div className="feed-home-toolbar-left">
            <div
              className="feed-home-range"
              role="group"
              aria-label="简报日期范围"
            >
              {rangeKeys.map((key) => (
                <button
                  type="button"
                  key={key}
                  className="feed-home-range-btn"
                  aria-pressed={range === key}
                  title={`${dateFormat.format(dates[key] * 1000)} 00:00 至今发布的文章 · 数量已去重`}
                  onClick={() => selectRangeManually(key)}
                >
                  {ranges[key]}
                  <span>{overviewData?.counts[key] ?? '—'}</span>
                </button>
              ))}
            </div>

            {shownCount > 0 && shownCount < totalCount && (
              <span
                className="feed-home-label"
                title="按分类精选展示，点击左侧「全部文章」或任意分类可展开阅读。"
              >
                已展示 {shownCount} / {totalCount} 篇
              </span>
            )}

            {pinned.length > 0 && (
              <div className="feed-home-pins" aria-label="置顶订阅">
                <span className="feed-home-label">置顶</span>
                {pinned.map((channel) => (
                  <button
                    type="button"
                    key={channel.id}
                    className="feed-home-pin-chip"
                    onClick={() => onOpenChannel(channel.id)}
                  >
                    {channel.title}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="feed-home-toolbar-right">
            <label
              className="feed-home-cols-control"
              title={`调整每行显示的文章数（${MIN_FEED_HOME_COLUMNS}–${MAX_FEED_HOME_COLUMNS}）`}
            >
              <span className="feed-home-cols-label">
                每行 <b>{columns}</b> 列
              </span>
              <input
                type="range"
                min={MIN_FEED_HOME_COLUMNS}
                max={MAX_FEED_HOME_COLUMNS}
                step={1}
                value={columns}
                aria-label="每行显示文章数量"
                onChange={(event) =>
                  handleColumnsChange(Number(event.target.value))
                }
              />
            </label>

            {overviewData && overviewData.trend.length > 0 && (
              <div
                className="feed-home-sparkline"
                aria-label="近 14 天文章更新趋势"
                title={
                  rules.requireCover
                    ? '近 14 天有封面文章更新趋势'
                    : '近 14 天文章更新趋势'
                }
              >
                <ol>
                  {overviewData.trend.map(({ start, count }) => {
                    const label = shortDate.format(start * 1000);
                    return (
                      <li key={start} title={`${label} · ${count} 篇`}>
                        <span
                          className="feed-home-trend-bar"
                          data-empty={count === 0}
                          style={{
                            height:
                              Math.max(12, (count / trendMax) * 100) + '%',
                          }}
                        />
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            <span className="feed-home-refresh-group">
              <button
                type="button"
                className="feed-home-tool-btn"
                onClick={onRefresh}
                disabled={refreshing}
                title="按「置顶源 → 图文文章源 → 其余源」优先级并发刷新"
              >
                {refreshLabel}
              </button>
              {refreshing && onCancelRefresh && (
                <button
                  type="button"
                  className="feed-home-stop-btn"
                  onClick={onCancelRefresh}
                  title="立即停止剩余订阅源刷新"
                >
                  停止
                </button>
              )}
            </span>
            <button
              ref={ruleOpener}
              type="button"
              className="feed-home-tool-btn"
              onClick={() => setEditingRules(true)}
            >
              简报偏好{rules.requireCover ? ' · 仅有图' : ''}
            </button>
            {onOpenShortcuts && (
              <button
                type="button"
                className="feed-home-tool-btn feed-home-help-btn"
                onClick={onOpenShortcuts}
                title="查看 RSS 快捷键 (?)"
                aria-label="快捷键"
              >
                ?
              </button>
            )}
          </div>
        </div>

        {isInitialLoading && (
          <p role="status" className="feed-home-feedback">
            正在整理{ranges[range]}图文简报…
          </p>
        )}

        {error && (
          <div className="feed-home-feedback">
            <p role="alert" className="feed-phase-error">
              {error}
            </p>
            <button
              type="button"
              className="feed-action-btn"
              onClick={() => {
                setBrokenCoverIds(new Set());
                setRevision((current) => current + 1);
              }}
            >
              重试
            </button>
          </div>
        )}

        {!isInitialLoading &&
          !error &&
          snapshot &&
          visibleBands.length === 0 && (
            <div className="feed-home-empty">
              <p role="status">
                {archiveUntil ? '近期' : ranges[range]}
                {rules.requireCover
                  ? '暂无可显示封面的文章。可在简报偏好中关闭「仅显示有封面的文章」。'
                  : '暂无文章。'}
              </p>
              <div className="feed-home-empty-actions">
                {rangeKeys
                  .filter((key) => key !== range && snapshot.counts[key] > 0)
                  .map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="feed-home-tool-btn is-accent"
                      onClick={() => selectRangeManually(key)}
                    >
                      查看{ranges[key]} ({snapshot.counts[key]})
                    </button>
                  ))}
                <button
                  type="button"
                  className="feed-home-tool-btn"
                  onClick={onRefresh}
                  disabled={refreshing}
                >
                  {refreshLabel}
                </button>
                {refreshing && onCancelRefresh && (
                  <button
                    type="button"
                    className="feed-home-stop-btn"
                    onClick={onCancelRefresh}
                  >
                    停止刷新
                  </button>
                )}
              </div>
            </div>
          )}

        {!isInitialLoading &&
          !error &&
          archiveUntil &&
          visibleBands.length > 0 && (
            <header className="feed-home-archive">
              <h2>近期存档</h2>
              <span>
                截至 {dateFormat.format(archiveUntil * 1000)} 的最近 7 天
                {rules.requireCover ? '有图' : ''}文章
              </span>
            </header>
          )}

        {!isInitialLoading &&
          !error &&
          visibleBands.map((band) => (
            <section className="feed-home-band" key={band.category}>
              <header>
                <h2>{band.category}</h2>
                <span className="feed-home-band-count">
                  {band.items.length} 篇
                </span>
              </header>
              <div
                className="feed-home-band-grid"
                data-density={density}
                style={gridStyle}
              >
                {band.items.map((item) => (
                  <ArticleCard
                    item={item}
                    density={density}
                    coverBroken={brokenCoverIds.has(item.article.id)}
                    key={item.article.id}
                    onOpen={onOpenArticle}
                    onCoverBroken={handleCoverBroken}
                  />
                ))}
              </div>
            </section>
          ))}
      </div>

      {editingRules && (
        <RuleDrawer
          initial={rules}
          onClose={dismissRules}
          onApply={(value) => {
            onChangeRules(value);
            dismissRules();
          }}
        />
      )}
    </main>
  );
}
