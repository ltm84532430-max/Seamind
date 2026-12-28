import { useAgentPage } from '../agent/active-page';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { listen } from '@tauri-apps/api/event';
import type { Theme } from '../app/app-storage';
import { browserApi, isTauriDesktopRuntime } from './browser-api';
import {
  formatClipModeLabel,
  type BrowserBookmark,
  type BrowserClipMode,
  type BrowserClipPayload,
  type BrowserClipRecord,
  type BrowserHistoryItem,
  type BrowserNavEventPayload,
  type BrowserOpenTabEventPayload,
  type BrowserPageTheme,
  type BrowserProxyStatus,
  type BrowserTab,
  type BrowserViewportBounds,
} from './browser-types';
import {
  formatDisplayHost,
  loadBrowserPageTheme,
  loadSavedBrowserSession,
  loadShowBookmarksBar,
  resolveOmniboxInput,
  saveBrowserPageTheme,
  saveBrowserSession,
  saveShowBookmarksBar,
} from './browser-url';
import { formatClipPayloadToMarkdown } from './html-to-markdown';
import BrowserNewTabPage from './BrowserNewTabPage';
import BrowserClipperDrawer from './BrowserClipperDrawer';
import {
  IconArchive,
  IconBack,
  IconBookmarkBar,
  IconClipper,
  IconClose,
  IconCompass,
  IconCrosshair,
  IconExternal,
  IconForward,
  IconGlobe,
  IconHome,
  IconIncognito,
  IconLock,
  IconPlus,
  IconReload,
  IconSearch,
  IconStar,
} from './BrowserIcons';
import './browser-workspace.css';

interface BrowserWorkspaceProps {
  active: boolean;
  occluded?: boolean;
  theme?: Theme;
  onSaveToKnowledge: (
    title: string,
    markdown: string,
    category: string,
  ) => Promise<boolean>;
  onAppendToCurrentNote: (markdown: string) => Promise<boolean>;
  onOpenMindmap: (markdown: string, title: string) => void;
  onPushToCodeLab: (code: string, language: string, title: string) => void;
  onSendToAgent: (prompt: string, title: string) => void;
}

function makeTabId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createBlankTab(incognito = false): BrowserTab {
  return {
    id: makeTabId(),
    url: '',
    title: incognito ? '无痕新标签页' : '新标签页',
    loading: false,
    incognito,
    zoom: 1,
    createdAt: Date.now(),
    mounted: false,
  };
}

function measureViewportBounds(
  el: HTMLElement | null,
): BrowserViewportBounds | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) return null;
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

function createInitialBrowserTabs(): {
  tabs: BrowserTab[];
  activeId: string;
} {
  const saved = loadSavedBrowserSession();
  if (saved && saved.tabs.length > 0) {
    const now = Date.now();
    const restored: BrowserTab[] = saved.tabs.map((entry, idx) => ({
      id: `${makeTabId()}-${idx}`,
      url: entry.url,
      title: entry.title || formatDisplayHost(entry.url),
      loading: false,
      incognito: false,
      zoom: entry.zoom,
      createdAt: now + idx,
      mounted: true,
    }));
    const active = restored[saved.activeIndex] ?? restored[0];
    return { tabs: restored, activeId: active.id };
  }
  const blank = createBlankTab(false);
  return { tabs: [blank], activeId: blank.id };
}

const PAGE_THEME_CYCLE: readonly BrowserPageTheme[] = [
  'auto',
  'light',
  'warm',
  'dark',
];

const PAGE_THEME_LABEL: Record<BrowserPageTheme, string> = {
  auto: '网页·跟随',
  light: '网页·浅色',
  warm: '网页·柔白',
  dark: '网页·深色',
};

