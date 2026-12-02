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
export type FeedHomeWindow = 'today' | 'week' | 'month';

export interface FeedHomeRules {
  interests: string;
  mutes: string;
}

export interface FeedHomeRequest extends FeedHomeRules {
  today: number;
  week: number;
  month: number;
  boundaries: number[];
  window: FeedHomeWindow;
}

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

export function readFeedHomeRules(): FeedHomeRules {
  try {
    const value = JSON.parse(localStorage.getItem(rulesKey) ?? '{}');
    if (typeof value.interests === 'string' && typeof value.mutes === 'string')
      return { interests: value.interests, mutes: value.mutes };
  } catch {
    // Recover from older or invalid local settings.
  }
  return { interests: '', mutes: '' };
}

export function saveFeedHomeRules(value: FeedHomeRules): void {
  localStorage.setItem(rulesKey, JSON.stringify(value));
}

export function getFeedHomeDates(
  now: Date,
): Pick<FeedHomeRequest, 'today' | 'week' | 'month' | 'boundaries'> {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const midnight = (dayOfMonth: number) =>
    Math.floor(new Date(year, month, dayOfMonth).getTime() / 1000);
  return {
    today: midnight(day),
    week: midnight(day - ((now.getDay() + 6) % 7)),
    month: midnight(1),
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
