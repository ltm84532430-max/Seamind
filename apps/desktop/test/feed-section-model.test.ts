import { describe, expect, it } from 'vitest';
import {
  buildSectionOverview,
  channelBelongsToSection,
  getOverviewSectionTotals,
} from '../src/feed/feed-section-model';
import type { FeedOverview } from '../src/feed/types';

function makeOverview(): FeedOverview {
  return {
    totalArticles: 10,
    totalUnread: 6,
    totalStarred: 3,
    totalAudios: 4,
    totalAudioUnread: 2,
    totalAudioStarred: 1,
    categories: [
      {
        name: '金融与量化',
        color: '#b4690e',
        channelCount: 2,
        unreadCount: 4,
        audioCount: 4,
        audioUnreadCount: 2,
      },
      {
        name: '技术博客',
        color: '#0f766e',
        channelCount: 1,
        unreadCount: 2,
        audioCount: 0,
        audioUnreadCount: 0,
      },
      {
        name: '新建播客组',
        color: '#246db2',
        channelCount: 0,
        unreadCount: 0,
        audioCount: 0,
        audioUnreadCount: 0,
      },
      {
        name: '新建文章组',
        color: '#6b4ad9',
        channelCount: 0,
        unreadCount: 0,
        audioCount: 0,
        audioUnreadCount: 0,
      },
    ],
    channels: [
      {
        id: 'pod-only',
        url: 'https://example.com/pod.xml',
        title: 'Pure Podcast',
        description: null,
        siteUrl: null,
        category: '金融与量化',
        icon: null,
        syncStatus: 'idle',
        errorMessage: null,
        lastSyncAt: 0,
        createdAt: 0,
        updatedAt: 0,
        totalCount: 3,
        unreadCount: 1,
        audioCount: 3,
        audioUnreadCount: 1,
      },
      {
        id: 'mixed',
        url: 'https://example.com/mixed.xml',
        title: 'Mixed Journal',
        description: null,
        siteUrl: null,
        category: '金融与量化',
        icon: null,
        syncStatus: 'idle',
        errorMessage: null,
        lastSyncAt: 0,
        createdAt: 0,
        updatedAt: 0,
        totalCount: 4,
        unreadCount: 3,
        audioCount: 1,
        audioUnreadCount: 1,
      },
      {
        id: 'doc-only',
        url: 'https://example.com/blog.xml',
        title: 'Tech Blog',
        description: null,
        siteUrl: null,
        category: '技术博客',
        icon: null,
        syncStatus: 'idle',
        errorMessage: null,
        lastSyncAt: 0,
        createdAt: 0,
        updatedAt: 0,
        totalCount: 3,
        unreadCount: 2,
        audioCount: 0,
        audioUnreadCount: 0,
      },
      {
        id: 'new-pod',
        url: 'https://example.com/new-pod.xml',
        title: 'New Empty Podcast',
        description: null,
        siteUrl: null,
        category: '金融与量化',
        icon: null,
        syncStatus: 'idle',
        errorMessage: null,
        lastSyncAt: 0,
        createdAt: 0,
        updatedAt: 0,
        totalCount: 0,
        unreadCount: 0,
        audioCount: 0,
        audioUnreadCount: 0,
      },
    ],
  };
}

describe('feed-section-model', () => {
  it('separates global document and podcast counters cleanly', () => {
    const overview = makeOverview();
    expect(getOverviewSectionTotals(overview, 'articles')).toEqual({
      all: 6,
      unread: 4,
      starred: 2,
    });
    expect(getOverviewSectionTotals(overview, 'podcasts')).toEqual({
      all: 4,
      unread: 2,
      starred: 1,
    });
  });

  it('splits pure, mixed, and empty hinted channels and categories by section', () => {
    const overview = makeOverview();
    const podHints = new Set(['new-pod']);
    const podCatHints = new Set(['新建播客组']);

    const articles = buildSectionOverview(
      overview,
      'articles',
      podHints,
      podCatHints,
    );
    expect(articles.channels.map((c) => c.id)).toEqual(['mixed', 'doc-only']);
    expect(articles.channels.find((c) => c.id === 'mixed')?.totalCount).toBe(3);
    expect(articles.channels.find((c) => c.id === 'mixed')?.unreadCount).toBe(
      2,
    );
    expect(articles.categories.map((c) => c.name)).toEqual([
      '金融与量化',
      '技术博客',
      '新建文章组',
    ]);
    expect(
      articles.categories.find((c) => c.name === '金融与量化')?.unreadCount,
    ).toBe(2);

    const podcasts = buildSectionOverview(
      overview,
      'podcasts',
      podHints,
      podCatHints,
    );
    expect(podcasts.channels.map((c) => c.id)).toEqual([
      'pod-only',
      'mixed',
      'new-pod',
    ]);
    expect(podcasts.channels.find((c) => c.id === 'mixed')?.totalCount).toBe(1);
    expect(podcasts.channels.find((c) => c.id === 'mixed')?.unreadCount).toBe(
      1,
    );
    expect(podcasts.categories.map((c) => c.name)).toEqual([
      '金融与量化',
      '新建播客组',
    ]);
    expect(
      podcasts.categories.find((c) => c.name === '金融与量化')?.audioCount,
    ).toBe(4);
    expect(
      podcasts.categories.find((c) => c.name === '金融与量化')
        ?.audioUnreadCount,
    ).toBe(2);

    expect(
      channelBelongsToSection(overview.channels[3], 'podcasts', podHints),
    ).toBe(true);
    expect(
      channelBelongsToSection(overview.channels[3], 'articles', podHints),
    ).toBe(false);
  });
});
