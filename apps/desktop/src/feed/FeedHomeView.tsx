import { useWorkspacePhase } from '../performance/lifecycle/use-workspace-runtime';
import { useEffect, useRef, useState } from 'react';
import { feedApi } from './feed-api';
import {
  feedHomeLayouts,
  getFeedHomeDates,
  hasFeedCover,
  resolveFeedHomeLayout,
  saveFeedHomeRules,
} from './feed-home-model';
import type {
  FeedHomeItem,
  FeedHomeLayout,
  FeedHomeRules,
  FeedHomeSnapshot,
  FeedHomeWindow,
} from './feed-home-model';
import type { FeedArticle, FeedOverview } from './types';

const ranges = { today: '今日', week: '本周', month: '本月' } as const;
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long',
});
const clockFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const shortDate = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
});
const emptyHeadlines = [
  '留一点时间，读一篇值得读的文章。',
  '从常读的来源开始，找一个值得追下去的问题。',
  '每天多了解一件事，就已经很好。',
];

function CoverFallback({ title }: { title: string }) {
  let hash = 0;
  for (const character of title)
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return (
    <span
      className="feed-home-cover-fallback"
      data-tone={hash % 5}
      aria-hidden="true"
    >
      {Array.from(title.trim())[0]?.toUpperCase() || '文'}
    </span>
  );
}

function HomeCover({ title, url }: { title: string; url?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className="feed-home-cover">
      {hasFeedCover(url) && url !== failedUrl ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <CoverFallback title={title} />
      )}
    </span>
  );
}

