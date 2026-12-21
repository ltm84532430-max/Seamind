import { describe, expect, it } from 'vitest';
import {
  clampFeedHomeColumns,
  DEFAULT_FEED_HOME_COLUMNS,
  feedHomeDensityForColumns,
  filterCoverItems,
  getFeedHomeDates,
  hasFeedCover,
  MAX_FEED_HOME_COLUMNS,
  MIN_FEED_HOME_COLUMNS,
  resolveFeedHomeLayout,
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
