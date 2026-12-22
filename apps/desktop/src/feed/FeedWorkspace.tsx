import { WorkspaceVisual } from '../performance/lifecycle/WorkspaceVisual';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { listen } from '@tauri-apps/api/event';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import { feedApi, type FeedRefreshProgress } from './feed-api';
import {
  buildSectionOverview,
  PODCAST_CATEGORY_HINTS_KEY,
  PODCAST_CHANNEL_HINTS_KEY,
  readStoredIdSet,
  writeStoredIdSet,
  type FeedSection,
} from './feed-section-model';
import { readFeedHomeRules } from './feed-home-model';
import type { FeedHomeWindow } from './feed-home-model';
import {
  feedTranslationErrorMessage,
  listFeedTranslationIndex,
  translateChannelArticles,
  type FeedChannelTranslationProgress,
  type FeedProviderSettings,
} from './feed-translation-api';
import { FeedAddDialog } from './FeedAddDialog';
import { FeedArticleList } from './FeedArticleList';
import { useFeedAudio } from './FeedAudioEngine';
import { FeedAudioPlayerBar } from './FeedAudioPlayerBar';
import { FeedCategoryDialog } from './FeedCategoryDialog';
import { FeedGalaxyGraphView } from './FeedGalaxyGraphView';
import { FeedHomeView } from './FeedHomeView';
import { FeedOpmlDialog } from './FeedOpmlDialog';
import { FeedReaderView } from './FeedReaderView';
import { FeedSidebar } from './FeedSidebar';
import { FeedStorageDialog } from './FeedStorageDialog';
import { DEFAULT_STARTER_FEEDS } from './default-starter-feeds';
import {
  persistFeedReadingPreferences,
  readFeedReadingPreferences,
} from './feed-reading-preferences';
import type { FeedArticle, FeedOverview } from './types';
import './feed-workspace.css';
import './feed-phase-three.css';
import './feed-audio.css';

const feedShortcuts = [
  ['J / ↓', '下一篇'],
  ['K / ↑', '上一篇'],
  ['S', '切换星标'],
  ['M', '切换已读'],
  ['F', '提取全文或恢复摘要'],
  ['D', '折叠或展开重复文章'],
  ['Z', '切换专注阅读'],
  ['Esc', '退出专注或关闭面板'],
  ['?', '显示此面板'],
];

const REFRESH_INTERVAL_KEY = 'seamind:feed-refresh-interval-min';

