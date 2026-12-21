export interface FeedChannel {
  id: string;
  url: string;
  title: string;
  description: string | null;
  siteUrl: string | null;
  category: string;
  icon: string | null;
  syncStatus: 'idle' | 'syncing' | 'error';
  errorMessage: string | null;
  lastSyncAt: number;
  createdAt: number;
  updatedAt: number;
  etag?: string | null;
  lastModified?: string | null;
  pinned?: boolean;
  pinnedAt?: number | null;
  keepLimit?: number;
  prunedBefore?: number | null;
  alwaysLoadFull?: boolean;
  sortOrder?: number;
}

export interface FeedChannelWithStats extends FeedChannel {
  unreadCount: number;
  totalCount: number;
  audioCount: number;
  audioUnreadCount?: number;
}

export interface FeedArticle {
  id: string;
  channelId: string;
  channelTitle: string;
  guid: string;
  title: string;
  author: string | null;
  url: string;
  content: string;
  summary: string;
  publishedAt: number;
  readStatus: 'unread' | 'read';
  starred: boolean;
  readingTimeMin: number;
  createdAt: number;
  audioUrl?: string | null;
  audioType?: string | null;
  audioDuration?: number | null;
  imageUrl?: string | null;
  hasFullContent?: boolean;
}

export interface FeedStorageStats {
  dbBytes: number;
  walBytes: number;
  reclaimableBytes: number;
  totalArticles: number;
  fullTextCount: number;
  fullTextBytes: number;
  audioCacheBytes: number;
  translationBytes: number;
}

export interface ArticleFilter {
  channelId?: string;
  category?: string;
  readStatus?: 'all' | 'unread' | 'read';
  starred?: boolean;
  search?: string;
  limit?: number;
  offset?: number;
  hasAudio?: boolean;
  includeContent?: boolean;
  dedupe?: boolean;
  sortOrder?: 'newest' | 'oldest' | 'smart';
  rankAt?: number;
  rankRules?: { interests: string; mutes: string };
}

export interface CategoryStats {
  name: string;
  color: string;
  unreadCount: number;
  channelCount: number;
  audioCount: number;
  audioUnreadCount?: number;
}

export interface FeedOverview {
  totalUnread: number;
  totalArticles: number;
  totalStarred: number;
  totalAudios?: number;
  totalAudioUnread?: number;
  totalAudioStarred?: number;
  channels: FeedChannelWithStats[];
  categories: CategoryStats[];
}

export interface ChannelInput {
  id?: string;
  url: string;
  title: string;
  description?: string;
  siteUrl?: string;
  category?: string;
}

export interface OpmlOutlineItem {
  title: string;
  xmlUrl: string;
  htmlUrl?: string;
  category: string;
}