export default function BrowserWorkspace({
  active,
  occluded = false,
  theme = 'light',
  onSaveToKnowledge,
  onAppendToCurrentNote,
  onOpenMindmap,
  onPushToCodeLab,
  onSendToAgent,
}: BrowserWorkspaceProps) {
  const isDesktop = isTauriDesktopRuntime();

  const [pageTheme, setPageTheme] =
    useState<BrowserPageTheme>(loadBrowserPageTheme);
  const effectivePageScheme: 'light' | 'warm' | 'dark' =
    pageTheme === 'auto' ? (theme === 'light' ? 'light' : 'dark') : pageTheme;
  const effectivePageSchemeRef = useRef(effectivePageScheme);
  effectivePageSchemeRef.current = effectivePageScheme;

  const handleCyclePageTheme = useCallback(() => {
    setPageTheme((prev) => {
      const idx = PAGE_THEME_CYCLE.indexOf(prev);
      const next = PAGE_THEME_CYCLE[(idx + 1) % PAGE_THEME_CYCLE.length];
      saveBrowserPageTheme(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    void browserApi.setColorScheme(effectivePageScheme).catch(() => {});
  }, [effectivePageScheme, isDesktop]);

  const initialSession = useMemo(() => createInitialBrowserTabs(), []);
  const [tabs, setTabs] = useState<BrowserTab[]>(() => initialSession.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(
    () => initialSession.activeId,
  );
  const [confirmClearProfile, setConfirmClearProfile] = useState(false);
  const resolvedActiveTabId = useMemo(() => {
    if (activeTabId && tabs.some((t) => t.id === activeTabId)) {
      return activeTabId;
    }
    return tabs[0]?.id ?? '';
  }, [activeTabId, tabs]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === resolvedActiveTabId) ?? tabs[0],
    [tabs, resolvedActiveTabId],
  );

  useAgentPage(
    'browser',
    active
      ? {
          label: activeTab?.incognito ? '无痕浏览' : '浏览器',
          title: activeTab?.incognito ? undefined : activeTab?.title,
          id: activeTab?.id,
        }
      : null,
  );

  const [omniboxValue, setOmniboxValue] = useState('');
  const [omniboxError, setOmniboxError] = useState('');
  const [showBookmarksBar, setShowBookmarksBar] =
    useState<boolean>(loadShowBookmarksBar);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'history' | 'clips'>('history');
  const [sidebarSearch, setSidebarSearch] = useState('');

  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>([]);
  const [history, setHistory] = useState<BrowserHistoryItem[]>([]);
  const [clips, setClips] = useState<BrowserClipRecord[]>([]);
  const [proxyStatus, setProxyStatus] = useState<BrowserProxyStatus | null>(
    null,
  );
  const [proxyReloading, setProxyReloading] = useState(false);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');

  // Clipper drawer state
  const [clipperOpen, setClipperOpen] = useState(false);
  const [clipBusy, setClipBusy] = useState(false);
  const [pickerActive, setPickerActive] = useState(false);
  const [clipMode, setClipMode] = useState<BrowserClipMode>('article');
  const [clipPayload, setClipPayload] = useState<BrowserClipPayload | null>(
    null,
  );
  const [clipTitle, setClipTitle] = useState('');
  const [clipCategory, setClipCategory] = useState('网页剪藏');
  const [clipMarkdown, setClipMarkdown] = useState('');
  const [clipStatus, setClipStatus] = useState('');
  const [clipError, setClipError] = useState('');

  const viewportRef = useRef<HTMLDivElement>(null);
  const omniboxRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const tabsRef = useRef<BrowserTab[]>(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef<string>(resolvedActiveTabId);
  activeTabIdRef.current = resolvedActiveTabId;
  const activeRef = useRef(active);
  activeRef.current = active;
  const occludedRef = useRef(occluded);
  occludedRef.current = occluded;
  const openingTabsRef = useRef<Set<string>>(new Set());

  const activeBookmarked = useMemo(() => {
    if (!activeTab?.url) return null;
    return bookmarks.find((bm) => bm.url === activeTab.url) ?? null;
  }, [bookmarks, activeTab?.url]);

  // Keep omnibox synced when switching active tab or when active tab navigates
  useEffect(() => {
    setOmniboxValue(activeTab?.url ?? '');
    setOmniboxError('');
  }, [activeTab?.id, activeTab?.url]);

  // Persist non-incognito open tabs so restarting Seamind restores your browsing session
  useEffect(() => {
    saveBrowserSession(
      tabs,
      resolvedActiveTabId,
      tabs.map((t) => t.id),
    );
  }, [tabs, resolvedActiveTabId]);

  // Initial load of SQLite bookmarks, history, clips, and detected proxy status
  const refreshStoreData = useCallback(async () => {
    if (!isDesktop) return;
    try {
      const [bms, hist, savedClips, proxy] = await Promise.all([
        browserApi.listBookmarks(),
        browserApi.listHistory(undefined, 150),
        browserApi.listClips(60),
        browserApi.getProxyStatus().catch(() => null),
      ]);
      setBookmarks(bms);
      setHistory(hist);
      setClips(savedClips);
      if (proxy) setProxyStatus(proxy);
    } catch {
      // Ignore initial store errors in non-desktop envs
    }
  }, [isDesktop]);

  useEffect(() => {
    void refreshStoreData();
  }, [refreshStoreData]);

  // Sync native Child WebView2 visibility, active tab, and layout bounds
  const syncNativeViewport = useCallback(() => {
    if (!isDesktop) return;
    const currentTab = tabsRef.current.find(
      (t) => t.id === activeTabIdRef.current,
    );
    const shouldShow =
      activeRef.current &&
      !occludedRef.current &&
      Boolean(currentTab?.mounted) &&
      Boolean(currentTab?.url);

    if (!shouldShow || !currentTab) {
      void browserApi.setVisible(false).catch(() => {});
      return;
    }

    // Avoid racing an in-flight openTab() invocation for the same tab
    if (openingTabsRef.current.has(currentTab.id)) {
      return;
    }

    const bounds = measureViewportBounds(viewportRef.current);
    if (!bounds) {
      void browserApi.setVisible(false).catch(() => {});
      return;
    }

    void browserApi
      .activateTab(currentTab.id, bounds, true)
      .then((existed) => {
        if (
          !existed &&
          currentTab.url &&
          !openingTabsRef.current.has(currentTab.id)
        ) {
          openingTabsRef.current.add(currentTab.id);
          return browserApi
            .openTab(
              currentTab.id,
              currentTab.url,
              bounds,
              true,
              Boolean(currentTab.incognito),
              effectivePageSchemeRef.current,
            )
            .finally(() => {
              openingTabsRef.current.delete(currentTab.id);
            });
        }
        return undefined;
      })
      .catch(() => {});
  }, [isDesktop]);

  // Observe layout changes on viewport container
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !isDesktop) return;
    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncNativeViewport();
      });
    };

    scheduleSync();

    const observer = new ResizeObserver(scheduleSync);
    observer.observe(el);
    window.addEventListener('resize', scheduleSync);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', scheduleSync);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [
    isDesktop,
    syncNativeViewport,
    active,
    occluded,
    resolvedActiveTabId,
    activeTab?.mounted,
    activeTab?.url,
    showBookmarksBar,
    sidebarOpen,
    clipperOpen,
    findOpen,
  ]);

  // Always hide native child WebView2 on unmount
  useEffect(() => {
    return () => {
      if (isDesktop) {
        void browserApi.setVisible(false).catch(() => {});
      }
    };
  }, [isDesktop]);

  const openUrlInTab = useCallback(
    async (tabId: string, rawInput: string) => {
      const resolved = resolveOmniboxInput(rawInput);
      if (!resolved.ok) {
        setOmniboxError(resolved.error);
        return;
      }
      setOmniboxError('');
      const targetUrl = resolved.url;
      const targetTab = tabsRef.current.find((t) => t.id === tabId);
      const isIncognito = Boolean(targetTab?.incognito);
      const alreadyMounted = Boolean(targetTab?.mounted);

      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId
            ? {
                ...tab,
                url: targetUrl,
                title:
                  tab.url === targetUrl && tab.title
                    ? tab.title
                    : formatDisplayHost(targetUrl),
                loading: true,
                mounted: true,
              }
            : tab,
        ),
      );

      if (!isDesktop) return;

      const bounds = measureViewportBounds(viewportRef.current) ?? {
        x: 0,
        y: 112,
        width: 960,
        height: 600,
      };
      const visible =
        activeRef.current &&
        !occludedRef.current &&
        activeTabIdRef.current === tabId;

      openingTabsRef.current.add(tabId);
      try {
        if (alreadyMounted) {
          const existed = await browserApi.activateTab(tabId, bounds, visible);
          if (existed) {
            await browserApi.navigate(tabId, targetUrl);
          } else {
            await browserApi.openTab(
              tabId,
              targetUrl,
              bounds,
              visible,
              isIncognito,
              effectivePageSchemeRef.current,
            );
          }
        } else {
          await browserApi.openTab(
            tabId,
            targetUrl,
            bounds,
            visible,
            isIncognito,
            effectivePageSchemeRef.current,
          );
        }
        void browserApi
          .getProxyStatus()
          .then((status) => setProxyStatus(status))
          .catch(() => {});
      } catch (error) {
        const msg =
          typeof error === 'string'
            ? error
            : error instanceof Error
              ? error.message
              : '页面加载失败';
        setOmniboxError(msg);
        setTabs((prev) =>
          prev.map((tab) =>
            tab.id === tabId ? { ...tab, loading: false } : tab,
          ),
        );
      } finally {
        openingTabsRef.current.delete(tabId);
        window.requestAnimationFrame(() => syncNativeViewport());
      }
    },
    [isDesktop, syncNativeViewport],
  );

  const handleCreateTab = useCallback(
    (initialUrl?: string, incognito = false) => {
      const next = createBlankTab(incognito);
      setTabs((prev) => [...prev, next]);
      setActiveTabId(next.id);
      setPickerActive(false);
      if (initialUrl) {
        window.requestAnimationFrame(() => {
          void openUrlInTab(next.id, initialUrl);
        });
      }
    },
    [openUrlInTab],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      if (isDesktop) {
        void browserApi.closeTab(tabId).catch(() => {});
      }
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);
        if (remaining.length === 0) {
          const fresh = createBlankTab(false);
          setActiveTabId(fresh.id);
          return [fresh];
        }
        if (activeTabIdRef.current === tabId) {
          const nextTab = remaining[Math.max(0, idx - 1)] ?? remaining[0];
          setActiveTabId(nextTab.id);
        }
        return remaining;
      });
    },
    [isDesktop],
  );

  // Listen to native WebView2 navigation & new-window events from Rust
  useEffect(() => {
    if (!isDesktop) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void listen<BrowserNavEventPayload>('browser://nav-state', (event) => {
      if (disposed) return;
      const { tabId, url, stage } = event.payload;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== tabId) return tab;
          return {
            ...tab,
            url: url || tab.url,
            loading: stage === 'started' || stage === 'navigate',
            title: tab.title || formatDisplayHost(url),
          };
        }),
      );

      if (stage === 'finished' && url) {
        void browserApi
          .getPageMeta(tabId)
          .then((meta) => {
            if (disposed) return;
            const liveTitle =
              meta.title.trim() || formatDisplayHost(meta.url || url);
            const liveUrl = meta.url.trim() || url;
            setTabs((prev) =>
              prev.map((tab) =>
                tab.id === tabId
                  ? { ...tab, title: liveTitle, url: liveUrl, loading: false }
                  : tab,
              ),
            );
            const tabObj = tabsRef.current.find((t) => t.id === tabId);
            if (!tabObj?.incognito && /^https?:\/\//i.test(liveUrl)) {
              void browserApi
                .recordHistory(liveUrl, liveTitle)
                .then((entry) => {
                  if (!disposed) {
                    setHistory((prev) => [
                      entry,
                      ...prev.filter((item) => item.id !== entry.id),
                    ]);
                  }
                })
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    });

    void listen<BrowserOpenTabEventPayload>('browser://open-tab', (event) => {
      if (disposed) return;
      const { url } = event.payload;
      if (url && /^https?:\/\//i.test(url)) {
        handleCreateTab(url, false);
      }
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    });

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, [isDesktop, handleCreateTab]);

  // Element Picker polling loop while active
  useEffect(() => {
    if (!active || !pickerActive || !isDesktop || !activeTab?.mounted) return;
    const tabId = activeTab.id;
    let stopped = false;

    const timer = window.setInterval(() => {
      if (stopped) return;
      void browserApi
        .pickerPoll(tabId)
        .then((res) => {
          if (stopped) return;
          if (res.status === 'picked' && res.payload) {
            stopped = true;
            setPickerActive(false);
            const md = formatClipPayloadToMarkdown(res.payload);
            setClipPayload(res.payload);
            setClipMode('picker');
            setClipTitle(res.payload.title || activeTab.title || '网页区块');
            setClipMarkdown(md);
            setClipError('');
            setClipStatus('已精准抓取所选网页区块');
            setClipperOpen(true);
            void browserApi
              .saveClipRecord(
                res.payload.url || activeTab.url,
                res.payload.title || activeTab.title || '网页区块',
                'picker',
                res.payload.excerpt || md.slice(0, 140),
                md,
              )
              .then((saved) => setClips((prev) => [saved, ...prev]))
              .catch(() => {});
          } else if (res.status === 'cancelled') {
            stopped = true;
            setPickerActive(false);
            setClipStatus('已取消网页区块点选');
          }
        })
        .catch(() => {});
    }, 280);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [
    active,
    pickerActive,
    isDesktop,
    activeTab?.id,
    activeTab?.mounted,
    activeTab?.title,
    activeTab?.url,
  ]);

  // Keyboard shortcuts when browser workspace is active
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 't') {
        event.preventDefault();
        handleCreateTab(undefined, false);
      } else if (mod && event.key.toLowerCase() === 'w') {
        event.preventDefault();
        if (activeTab) handleCloseTab(activeTab.id);
      } else if (mod && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        omniboxRef.current?.focus();
        omniboxRef.current?.select();
      } else if (mod && event.key.toLowerCase() === 'f') {
        if (activeTab?.mounted) {
          event.preventDefault();
          setFindOpen(true);
          window.requestAnimationFrame(() => findInputRef.current?.focus());
        }
      } else if (mod && event.key.toLowerCase() === 'r') {
        if (activeTab?.mounted && isDesktop) {
          event.preventDefault();
          void browserApi.reload(activeTab.id).catch(() => {});
        }
      } else if (event.altKey && event.key === 'ArrowLeft') {
        if (activeTab?.mounted && isDesktop) {
          event.preventDefault();
          void browserApi.goBack(activeTab.id).catch(() => {});
        }
      } else if (event.altKey && event.key === 'ArrowRight') {
        if (activeTab?.mounted && isDesktop) {
          event.preventDefault();
          void browserApi.goForward(activeTab.id).catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, activeTab, handleCloseTab, handleCreateTab, isDesktop]);

  const handleToggleBookmarksBar = () => {
    setShowBookmarksBar((prev) => {
      const next = !prev;
      saveShowBookmarksBar(next);
      return next;
    });
  };

  const handleOmniboxSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!activeTab) return;
    void openUrlInTab(activeTab.id, omniboxValue);
  };

  const handleGoHome = () => {
    if (!activeTab) return;
    if (isDesktop && activeTab.mounted) {
      void browserApi.closeTab(activeTab.id).catch(() => {});
    }
    setPickerActive(false);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTab.id
          ? {
              ...tab,
              url: '',
              title: tab.incognito ? '无痕新标签页' : '新标签页',
              loading: false,
              mounted: false,
            }
          : tab,
      ),
    );
  };

  const handleZoomDelta = (delta: number) => {
    if (!activeTab?.mounted || !isDesktop) return;
    const nextZoom = Math.min(
      2.5,
      Math.max(0.5, Math.round((activeTab.zoom + delta) * 10) / 10),
    );
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTab.id ? { ...tab, zoom: nextZoom } : tab,
      ),
    );
    void browserApi.setZoom(activeTab.id, nextZoom).catch(() => {});
  };

  const handleToggleBookmark = async () => {
    if (!activeTab?.url || !isDesktop) return;
    try {
      if (activeBookmarked) {
        await browserApi.deleteBookmark(activeBookmarked.id);
        setBookmarks((prev) =>
          prev.filter((bm) => bm.id !== activeBookmarked.id),
        );
      } else {
        const saved = await browserApi.saveBookmark(
          activeTab.url,
          activeTab.title || formatDisplayHost(activeTab.url),
          '书签栏',
        );
        setBookmarks((prev) => [
          saved,
          ...prev.filter((bm) => bm.id !== saved.id),
        ]);
      }
    } catch {
      // ignore bookmark error
    }
  };

  const handleAddBookmarkDirect = async (url: string, title: string) => {
    if (!isDesktop) return;
    try {
      const saved = await browserApi.saveBookmark(url, title, '书签栏');
      setBookmarks((prev) => [
        saved,
        ...prev.filter((bm) => bm.id !== saved.id),
      ]);
    } catch {
      // ignore
    }
  };

  const handleDeleteBookmark = async (id: string) => {
    if (!isDesktop) return;
    try {
      await browserApi.deleteBookmark(id);
      setBookmarks((prev) => prev.filter((bm) => bm.id !== id));
    } catch {
      // ignore
    }
  };

  const handleRunClip = useCallback(
    async (mode: BrowserClipMode) => {
      if (!activeTab?.mounted || !isDesktop) return;
      setClipperOpen(true);
      setClipBusy(true);
      setPickerActive(false);
      setClipMode(mode);
      setClipError('');
      setClipStatus('');
      try {
        const payload = await browserApi.clipTab(activeTab.id, mode);
        const md = formatClipPayloadToMarkdown(payload);
        if (!md.trim() && mode === 'selection') {
          setClipError(
            '请先在网页中用鼠标拖动选中一段文本，再点击「选区」抓取。',
          );
          setClipBusy(false);
          return;
        }
        setClipPayload(payload);
        setClipTitle(payload.title || activeTab.title || '网页剪藏');
        setClipMarkdown(md);
        const summaryParts: string[] = [];
        if (payload.tables.length > 0) {
          summaryParts.push(`${payload.tables.length} 张表格`);
        }
        if (payload.codeBlocks.length > 0) {
          summaryParts.push(`${payload.codeBlocks.length} 段代码`);
        }
        if (payload.images.length > 0) {
          summaryParts.push(`${payload.images.length} 张外链图`);
        }
        setClipStatus(
          summaryParts.length > 0
            ? `抓取完成：共 ${md.length} 字 · ${summaryParts.join(' / ')}`
            : `抓取完成：共 ${md.length} 字`,
        );

        void browserApi
          .saveClipRecord(
            payload.url || activeTab.url,
            payload.title || activeTab.title || '网页剪藏',
            mode,
            payload.excerpt || md.slice(0, 140),
            md,
          )
          .then((saved) => setClips((prev) => [saved, ...prev]))
          .catch(() => {});
      } catch (error) {
        setClipError(
          error instanceof Error ? error.message : '网页抓取失败，请稍后重试',
        );
      } finally {
        setClipBusy(false);
      }
    },
    [activeTab, isDesktop],
  );

  const handleTogglePicker = useCallback(async () => {
    if (!activeTab?.mounted || !isDesktop) return;
    if (pickerActive) {
      setPickerActive(false);
      await browserApi.pickerStop(activeTab.id).catch(() => {});
      return;
    }
    setClipperOpen(true);
    setClipError('');
    setClipStatus('');
    try {
      await browserApi.pickerStart(activeTab.id);
      setPickerActive(true);
    } catch (error) {
      setClipError(
        error instanceof Error ? error.message : '无法启动网页元素点选器',
      );
    }
  }, [activeTab, isDesktop, pickerActive]);

  const handleStaticClipUrl = useCallback(
    async (rawUrl: string) => {
      if (!isDesktop) return;
      const resolved = resolveOmniboxInput(rawUrl);
      if (!resolved.ok || resolved.isSearch) {
        setClipError('请输入有效的 http:// 或 https:// 网页地址进行直抓');
        setClipperOpen(true);
        return;
      }
      setClipperOpen(true);
      setClipBusy(true);
      setClipError('');
      setClipStatus('');
      setClipMode('article');
      try {
        const payload = await browserApi.clipUrlStatic(resolved.url);
        const md = formatClipPayloadToMarkdown(payload);
        setClipPayload(payload);
        setClipTitle(payload.title || formatDisplayHost(resolved.url));
        setClipMarkdown(md);
        setClipStatus(`已直抓网页：共 ${md.length} 字（外链图片已保留）`);
        void browserApi
          .saveClipRecord(
            payload.url || resolved.url,
            payload.title || formatDisplayHost(resolved.url),
            'article',
            payload.excerpt || md.slice(0, 140),
            md,
          )
          .then((saved) => setClips((prev) => [saved, ...prev]))
          .catch(() => {});
      } catch (error) {
        setClipError(
          error instanceof Error
            ? error.message
            : '直抓失败，建议在浏览器标签页打开该页面后再抓取',
        );
      } finally {
        setClipBusy(false);
      }
    },
    [isDesktop],
  );

  const handleOpenClipRecord = (record: BrowserClipRecord) => {
    setClipPayload(null);
    setClipMode((record.mode as BrowserClipMode) || 'article');
    setClipTitle(record.title);
    setClipMarkdown(record.markdown);
    setClipError('');
    setClipStatus(`已载入历史剪藏（来源：${formatDisplayHost(record.url)}）`);
    setClipperOpen(true);
  };

  const handleClearHistory = async () => {
    if (!isDesktop) return;
    await browserApi.clearHistory().catch(() => {});
    setHistory([]);
  };

  const handleClearProfile = async () => {
    if (!isDesktop) return;
    setConfirmClearProfile(false);
    await browserApi.clearProfile().catch(() => {});
    const blank = createBlankTab(false);
    setTabs([blank]);
    setActiveTabId(blank.id);
    setClipStatus('已清理内置浏览器缓存与全部网站登录态');
  };

  const handleReloadProxy = async () => {
    if (!isDesktop || proxyReloading) return;
    setProxyReloading(true);
    try {
      const nextStatus = await browserApi.reloadProxy();
      setProxyStatus(nextStatus);
      const current = tabsRef.current.find(
        (t) => t.id === activeTabIdRef.current,
      );
      if (current?.mounted && current.url) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === current.id ? { ...t, mounted: false, loading: true } : t,
          ),
        );
        window.setTimeout(() => {
          void openUrlInTab(current.id, current.url);
        }, 120);
      }
    } catch (error) {
      setOmniboxError(
        typeof error === 'string' ? error : '刷新代理配置失败，请重试',
      );
    } finally {
      setProxyReloading(false);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q),
    );
  }, [history, sidebarSearch]);

  const filteredClips = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    if (!q) return clips;
    return clips.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.preview.toLowerCase().includes(q),
    );
  }, [clips, sidebarSearch]);

  const isHttpsPage = Boolean(
    activeTab?.mounted && /^https:\/\//i.test(activeTab.url),
  );
  // Hide top bookmarks bar on blank New Tab Page to prevent duplicate bookmark rows
  const shouldRenderBookmarksBar = Boolean(
    showBookmarksBar && activeTab?.mounted && bookmarks.length > 0,
  );

  return (
    <div className="browser-workspace" data-page-theme={effectivePageScheme}>
      {/* 1. Institutional Tab Strip */}
      <div className="br-tabbar" role="tablist" aria-label="浏览器标签页">
        <div className="br-tabs-scroll">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                className={`br-tab${isActive ? ' is-active' : ''}${tab.incognito ? ' is-incognito' : ''}`}
                onClick={() => {
                  setActiveTabId(tab.id);
                  setPickerActive(false);
                }}
                title={tab.url || tab.title}
              >
                <span className="br-tab-icon" aria-hidden="true">
                  {tab.loading ? (
                    <span className="br-spinner" />
                  ) : tab.incognito ? (
                    <IconIncognito size={13} />
                  ) : tab.mounted ? (
                    <IconGlobe size={13} />
                  ) : (
                    <IconCompass size={13} />
                  )}
                </span>
                <span className="br-tab-title">
                  {tab.incognito && !tab.mounted
                    ? '无痕标签页'
                    : tab.title || '新标签页'}
                </span>
                <button
                  type="button"
                  className="br-tab-close"
                  aria-label={`关闭标签页 ${tab.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleCloseTab(tab.id);
                  }}
                >
                  <IconClose size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="br-tabbar-icon-btn"
            title="新建标签页 (Ctrl+T)"
            aria-label="新建标签页"
            onClick={() => handleCreateTab(undefined, false)}
          >
            <IconPlus size={14} />
          </button>
          <button
            type="button"
            className="br-tabbar-icon-btn"
            title="新建无痕标签页（不留 Cookie 与历史）"
            aria-label="新建无痕标签页"
            onClick={() => handleCreateTab(undefined, true)}
          >
            <IconIncognito size={14} />
          </button>
        </div>

        <div className="br-tabbar-actions">
          <button
            type="button"
            className={`br-chrome-toggle br-page-theme-toggle${pageTheme !== 'auto' ? ' is-active' : ''}`}
            onClick={handleCyclePageTheme}
            title={`切换内置浏览器网页背景样式（当前：${PAGE_THEME_LABEL[pageTheme]}；支持 跟随主题 / 纯白浅色 / 柔白浅纸 / 深色）`}
          >
            <span
              className={`br-theme-dot is-${effectivePageScheme}`}
              aria-hidden="true"
            />
            <span>{PAGE_THEME_LABEL[pageTheme]}</span>
          </button>
          {isDesktop && (
            <button
              type="button"
              className={`br-chrome-toggle br-proxy-toggle${proxyStatus?.activeProxy ? ' is-proxied' : ''}`}
              disabled={proxyReloading}
              onClick={() => void handleReloadProxy()}
              title={
                proxyStatus?.activeProxy
                  ? `当前已走代理 ${proxyStatus.activeProxy}（点击可同步最新系统/自定义代理并重载当前页）`
                  : '当前直连（未检测到系统代理；开启代理后点击此处同步并重载）'
              }
            >
              <span
                className={`br-proxy-dot${proxyStatus?.activeProxy ? ' is-on' : ''}`}
                aria-hidden="true"
              />
              <span>
                {proxyReloading
                  ? '同步代理…'
                  : proxyStatus?.activeProxy
                    ? `代理 ${proxyStatus.activeProxy.replace(/^https?:\/\//i, '')}`
                    : '直连'}
              </span>
            </button>
          )}
          <button
            type="button"
            className={`br-chrome-toggle${showBookmarksBar ? ' is-active' : ''}`}
            onClick={handleToggleBookmarksBar}
            title="在浏览网页时显示/隐藏书签栏"
          >
            <IconBookmarkBar size={12} />
            <span>书签栏</span>
          </button>
          <button
            type="button"
            className={`br-chrome-toggle${sidebarOpen ? ' is-active' : ''}`}
            onClick={() => setSidebarOpen((prev) => !prev)}
            title="展开/收起历史与剪藏档案栏"
          >
            <IconArchive size={12} />
            <span>档案</span>
          </button>
          <button
            type="button"
            className={`br-chrome-toggle${clipperOpen ? ' is-active' : ''}`}
            onClick={() => setClipperOpen((prev) => !prev)}
            title="展开/收起网页剪藏抽屉"
          >
            <IconClipper size={12} />
            <span>剪藏</span>
          </button>
        </div>
      </div>

      {/* 2. Navigation, Pure Google Omnibox & Segmented Clip Bar */}
      <div className="br-toolbar">
        <div className="br-nav-group">
          <button
            type="button"
            className="br-icon-btn"
            disabled={!activeTab?.mounted}
            onClick={() =>
              activeTab && void browserApi.goBack(activeTab.id).catch(() => {})
            }
            title="后退 (Alt+←)"
            aria-label="后退"
          >
            <IconBack size={14} />
          </button>
          <button
            type="button"
            className="br-icon-btn"
            disabled={!activeTab?.mounted}
            onClick={() =>
              activeTab &&
              void browserApi.goForward(activeTab.id).catch(() => {})
            }
            title="前进 (Alt+→)"
            aria-label="前进"
          >
            <IconForward size={14} />
          </button>
          <button
            type="button"
            className="br-icon-btn"
            disabled={!activeTab?.mounted}
            onClick={() =>
              activeTab && void browserApi.reload(activeTab.id).catch(() => {})
            }
            title="刷新 (Ctrl+R)"
            aria-label="刷新"
          >
            <IconReload size={14} />
          </button>
          <button
            type="button"
            className="br-icon-btn"
            onClick={handleGoHome}
            title="回到起始页"
            aria-label="起始页"
          >
            <IconHome size={14} />
          </button>
        </div>

        <form className="br-omnibox-form" onSubmit={handleOmniboxSubmit}>
          <span
            className={`br-omnibox-status${isHttpsPage ? ' is-secure' : ''}`}
            aria-hidden="true"
            title={
              activeTab?.mounted
                ? isHttpsPage
                  ? 'HTTPS 安全连接'
                  : 'HTTP 网页'
                : '使用 Google 搜索或输入网址'
            }
          >
            {activeTab?.loading ? (
              <span className="br-spinner" />
            ) : activeTab?.mounted ? (
              isHttpsPage ? (
                <IconLock size={13} />
              ) : (
                <IconGlobe size={13} />
              )
            ) : (
              <IconSearch size={13} />
            )}
          </span>
          <input
            ref={omniboxRef}
            type="text"
            className="br-omnibox-input"
            value={omniboxValue}
            onChange={(event) => {
              setOmniboxValue(event.target.value);
              if (omniboxError) setOmniboxError('');
            }}
            onFocus={(event) => event.currentTarget.select()}
            placeholder="使用 Google 搜索或输入网址…"
            aria-label="地址栏与搜索"
          />
          {activeTab?.mounted && (
            <div className="br-omnibox-inline-actions">
              <button
                type="button"
                className="br-inline-icon-btn"
                onClick={() => handleZoomDelta(-0.1)}
                title="缩小页面"
                aria-label="缩小页面"
              >
                −
              </button>
              <span className="br-zoom-readout" title="页面缩放比例">
                {Math.round((activeTab.zoom || 1) * 100)}%
              </span>
              <button
                type="button"
                className="br-inline-icon-btn"
                onClick={() => handleZoomDelta(0.1)}
                title="放大页面"
                aria-label="放大页面"
              >
                +
              </button>
              <button
                type="button"
                className={`br-inline-icon-btn${findOpen ? ' is-active' : ''}`}
                onClick={() => {
                  setFindOpen((prev) => !prev);
                  window.requestAnimationFrame(() =>
                    findInputRef.current?.focus(),
                  );
                }}
                title="页内查找 (Ctrl+F)"
                aria-label="页内查找"
              >
                <IconSearch size={13} />
              </button>
              <button
                type="button"
                className={`br-inline-icon-btn${activeBookmarked ? ' is-starred' : ''}`}
                onClick={() => void handleToggleBookmark()}
                title={activeBookmarked ? '取消收藏此网页' : '收藏到书签栏'}
                aria-label={activeBookmarked ? '取消收藏' : '收藏书签'}
              >
                <IconStar size={13} filled={Boolean(activeBookmarked)} />
              </button>
              <button
                type="button"
                className="br-inline-icon-btn"
                onClick={() =>
                  void browserApi.openExternal(activeTab.url).catch(() => {})
                }
                title="在系统默认浏览器中打开"
                aria-label="在外部浏览器打开"
              >
                <IconExternal size={13} />
              </button>
            </div>
          )}
        </form>

        <div
          className={`br-clip-segmented${!activeTab?.mounted ? ' is-disabled' : ''}`}
          role="group"
          aria-label="一键抓取网页内容"
        >
          <button
            type="button"
            className="br-seg-btn is-primary"
            disabled={!activeTab?.mounted || clipBusy}
            onClick={() => void handleRunClip('article')}
            title="智能提取当前网页正文、数学公式与图片外链"
          >
            <IconClipper size={12} />
            <span>{clipBusy ? '抓取中…' : '抓取正文'}</span>
          </button>
          <button
            type="button"
            className="br-seg-btn"
            disabled={!activeTab?.mounted || clipBusy}
            onClick={() => void handleRunClip('selection')}
            title="抓取当前鼠标高亮选中的网页内容"
          >
            选区
          </button>
          <button
            type="button"
            className="br-seg-btn"
            disabled={!activeTab?.mounted || clipBusy}
            onClick={() => void handleRunClip('tables')}
            title="提取网页表格（支持 CSV 与 Pandas 进 CodeLab）"
          >
            表格
          </button>
          <button
            type="button"
            className="br-seg-btn"
            disabled={!activeTab?.mounted || clipBusy}
            onClick={() => void handleRunClip('code')}
            title="提取网页代码块并一键推入 CodeLab"
          >
            代码
          </button>
          <button
            type="button"
            className={`br-seg-btn${pickerActive ? ' is-active' : ''}`}
            disabled={!activeTab?.mounted || clipBusy}
            onClick={() => void handleTogglePicker()}
            title="鼠标点选网页任意 DOM 区块精准抓取"
          >
            <IconCrosshair size={12} />
            <span>{pickerActive ? '点选中' : '点选'}</span>
          </button>
        </div>
      </div>

      {omniboxError && (
        <div className="br-inline-alert" role="alert">
          <span>{omniboxError}</span>
          <button type="button" onClick={() => setOmniboxError('')}>
            关闭
          </button>
        </div>
      )}

      {/* Optional Find-in-page strip (flex reflow, never covers WebView2) */}
      {findOpen && activeTab?.mounted && (
        <div className="br-findbar" role="search" aria-label="页内查找">
          <span className="br-findbar-label">页内查找</span>
          <input
            ref={findInputRef}
            type="text"
            className="br-findbar-input"
            value={findQuery}
            onChange={(event) => {
              const q = event.target.value;
              setFindQuery(q);
              if (q.trim() && isDesktop) {
                void browserApi
                  .findInPage(activeTab.id, q, false)
                  .catch(() => {});
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && findQuery.trim() && isDesktop) {
                event.preventDefault();
                void browserApi
                  .findInPage(activeTab.id, findQuery, event.shiftKey)
                  .catch(() => {});
              } else if (event.key === 'Escape') {
                setFindOpen(false);
              }
            }}
            placeholder="输入关键词，Enter 下一个 / Shift+Enter 上一个"
          />
          <button
            type="button"
            className="br-mini-btn"
            onClick={() =>
              findQuery.trim() &&
              isDesktop &&
              void browserApi
                .findInPage(activeTab.id, findQuery, true)
                .catch(() => {})
            }
          >
            上一个
          </button>
          <button
            type="button"
            className="br-mini-btn"
            onClick={() =>
              findQuery.trim() &&
              isDesktop &&
              void browserApi
                .findInPage(activeTab.id, findQuery, false)
                .catch(() => {})
            }
          >
            下一个
          </button>
          <button
            type="button"
            className="br-icon-btn"
            onClick={() => setFindOpen(false)}
            aria-label="关闭查找栏"
          >
            <IconClose size={12} />
          </button>
        </div>
      )}

      {/* 3. Bookmarks Bar (shown automatically when browsing a webpage) */}
      {shouldRenderBookmarksBar && (
        <div className="br-bookmarks-bar" aria-label="书签栏">
          {bookmarks.map((bm) => (
            <button
              key={bm.id}
              type="button"
              className="br-bm-pill"
              onClick={() =>
                activeTab && void openUrlInTab(activeTab.id, bm.url)
              }
              title={bm.url}
            >
              {bm.title}
            </button>
          ))}
        </div>
      )}

      {/* 4. Main Flex Stage */}
      <div className="br-stage">
        {sidebarOpen && (
          <aside className="br-sidebar" aria-label="历史与剪藏档案">
            <div className="br-sidebar-tabs">
              <button
                type="button"
                className={`br-sidebar-tab${sidebarTab === 'history' ? ' is-active' : ''}`}
                onClick={() => setSidebarTab('history')}
              >
                历史 ({history.length})
              </button>
              <button
                type="button"
                className={`br-sidebar-tab${sidebarTab === 'clips' ? ' is-active' : ''}`}
                onClick={() => setSidebarTab('clips')}
              >
                剪藏 ({clips.length})
              </button>
            </div>

            <div className="br-sidebar-search">
              <input
                type="text"
                value={sidebarSearch}
                onChange={(event) => setSidebarSearch(event.target.value)}
                placeholder={
                  sidebarTab === 'history' ? '筛选浏览历史…' : '筛选剪藏记录…'
                }
              />
            </div>

            <div className="br-sidebar-list">
              {sidebarTab === 'history' ? (
                filteredHistory.length === 0 ? (
                  <p className="br-sidebar-empty">暂无匹配浏览记录</p>
                ) : (
                  filteredHistory.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="br-sidebar-item"
                      onClick={() =>
                        activeTab && void openUrlInTab(activeTab.id, item.url)
                      }
                      title={item.url}
                    >
                      <span className="br-sidebar-item-title">
                        {item.title || formatDisplayHost(item.url)}
                      </span>
                      <span className="br-sidebar-item-meta">
                        {formatDisplayHost(item.url)}
                      </span>
                    </button>
                  ))
                )
              ) : filteredClips.length === 0 ? (
                <p className="br-sidebar-empty">暂无网页剪藏记录</p>
              ) : (
                filteredClips.map((clip) => (
                  <div key={clip.id} className="br-sidebar-clip-row">
                    <button
                      type="button"
                      className="br-sidebar-item"
                      onClick={() => handleOpenClipRecord(clip)}
                      title={clip.url}
                    >
                      <span className="br-sidebar-item-title">
                        {clip.title}
                      </span>
                      <span className="br-sidebar-item-meta">
                        {formatClipModeLabel(clip.mode)} ·{' '}
                        {formatDisplayHost(clip.url)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="br-sidebar-del"
                      title="删除剪藏记录"
                      aria-label={`删除剪藏 ${clip.title}`}
                      onClick={() => {
                        if (!isDesktop) return;
                        void browserApi
                          .deleteClipRecord(clip.id)
                          .then(() =>
                            setClips((prev) =>
                              prev.filter((c) => c.id !== clip.id),
                            ),
                          )
                          .catch(() => {});
                      }}
                    >
                      <IconClose size={11} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="br-sidebar-footer">
              {confirmClearProfile ? (
                <>
                  <button
                    type="button"
                    className="br-mini-btn is-danger"
                    onClick={() => void handleClearProfile()}
                  >
                    确认清除登录态
                  </button>
                  <button
                    type="button"
                    className="br-mini-btn"
                    onClick={() => setConfirmClearProfile(false)}
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="br-mini-btn"
                    onClick={() => void handleClearHistory()}
                  >
                    清空历史
                  </button>
                  <button
                    type="button"
                    className="br-mini-btn"
                    onClick={() => setConfirmClearProfile(true)}
                    title="清除内置浏览器的独立 Cookie、网站登录态与缓存数据"
                  >
                    清缓存/登录态
                  </button>
                </>
              )}
            </div>
          </aside>
        )}

        <div ref={viewportRef} className="br-viewport-host">
          {!activeTab?.mounted ? (
            <BrowserNewTabPage
              bookmarks={bookmarks}
              history={history}
              clips={clips}
              onOpenUrl={(input) =>
                activeTab && void openUrlInTab(activeTab.id, input)
              }
              onDeleteBookmark={(id) => void handleDeleteBookmark(id)}
              onAddBookmark={(url, title) =>
                void handleAddBookmarkDirect(url, title)
              }
              onOpenClipRecord={handleOpenClipRecord}
              onOpenClipperDrawer={() => setClipperOpen(true)}
              onClearHistory={() => void handleClearHistory()}
            />
          ) : !isDesktop ? (
            <div className="br-fallback-card">
              <h3>内置浏览器需在桌面端（WebView2）运行</h3>
              <p>当前地址：{activeTab.url}</p>
              <p>
                请通过 Seamind 桌面客户端启动，以挂载原生高速 WebView2 引擎。
              </p>
            </div>
          ) : occluded ? (
            <div className="br-fallback-card">
              <h3>{activeTab.title || formatDisplayHost(activeTab.url)}</h3>
              <p>{activeTab.url}</p>
              <p>当前弹窗打开中，关闭弹窗后页面将立即恢复显示。</p>
            </div>
          ) : (
            <div className="br-webview-underlay" aria-hidden="true">
              <span>
                {activeTab.loading
                  ? `正在加载 ${formatDisplayHost(activeTab.url)}…`
                  : activeTab.title || formatDisplayHost(activeTab.url)}
              </span>
            </div>
          )}
        </div>

        <BrowserClipperDrawer
          open={clipperOpen}
          busy={clipBusy}
          pickerActive={pickerActive}
          canClipActiveTab={Boolean(activeTab?.mounted && isDesktop)}
          activeMode={clipMode}
          payload={clipPayload}
          markdown={clipMarkdown}
          title={clipTitle}
          category={clipCategory}
          statusMessage={clipStatus}
          errorMessage={clipError}
          onClose={() => {
            setClipperOpen(false);
            if (pickerActive && activeTab?.mounted && isDesktop) {
              setPickerActive(false);
              void browserApi.pickerStop(activeTab.id).catch(() => {});
            }
          }}
          onRunClip={(mode) => void handleRunClip(mode)}
          onStaticClipUrl={(url) => void handleStaticClipUrl(url)}
          onTogglePicker={() => void handleTogglePicker()}
          onTitleChange={setClipTitle}
          onCategoryChange={setClipCategory}
          onMarkdownChange={setClipMarkdown}
          onOpenLinkInNewTab={(url) => handleCreateTab(url, false)}
          onSaveToKnowledge={async (t, md, cat) => {
            const ok = await onSaveToKnowledge(t, md, cat);
            if (ok) {
              setClipStatus(`已保存「${t}」到知识库 · ${cat}`);
            } else {
              setClipError('保存到知识库失败，请检查工作库状态');
            }
            return ok;
          }}
          onAppendToCurrentNote={async (md) => {
            const ok = await onAppendToCurrentNote(md);
            if (ok) {
              setClipStatus('已追加到当前打开的知识库笔记');
            } else {
              setClipError(
                '当前没有已打开的笔记，请先点击「存入知识库」新建文档',
              );
            }
            return ok;
          }}
          onOpenMindmap={onOpenMindmap}
          onPushToCodeLab={onPushToCodeLab}
          onSendToAgent={onSendToAgent}
        />
      </div>
    </div>
  );
}