function readRefreshIntervalMin(): number {
  try {
    const raw = Number(localStorage.getItem(REFRESH_INTERVAL_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 240) return raw;
  } catch {
    // ignore storage errors
  }
  return 0;
}

let defaultFeedSeedPromise: Promise<string[]> | null = null;
let defaultFeedRefreshPromise: Promise<void> | null = null;

async function seedDefaultSourcesOnce(force = false): Promise<{
  refreshPromise: Promise<void> | null;
}> {
  if (!defaultFeedSeedPromise || force) {
    defaultFeedSeedPromise = feedApi
      .seedDefaultSources(force)
      .catch((error) => {
        defaultFeedSeedPromise = null;
        throw error;
      });
  }

  const seededIds = await defaultFeedSeedPromise;
  if (seededIds.length > 0) {
    defaultFeedRefreshPromise = feedApi
      .refreshChannels(seededIds)
      .then(() => undefined)
      .catch((error) => {
        console.error('后台刷新预置订阅源失败：', error);
      });
  }
  // Return the refresh task as a value inside an object. Returning the promise
  // directly from an async function would make JavaScript await it before the
  // caller can render the freshly seeded categories and channels.
  return { refreshPromise: defaultFeedRefreshPromise };
}

export interface FeedWorkspaceProps {
  active?: boolean;
  provider: FeedProviderSettings;
  onOpenMindmap?: (markdown: string, title: string) => void;
  onSelectedArticleChange?: (articleId: string | null, title: string) => void;
  onAnalyzeArticle?: (articleId: string) => void;
  externalRevision?: number;
  focusArticleRequest?: { id: number; article: FeedArticle } | null;
  onFocusArticleRequestHandled?: (id: number) => void;
}

const FeedWorkspaceInner: React.FC<FeedWorkspaceProps> = ({
  active = true,
  provider,
  onOpenMindmap,
  onSelectedArticleChange,
  onAnalyzeArticle,
  externalRevision,
  focusArticleRequest = null,
  onFocusArticleRequestHandled,
}) => {
  const section = useWorkspaceStore((s) => s.feedSection);
  const setFeedSection = useWorkspaceStore((s) => s.setFeedSection);
  const isPodcastSection = section === 'podcasts';
  const { article: playingArticle, playArticle, togglePlay } = useFeedAudio();
  const [podcastChannelHints, setPodcastChannelHints] = useState<Set<string>>(
    () => readStoredIdSet(PODCAST_CHANNEL_HINTS_KEY),
  );
  const [podcastCategoryHints, setPodcastCategoryHints] = useState<Set<string>>(
    () => readStoredIdSet(PODCAST_CATEGORY_HINTS_KEY),
  );
  const [view, setView] = useState<'home' | 'list'>(() =>
    useWorkspaceStore.getState().feedSection === 'podcasts' ? 'list' : 'home',
  );
  const [homeRange, setHomeRange] = useState<FeedHomeWindow>('today');
  const [homeRules, setHomeRules] = useState(readFeedHomeRules);
  const [focusReading, setFocusReading] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [readingPreferences, setReadingPreferences] = useState(
    readFeedReadingPreferences,
  );
  const shortcutsDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (showShortcuts) shortcutsDialog.current?.showModal();
  }, [showShortcuts]);
  useEffect(() => {
    persistFeedReadingPreferences(readingPreferences);
  }, [readingPreferences]);
  const [overview, setOverview] = useState<FeedOverview | null>(null);
  const [articles, setArticles] = useState<FeedArticle[]>([]);
  const [selectedArticle, setSelectedArticle] = useState<FeedArticle | null>(
    null,
  );
  const handledExternalRevision = useRef(externalRevision ?? 0);
  const handledFocusRequestRef = useRef<number | null>(null);

  // 终端通过 MCP 读取当前文章时，始终使用阅读区实际选中的文章 ID。
  useEffect(() => {
    onSelectedArticleChange?.(
      view === 'list' ? (selectedArticle?.id ?? null) : null,
      view === 'list' ? (selectedArticle?.title ?? '') : '',
    );
  }, [
    onSelectedArticleChange,
    view,
    selectedArticle?.id,
    selectedArticle?.title,
  ]);

  // Filters & Pagination
  const PAGE_SIZE = 80;
  const [filterMode, setFilterMode] = useState<
    'all' | 'unread' | 'starred' | 'audio'
  >('all');
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    null,
  );
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'smart'>(
    'newest',
  );
  const rankRequest = useRef<
    | { rankAt: number; rankRules: ReturnType<typeof readFeedHomeRules> }
    | undefined
  >(undefined);
  const [hideDuplicates, setHideDuplicates] = useState(true);
  const articleScopeKey = JSON.stringify([
    section,
    selectedChannelId,
    selectedCategory,
    filterMode,
    debouncedSearch,
    sortOrder,
    hideDuplicates,
  ]);
  const [loadedArticleScope, setLoadedArticleScope] = useState<string | null>(
    null,
  );
  const [failedArticleScope, setFailedArticleScope] = useState<string | null>(
    null,
  );
  const articlesInScope = loadedArticleScope === articleScopeKey;
  const articleListFailed = failedArticleScope === articleScopeKey;
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingArticleContent, setLoadingArticleContent] = useState(false);
  const [loadingFullArticle, setLoadingFullArticle] = useState(false);
  const [fullArticleNotice, setFullArticleNotice] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshProgress, setRefreshProgress] =
    useState<FeedRefreshProgress | null>(null);
  const [homeRevision, setHomeRevision] = useState(0);
  const [refreshingChannelId, setRefreshingChannelId] = useState<string | null>(
    null,
  );
  const [refreshIntervalMin, setRefreshIntervalMin] = useState<number>(() =>
    readRefreshIntervalMin(),
  );
  const [channelJob, setChannelJob] =
    useState<FeedChannelTranslationProgress | null>(null);
  const [channelStatus, setChannelStatus] = useState('');
  const [translatedIds, setTranslatedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [translationEpoch, setTranslationEpoch] = useState(0);
  const cancelChannelRef = useRef(false);
  const channelRunningRef = useRef(false);
  const articleBusyRef = useRef(false);
  const articleReqSeqRef = useRef(0);
  const nextOffset = useRef(0);
  const articleDetailCacheRef = useRef<Map<string, FeedArticle>>(new Map());
  const autoFullTriedRef = useRef<Set<string>>(new Set());
  const iconSyncAttemptedRef = useRef(false);
  const selectedArticleRef = useRef<FeedArticle | null>(null);
  const directArticleId = useRef<string | null>(null);
  selectedArticleRef.current = selectedArticle;

  type SectionSnapshot = {
    view: 'home' | 'list';
    filterMode: 'all' | 'unread' | 'starred' | 'audio';
    selectedChannelId: string | null;
    selectedCategory: string | null;
    searchQuery: string;
    debouncedSearch: string;
    selectedArticle: FeedArticle | null;
    isGalaxyOpen: boolean;
  };
  const prevSectionRef = useRef<FeedSection>(section);
  const sectionSnapshotsRef = useRef<Record<FeedSection, SectionSnapshot>>({
    articles: {
      view: 'home',
      filterMode: 'all',
      selectedChannelId: null,
      selectedCategory: null,
      searchQuery: '',
      debouncedSearch: '',
      selectedArticle: null,
      isGalaxyOpen: false,
    },
    podcasts: {
      view: 'list',
      filterMode: 'all',
      selectedChannelId: null,
      selectedCategory: null,
      searchQuery: '',
      debouncedSearch: '',
      selectedArticle: null,
      isGalaxyOpen: false,
    },
  });

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    let cancelled = false;
    void listFeedTranslationIndex()
      .then((entries) => {
        if (cancelled) return;
        setTranslatedIds((current) => {
          const next = new Set(current);
          for (const entry of entries) next.add(entry.articleId);
          return next;
        });
      })
      .catch((error) => {
        console.error('读取译文索引失败：', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setFullArticleNotice('');
    if (channelRunningRef.current) return;
    setChannelStatus('');
  }, [selectedArticle?.id]);

  // Dialogs
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isOpmlOpen, setIsOpmlOpen] = useState(false);
  const [isStorageOpen, setIsStorageOpen] = useState(false);
  const [isCreateCategoryOpen, setIsCreateCategoryOpen] = useState(false);
  const [isGalaxyOpen, setIsGalaxyOpen] = useState(false);
  const [opmlMode, setOpmlMode] = useState<'import' | 'export'>('import');
  const [exportData, setExportData] = useState('');

  useEffect(() => {
    const prev = prevSectionRef.current;
    if (prev === section) return;
    sectionSnapshotsRef.current[prev] = {
      view,
      filterMode,
      selectedChannelId,
      selectedCategory,
      searchQuery,
      debouncedSearch,
      selectedArticle: selectedArticleRef.current,
      isGalaxyOpen,
    };
    const next = sectionSnapshotsRef.current[section];
    prevSectionRef.current = section;
    directArticleId.current = next.selectedArticle?.id ?? null;
    setView(section === 'podcasts' ? 'list' : next.view);
    setFilterMode(next.filterMode === 'audio' ? 'all' : next.filterMode);
    setSelectedChannelId(next.selectedChannelId);
    setSelectedCategory(next.selectedCategory);
    setSearchQuery(next.searchQuery);
    setDebouncedSearch(next.debouncedSearch);
    setSelectedArticle(next.selectedArticle);
    setIsGalaxyOpen(section === 'podcasts' ? false : next.isGalaxyOpen);
    setFocusReading(false);
  }, [
    section,
    view,
    filterMode,
    selectedChannelId,
    selectedCategory,
    searchQuery,
    debouncedSearch,
    isGalaxyOpen,
  ]);

  // ---------------------------------------------------------------------------
  // Data Loaders
  // ---------------------------------------------------------------------------
  const hydrateSelectedArticle = useCallback(async (article: FeedArticle) => {
    if (article.content) {
      articleDetailCacheRef.current.set(article.id, article);
      setLoadingArticleContent(false);
      return;
    }
    const cached = articleDetailCacheRef.current.get(article.id);
    if (cached && cached.content) {
      setSelectedArticle((curr) =>
        curr?.id === article.id ? { ...curr, content: cached.content } : curr,
      );
      setLoadingArticleContent(false);
      return;
    }
    setLoadingArticleContent(true);
    try {
      const full = await feedApi.getArticle(article.id);
      if (full) {
        articleDetailCacheRef.current.set(full.id, full);
        setSelectedArticle((curr) =>
          curr?.id === full.id
            ? {
                ...full,
                readStatus: curr.readStatus,
                starred: curr.starred,
              }
            : curr,
        );
      }
    } catch (err) {
      console.error('加载文章正文失败：', err);
    } finally {
      setLoadingArticleContent(false);
    }
  }, []);

  const reloadOverview = useCallback(async () => {
    try {
      const data = await feedApi.getOverview();
      setOverview(data);
    } catch (err) {
      console.error('加载订阅概览失败：', err);
    }
  }, []);

  const listRankRules = useMemo(
    () =>
      sortOrder === 'smart'
        ? { interests: homeRules.interests, mutes: homeRules.mutes }
        : null,
    [sortOrder, homeRules.interests, homeRules.mutes],
  );
  const reloadArticles = useCallback(async () => {
    const reqSeq = ++articleReqSeqRef.current;
    rankRequest.current = listRankRules
      ? {
          rankAt: Math.floor(Date.now() / 1000),
          rankRules: listRankRules,
        }
      : undefined;
    setLoadingArticles(true);
    setFailedArticleScope(null);
    try {
      const list = await feedApi.listArticles({
        channelId: selectedChannelId || undefined,
        category: selectedCategory || undefined,
        readStatus: filterMode === 'unread' ? 'unread' : undefined,
        starred: filterMode === 'starred' ? true : undefined,
        hasAudio: section === 'podcasts',
        search: debouncedSearch || undefined,
        includeContent: false,
        dedupe: hideDuplicates,
        sortOrder,
        ...rankRequest.current,
        limit: PAGE_SIZE,
        offset: 0,
      });
      if (reqSeq !== articleReqSeqRef.current) return;
      setArticles(list);
      setLoadedArticleScope(articleScopeKey);
      nextOffset.current = list.length;
      setHasMore(list.length === PAGE_SIZE);

      // Keep selection (preserving hydrated body) or pick first
      const curr = selectedArticleRef.current;
      const found = curr ? list.find((a) => a.id === curr.id) : null;
      const nextSelection = found
        ? {
            ...found,
            content:
              curr?.content ||
              articleDetailCacheRef.current.get(found.id)?.content ||
              '',
          }
        : curr && curr.id === directArticleId.current
          ? curr
          : list[0]
            ? {
                ...list[0],
                content:
                  articleDetailCacheRef.current.get(list[0].id)?.content || '',
              }
            : null;
      setSelectedArticle(nextSelection);
      if (nextSelection && !nextSelection.content) {
        void hydrateSelectedArticle(nextSelection);
      }
    } catch (err) {
      if (reqSeq !== articleReqSeqRef.current) return;
      setFailedArticleScope(articleScopeKey);
      console.error('加载文章列表失败：', err);
    } finally {
      if (reqSeq === articleReqSeqRef.current) {
        setLoadingArticles(false);
      }
    }
  }, [
    section,
    selectedChannelId,
    selectedCategory,
    filterMode,
    debouncedSearch,
    hideDuplicates,
    sortOrder,
    listRankRules,
    articleScopeKey,
    hydrateSelectedArticle,
  ]);

  const handleLoadMoreArticles = useCallback(async () => {
    if (loadingMore || loadingArticles || !hasMore) return;
    const reqSeq = articleReqSeqRef.current;
    setLoadingMore(true);
    try {
      const nextBatch = await feedApi.listArticles({
        channelId: selectedChannelId || undefined,
        category: selectedCategory || undefined,
        readStatus: filterMode === 'unread' ? 'unread' : undefined,
        starred: filterMode === 'starred' ? true : undefined,
        hasAudio: section === 'podcasts',
        search: debouncedSearch || undefined,
        includeContent: false,
        dedupe: hideDuplicates,
        sortOrder,
        ...rankRequest.current,
        limit: PAGE_SIZE,
        offset: nextOffset.current,
      });
      if (reqSeq !== articleReqSeqRef.current) return;
      nextOffset.current += nextBatch.length;
      setArticles((prev) => {
        const existingIds = new Set(prev.map((a) => a.id));
        const unique = nextBatch.filter((a) => !existingIds.has(a.id));
        return unique.length > 0 ? [...prev, ...unique] : prev;
      });
      setHasMore(nextBatch.length === PAGE_SIZE);
    } catch (err) {
      console.error('加载更多文章失败：', err);
    } finally {
      setLoadingMore(false);
    }
  }, [
    section,
    loadingMore,
    loadingArticles,
    hasMore,
    selectedChannelId,
    selectedCategory,
    filterMode,
    debouncedSearch,
    hideDuplicates,
    sortOrder,
  ]);

  const loadGalaxyChannelArticles = useCallback(
    (channelId: string) =>
      feedApi.listArticles({
        channelId,
        hasAudio: section === 'podcasts',
        limit: 20,
      }),
    [section],
  );

  const sectionOverview = useMemo(
    () =>
      buildSectionOverview(
        overview,
        section,
        podcastChannelHints,
        podcastCategoryHints,
      ),
    [overview, section, podcastChannelHints, podcastCategoryHints],
  );

  const viewRef = useRef(view);
  const isPodcastSectionRef = useRef(isPodcastSection);
  const reloadArticlesRef = useRef(reloadArticles);
  viewRef.current = view;
  isPodcastSectionRef.current = isPodcastSection;
  reloadArticlesRef.current = reloadArticles;

  const syncVisibleData = useCallback(async () => {
    setHomeRevision((current) => current + 1);
    if (viewRef.current === 'list' || isPodcastSectionRef.current) {
      await Promise.all([reloadOverview(), reloadArticlesRef.current()]);
    } else {
      setLoadedArticleScope(null);
      await reloadOverview();
    }
  }, [reloadOverview]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    let lastNewArticles = 0;
    let lastIncrementalAt = 0;

    void listen<FeedRefreshProgress>('feed-refresh-progress', (event) => {
      if (!active) return;
      const progress = event.payload;
      if (progress.finished) {
        lastNewArticles = 0;
        setRefreshProgress(null);
        articleDetailCacheRef.current.clear();
        void syncVisibleData();
        return;
      }

      setRefreshProgress(progress);
      const nowMs = Date.now();
      if (
        progress.newArticles > lastNewArticles &&
        nowMs - lastIncrementalAt >= 1200
      ) {
        lastNewArticles = progress.newArticles;
        lastIncrementalAt = nowMs;
        setHomeRevision((current) => current + 1);
        void reloadOverview();
      }
    })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [reloadOverview, syncVisibleData]);

  useEffect(() => {
    if (
      !externalRevision ||
      externalRevision === handledExternalRevision.current
    )
      return;
    handledExternalRevision.current = externalRevision;
    void syncVisibleData();
  }, [externalRevision, syncVisibleData]);

  // 仅在首次挂载时预置订阅源并加载概览；列表视图按需惰性加载，避免在「今日简报」下多余查库。
  useEffect(() => {
    let active = true;
    const initialize = async () => {
      let refreshPromise: Promise<void> | null = null;
      try {
        // 仅由后端依据 feed_seed_state 控制首次预置，尊重用户主动清空所有订阅源。
        const seedResult = await seedDefaultSourcesOnce(false);
        refreshPromise = seedResult.refreshPromise;
      } catch (err) {
        console.warn('初始化预置订阅源失败：', err);
      }

      if (!active) return;
      await reloadOverview();

      if (refreshPromise) {
        void refreshPromise.then(async () => {
          if (active) await syncVisibleData();
        });
      }
    };

    void initialize();
    return () => {
      active = false;
    };
  }, [reloadOverview, syncVisibleData]);

  // 惰性加载文章列表：仅当处于列表阅读或播客视图时拉取列表与首篇正文。
  useEffect(() => {
    if (view === 'list' || isPodcastSection) {
      void reloadArticles();
    }
  }, [view, isPodcastSection, reloadArticles]);

  // ---------------------------------------------------------------------------
  // Article Actions
  // ---------------------------------------------------------------------------
  const handleSelectArticle = useCallback(
    async (article: FeedArticle, fromAnotherView = false) => {
      const cached = articleDetailCacheRef.current.get(article.id);
      const nextArticle =
        !article.content && cached?.content
          ? { ...article, content: cached.content }
          : article;
      directArticleId.current = fromAnotherView ? article.id : null;
      selectedArticleRef.current = nextArticle;
      setSelectedArticle(nextArticle);
      if (!nextArticle.content) {
        void hydrateSelectedArticle(nextArticle);
      }
      // Auto-mark as read if unread
      if (article.readStatus === 'unread') {
        try {
          await feedApi.setArticleRead(article.id, 'read');
          setArticles((prev) =>
            prev.map((a) =>
              a.id === article.id ? { ...a, readStatus: 'read' } : a,
            ),
          );
          setSelectedArticle((curr) =>
            curr?.id === article.id ? { ...curr, readStatus: 'read' } : curr,
          );
          void reloadOverview();
        } catch (e) {
          console.error('标记文章已读失败：', e);
        }
      }
    },
    [reloadOverview, hydrateSelectedArticle],
  );

  const handlePlayAudio = useCallback(
    (article: FeedArticle) => {
      const cached = articleDetailCacheRef.current.get(article.id);
      const nextArticle =
        !article.content && cached?.content
          ? { ...article, content: cached.content }
          : article;
      directArticleId.current = article.id;
      selectedArticleRef.current = nextArticle;
      setSelectedArticle(nextArticle);
      if (!nextArticle.content) {
        void hydrateSelectedArticle(nextArticle);
      }
      if (
        playingArticle?.id === nextArticle.id &&
        playingArticle.audioUrl === nextArticle.audioUrl
      )
        togglePlay();
      else playArticle(nextArticle);
    },
    [playingArticle, togglePlay, playArticle, hydrateSelectedArticle],
  );

  useEffect(() => {
    const request = focusArticleRequest;
    if (!request || handledFocusRequestRef.current === request.id) return;
    handledFocusRequestRef.current = request.id;
    const targetSection: FeedSection = request.article.audioUrl?.trim()
      ? 'podcasts'
      : 'articles';
    sectionSnapshotsRef.current[targetSection] = {
      ...sectionSnapshotsRef.current[targetSection],
      view: 'list',
      selectedArticle: request.article,
      isGalaxyOpen: false,
    };
    if (section !== targetSection) {
      setFeedSection(targetSection);
    }
    setIsGalaxyOpen(false);
    directArticleId.current = request.article.id;
    setView('list');
    setSelectedArticle(request.article);
    if (!request.article.content) {
      void hydrateSelectedArticle(request.article);
    }
    onFocusArticleRequestHandled?.(request.id);
  }, [
    focusArticleRequest,
    section,
    setFeedSection,
    onFocusArticleRequestHandled,
    hydrateSelectedArticle,
  ]);

  const handleToggleRead = useCallback(
    async (articleId: string, currentStatus: 'read' | 'unread') => {
      const nextStatus = currentStatus === 'read' ? 'unread' : 'read';
      try {
        await feedApi.setArticleRead(articleId, nextStatus);
        setArticles((prev) =>
          prev.map((a) =>
            a.id === articleId ? { ...a, readStatus: nextStatus } : a,
          ),
        );
        setSelectedArticle((curr) =>
          curr?.id === articleId ? { ...curr, readStatus: nextStatus } : curr,
        );
        reloadOverview();
      } catch (e) {
        console.error('切换已读状态失败：', e);
      }
    },
    [reloadOverview],
  );

  const handleToggleStar = useCallback(
    async (articleId: string, currentStarred: boolean) => {
      const nextStarred = !currentStarred;
      try {
        await feedApi.setArticleStarred(articleId, nextStarred);
        setArticles((prev) =>
          prev.map((a) =>
            a.id === articleId ? { ...a, starred: nextStarred } : a,
          ),
        );
        setSelectedArticle((curr) =>
          curr?.id === articleId ? { ...curr, starred: nextStarred } : curr,
        );
        reloadOverview();
      } catch (e) {
        console.error('切换收藏状态失败：', e);
      }
    },
    [reloadOverview],
  );

  const handleMarkAllRead = useCallback(async () => {
    try {
      await feedApi.markAllRead(
        selectedChannelId || undefined,
        selectedCategory || undefined,
      );
      await Promise.all([reloadOverview(), reloadArticles()]);
    } catch (e) {
      console.error('全部标记已读失败：', e);
    }
  }, [selectedChannelId, selectedCategory, reloadOverview, reloadArticles]);

  const handleMarkCategoryRead = useCallback(
    async (category: string) => {
      try {
        await feedApi.markAllRead(undefined, category);
        await Promise.all([reloadOverview(), reloadArticles()]);
      } catch (e) {
        console.error('标记分类已读失败：', e);
      }
    },
    [reloadOverview, reloadArticles],
  );

  const handleGenerateMindmap = useCallback(
    async (articleId: string, title: string) => {
      try {
        const rawMd = await feedApi.articleToMindmap(articleId);
        const md = rawMd
          .replace(/&rsquo;|&lsquo;|&#8217;|&#8216;/g, "'")
          .replace(/&rdquo;|&ldquo;|&#8220;|&#8221;/g, '"')
          .replace(/&hellip;|&#8230;/g, '...')
          .replace(/&mdash;|&#8212;/g, '—')
          .replace(/&ndash;|&#8211;/g, '–')
          .replace(/&apos;|&#39;/g, "'")
          .replace(/&quot;|&#34;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&nbsp;/g, ' ');
        if (onOpenMindmap) {
          onOpenMindmap(md, title);
        }
      } catch (e) {
        console.error('生成思维导图失败：', e);
        alert(
          `生成思维导图失败：${e instanceof Error ? e.message : String(e)}`,
        );
      }
    },
    [onOpenMindmap],
  );

  // ---------------------------------------------------------------------------
  // Channel & OPML Handlers
  // ---------------------------------------------------------------------------
  const handleAddChannel = useCallback(
    async (url: string, category?: string, customTitle?: string) => {
      const added = await feedApi.addChannel(url, category, customTitle);
      if (section === 'podcasts' && added?.id) {
        setPodcastChannelHints((prev) => {
          const next = new Set(prev);
          next.add(added.id);
          writeStoredIdSet(PODCAST_CHANNEL_HINTS_KEY, next);
          return next;
        });
      }
      await syncVisibleData();
    },
    [section, syncVisibleData],
  );

  const handleCreateCategory = useCallback(
    async (name: string) => {
      await feedApi.createCategory(name);
      if (section === 'podcasts' && name.trim()) {
        setPodcastCategoryHints((prev) => {
          const next = new Set(prev);
          next.add(name.trim().toLowerCase());
          writeStoredIdSet(PODCAST_CATEGORY_HINTS_KEY, next);
          return next;
        });
      }
      await reloadOverview();
    },
    [section, reloadOverview],
  );

  const handleDeleteChannel = useCallback(
    async (channelId: string) => {
      try {
        await feedApi.deleteChannel(channelId);
        if (selectedChannelId === channelId) {
          setSelectedChannelId(null);
        }
        await syncVisibleData();
      } catch (e) {
        console.error('退订失败：', e);
      }
    },
    [selectedChannelId, syncVisibleData],
  );

  const handleRestoreDefaultFeeds = useCallback(async () => {
    setLoadingArticles(true);
    try {
      // 步骤 1：尝试种子接口
      try {
        await seedDefaultSourcesOnce(true);
      } catch (err) {
        console.warn('种子接口未响应，执行直通注入：', err);
      }

      // 步骤 2：直通注入全量金融、军事与公共机构订阅源及播客
      const current = await feedApi.getOverview().catch(() => null);
      if (!current || (current.channels?.length ?? 0) === 0) {
        await feedApi.importOpml(DEFAULT_STARTER_FEEDS);
      }

      // 步骤 3：立即更新界面
      await syncVisibleData();

      // 步骤 4：后台触发内容同步
      void feedApi.refreshAllChannels().then(async () => {
        await syncVisibleData();
      });
    } catch (err) {
      console.error('恢复推荐订阅源失败：', err);
    } finally {
      setLoadingArticles(false);
    }
  }, [syncVisibleData]);

  const handleCancelRefresh = useCallback(() => {
    void feedApi.cancelRefresh().catch((err) => {
      console.error('停止刷新失败：', err);
    });
  }, []);

  const handleRefreshAll = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      if ((overview?.channels?.length ?? 0) === 0) {
        await handleRestoreDefaultFeeds();
        return;
      }
      await feedApi.refreshAllChannels();
      articleDetailCacheRef.current.clear();
      await syncVisibleData();
    } catch (e) {
      console.error('刷新订阅源失败：', e);
    } finally {
      setIsRefreshing(false);
      setRefreshProgress(null);
    }
  }, [
    isRefreshing,
    overview?.channels?.length,
    handleRestoreDefaultFeeds,
    syncVisibleData,
  ]);

  const handleLoadFullArticle = useCallback(
    async (articleId: string, silentSuccess = false) => {
      if (loadingFullArticle) return;
      setLoadingFullArticle(true);
      setFullArticleNotice(silentSuccess ? '' : '正在抓取原网页并提取全文...');
      try {
        const updated = await feedApi.loadFullArticle(articleId);
        articleDetailCacheRef.current.set(updated.id, updated);
        setSelectedArticle((curr) =>
          curr?.id === updated.id
            ? {
                ...updated,
                readStatus: curr.readStatus,
                starred: curr.starred,
              }
            : curr,
        );
        setArticles((prev) =>
          prev.map((a) =>
            a.id === updated.id
              ? {
                  ...a,
                  hasFullContent: true,
                  readingTimeMin: updated.readingTimeMin,
                }
              : a,
          ),
        );
        setFullArticleNotice(silentSuccess ? '' : '已提取完整正文到阅读器。');
      } catch (err) {
        setFullArticleNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingFullArticle(false);
      }
    },
    [loadingFullArticle],
  );

  const handleRevertFullArticle = useCallback(async (articleId: string) => {
    setLoadingFullArticle(true);
    setFullArticleNotice('');
    try {
      const reverted = await feedApi.revertFullArticle(articleId);
      articleDetailCacheRef.current.set(reverted.id, reverted);
      setSelectedArticle((curr) =>
        curr?.id === reverted.id
          ? {
              ...reverted,
              readStatus: curr.readStatus,
              starred: curr.starred,
            }
          : curr,
      );
      setArticles((prev) =>
        prev.map((a) =>
          a.id === reverted.id
            ? {
                ...a,
                hasFullContent: false,
                readingTimeMin: reverted.readingTimeMin,
              }
            : a,
        ),
      );
      setFullArticleNotice('已恢复原始 RSS 摘要内容。');
    } catch (err) {
      setFullArticleNotice(
        `恢复摘要失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setLoadingFullArticle(false);
    }
  }, []);

  // 订阅源开启“始终自动提取全文”时，点开尚未抓取全文的文章自动静默提取。
  useEffect(() => {
    if (!selectedArticle || !overview || loadingArticleContent) return;
    if (!selectedArticle.url || selectedArticle.hasFullContent) return;
    const ch = overview.channels.find(
      (c) => c.id === selectedArticle.channelId,
    );
    if (!ch?.alwaysLoadFull) return;
    if (autoFullTriedRef.current.has(selectedArticle.id)) return;
    autoFullTriedRef.current.add(selectedArticle.id);
    void handleLoadFullArticle(selectedArticle.id, true);
  }, [selectedArticle, overview, loadingArticleContent, handleLoadFullArticle]);

  // 首次检测到有缺失图标的订阅源时，静默异步拉取站点 Favicon。
  useEffect(() => {
    if (!overview || iconSyncAttemptedRef.current) return;
    const hasMissing = overview.channels.some((c) => c.icon === null);
    if (!hasMissing) return;
    iconSyncAttemptedRef.current = true;
    void feedApi
      .syncMissingIcons()
      .then((count) => {
        if (count > 0) void reloadOverview();
      })
      .catch(() => undefined);
  }, [overview, reloadOverview]);

  const handleUpdateChannel = useCallback(
    async (channelId: string, title: string, category?: string) => {
      await feedApi.updateChannel(channelId, title, category);
      await syncVisibleData();
    },
    [syncVisibleData],
  );

  const handleSetChannelOptions = useCallback(
    async (
      channelId: string,
      options: {
        pinned?: boolean;
        alwaysLoadFull?: boolean;
        keepLimit?: number;
      },
    ) => {
      await feedApi.setChannelOptions(channelId, options);
      await syncVisibleData();
    },
    [syncVisibleData],
  );

  const handleMarkChannelRead = useCallback(
    async (channelId: string) => {
      await feedApi.markAllRead(channelId, undefined);
      await syncVisibleData();
    },
    [syncVisibleData],
  );

  const handleDeleteCategory = useCallback(
    async (category: string) => {
      await feedApi.deleteCategory(category);
      if (selectedCategory === category) {
        setSelectedCategory(null);
      }
      await syncVisibleData();
    },
    [selectedCategory, syncVisibleData],
  );

  const handleRenameCategory = useCallback(
    async (category: string, name: string) => {
      await feedApi.renameCategory(category, name);
      if (selectedCategory === category) setSelectedCategory(name);
      const oldKey = category.toLowerCase();
      const newKey = name.trim().toLowerCase();
      if (newKey && podcastCategoryHints.has(oldKey)) {
        setPodcastCategoryHints((prev) => {
          const next = new Set(prev);
          next.delete(oldKey);
          next.add(newKey);
          writeStoredIdSet(PODCAST_CATEGORY_HINTS_KEY, next);
          return next;
        });
      }
      await syncVisibleData();
    },
    [syncVisibleData, selectedCategory, podcastCategoryHints],
  );

  const handleChangeRefreshInterval = useCallback((minutes: number) => {
    setRefreshIntervalMin(minutes);
    try {
      localStorage.setItem(REFRESH_INTERVAL_KEY, String(minutes));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleRefreshSingleChannel = useCallback(
    async (channelId: string) => {
      if (refreshingChannelId) return;
      setRefreshingChannelId(channelId);
      try {
        await feedApi.refreshChannel(channelId);
        articleDetailCacheRef.current.clear();
      } catch (e) {
        console.warn('刷新单个订阅源失败：', e);
      } finally {
        setRefreshingChannelId(null);
        await syncVisibleData();
      }
    },
    [refreshingChannelId, syncVisibleData],
  );

  const handleOpenExportOpml = useCallback(async () => {
    try {
      const data = await feedApi.exportOpml();
      setExportData(data);
      setOpmlMode('export');
      setIsOpmlOpen(true);
    } catch (e) {
      console.error('导出 OPML 失败：', e);
    }
  }, []);

  // 可选后台定时静默刷新（仅当用户在存储设置中开启）
  useEffect(() => {
    if (!refreshIntervalMin || refreshIntervalMin <= 0) return;
    const ms = refreshIntervalMin * 60 * 1000;
    const timer = window.setInterval(() => {
      void feedApi
        .refreshAllChannels()
        .then((newCount) => {
          if (newCount > 0) {
            articleDetailCacheRef.current.clear();
            void syncVisibleData();
          }
        })
        .catch(() => undefined);
    }, ms);
    return () => window.clearInterval(timer);
  }, [refreshIntervalMin, syncVisibleData]);

  // ---------------------------------------------------------------------------
  // Keyboard Shortcuts (J/K navigation, S star, M read, F full article)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (
        document.querySelector('dialog[open]') ||
        isAddOpen ||
        isOpmlOpen ||
        isStorageOpen ||
        isCreateCategoryOpen
      )
        return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [role="menu"]'))
      )
        return;
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
        return;
      }
      if (isGalaxyOpen || view !== 'list') return;
      if (e.key === 'Escape' && focusReading) {
        e.preventDefault();
        setFocusReading(false);
        return;
      }
      if (e.key.toLowerCase() === 'z') {
        if (selectedArticle) {
          e.preventDefault();
          setFocusReading((current) => !current);
        }
        return;
      }
      if (e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setHideDuplicates((current) => !current);
        return;
      }

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (articles.length === 0) return;
        const idx = selectedArticle
          ? articles.findIndex((a) => a.id === selectedArticle.id)
          : -1;
        const nextIdx = Math.min(articles.length - 1, idx + 1);
        handleSelectArticle(articles[nextIdx]);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (articles.length === 0) return;
        const idx = selectedArticle
          ? articles.findIndex((a) => a.id === selectedArticle.id)
          : 0;
        const prevIdx = Math.max(0, idx - 1);
        handleSelectArticle(articles[prevIdx]);
      } else if (e.key === 's') {
        if (selectedArticle) {
          e.preventDefault();
          handleToggleStar(selectedArticle.id, selectedArticle.starred);
        }
      } else if (e.key === 'm') {
        if (selectedArticle) {
          e.preventDefault();
          handleToggleRead(selectedArticle.id, selectedArticle.readStatus);
        }
      } else if (e.key === 'f') {
        if (selectedArticle?.url) {
          e.preventDefault();
          if (selectedArticle.hasFullContent) {
            void handleRevertFullArticle(selectedArticle.id);
          } else {
            void handleLoadFullArticle(selectedArticle.id);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    active,
    view,
    focusReading,
    isGalaxyOpen,
    isAddOpen,
    isOpmlOpen,
    isStorageOpen,
    isCreateCategoryOpen,
    articles,
    selectedArticle,
    handleSelectArticle,
    handleToggleStar,
    handleToggleRead,
    handleLoadFullArticle,
    handleRevertFullArticle,
  ]);

  const handleTranslateChannel = async () => {
    if (
      !selectedChannelId ||
      articleBusyRef.current ||
      channelRunningRef.current
    ) {
      return;
    }
    const channel = overview?.channels.find(
      (item) => item.id === selectedChannelId,
    );
    if (!channel) return;
    if (!provider.baseUrl.trim() || !provider.model.trim()) {
      setChannelStatus('请先在模型设置中填写 API 地址和模型名称。');
      return;
    }
    channelRunningRef.current = true;
    cancelChannelRef.current = false;
    setChannelStatus('正在整理此源的文章…');
    setChannelJob({
      done: 0,
      total: 0,
      title: '',
      paragraphDone: 0,
      paragraphTotal: 0,
    });
    try {
      let batch = await feedApi.listArticles({
        channelId: selectedChannelId,
        readStatus: 'unread',
        limit: 100,
      });
      const usedRecent = batch.length === 0;
      if (usedRecent) {
        batch = await feedApi.listArticles({
          channelId: selectedChannelId,
          limit: 100,
        });
      }
      const result = await translateChannelArticles({
        articles: batch,
        channelTitle: channel.title,
        provider,
        shouldCancel: () => cancelChannelRef.current,
        onArticleSaved: (articleId) => {
          setTranslatedIds((current) => {
            if (current.has(articleId)) return current;
            const next = new Set(current);
            next.add(articleId);
            return next;
          });
          if (selectedArticleRef.current?.id === articleId) {
            setTranslationEpoch((value) => value + 1);
          }
        },
        onProgress: (progress) => {
          setChannelJob(progress);
          setChannelStatus(
            `正在翻译 ${progress.done}/${progress.total} 篇 · ${progress.title}`,
          );
        },
      });
      if (result.cancelled) {
        setChannelStatus(
          result.translated.length > 0
            ? `已取消。这一轮保存了 ${result.translated.length} 篇。`
            : '已取消翻译。',
        );
      } else if (result.translated.length === 0) {
        setChannelStatus(
          usedRecent
            ? '此源最近的文章都已有译文。'
            : '此源的未读文章都已有译文。',
        );
      } else {
        setChannelStatus(`此源已翻译 ${result.translated.length} 篇。`);
      }
    } catch (error) {
      setChannelStatus(`翻译失败：${feedTranslationErrorMessage(error)}`);
    } finally {
      channelRunningRef.current = false;
      setChannelJob(null);
    }
  };

  return (
    <div className="feed-workspace-frame">
      {!isPodcastSection && (
        <nav className="feed-view-nav" aria-label="RSS 视图">
          <button
            type="button"
            aria-pressed={view === 'home' && !isGalaxyOpen}
            onClick={() => {
              setView('home');
              setIsGalaxyOpen(false);
              setFocusReading(false);
            }}
          >
            今日简报
          </button>
          <button
            type="button"
            aria-pressed={view === 'list' && !isGalaxyOpen}
            onClick={() => {
              setView('list');
              setIsGalaxyOpen(false);
            }}
          >
            列表阅读
          </button>
          <button
            type="button"
            aria-pressed={isGalaxyOpen}
            onClick={() => setIsGalaxyOpen((current) => !current)}
          >
            星系图谱
          </button>
          <button
            type="button"
            className="feed-view-help"
            onClick={() => setShowShortcuts(true)}
          >
            快捷键
          </button>
        </nav>
      )}
      <div
        className="feed-workspace"
        data-view={view}
        data-density={readingPreferences.density}
        data-focus={focusReading && view === 'list' && Boolean(selectedArticle)}
      >
        <FeedSidebar
          section={section}
          podcastChannelHints={podcastChannelHints}
          podcastCategoryHints={podcastCategoryHints}
          overview={overview}
          active={active && !isGalaxyOpen}
          listActive={view === 'list' && !isGalaxyOpen}
          selectedChannelId={selectedChannelId}
          selectedCategory={selectedCategory}
          currentFilterMode={filterMode}
          onSelectAll={() => {
            directArticleId.current = null;
            setView('list');
            setSelectedChannelId(null);
            setSelectedCategory(null);
            setFilterMode('all');
          }}
          onSelectUnread={() => {
            directArticleId.current = null;
            setView('list');
            setSelectedChannelId(null);
            setSelectedCategory(null);
            setFilterMode('unread');
          }}
          onSelectStarred={() => {
            directArticleId.current = null;
            setView('list');
            setSelectedChannelId(null);
            setSelectedCategory(null);
            setFilterMode('starred');
          }}
          onSelectAudio={() => {
            directArticleId.current = null;
            setView('list');
            setSelectedChannelId(null);
            setSelectedCategory(null);
            setFilterMode('audio');
          }}
          onSelectCategory={(cat) => {
            directArticleId.current = null;
            setView('list');
            setSelectedChannelId(null);
            setSelectedCategory(cat);
            setFilterMode((prev) =>
              prev === 'starred' || prev === 'audio' ? 'all' : prev,
            );
          }}
          onSelectChannel={(chId) => {
            directArticleId.current = null;
            setView('list');
            setSelectedChannelId(chId);
            setSelectedCategory(null);
            setFilterMode((prev) =>
              prev === 'starred' || prev === 'audio' ? 'all' : prev,
            );
          }}
          onOpenAddDialog={() => setIsAddOpen(true)}
          onOpenCreateCategory={() => setIsCreateCategoryOpen(true)}
          onOpenImportOpml={() => {
            setOpmlMode('import');
            setIsOpmlOpen(true);
          }}
          onOpenExportOpml={handleOpenExportOpml}
          onOpenStorage={() => setIsStorageOpen(true)}
          onRefreshAll={handleRefreshAll}
          onCancelRefresh={handleCancelRefresh}
          onRefreshChannel={(chId) => void handleRefreshSingleChannel(chId)}
          onUpdateChannel={handleUpdateChannel}
          onSetChannelOptions={handleSetChannelOptions}
          onMarkChannelRead={handleMarkChannelRead}
          onDeleteChannel={handleDeleteChannel}
          onMarkCategoryRead={handleMarkCategoryRead}
          onDeleteCategory={handleDeleteCategory}
          onRenameCategory={handleRenameCategory}
          onRestoreDefaultFeeds={handleRestoreDefaultFeeds}
          isRestoring={loadingArticles}
          isRefreshing={isRefreshing}
          refreshProgress={refreshProgress}
          refreshingChannelId={refreshingChannelId}
        />

        {view === 'home' && !isPodcastSection && (
          <FeedHomeView
            overview={overview}
            homeRevision={homeRevision}
            onRefresh={handleRefreshAll}
            onCancelRefresh={handleCancelRefresh}
            refreshing={isRefreshing}
            refreshProgress={refreshProgress}
            range={homeRange}
            rules={homeRules}
            onChangeRange={setHomeRange}
            onChangeRules={setHomeRules}
            onOpenArticle={(article) => {
              if (article.audioUrl?.trim()) {
                setFeedSection('podcasts');
                sectionSnapshotsRef.current.podcasts = {
                  ...sectionSnapshotsRef.current.podcasts,
                  view: 'list',
                  selectedArticle: article,
                  isGalaxyOpen: false,
                };
              } else {
                setView('list');
              }
              void handleSelectArticle(article, true);
            }}
            onOpenChannel={(id) => {
              directArticleId.current = null;
              setSelectedChannelId(id);
              setSelectedCategory(null);
              setFilterMode('all');
              setSearchQuery('');
              setView('list');
            }}
          />
        )}
        <FeedArticleList
          section={section}
          articles={articlesInScope ? articles : []}
          sources={sectionOverview.channels}
          scopeKey={articleScopeKey}
          markReadScope={
            selectedChannelId
              ? '「' +
                (sectionOverview.channels.find(
                  (channel) => channel.id === selectedChannelId,
                )?.title || (isPodcastSection ? '当前播客源' : '当前订阅源')) +
                (isPodcastSection ? '」中的节目' : '」中的文章')
              : selectedCategory
                ? '「' +
                  selectedCategory +
                  (isPodcastSection ? '」中的节目' : '」中的文章')
                : isPodcastSection
                  ? '播客库中的节目'
                  : '订阅库中的文章'
          }
          selectedArticleId={selectedArticle?.id ?? null}
          filterMode={filterMode}
          searchQuery={searchQuery}
          loading={loadingArticles || (!articlesInScope && !articleListFailed)}
          failed={articleListFailed}
          loadingMore={loadingMore}
          hasMore={articlesInScope && hasMore && !articleListFailed}
          sortOrder={sortOrder}
          hideDuplicates={hideDuplicates}
          onSelectArticle={handleSelectArticle}
          onChangeFilterMode={(m) => setFilterMode(m)}
          onChangeSearchQuery={(q) => setSearchQuery(q)}
          onChangeSortOrder={setSortOrder}
          onToggleHideDuplicates={() => setHideDuplicates((prev) => !prev)}
          onLoadMore={() => void handleLoadMoreArticles()}
          onRetry={reloadArticles}
          onMarkAllRead={handleMarkAllRead}
          onToggleStar={handleToggleStar}
          onPlayAudio={handlePlayAudio}
          translatedIds={translatedIds}
        />

        <div className="feed-reader-stack">
          <FeedReaderView
            article={selectedArticle}
            focusReading={focusReading}
            onToggleFocus={() => setFocusReading((current) => !current)}
            preferences={readingPreferences}
            onPreferencesChange={setReadingPreferences}
            loadingContent={loadingArticleContent}
            loadingFullArticle={loadingFullArticle}
            fullArticleNotice={fullArticleNotice}
            hasChannels={(overview?.channels?.length ?? 0) > 0}
            provider={provider}
            channelSelected={Boolean(selectedChannelId)}
            channelBusy={Boolean(channelJob)}
            channelDone={channelJob?.done ?? 0}
            channelTotal={channelJob?.total ?? 0}
            channelStatus={channelStatus}
            translationEpoch={translationEpoch}
            onTranslateChannel={() => void handleTranslateChannel()}
            onCancelChannel={() => {
              cancelChannelRef.current = true;
            }}
            onArticleBusyChange={(busy) => {
              articleBusyRef.current = busy;
            }}
            onArticleTranslated={(articleId) => {
              setTranslatedIds((current) => {
                if (current.has(articleId)) return current;
                const next = new Set(current);
                next.add(articleId);
                return next;
              });
            }}
            onArticleTranslationCleared={(articleId) => {
              setTranslatedIds((current) => {
                if (!current.has(articleId)) return current;
                const next = new Set(current);
                next.delete(articleId);
                return next;
              });
            }}
            onToggleRead={handleToggleRead}
            onToggleStar={handleToggleStar}
            onLoadFullArticle={(articleId) =>
              void handleLoadFullArticle(articleId)
            }
            onRevertFullArticle={(articleId) =>
              void handleRevertFullArticle(articleId)
            }
            onGenerateMindmap={handleGenerateMindmap}
            onAddPreset={handleAddChannel}
            onAnalyzeArticle={onAnalyzeArticle}
            onPlayAudio={handlePlayAudio}
            onRestoreDefaultFeeds={handleRestoreDefaultFeeds}
            isRestoring={loadingArticles}
          />

          {playingArticle && view === 'list' && isPodcastSection && (
            <FeedAudioPlayerBar
              key={playingArticle.id}
              active={active && !isGalaxyOpen}
              selectedId={selectedArticle?.id}
              onGenerateMindmap={handleGenerateMindmap}
            />
          )}
        </div>

        <FeedAddDialog
          isOpen={isAddOpen}
          section={section}
          categories={sectionOverview.categories.map((c) => c.name)}
          onClose={() => setIsAddOpen(false)}
          onAdd={handleAddChannel}
        />

        <FeedStorageDialog
          isOpen={isStorageOpen}
          refreshIntervalMin={refreshIntervalMin}
          onChangeRefreshInterval={handleChangeRefreshInterval}
          onDataChanged={async () => {
            articleDetailCacheRef.current.clear();
            await syncVisibleData();
          }}
          onClose={() => setIsStorageOpen(false)}
        />

        <FeedOpmlDialog
          isOpen={isOpmlOpen}
          mode={opmlMode}
          exportData={exportData}
          existingUrls={
            overview?.channels && Array.isArray(overview.channels)
              ? overview.channels
                  .map((c) => (c && typeof c.url === 'string' ? c.url : ''))
                  .filter(Boolean)
              : []
          }
          onClose={() => setIsOpmlOpen(false)}
          onFeedAdded={async () => {
            await syncVisibleData();
          }}
        />

        <FeedCategoryDialog
          isOpen={isCreateCategoryOpen}
          onClose={() => setIsCreateCategoryOpen(false)}
          onCreate={handleCreateCategory}
        />

        {isGalaxyOpen && !isPodcastSection && (
          <WorkspaceVisual id="feed">
            <FeedGalaxyGraphView
              categories={sectionOverview.categories}
              channels={sectionOverview.channels}
              loadChannelArticles={loadGalaxyChannelArticles}
              onPlayAudio={(article) => {
                setView('list');
                handlePlayAudio(article);
                setIsGalaxyOpen(false);
              }}
              onClose={() => setIsGalaxyOpen(false)}
              onSelectCategory={(category) => {
                directArticleId.current = null;
                setFocusReading(false);
                setView('list');
                setSelectedChannelId(null);
                setSelectedCategory(category);
                setFilterMode('all');
                setIsGalaxyOpen(false);
              }}
              onSelectChannel={(channelId) => {
                directArticleId.current = null;
                setFocusReading(false);
                setView('list');
                setSelectedCategory(null);
                setSelectedChannelId(channelId);
                setFilterMode('all');
                setIsGalaxyOpen(false);
              }}
              onSelectArticle={(article) => {
                setView('list');
                void handleSelectArticle(article, true);
                setIsGalaxyOpen(false);
              }}
            />
          </WorkspaceVisual>
        )}
        {showShortcuts && (
          <dialog
            ref={shortcutsDialog}
            className="feed-shortcuts-dialog"
            aria-labelledby="feed-shortcuts-title"
            onCancel={(event) => {
              event.preventDefault();
              setShowShortcuts(false);
            }}
          >
            <header>
              <h2 id="feed-shortcuts-title">RSS 快捷键</h2>
              <button
                type="button"
                className="feed-action-btn"
                onClick={() => setShowShortcuts(false)}
              >
                关闭
              </button>
            </header>
            <dl>
              {feedShortcuts.map(([key, label]) => (
                <div key={key}>
                  <dt>
                    <kbd>{key}</kbd>
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
          </dialog>
        )}
      </div>
      {playingArticle && view === 'home' && isPodcastSection && (
        <div className="feed-home-listener">
          <FeedAudioPlayerBar
            key={playingArticle.id}
            active={active && !isGalaxyOpen}
            onGenerateMindmap={handleGenerateMindmap}
          />
        </div>
      )}
    </div>
  );
};

interface FeedErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class FeedErrorBoundary extends React.Component<
  { children: React.ReactNode },
  FeedErrorBoundaryState
> {
  override state: FeedErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): FeedErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error(
      '[FeedErrorBoundary] Uncaught render error in feed workspace:',
      error,
      errorInfo,
    );
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  override render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            padding: '36px',
            textAlign: 'center',
            color: 'var(--ink)',
          }}
        >
          <h3 style={{ margin: '0 0 8px 0', fontSize: '18px' }}>
            订阅工作区加载异常
          </h3>
          <p
            style={{
              color: 'var(--muted)',
              fontSize: '13px',
              maxWidth: '460px',
              margin: '0 0 16px 0',
            }}
          >
            {this.state.error?.message || '未知错误'}
          </p>
          <button
            type="button"
            className="feed-text-btn is-primary"
            onClick={this.handleReset}
          >
            重新载入
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const FeedWorkspaceWithBoundary: React.FC<FeedWorkspaceProps> = (
  props,
) => {
  return (
    <FeedErrorBoundary>
      <FeedWorkspaceInner {...props} />
    </FeedErrorBoundary>
  );
};

export const FeedWorkspace = FeedWorkspaceWithBoundary;
export default FeedWorkspaceWithBoundary;
