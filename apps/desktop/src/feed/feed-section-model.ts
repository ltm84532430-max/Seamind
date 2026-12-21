import type {
  CategoryStats,
  FeedChannelWithStats,
  FeedOverview,
} from './types';

export type FeedSection = 'articles' | 'podcasts';

export const PODCAST_CHANNEL_HINTS_KEY = 'seamind:feed-podcast-channels:v1';
export const PODCAST_CATEGORY_HINTS_KEY = 'seamind:feed-podcast-categories:v1';

export function readStoredIdSet(key: string): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(raw)) return new Set();
    return new Set(
      raw.filter((item): item is string => typeof item === 'string'),
    );
  } catch {
    return new Set();
  }
}

export function writeStoredIdSet(
  key: string,
  values: ReadonlySet<string>,
): void {
  try {
    localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    // ignore storage errors
  }
}

export function getChannelDocumentCount(
  channel: Pick<FeedChannelWithStats, 'totalCount' | 'audioCount'>,
): number {
  return Math.max(0, channel.totalCount - channel.audioCount);
}

export function getChannelDocumentUnread(
  channel: Pick<FeedChannelWithStats, 'unreadCount' | 'audioUnreadCount'>,
): number {
  return Math.max(0, channel.unreadCount - (channel.audioUnreadCount ?? 0));
}

export function getChannelAudioUnread(
  channel: Pick<FeedChannelWithStats, 'audioUnreadCount'>,
): number {
  return Math.max(0, channel.audioUnreadCount ?? 0);
}

export function getCategoryDocumentUnread(
  category: Pick<CategoryStats, 'unreadCount' | 'audioUnreadCount'>,
): number {
  return Math.max(0, category.unreadCount - (category.audioUnreadCount ?? 0));
}

export function getCategoryAudioUnread(
  category: Pick<CategoryStats, 'audioUnreadCount'>,
): number {
  return Math.max(0, category.audioUnreadCount ?? 0);
}

export function getOverviewSectionTotals(
  overview: FeedOverview | null,
  section: FeedSection,
): { all: number; unread: number; starred: number } {
  if (!overview) return { all: 0, unread: 0, starred: 0 };
  if (section === 'podcasts') {
    return {
      all: Math.max(0, overview.totalAudios ?? 0),
      unread: Math.max(0, overview.totalAudioUnread ?? 0),
      starred: Math.max(0, overview.totalAudioStarred ?? 0),
    };
  }
  return {
    all: Math.max(0, overview.totalArticles - (overview.totalAudios ?? 0)),
    unread: Math.max(
      0,
      overview.totalUnread - (overview.totalAudioUnread ?? 0),
    ),
    starred: Math.max(
      0,
      overview.totalStarred - (overview.totalAudioStarred ?? 0),
    ),
  };
}

export function channelBelongsToSection(
  channel: FeedChannelWithStats,
  section: FeedSection,
  podcastChannelHints: ReadonlySet<string> = new Set(),
): boolean {
  if (section === 'podcasts') {
    if (channel.audioCount > 0) return true;
    return channel.totalCount === 0 && podcastChannelHints.has(channel.id);
  }
  if (getChannelDocumentCount(channel) > 0) return true;
  return channel.totalCount === 0 && !podcastChannelHints.has(channel.id);
}

export function buildSectionOverview(
  overview: FeedOverview | null,
  section: FeedSection,
  podcastChannelHints: ReadonlySet<string> = new Set(),
  podcastCategoryHints: ReadonlySet<string> = new Set(),
): {
  channels: FeedChannelWithStats[];
  categories: CategoryStats[];
} {
  if (!overview) return { channels: [], categories: [] };

  const channels = overview.channels
    .filter((ch) => channelBelongsToSection(ch, section, podcastChannelHints))
    .map((ch) =>
      section === 'podcasts'
        ? {
            ...ch,
            unreadCount: getChannelAudioUnread(ch),
            totalCount: ch.audioCount,
          }
        : {
            ...ch,
            unreadCount: getChannelDocumentUnread(ch),
            totalCount: getChannelDocumentCount(ch),
          },
    );

  const countByCat = new Map<
    string,
    {
      channelCount: number;
      unreadCount: number;
      audioCount: number;
      audioUnreadCount: number;
    }
  >();
  for (const ch of channels) {
    const key = (ch.category || '默认分类').toLowerCase();
    const prev = countByCat.get(key) ?? {
      channelCount: 0,
      unreadCount: 0,
      audioCount: 0,
      audioUnreadCount: 0,
    };
    prev.channelCount += 1;
    prev.unreadCount += ch.unreadCount;
    prev.audioCount += ch.audioCount;
    prev.audioUnreadCount += getChannelAudioUnread(ch);
    countByCat.set(key, prev);
  }

  const allCategoryKeys = new Set(
    overview.channels.map((ch) => (ch.category || '默认分类').toLowerCase()),
  );

  const categories = overview.categories
    .filter((cat) => {
      const key = cat.name.toLowerCase();
      if (countByCat.has(key)) return true;
      // Show genuinely empty user-created categories only inside the section where they were created.
      if (allCategoryKeys.has(key)) return false;
      const isPodcastEmpty = podcastCategoryHints.has(key);
      return section === 'podcasts' ? isPodcastEmpty : !isPodcastEmpty;
    })
    .map((cat) => {
      const agg = countByCat.get(cat.name.toLowerCase());
      return {
        ...cat,
        channelCount: agg?.channelCount ?? 0,
        unreadCount: agg?.unreadCount ?? 0,
        audioCount: section === 'podcasts' ? (agg?.audioCount ?? 0) : 0,
        audioUnreadCount:
          section === 'podcasts' ? (agg?.audioUnreadCount ?? 0) : 0,
      };
    });

  return { channels, categories };
}
