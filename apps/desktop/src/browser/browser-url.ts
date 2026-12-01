import type { BrowserPageTheme } from './browser-types';

const BOOKMARKS_BAR_KEY = 'seamind:browser-bookmarks-bar:v1';
const BROWSER_SESSION_KEY = 'seamind:browser-session:v1';
const BROWSER_PAGE_THEME_KEY = 'seamind:browser-page-theme:v1';
const GOOGLE_SEARCH_TEMPLATE = 'https://www.google.com/search?q={q}';

export function loadBrowserPageTheme(): BrowserPageTheme {
  try {
    const raw = localStorage.getItem(BROWSER_PAGE_THEME_KEY);
    if (raw === 'auto' || raw === 'light' || raw === 'warm' || raw === 'dark') {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveBrowserPageTheme(theme: BrowserPageTheme): void {
  try {
    localStorage.setItem(BROWSER_PAGE_THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export interface SavedBrowserTabEntry {
  url: string;
  title: string;
  zoom: number;
}

export interface SavedBrowserSession {
  tabs: SavedBrowserTabEntry[];
  activeIndex: number;
}

export function loadSavedBrowserSession(): SavedBrowserSession | null {
  try {
    const raw = localStorage.getItem(BROWSER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedBrowserSession>;
    if (!Array.isArray(parsed.tabs)) return null;
    const tabs: SavedBrowserTabEntry[] = parsed.tabs
      .filter(
        (item): item is SavedBrowserTabEntry =>
          Boolean(item) &&
          typeof item.url === 'string' &&
          /^https?:\/\//i.test(item.url),
      )
      .slice(0, 12)
      .map((item) => ({
        url: item.url,
        title: typeof item.title === 'string' ? item.title : '',
        zoom:
          typeof item.zoom === 'number' && item.zoom >= 0.5 && item.zoom <= 2.5
            ? item.zoom
            : 1,
      }));
    if (tabs.length === 0) return null;
    const activeIndex =
      typeof parsed.activeIndex === 'number' &&
      parsed.activeIndex >= 0 &&
      parsed.activeIndex < tabs.length
        ? Math.floor(parsed.activeIndex)
        : 0;
    return { tabs, activeIndex };
  } catch {
    return null;
  }
}

export function saveBrowserSession(
  tabs: ReadonlyArray<{
    url: string;
    title: string;
    zoom: number;
    incognito?: boolean;
  }>,
  activeTabId: string,
  tabIds: ReadonlyArray<string>,
): void {
  try {
    const entries: SavedBrowserTabEntry[] = [];
    let activeIndex = 0;
    tabs.forEach((tab, idx) => {
      if (tab.incognito || !/^https?:\/\//i.test(tab.url)) return;
      if (tabIds[idx] === activeTabId) {
        activeIndex = entries.length;
      }
      entries.push({
        url: tab.url,
        title: tab.title,
        zoom: tab.zoom,
      });
    });
    if (entries.length === 0) {
      localStorage.removeItem(BROWSER_SESSION_KEY);
      return;
    }
    const payload: SavedBrowserSession = {
      tabs: entries.slice(0, 12),
      activeIndex: Math.min(activeIndex, Math.min(entries.length, 12) - 1),
    };
    localStorage.setItem(BROWSER_SESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

const BLOCKED_SCHEME_RE = /^(?:javascript|data|vbscript|file):/i;
const EXPLICIT_HTTP_RE = /^https?:\/\//i;
const LOCALHOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/.*)?$/i;
const BARE_DOMAIN_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d+)?(?:\/[^\s]*)?$/i;

const GENERIC_SUBDOMAINS = new Set([
  'www',
  'm',
  'mobile',
  'zh',
  'en',
  'ja',
  'de',
  'fr',
  'developer',
  'developers',
  'docs',
  'doc',
  'blog',
  'news',
  'app',
  'web',
  'portal',
  'help',
  'support',
]);

export function loadShowBookmarksBar(): boolean {
  try {
    const raw = localStorage.getItem(BOOKMARKS_BAR_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function saveShowBookmarksBar(show: boolean): void {
  try {
    localStorage.setItem(BOOKMARKS_BAR_KEY, show ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function buildGoogleSearchUrl(query: string): string {
  return GOOGLE_SEARCH_TEMPLATE.replace(
    '{q}',
    encodeURIComponent(query.trim()),
  );
}

/**
 * Resolves omnibox text into a safe `http://` or `https://` URL:
 * - Explicit `http://` / `https://` passes through cleanly
 * - Blocks dangerous schemes (`javascript:`, `file:`, `data:`, `vbscript:`)
 * - Local dev hosts (`localhost:3000`, `127.0.0.1:8000`) auto-prefix `http://`
 * - Bare domains (`github.com/foo`, `arxiv.org`) auto-prefix `https://`
 * - Any search terms route directly to Google Search
 */
export function resolveOmniboxInput(
  rawInput: string,
): { ok: true; url: string; isSearch: boolean } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入网址或搜索关键词' };
  }
  if (BLOCKED_SCHEME_RE.test(trimmed)) {
    return { ok: false, error: '安全限制：不支持直接访问该协议地址' };
  }
  if (EXPLICIT_HTTP_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return { ok: true, url: parsed.toString(), isSearch: false };
    } catch {
      return { ok: false, error: '网址格式无效，请检查后重试' };
    }
  }
  if (!/\s/.test(trimmed) && LOCALHOST_RE.test(trimmed)) {
    try {
      return {
        ok: true,
        url: new URL(`http://${trimmed}`).toString(),
        isSearch: false,
      };
    } catch {
      // fall through to Google search
    }
  }
  if (!/\s/.test(trimmed) && BARE_DOMAIN_RE.test(trimmed)) {
    try {
      return {
        ok: true,
        url: new URL(`https://${trimmed}`).toString(),
        isSearch: false,
      };
    } catch {
      // fall through to Google search
    }
  }
  return {
    ok: true,
    url: buildGoogleSearchUrl(trimmed),
    isSearch: true,
  };
}

export function formatDisplayHost(url: string): string {
  if (!url) return '新标签页';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return url.slice(0, 32);
  }
}

/**
 * Extracts a meaningful single-character institutional monogram for a site URL,
 * skipping common subdomains like `www.`, `zh.`, `developer.`, `docs.`.
 */
export function buildFaviconBadge(url: string, title?: string): string {
  const host = formatDisplayHost(url);
  if (host && host !== '新标签页') {
    const parts = host.split('.').filter(Boolean);
    const meaningful =
      parts.find(
        (seg, idx) =>
          idx < parts.length - 1 && !GENERIC_SUBDOMAINS.has(seg.toLowerCase()),
      ) ?? parts[0];
    if (meaningful) {
      return meaningful.charAt(0).toUpperCase();
    }
  }
  const cleanTitle = (title ?? '').trim();
  if (cleanTitle) return cleanTitle.charAt(0).toUpperCase();
  return 'G';
}
