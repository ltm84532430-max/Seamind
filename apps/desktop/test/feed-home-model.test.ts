import { describe, expect, it } from 'vitest';
import {
  getFeedHomeDates,
  hasFeedCover,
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
});
