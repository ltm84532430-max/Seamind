import { describe, expect, it, vi } from 'vitest';
import {
  clampFeedHomeColumns,
  DEFAULT_FEED_HOME_COLUMNS,
  feedHomeDensityForColumns,
  feedHomeFallback,
  filterCoverItems,
  getFeedHomeDates,
  hasFeedCover,
  MAX_FEED_HOME_COLUMNS,
  MIN_FEED_HOME_COLUMNS,
  readFeedHomeRules,
  resolveFeedHomeLayout,
  saveFeedHomeRules,
} from '../src/feed/feed-home-model';
import type { FeedHomeItem } from '../src/feed/feed-home-model';
import type { FeedArticle } from '../src/feed/types';

describe('RSS home', () => {
  it('uses local calendar months, Monday weeks and 14 consecutive day buckets', () => {
    const date = new Date(2026, 11, 2, 15, 30);
    const result = getFeedHomeDates(date);
    expect(result.today).toBe(new Date(2026, 11, 2).getTime() / 1000);
    expect(result.week).toBe(new Date(2026, 10, 30).getTime() / 1000);
    expect(result.month).toBe(new Date(2026, 11, 1).getTime() / 1000);
    expect(result.boundaries).toHaveLength(15);
    expect(result.boundaries[13]).toBe(result.today);
    expect(result.boundaries[14]).toBe(new Date(2026, 11, 3).getTime() / 1000);
  });

  it('includes the previous weekend on Mondays and crosses calendar years', () => {
    const monday = getFeedHomeDates(new Date(2026, 11, 21, 18, 45));
    expect(monday.week).toBe(monday.today);
    expect(monday.last7Days).toBe(new Date(2026, 11, 15).getTime() / 1000);
    expect(monday.last7Days).toBe(monday.boundaries[7]);
    expect(monday.last30Days).toBe(new Date(2026, 10, 22).getTime() / 1000);
    const january = getFeedHomeDates(new Date(2027, 0, 1));
    expect(january.month).toBe(january.today);
    expect(january.last7Days).toBe(new Date(2026, 11, 26).getTime() / 1000);
    expect(january.last30Days).toBe(new Date(2026, 11, 3).getTime() / 1000);
  });

  it('falls back to the last seven days first, including at a month boundary', () => {
    const empty = { today: 0, week: 0, month: 0, last7Days: 0, last30Days: 0 };
    expect(feedHomeFallback(empty)).toBeUndefined();
    const older = { ...empty, last30Days: 5 };
    expect(feedHomeFallback(older)).toBe('last30Days');
    expect(feedHomeFallback({ ...older, month: 1 })).toBe('month');
    const recent = { ...older, last7Days: 3 };
    expect(feedHomeFallback(recent)).toBe('last7Days');
    expect(feedHomeFallback({ ...recent, today: 1 })).toBeUndefined();
  });

  it('loads legacy rules with all articles visible and remembers a cover-only preference', () => {
    const legacy = { interests: '科技', mutes: '广告' };
    let saved = JSON.stringify(legacy);
    vi.stubGlobal('localStorage', {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      },
    });
    try {
      expect(readFeedHomeRules()).toEqual({ ...legacy, requireCover: false });
      saveFeedHomeRules({ ...legacy, requireCover: true });
      expect(readFeedHomeRules()).toEqual({ ...legacy, requireCover: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('chooses cards at 50 percent cover coverage and preserves explicit layouts', () => {
    const item = (imageUrl: string | null): FeedHomeItem => ({
      article: { imageUrl } as FeedArticle,
      score: 0,
      why: [],
    });
    const cover = item('https://example.com/cover.png');
    const empty = item(null);
    expect(resolveFeedHomeLayout('auto', [cover, empty])).toBe('cards');
    expect(resolveFeedHomeLayout('auto', [cover, empty, empty])).toBe(
      'headlines',
    );
    expect(resolveFeedHomeLayout('mosaic', [empty])).toBe('mosaic');
    expect(hasFeedCover('file:///private')).toBe(false);
  });

  it('filters out articles without valid covers or with broken cover images', () => {
    const mk = (id: string, imageUrl: string | null): FeedHomeItem => ({
      article: { id, imageUrl } as FeedArticle,
      score: 1,
      why: [],
    });
    const items = [
      mk('a', 'https://cdn.example.com/1.jpg'),
      mk('b', null),
      mk('c', ''),
      mk('d', 'file:///local.png'),
      mk('e', 'https://cdn.example.com/broken.jpg'),
    ];
    expect(filterCoverItems(items).map((x) => x.article.id)).toEqual([
      'a',
      'e',
    ]);
    expect(
      filterCoverItems(items, new Set(['e'])).map((x) => x.article.id),
    ).toEqual(['a']);
  });

  it('clamps cover column counts to 2..8 with default 4 and maps density tiers', () => {
    expect(DEFAULT_FEED_HOME_COLUMNS).toBe(4);
    expect(MIN_FEED_HOME_COLUMNS).toBe(2);
    expect(MAX_FEED_HOME_COLUMNS).toBe(8);
    expect(clampFeedHomeColumns(1)).toBe(2);
    expect(clampFeedHomeColumns(4)).toBe(4);
    expect(clampFeedHomeColumns(8)).toBe(8);
    expect(clampFeedHomeColumns(12)).toBe(8);
    expect(clampFeedHomeColumns(Number.NaN)).toBe(4);

    expect(feedHomeDensityForColumns(4)).toBe('normal');
    expect(feedHomeDensityForColumns(6)).toBe('compact');
    expect(feedHomeDensityForColumns(8)).toBe('dense');
  });
});
