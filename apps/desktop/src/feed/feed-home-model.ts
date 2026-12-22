import type { FeedArticle } from './types';

export const feedHomeLayouts = {
  auto: '自动',
  cards: '卡片',
  mosaic: '焦点拼贴',
  magazine: '杂志双栏',
  compact: '紧凑摘要',
  headlines: '纯标题榜',
} as const;

export type FeedHomeLayout = keyof typeof feedHomeLayouts;
export const feedHomeRanges = {
  today: '今日',
  last7Days: '近 7 天',
  week: '本周',
  month: '本月',
  last30Days: '近 30 天',
} as const;
export type FeedHomeWindow = keyof typeof feedHomeRanges;

export interface FeedHomeRules {
  interests: string;
  mutes: string;
  requireCover?: boolean;
}

export interface FeedHomeRequest
  extends FeedHomeRules, Record<FeedHomeWindow, number> {
  boundaries: number[];
  window: FeedHomeWindow;
}

export const MIN_FEED_HOME_COLUMNS = 2;
export const MAX_FEED_HOME_COLUMNS = 8;
export const DEFAULT_FEED_HOME_COLUMNS = 4;

export type FeedHomeDensity = 'normal' | 'compact' | 'dense';

export interface FeedHomeItem {
  article: FeedArticle;
  score: number;
  why: string[];
}

export interface FeedHomeSnapshot {
  counts: Record<FeedHomeWindow, number>;
  trend: { start: number; count: number }[];
  headline: FeedHomeItem | null;
  archiveUntil?: number | null;
  bands: { category: string; layout: FeedHomeLayout; items: FeedHomeItem[] }[];
}

const rulesKey = 'seamind:feed-home-rules';
const columnsKey = 'seamind:feed-home-columns';

export function clampFeedHomeColumns(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FEED_HOME_COLUMNS;
  return Math.max(
    MIN_FEED_HOME_COLUMNS,
    Math.min(MAX_FEED_HOME_COLUMNS, Math.round(value)),
  );
}

export function readFeedHomeColumns(): number {
  try {
    const raw = Number(localStorage.getItem(columnsKey));
    if (Number.isFinite(raw) && raw > 0) return clampFeedHomeColumns(raw);
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_FEED_HOME_COLUMNS;
}

export function saveFeedHomeColumns(columns: number): void {
  try {
    localStorage.setItem(columnsKey, String(clampFeedHomeColumns(columns)));
  } catch {
    // Ignore storage errors
  }
}

export function feedHomeDensityForColumns(columns: number): FeedHomeDensity {
  if (columns >= 7) return 'dense';
  if (columns >= 5) return 'compact';
  return 'normal';
}

export function filterCoverItems(
  items: readonly FeedHomeItem[],
  brokenIds?: ReadonlySet<string>,
): FeedHomeItem[] {
  return items.filter(
    ({ article }) =>
      hasFeedCover(article.imageUrl) && !brokenIds?.has(article.id),
  );
}

export function feedHomeFallback(
  counts: FeedHomeSnapshot['counts'],
): FeedHomeWindow | undefined {
  if (counts.today > 0) return;
  if (counts.last7Days > 0) return 'last7Days';
  if (counts.month > 0) return 'month';
  if (counts.last30Days > 0) return 'last30Days';
}

export function readFeedHomeRules(): FeedHomeRules {
  try {
    const value = JSON.parse(localStorage.getItem(rulesKey) ?? '{}');
    if (
      typeof value.interests === 'string' &&
      typeof value.mutes === 'string'
    ) {
      return {
        interests: value.interests,
        mutes: value.mutes,
        requireCover: value.requireCover === true,
      };
    }
  } catch {
    // Recover from older or invalid local settings.
  }
  return { interests: '', mutes: '', requireCover: false };
}

export function saveFeedHomeRules(value: FeedHomeRules): void {
  localStorage.setItem(rulesKey, JSON.stringify(value));
}

export function getFeedHomeDates(
  now: Date,
): Pick<FeedHomeRequest, FeedHomeWindow | 'boundaries'> {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const midnight = (dayOfMonth: number) =>
    Math.floor(new Date(year, month, dayOfMonth).getTime() / 1000);
  return {
    today: midnight(day),
    last7Days: midnight(day - 6),
    week: midnight(day - ((now.getDay() + 6) % 7)),
    month: midnight(1),
    last30Days: midnight(day - 29),
    boundaries: Array.from({ length: 15 }, (_, index) =>
      midnight(day - 13 + index),
    ),
  };
}

export function resolveFeedHomeLayout(
  layout: FeedHomeLayout,
  items: FeedHomeItem[],
): Exclude<FeedHomeLayout, 'auto'> {
  if (layout !== 'auto') return layout;
  return items.length &&
    items.filter(({ article }) => hasFeedCover(article.imageUrl)).length * 2 >=
      items.length
    ? 'cards'
    : 'headlines';
}

export function hasFeedCover(url?: string | null): url is string {
  if (!url) return false;
  try {
    return ['https:', 'http:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}