function ArticleCard({
  item,
  onOpen,
}: {
  item: FeedHomeItem;
  onOpen(article: FeedArticle): void;
}) {
  const { article, why } = item;
  return (
    <button
      type="button"
      className="feed-home-card"
      onClick={() => onOpen(article)}
    >
      <HomeCover title={article.title} url={article.imageUrl} />
      <span className="feed-home-card-text">
        <span className="feed-home-source">{article.channelTitle}</span>
        <strong>{article.title}</strong>
        {article.summary && (
          <span className="feed-home-summary">{article.summary}</span>
        )}
        <span className="feed-home-why" title={why.join(' · ')}>
          {why.join(' · ')}
        </span>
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
        .validateHomeRules(draft)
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

  const edit = (field: keyof FeedHomeRules, value: string) => {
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
  rules,
  range,
  onChangeRules,
  onChangeRange,
  onOpenArticle,
  onOpenChannel,
  onRefresh,
  refreshing,
}: {
  overview: FeedOverview | null;
  rules: FeedHomeRules;
  range: FeedHomeWindow;
  onChangeRules(rules: FeedHomeRules): void;
  onChangeRange(range: FeedHomeWindow): void;
  onOpenArticle(article: FeedArticle): void;
  onOpenChannel(id: string): void;
  onRefresh(): void;
  refreshing: boolean;
}) {
  const [now, setNow] = useState(() => new Date());
  const [editingRules, setEditingRules] = useState(false);
  const ruleOpener = useRef<HTMLButtonElement>(null);
  const [snapshot, setSnapshot] = useState<FeedHomeSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [layoutError, setLayoutError] = useState('');
  const [savingLayouts, setSavingLayouts] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [revision, setRevision] = useState(0);
  const savedLayouts = useRef(new Map<string, FeedHomeLayout>());
  const localDay = now.toDateString();

  const viewActive = useWorkspacePhase('feed') === 'active';
  useEffect(() => {
    if (!viewActive) return;
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, [viewActive]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void feedApi
      .getHome({ ...getFeedHomeDates(new Date()), ...rules, window: range })
      .then((value) => {
        if (active)
          setSnapshot({
            ...value,
            bands: value.bands.map((band) => ({
              ...band,
              layout: savedLayouts.current.get(band.category) ?? band.layout,
            })),
          });
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [localDay, overview, range, rules, revision]);

  const pinned = (overview?.channels ?? [])
    .filter((channel) => channel.pinned)
    .sort(
      (left, right) =>
        (right.pinnedAt ?? 0) - (left.pinnedAt ?? 0) ||
        left.title.localeCompare(right.title),
    );
  const trendMax = Math.max(
    1,
    ...(snapshot?.trend.map((bucket) => bucket.count) ?? []),
  );
  const headline = snapshot?.headline;
  const archiveUntil = snapshot?.archiveUntil;
  const dismissRules = () => {
    setEditingRules(false);
    requestAnimationFrame(() => ruleOpener.current?.focus());
  };
  const saveLayout = async (category: string, layout: FeedHomeLayout) => {
    setSavingLayouts((previous) => new Set(previous).add(category));
    setLayoutError('');
    try {
      await feedApi.setHomeLayout(category, layout);
      savedLayouts.current.set(category, layout);
      setSnapshot(
        (previous) =>
          previous && {
            ...previous,
            bands: previous.bands.map((band) =>
              band.category === category ? { ...band, layout } : band,
            ),
          },
      );
    } catch (reason) {
      setLayoutError(String(reason));
    } finally {
      setSavingLayouts((previous) => {
        const next = new Set(previous);
        next.delete(category);
        return next;
      });
    }
  };

  return (
    <main className="feed-home-scroll" aria-labelledby="feed-home-title">
      <div className="feed-home-content">
        <header className="feed-home-header">
          <div>
            <h1 id="feed-home-title">今日简报</h1>
            <time dateTime={now.toISOString()}>
              {dateFormat.format(now)} · {clockFormat.format(now)}
            </time>
          </div>
          <button
            ref={ruleOpener}
            type="button"
            className="feed-action-btn"
            onClick={() => setEditingRules(true)}
          >
            简报偏好
          </button>
        </header>

        <div className="feed-home-at-a-glance">
          <section className="feed-home-lead" aria-label="今日头条">
            <span className="feed-home-label">今日头条</span>
            {headline ? (
              <ArticleCard item={headline} onOpen={onOpenArticle} />
            ) : (
              !loading &&
              !error && (
                <p>
                  {emptyHeadlines[(now.getDate() - 1) % emptyHeadlines.length]}
                </p>
              )
            )}
          </section>
          <section className="feed-home-trend" aria-label="14 天更新趋势">
            <h2>14 天更新趋势</h2>
            {snapshot && (
              <ol>
                {snapshot.trend.map(({ start, count }) => {
                  const label = shortDate.format(start * 1000);
                  return (
                    <li key={start} title={label + ' · ' + count + ' 篇'}>
                      <span className="feed-home-trend-label">
                        {label} {count} 篇
                      </span>
                      <span
                        className="feed-home-trend-bar"
                        data-empty={count === 0}
                        style={{
                          height: Math.max(2, (count / trendMax) * 100) + '%',
                        }}
                      />
                    </li>
                  );
                })}
              </ol>
            )}
            {snapshot && (
              <div className="feed-home-trend-dates">
                <span>
                  {shortDate.format((snapshot.trend[0]?.start ?? 0) * 1000)}
                </span>
                <span>今天</span>
              </div>
            )}
          </section>
        </div>

        {overview && (
          <section className="feed-home-pins" aria-label="置顶订阅">
            <span className="feed-home-label">置顶订阅</span>
            {pinned.length === 0 && (
              <span className="feed-home-pin-empty">
                在订阅源的右键菜单中选择「置顶此源」。
              </span>
            )}
            {pinned.map((channel) => (
              <button
                type="button"
                key={channel.id}
                className="feed-action-btn"
                onClick={() => onOpenChannel(channel.id)}
              >
                {channel.title}
              </button>
            ))}
          </section>
        )}

        <div className="feed-home-range" role="group" aria-label="简报日期范围">
          {Object.entries(ranges).map(([key, text]) => (
            <button
              type="button"
              key={key}
              className="feed-action-btn"
              aria-pressed={range === key}
              onClick={() => onChangeRange(key as FeedHomeWindow)}
            >
              {text}{' '}
              <span>{snapshot?.counts[key as FeedHomeWindow] ?? '—'}</span>
            </button>
          ))}
        </div>
        {loading && (
          <p role="status" className="feed-home-feedback">
            正在整理{ranges[range]}简报…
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
              onClick={() => setRevision((current) => current + 1)}
            >
              重试
            </button>
          </div>
        )}
        {layoutError && (
          <p role="alert" className="feed-home-feedback feed-phase-error">
            {layoutError}
          </p>
        )}
        {!loading &&
          !error &&
          snapshot &&
          (archiveUntil || snapshot.bands.length === 0) && (
            <div className="feed-home-empty">
              <p role="status">
                {archiveUntil
                  ? '今日、本周和本月暂无新稿。'
                  : `${ranges[range]}暂无文章。`}
              </p>
              <button
                type="button"
                className="feed-action-btn"
                onClick={onRefresh}
                disabled={refreshing}
              >
                {refreshing ? '正在刷新…' : '刷新订阅'}
              </button>
            </div>
          )}
        {!loading && !error && archiveUntil && (
          <header className="feed-home-archive">
            <h2>历史简报</h2>
            <span>
              截至 {dateFormat.format(archiveUntil * 1000)} 的最近 7 天
            </span>
          </header>
        )}
        {!loading &&
          !error &&
          snapshot?.bands.map((band) => (
            <section className="feed-home-band" key={band.category}>
              <header>
                <h2>{band.category}</h2>
                <label>
                  版式{' '}
                  <select
                    value={band.layout}
                    disabled={savingLayouts.has(band.category)}
                    aria-label={band.category + '简报版式'}
                    onChange={(event) =>
                      void saveLayout(
                        band.category,
                        event.target.value as FeedHomeLayout,
                      )
                    }
                  >
                    {Object.entries(feedHomeLayouts).map(([layout, title]) => (
                      <option key={layout} value={layout}>
                        {layout === 'auto' && band.layout === 'auto'
                          ? `自动 · ${feedHomeLayouts[resolveFeedHomeLayout('auto', band.items)]}`
                          : title}
                      </option>
                    ))}
                  </select>
                </label>
              </header>
              <div
                className="feed-home-band-grid"
                data-layout={resolveFeedHomeLayout(band.layout, band.items)}
              >
                {band.items.map((item) => (
                  <ArticleCard
                    item={item}
                    key={item.article.id}
                    onOpen={onOpenArticle}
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
