import { invoke } from '@tauri-apps/api/core';
import type {
  FeedHomeRequest,
  FeedHomeSnapshot,
  FeedHomeRules,
  FeedHomeLayout,
} from './feed-home-model';
import type {
  ArticleFilter,
  FeedArticle,
  FeedChannel,
  FeedOverview,
  FeedStorageStats,
} from './types';

export interface FeedRefreshProgress {
  done: number;
  total: number;
  succeeded: number;
  failed: number;
  newArticles: number;
  finished: boolean;
  cancelled: boolean;
}

export const feedApi = {
  async getHome(request: FeedHomeRequest): Promise<FeedHomeSnapshot> {
    return invoke<FeedHomeSnapshot>('feed_get_home', { request });
  },
  async validateHomeRules(rules: FeedHomeRules): Promise<void> {
    return invoke<void>('feed_validate_home_rules', { ...rules });
  },
  async setHomeLayout(category: string, layout: FeedHomeLayout): Promise<void> {
    return invoke<void>('feed_set_home_layout', { category, layout });
  },
  async markEngaged(id: string): Promise<void> {
    return invoke<void>('feed_mark_engaged', { id });
  },
  async getOverview(): Promise<FeedOverview> {
    return invoke<FeedOverview>('feed_get_overview');
  },

  async listChannels(): Promise<FeedChannel[]> {
    return invoke<FeedChannel[]>('feed_list_channels');
  },

  async createCategory(name: string): Promise<void> {
    return invoke<void>('feed_create_category', { name });
  },
  async renameCategory(name: string, newName: string): Promise<void> {
    return invoke<void>('feed_rename_category', { name, newName });
  },

  async seedDefaultSources(force = false): Promise<string[]> {
    return invoke<string[]>('feed_seed_default_sources', { force });
  },

  async refreshChannels(ids: string[]): Promise<number> {
    return invoke<number>('feed_refresh_channels', { ids });
  },

  async cancelRefresh(): Promise<void> {
    return invoke<void>('feed_cancel_refresh');
  },

  async addChannel(
    url: string,
    category?: string,
    customTitle?: string,
  ): Promise<FeedChannel> {
    return invoke<FeedChannel>('feed_add_channel', {
      url,
      category: category || null,
      customTitle: customTitle || null,
    });
  },

  async updateChannel(
    id: string,
    title: string,
    category?: string,
  ): Promise<FeedChannel> {
    return invoke<FeedChannel>('feed_update_channel', {
      id,
      title,
      category: category || null,
    });
  },

  async deleteChannel(id: string): Promise<void> {
    return invoke<void>('feed_delete_channel', { id });
  },

  async refreshChannel(id: string): Promise<number> {
    return invoke<number>('feed_refresh_channel', { id });
  },

  async refreshAllChannels(): Promise<number> {
    return invoke<number>('feed_refresh_all_channels');
  },

  async listArticles(filter: ArticleFilter = {}): Promise<FeedArticle[]> {
    return invoke<FeedArticle[]>('feed_list_articles', { filter });
  },

  async getArticle(id: string): Promise<FeedArticle | null> {
    return invoke<FeedArticle | null>('feed_get_article', { id });
  },

  async setArticleRead(
    id: string,
    readStatus: 'read' | 'unread',
  ): Promise<void> {
    return invoke<void>('feed_set_article_read', { id, readStatus });
  },

  async setArticleStarred(id: string, starred: boolean): Promise<void> {
    return invoke<void>('feed_set_article_starred', { id, starred });
  },

  async markAllRead(channelId?: string, category?: string): Promise<void> {
    return invoke<void>('feed_mark_all_read', {
      channelId: channelId || null,
      category: category || null,
    });
  },

  async articleToMindmap(id: string): Promise<string> {
    return invoke<string>('feed_article_to_mindmap', { id });
  },

  async parseOpml(
    opmlXml: string,
  ): Promise<import('./types').OpmlOutlineItem[]> {
    return invoke<import('./types').OpmlOutlineItem[]>('feed_parse_opml', {
      opmlXml,
    });
  },

  async importOpml(
    itemsOrXml: import('./types').OpmlOutlineItem[] | string,
  ): Promise<number> {
    if (typeof itemsOrXml === 'string') {
      return invoke<number>('feed_import_opml', { opmlXml: itemsOrXml });
    }
    return invoke<number>('feed_import_opml', { items: itemsOrXml });
  },

  async exportOpml(): Promise<string> {
    return invoke<string>('feed_export_opml');
  },

  async saveOpmlFile(path: string): Promise<void> {
    return invoke<void>('feed_save_opml_file', { path });
  },

  async loadFullArticle(id: string): Promise<FeedArticle> {
    return invoke<FeedArticle>('feed_load_full_article', { id });
  },

  async revertFullArticle(id: string): Promise<FeedArticle> {
    return invoke<FeedArticle>('feed_revert_full_article', { id });
  },

  async setChannelOptions(
    id: string,
    options: {
      pinned?: boolean;
      alwaysLoadFull?: boolean;
      keepLimit?: number;
    },
  ): Promise<FeedChannel> {
    return invoke<FeedChannel>('feed_set_channel_options', {
      id,
      pinned: options.pinned ?? null,
      alwaysLoadFull: options.alwaysLoadFull ?? null,
      keepLimit: options.keepLimit ?? null,
    });
  },

  async deleteCategory(name: string): Promise<void> {
    return invoke<void>('feed_delete_category', { name });
  },

  async syncMissingIcons(): Promise<number> {
    return invoke<number>('feed_sync_missing_icons');
  },

  async storageInfo(): Promise<FeedStorageStats> {
    return invoke<FeedStorageStats>('feed_storage_info');
  },

  async pruneOldRead(days: number): Promise<number> {
    return invoke<number>('feed_prune_old_read', { days });
  },

  async clearFullTextCache(): Promise<number> {
    return invoke<number>('feed_clear_full_text_cache');
  },

  async compactDatabase(): Promise<FeedStorageStats> {
    return invoke<FeedStorageStats>('feed_compact_database');
  },
};
