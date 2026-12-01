import { invoke } from '@tauri-apps/api/core';
import type {
  BrowserBookmark,
  BrowserClipMode,
  BrowserClipPayload,
  BrowserClipRecord,
  BrowserHistoryItem,
  BrowserPageMeta,
  BrowserPickerPollResult,
  BrowserProxyStatus,
  BrowserViewportBounds,
} from './browser-types';

const resolvedExternalImageCache = new Map<string, string>();
const inflightExternalImageLoads = new Map<string, Promise<string>>();

export function isTauriDesktopRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { __TAURI_INTERNALS__?: unknown })
        .__TAURI_INTERNALS__,
    )
  );
}

export const browserApi = {
  openTab(
    tabId: string,
    url: string,
    bounds: BrowserViewportBounds,
    visible: boolean,
    incognito = false,
    colorScheme?: string,
  ): Promise<void> {
    return invoke<void>('browser_open_tab', {
      tabId,
      url,
      bounds,
      visible,
      incognito,
      colorScheme,
    });
  },

  navigate(tabId: string, url: string): Promise<void> {
    return invoke<void>('browser_navigate', { tabId, url });
  },

  goBack(tabId: string): Promise<void> {
    return invoke<void>('browser_go_back', { tabId });
  },

  goForward(tabId: string): Promise<void> {
    return invoke<void>('browser_go_forward', { tabId });
  },

  reload(tabId: string): Promise<void> {
    return invoke<void>('browser_reload', { tabId });
  },

  setZoom(tabId: string, zoom: number): Promise<void> {
    return invoke<void>('browser_set_zoom', { tabId, zoom });
  },

  findInPage(tabId: string, query: string, backward = false): Promise<void> {
    return invoke<void>('browser_find_in_page', { tabId, query, backward });
  },

  activateTab(
    tabId: string,
    bounds: BrowserViewportBounds,
    visible: boolean,
  ): Promise<boolean> {
    return invoke<boolean>('browser_activate_tab', { tabId, bounds, visible });
  },

  setBounds(tabId: string, bounds: BrowserViewportBounds): Promise<void> {
    return invoke<void>('browser_set_bounds', { tabId, bounds });
  },

  setVisible(visible: boolean): Promise<void> {
    return invoke<void>('browser_set_visible', { visible });
  },

  closeTab(tabId: string): Promise<void> {
    return invoke<void>('browser_close_tab', { tabId });
  },

  openExternal(url: string): Promise<void> {
    return invoke<void>('browser_open_external', { url });
  },

  setColorScheme(scheme: string): Promise<void> {
    return invoke<void>('browser_set_color_scheme', { scheme });
  },

  clearProfile(): Promise<void> {
    return invoke<void>('browser_clear_profile');
  },

  getProxyStatus(): Promise<BrowserProxyStatus> {
    return invoke<BrowserProxyStatus>('browser_get_proxy_status');
  },

  reloadProxy(): Promise<BrowserProxyStatus> {
    return invoke<BrowserProxyStatus>('browser_reload_proxy');
  },

  getPageMeta(tabId: string): Promise<BrowserPageMeta> {
    return invoke<BrowserPageMeta>('browser_get_page_meta', { tabId });
  },

  clipTab(tabId: string, mode: BrowserClipMode): Promise<BrowserClipPayload> {
    return invoke<BrowserClipPayload>('browser_clip_tab', { tabId, mode });
  },

  pickerStart(tabId: string): Promise<void> {
    return invoke<void>('browser_picker_start', { tabId });
  },

  pickerPoll(tabId: string): Promise<BrowserPickerPollResult> {
    return invoke<BrowserPickerPollResult>('browser_picker_poll', { tabId });
  },

  pickerStop(tabId: string): Promise<void> {
    return invoke<void>('browser_picker_stop', { tabId });
  },

  clipUrlStatic(url: string): Promise<BrowserClipPayload> {
    return invoke<BrowserClipPayload>('browser_clip_url_static', { url });
  },

  listBookmarks(): Promise<BrowserBookmark[]> {
    return invoke<BrowserBookmark[]>('browser_list_bookmarks');
  },

  saveBookmark(
    url: string,
    title: string,
    folder?: string,
  ): Promise<BrowserBookmark> {
    return invoke<BrowserBookmark>('browser_save_bookmark', {
      url,
      title,
      folder,
    });
  },

  deleteBookmark(id: string): Promise<void> {
    return invoke<void>('browser_delete_bookmark', { id });
  },

  listHistory(query?: string, limit = 120): Promise<BrowserHistoryItem[]> {
    return invoke<BrowserHistoryItem[]>('browser_list_history', {
      query,
      limit,
    });
  },

  recordHistory(url: string, title: string): Promise<BrowserHistoryItem> {
    return invoke<BrowserHistoryItem>('browser_record_history', { url, title });
  },

  clearHistory(): Promise<void> {
    return invoke<void>('browser_clear_history');
  },

  listClips(limit = 50): Promise<BrowserClipRecord[]> {
    return invoke<BrowserClipRecord[]>('browser_list_clips', { limit });
  },

  saveClipRecord(
    url: string,
    title: string,
    mode: string,
    preview: string,
    markdown: string,
  ): Promise<BrowserClipRecord> {
    return invoke<BrowserClipRecord>('browser_save_clip_record', {
      url,
      title,
      mode,
      preview,
      markdown,
    });
  },

  deleteClipRecord(id: string): Promise<void> {
    return invoke<void>('browser_delete_clip_record', { id });
  },
};

/**
 * Resolves hotlink-protected external web images (e.g. WeChat / Zhihu / Bilibili CDNs)
 * through Rust's cached `browser_resolve_external_image` command when direct `no-referrer`
 * loading fails in Markdown note previews. Deduplicates concurrent requests cleanly.
 */
export async function resolveExternalImageUrl(url: string): Promise<string> {
  const key = url.trim();
  const cached = resolvedExternalImageCache.get(key);
  if (cached) return cached;
  const inflight = inflightExternalImageLoads.get(key);
  if (inflight) return inflight;

  const task = invoke<string>('browser_resolve_external_image', { url: key })
    .then((dataUrl) => {
      if (resolvedExternalImageCache.size >= 80) {
        const oldest = resolvedExternalImageCache.keys().next().value;
        if (oldest) resolvedExternalImageCache.delete(oldest);
      }
      resolvedExternalImageCache.set(key, dataUrl);
      return dataUrl;
    })
    .finally(() => {
      inflightExternalImageLoads.delete(key);
    });

  inflightExternalImageLoads.set(key, task);
  return task;
}
