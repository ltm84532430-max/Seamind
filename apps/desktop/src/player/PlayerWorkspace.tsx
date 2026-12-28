import { useAgentPage } from '../agent/active-page';
import { useWorkspacePhase } from '../performance/lifecycle/use-workspace-runtime';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { AgentCapabilities } from '../agent/capabilities';
import type { AgentProviderSettings } from '../agent/runtime';
import type { LearningPathProposal } from '../agent/types';
import type { PlayerVideoRequest } from '../knowledge/document-video';
import { useGlobalMediaOptional } from '../media/global-media-store';
import ChannelView from './ChannelView';
import CollectionView from './CollectionView';
import FeedView from './FeedView';
import FavoritesView from './FavoritesView';
import { PlayerHostContext, viewKey } from './host';
import type { PlayerHost, PlayerView } from './host';
import LearningPathProposalDialog from './LearningPathProposalDialog';
import LearningPathView, { LearningPathsHomeView } from './LearningPathView';
import type { LearningPathExternalBridges } from './LearningPathView';
import {
  HACKER_CONSTELLATION_PATH_ID,
  HACKER_LEARNING_PATH_PRESET,
} from './learning-path-presets';
import { ImportDialog, SettingsDialog } from './PlayerDialogs';
import type { PlayerExportedDocument } from './PlayerNotePanel';
import PlayerStatsView from './PlayerStatsView';
import { errorText, playerApi } from './player-api';
import { inputFromItem, patchOverlay } from './queue';
import type { Overlay, QueueSource, VideoPatch } from './queue';
import RemotePlaylistView from './RemotePlaylistView';
import Sidebar from './Sidebar';
import { FAVORITES_ID, WATCH_LATER_ID, defaultPlayerSettings } from './types';
import type {
  ImportSummary,
  PlayerOverview,
  PlayerSettings,
  VideoItem,
  WatchState,
} from './types';
import { useFeedRefresh } from './use-feed-refresh';
import {
  buildBiliPageVideoInputs,
  isBilibiliVideoId,
  parseBilibiliVideoId,
} from './bilibili';
import { parseYouTubeTarget } from './video-links';
import { startSecondsFor } from './watch-state';
import { StateMessage } from './VideoList';
import WatchView from './WatchView';
import type { Watching } from './WatchView';
import type {
  TranscriptKnowledgeExportPayload,
  TranscriptKnowledgeExportResult,
} from './transcript/index';
import { describeDataError, resolveChannelId } from './youtube-data';
import './learning-path.css';

interface Notice {
  text: string;
  kind: 'info' | 'error';
  action?: { label: string; onClick(): void };
}

function viewLabel(view: PlayerView, overview: PlayerOverview | null): string {
  switch (view.kind) {
    case 'feed':
      return '动态';
    case 'favorites':
      return '收藏';
    case 'watch-later':
      return '稍后看';
    case 'history':
      return '历史';
    case 'stats':
      return '统计';
    case 'course':
      return (
        overview?.playlists.find(
          (entry) => entry.playlistId === view.playlistId,
        )?.name ?? '课程'
      );
    case 'channel':
      return (
        overview?.channels.find((entry) => entry.channelId === view.channelId)
          ?.name ?? '频道'
      );
    case 'learning-paths-home':
      return '学习路径';
    case 'learning-path':
      return (
        overview?.learningPaths.find((entry) => entry.pathId === view.pathId)
          ?.title ?? '学习路径'
      );
    case 'remote-playlist':
      return '播放列表';
  }
}

const SIDEBAR_COLLAPSED_KEY = 'seamind:player-sidebar-collapsed:v1';

interface DocumentFile {
  id: number;
  title: string;
  src: string;
}

function DocumentFileWatch({
  file,
  active,
  onBack,
}: {
  file: DocumentFile;
  active: boolean;
  onBack(): void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) ref.current?.pause();
  }, [active]);

  return (
    <section className="player-document-file" aria-label="文档视频">
      <header>
        <h2>{file.title}</h2>
        <button type="button" className="player-button" onClick={onBack}>
          返回播放器
        </button>
      </header>
      <video
        ref={ref}
        src={file.src}
        controls
        autoPlay={active}
        playsInline
        aria-label={file.title}
        onError={() => setFailed(true)}
      />
      {failed && <p role="alert">无法播放此视频，请检查视频地址和文件格式。</p>}
    </section>
  );
}

/**
 * The player page: the channels the user follows and their new videos, favorites, courses and the
 * history on the left and in the middle, and the player itself once a video is chosen.
 */
export default function PlayerWorkspace({
  active,
  provider,
  capabilities,
  openLearningPathRequest = null,
  onOpenLearningPathRequestHandled,
  openTaskVideoRequest = null,
  onOpenTaskVideoRequestHandled,
  onCreateVideoTask,
  onOpenTask,
  openFavoritesRequestId = null,
  onOpenFavoritesRequestHandled,
  onSendTerminalCommand,
  onExportMarkdownToMindmap,
  onExportTranscriptToKnowledge,
  onSaveVideoNoteToKnowledge,
  onFindVideoKnowledgeDocument,
}: {
  active: boolean;
  provider: AgentProviderSettings;
  capabilities: AgentCapabilities;
  openLearningPathRequest?: { id: number; pathId: string } | null;
  onOpenLearningPathRequestHandled?(id: number): void;
  openTaskVideoRequest?: PlayerVideoRequest | null;
  onOpenTaskVideoRequestHandled?(id: number): void;
  onCreateVideoTask(item: VideoItem, startSeconds: number): void;
  onOpenTask(id: string): void;
  openFavoritesRequestId?: number | null;
  onOpenFavoritesRequestHandled?(id: number): void;
  onSendTerminalCommand?: (text: string, execute?: boolean) => void;
  onExportMarkdownToMindmap?: (title: string, markdown: string) => void;
  onExportTranscriptToKnowledge?: (
    payload: TranscriptKnowledgeExportPayload,
  ) => Promise<TranscriptKnowledgeExportResult | void>;
  onSaveVideoNoteToKnowledge?: (payload: {
    videoId: string;
    videoTitle: string;
    channelName?: string;
    markdown: string;
  }) => Promise<TranscriptKnowledgeExportResult | void>;
  onFindVideoKnowledgeDocument?: (
    videoId: string,
  ) => Promise<PlayerExportedDocument | null> | PlayerExportedDocument | null;
}) {
  const media = useGlobalMediaOptional();
  const [overview, setOverview] = useState<PlayerOverview | null>(null);
  const handledTaskVideoRef = useRef<number | null>(null);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<PlayerView>({ kind: 'feed' });
  const [watching, setWatching] = useState<Watching | null>(null);
  const [documentFile, setDocumentFile] = useState<DocumentFile | null>(null);
  const [overlay, setOverlay] = useState<Overlay>({});
  const [dialog, setDialog] = useState<'import' | 'settings' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [feedToken, setFeedToken] = useState(0);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const [pathReloadToken, setPathReloadToken] = useState(0);
  const [learningPathProposal, setLearningPathProposal] =
    useState<LearningPathProposal | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [proposalError, setProposalError] = useState('');
  const learningPathResolutionRef = useRef<
    ((decision: 'confirmed' | 'rejected') => void) | null
  >(null);
  const previewLearningPathProposal = useCallback(
    (
      proposal: LearningPathProposal,
      _source: 'ai',
      session?: {
        noteResolution(decision: 'confirmed' | 'rejected'): void;
      },
    ) => {
      learningPathResolutionRef.current = session?.noteResolution ?? null;
      setLearningPathProposal(proposal);
      setProposalError('');
    },
    [],
  );
  const finishLearningPathResolution = (decision: 'confirmed' | 'rejected') => {
    const note = learningPathResolutionRef.current;
    learningPathResolutionRef.current = null;
    note?.(decision);
  };

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [active, toggleSidebar]);

  useEffect(() => {
    if (!watching) {
      media?.clearSource('video');
    }
  }, [watching, media]);

  const mainRef = useRef<HTMLElement | null>(null);
  const savedScrollRef = useRef(0);
  const watchingRef = useRef<Watching | null>(null);
  const viewRef = useRef(view);
  const tokenRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const autoRefreshedRef = useRef(false);
  const handledOpenRequestRef = useRef<number | null>(null);
  useEffect(() => {
    watchingRef.current = watching;
    viewRef.current = view;
  });

  const reloadOverview = useCallback(async () => {
    try {
      let loaded = await playerApi.overview();
      const hasHackerPath = loaded.learningPaths.some(
        (p) => p.pathId === HACKER_CONSTELLATION_PATH_ID,
      );
      let alreadySeeded = false;
      try {
        alreadySeeded =
          localStorage.getItem('seamind:seeded-hacker-path:v1') === 'true';
      } catch {
        // ignore
      }
      if (!hasHackerPath && !alreadySeeded) {
        try {
          await playerApi.learningPathSave(HACKER_LEARNING_PATH_PRESET);
          localStorage.setItem('seamind:seeded-hacker-path:v1', 'true');
          loaded = await playerApi.overview();
        } catch {
          // ignore if mock test environment doesn't implement learningPathSave
        }
      }
      setOverview(loaded);
      setLoadError('');
    } catch (error) {
      setLoadError(errorText(error, '无法读取播放器数据'));
    }
  }, []);
  useEffect(() => {
    void reloadOverview();
  }, [reloadOverview]);

  const viewActive = useWorkspacePhase('player') === 'active';
  useEffect(() => {
    if (!viewActive) return;
    setNow(Math.floor(Date.now() / 1000));
    const timer = window.setInterval(
      () => setNow(Math.floor(Date.now() / 1000)),
      60_000,
    );
    return () => window.clearInterval(timer);
  }, [viewActive]);
  useEffect(
    () => () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  const notify = useCallback(
    (
      text: string,
      kind: 'info' | 'error' = 'info',
      action?: { label: string; onClick(): void },
    ) => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      setNotice({ text, kind, action });
      const durationMs = kind === 'error' ? 9000 : action ? 7500 : 4500;
      noticeTimerRef.current = window.setTimeout(
        () => setNotice(null),
        durationMs,
      );
    },
    [],
  );

  const refresh = useFeedRefresh({
    channels: overview?.channels ?? [],
    thresholdSeconds: overview?.settings.feedUpdateThresholdSeconds ?? 3600,
    onNewVideos: () => setFeedToken((value) => value + 1),
    onFinished: () => {
      setFeedToken((value) => value + 1);
      void reloadOverview();
    },
  });

  // Opening the feed brings it up to date: channels never checked, whose last check failed or that
  // are older than the interval. Once per visit to the page and per trip to the feed.
  useEffect(() => {
    if (!active) {
      autoRefreshedRef.current = false;
      return;
    }
    if (
      !overview ||
      autoRefreshedRef.current ||
      view.kind !== 'feed' ||
      watching ||
      overview.channels.length === 0
    )
      return;
    autoRefreshedRef.current = true;
    void refresh.start(false);
  }, [active, overview, view.kind, watching]);

  // The list the user came from is where they find themselves after a video.
  useLayoutEffect(() => {
    if (!watching && mainRef.current)
      mainRef.current.scrollTop = savedScrollRef.current;
  }, [watching === null]);

  const patch = useCallback(
    (videoId: string, change: VideoPatch) =>
      setOverlay((current) => patchOverlay(current, videoId, change)),
    [],
  );

  const go = useCallback((next: PlayerView) => {
    savedScrollRef.current = 0;
    // Going to the feed from somewhere else brings it up to date again, if anything is due.
    if (next.kind === 'feed' && viewRef.current.kind !== 'feed')
      autoRefreshedRef.current = false;
    setWatching(null);
    setDocumentFile(null);
    setView(next);
  }, []);

  useEffect(() => {
    const request = openLearningPathRequest;
    if (!request || handledOpenRequestRef.current === request.id) return;
    handledOpenRequestRef.current = request.id;
    void (async () => {
      await reloadOverview();
      go({ kind: 'learning-path', pathId: request.pathId });
      onOpenLearningPathRequestHandled?.(request.id);
    })();
  }, [
    openLearningPathRequest,
    reloadOverview,
    go,
    onOpenLearningPathRequestHandled,
  ]);

  const handledFavoritesRequestRef = useRef<number | null>(null);
  useEffect(() => {
    const requestId = openFavoritesRequestId;
    if (!requestId || handledFavoritesRequestRef.current === requestId) return;
    handledFavoritesRequestRef.current = requestId;
    void (async () => {
      await reloadOverview();
      go({ kind: 'favorites' });
      onOpenFavoritesRequestHandled?.(requestId);
    })();
  }, [
    openFavoritesRequestId,
    reloadOverview,
    go,
    onOpenFavoritesRequestHandled,
  ]);

  const openVideo = useCallback(
    async (item: VideoItem, queue: QueueSource, startOverride?: number) => {
      if (!watchingRef.current)
        savedScrollRef.current = mainRef.current?.scrollTop ?? 0;
      let start = startOverride ?? 0;
      if (startOverride === undefined) {
        const state = await playerApi
          .watchState(item.videoId)
          .catch(() => null);
        start = startSecondsFor(state);
      }
      tokenRef.current += 1;
      setDocumentFile(null);
      setWatching({
        item,
        queue,
        startSeconds: start,
        token: tokenRef.current,
      });
      // A video the database has forgotten is saved again before it goes into the history.
      playerApi
        .markPlayed(item.videoId)
        .catch(() =>
          playerApi
            .storeVideos([inputFromItem(item)])
            .then(() => playerApi.markPlayed(item.videoId)),
        )
        .catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    const request = openTaskVideoRequest;
    if (!request || handledTaskVideoRef.current === request.id) return;
    handledTaskVideoRef.current = request.id;
    const video =
      'video' in request
        ? request.video
        : {
            kind: 'youtube' as const,
            id: request.videoId,
            startSeconds: request.startSeconds,
          };
    if (video.kind === 'file') {
      setWatching(null);
      setDocumentFile({ id: request.id, title: request.title, src: video.src });
      onOpenTaskVideoRequestHandled?.(request.id);
      return;
    }

    void (async () => {
      try {
        let videoId = '';
        let startSeconds = 0;
        let biliBvid = '';
        let biliPage = 1;

        if (video.kind === 'bilibili-short') {
          const resolved = await playerApi.bilibiliResolveUrl(video.url);
          if (resolved.target.kind !== 'video') {
            throw new Error('该 Bilibili 链接不是可播放的视频。');
          }
          videoId = resolved.target.videoId;
          biliBvid = resolved.target.bvid;
          biliPage = resolved.target.page;
          startSeconds = resolved.target.startSeconds;
        } else if (video.kind === 'bilibili') {
          videoId = video.id;
          biliBvid = video.bvid;
          biliPage = video.page;
          startSeconds = video.startSeconds;
        } else {
          videoId = video.id;
          startSeconds = video.startSeconds;
          if (isBilibiliVideoId(videoId)) {
            const parsed = parseBilibiliVideoId(videoId);
            if (parsed) {
              biliBvid = parsed.bvid;
              biliPage = parsed.page;
            }
          }
        }

        let [storedVideo] = await playerApi.videoItems([videoId]);
        let queueItems: VideoItem[] = storedVideo ? [storedVideo] : [];

        if (biliBvid && (!storedVideo || !storedVideo.thumbnailUrl)) {
          try {
            const info = await playerApi.bilibiliVideoInfo(biliBvid, biliPage);
            const storedPages = await playerApi.storeVideos(
              buildBiliPageVideoInputs(info),
            );
            const matched =
              storedPages.find((p) => p.videoId === videoId) ?? storedPages[0];
            if (matched) {
              storedVideo = matched;
              queueItems = storedPages;
            }
          } catch {
            // Fall through to minimal stored item below.
          }
        }

        if (!storedVideo) {
          [storedVideo] = await playerApi.storeVideos([
            {
              videoId,
              title: request.title,
              thumbnailUrl:
                video.kind === 'bilibili' ? (video.coverUrl ?? null) : null,
            },
          ]);
          queueItems = storedVideo ? [storedVideo] : [];
        }

        if (handledTaskVideoRef.current !== request.id) return;
        if (!storedVideo) throw new Error('无法找到关联的视频。');
        await openVideo(
          storedVideo,
          {
            title: 'video' in request ? '文档视频' : '任务',
            items: queueItems.length > 0 ? queueItems : [storedVideo],
          },
          startSeconds,
        );
      } catch (reason) {
        if (handledTaskVideoRef.current === request.id)
          notify(errorText(reason, '打开关联视频失败'), 'error');
      } finally {
        onOpenTaskVideoRequestHandled?.(request.id);
      }
    })();
  }, [openTaskVideoRequest, onOpenTaskVideoRequestHandled, openVideo, notify]);

  const openChannel = useCallback(
    (channelId: string) => go({ kind: 'channel', channelId }),
    [go],
  );

  const toggleInList = useCallback(
    async (
      item: VideoItem,
      playlistId: string,
      key: 'favorite' | 'watchLater',
    ) => {
      const wasOn = item[key];
      patch(item.videoId, { [key]: !wasOn });
      try {
        if (!wasOn) await playerApi.storeVideos([inputFromItem(item)]);
        const present = await playerApi.togglePlaylist(
          playlistId,
          item.videoId,
        );
        patch(item.videoId, { [key]: present });
        void reloadOverview();
      } catch (error) {
        patch(item.videoId, { [key]: wasOn });
        notify(errorText(error, '操作失败'), 'error');
      }
    },
    [patch, notify, reloadOverview],
  );

  const toggleWatched = useCallback(
    async (item: VideoItem) => {
      const watched = !item.finished;
      const before: VideoPatch = {
        finished: item.finished,
        progressSeconds: item.progressSeconds,
      };
      patch(
        item.videoId,
        watched
          ? { finished: true }
          : { finished: false, progressSeconds: null },
      );
      try {
        if (watched) await playerApi.storeVideos([inputFromItem(item)]);
        await playerApi.setWatched(item.videoId, watched);
        void reloadOverview();
      } catch (error) {
        patch(item.videoId, before);
        notify(errorText(error, '操作失败'), 'error');
      }
    },
    [patch, notify, reloadOverview],
  );

  const onProgressSaved = useCallback(
    (videoId: string, state: WatchState) => {
      patch(videoId, {
        progressSeconds: state.progressSeconds,
        finished: state.finished,
      });
      // A lesson that has just been finished moves the counts beside the course.
      if (state.finished) void reloadOverview();
    },
    [patch, reloadOverview],
  );

  const saveSettings = useCallback(
    async (next: PlayerSettings) => {
      setOverview((current) => current && { ...current, settings: next });
      try {
        const saved = await playerApi.saveSettings(next);
        setOverview((current) => current && { ...current, settings: saved });
      } catch (error) {
        notify(errorText(error, '无法保存设置'), 'error');
        void reloadOverview();
      }
    },
    [notify, reloadOverview],
  );

  const openLink = useCallback(
    async (text: string): Promise<boolean> => {
      setOpenError('');
      let target = parseYouTubeTarget(text);
      if (!target) {
        setOpenError(
          '无法识别这个链接。支持粘贴 YouTube 或 Bilibili 视频、BV号、b23短链、分P、合集、UP主空间、播放列表或 @名称。',
        );
        return false;
      }
      setOpening(true);
      try {
        if (target.kind === 'bili-short-url') {
          const resolved = await playerApi.bilibiliResolveUrl(target.url);
          if (resolved.target.kind === 'video') {
            target = {
              kind: 'video',
              videoId: resolved.target.videoId,
              startSeconds: resolved.target.startSeconds,
              listId: null,
            };
          } else if (resolved.target.kind === 'channel') {
            target = { kind: 'channel', channelId: resolved.target.channelId };
          } else {
            target = { kind: 'playlist', listId: resolved.target.listId };
          }
        }
        switch (target.kind) {
          case 'video': {
            const start =
              target.startSeconds > 0 ? target.startSeconds : undefined;
            if (isBilibiliVideoId(target.videoId)) {
              const parsedBili = parseBilibiliVideoId(target.videoId);
              if (!parsedBili) throw new Error('无效的 Bilibili BV 号。');
              try {
                const info = await playerApi.bilibiliVideoInfo(
                  parsedBili.bvid,
                  parsedBili.page,
                );
                const storedPages = await playerApi.storeVideos(
                  buildBiliPageVideoInputs(info),
                );
                const chosen =
                  storedPages.find((v) => v.videoId === info.videoId) ??
                  storedPages[0];
                if (!chosen) throw new Error('无法保存这个 Bilibili 视频。');
                await openVideo(
                  chosen,
                  {
                    title:
                      info.pages.length > 1 ? info.baseTitle : 'Bilibili 视频',
                    items: storedPages.length > 0 ? storedPages : [chosen],
                  },
                  start,
                );
                break;
              } catch (biliErr) {
                // Fall back to opening with minimal stored record if metadata call transiently fails
                const [existing] = await playerApi.videoItems([target.videoId]);
                if (existing) {
                  await openVideo(
                    existing,
                    { title: 'Bilibili 视频', items: [existing] },
                    start,
                  );
                  break;
                }
                throw biliErr;
              }
            }
            let [video] = await playerApi.videoItems([target.videoId]);
            if (!video) {
              let title = `视频 ${target.videoId}`;
              let channelName: string | null = null;
              try {
                const basics = await playerApi.fetchVideoInfo(target.videoId);
                title = basics.title || title;
                channelName = basics.channelName;
              } catch {
                // It can still be played; only its title is missing.
              }
              [video] = await playerApi.storeVideos([
                { videoId: target.videoId, title, channelName },
              ]);
            }
            if (!video) throw new Error('无法保存这个视频。');
            await openVideo(
              video,
              { title: '单个视频', items: [video] },
              start,
            );
            break;
          }
          case 'playlist':
            go({ kind: 'remote-playlist', listId: target.listId });
            break;
          case 'channel':
            go({ kind: 'channel', channelId: target.channelId });
            break;
          case 'handle':
          case 'lookup':
            go({ kind: 'channel', channelId: await resolveChannelId(target) });
            break;
        }
        return true;
      } catch (error) {
        setOpenError(describeDataError(error));
        return false;
      } finally {
        setOpening(false);
      }
    },
    [go, openVideo],
  );

  const refetchAll = useCallback(() => {
    autoRefreshedRef.current = false;
    setFeedToken((value) => value + 1);
    void reloadOverview();
  }, [reloadOverview]);

  const handleImported = (summary: ImportSummary) => {
    setDialog(null);
    go({ kind: 'feed' });
    refetchAll();
    const parts = [`已添加 ${summary.added} 个频道`];
    if (summary.existing > 0) parts.push(`${summary.existing} 个已在订阅里`);
    if (summary.invalid > 0) parts.push(`${summary.invalid} 个无法使用`);
    notify(
      `${parts.join('，')}。${summary.added > 0 ? '正在获取它们的视频…' : ''}`,
    );
  };

  const host = useMemo<PlayerHost>(
    () => ({
      now,
      overlay,
      settings: overview?.settings ?? defaultPlayerSettings,
      channels: overview?.channels ?? [],
      playlists: overview?.playlists ?? [],
      favoriteCategories: overview?.favoriteCategories ?? [],
      learningPaths: overview?.learningPaths ?? [],
      openVideo: (item, queue, startOverride) =>
        void openVideo(item, queue, startOverride),
      openChannel,
      go,
      toggleFavorite: (item) =>
        void toggleInList(item, FAVORITES_ID, 'favorite'),
      assignFavoriteCategory: async (item, categoryId) => {
        try {
          await playerApi.storeVideos([inputFromItem(item)]);
          await playerApi.favoriteAssign([item.videoId], categoryId, null);
          patch(item.videoId, { favorite: true });
          void reloadOverview();
        } catch (error) {
          notify(errorText(error, '分配分类失败'), 'error');
        }
      },
      toggleWatchLater: (item) =>
        void toggleInList(item, WATCH_LATER_ID, 'watchLater'),
      toggleWatched,
      notify,
      reloadOverview,
    }),
    [
      now,
      overlay,
      overview,
      openVideo,
      openChannel,
      go,
      toggleInList,
      patch,
      toggleWatched,
      notify,
      reloadOverview,
    ],
  );

  let listView: ReactNode = null;
  if (overview) {
    switch (view.kind) {
      case 'feed':
        listView = (
          <FeedView
            key="feed"
            refresh={refresh.state}
            reloadToken={feedToken}
            onRefresh={(force) => void refresh.start(force)}
            onCancel={refresh.cancel}
            onSettingsChange={(next) => void saveSettings(next)}
            onImport={() => setDialog('import')}
          />
        );
        break;
      case 'channel':
        listView = (
          <ChannelView key={viewKey(view)} channelId={view.channelId} />
        );
        break;
      case 'favorites':
        listView = (
          <FavoritesView
            key="favorites-board"
            bridges={{
              aiProvider: provider,
              agentCapabilities: capabilities,
              onSendTerminalCommand,
            }}
          />
        );
        break;
      case 'remote-playlist':
        listView = (
          <RemotePlaylistView key={viewKey(view)} listId={view.listId} />
        );
        break;
      case 'learning-paths-home':
        listView = (
          <LearningPathsHomeView
            bridges={{
              aiProvider: provider,
              agentCapabilities: capabilities,
              onSendTerminalCommand,
              onPreviewLearningPathProposal: previewLearningPathProposal,
              onExportMarkdownToMindmap,
            }}
          />
        );
        break;
      case 'learning-path': {
        const bridges: LearningPathExternalBridges = {
          aiProvider: provider,
          agentCapabilities: capabilities,
          onSendTerminalCommand,
          onPreviewLearningPathProposal: previewLearningPathProposal,
          onExportMarkdownToMindmap,
        };
        listView = (
          <LearningPathView
            key={viewKey(view)}
            pathId={view.pathId}
            reloadToken={pathReloadToken}
            bridges={bridges}
          />
        );
        break;
      }
      case 'stats':
        listView = <PlayerStatsView key="stats" />;
        break;
      default:
        listView = <CollectionView key={viewKey(view)} collection={view} />;
    }
  }

  const confirmLearningPathProposal = async () => {
    if (!learningPathProposal || proposalBusy) return;
    setProposalBusy(true);
    setProposalError('');
    try {
      const saved = await playerApi.learningPathSave(
        learningPathProposal.input,
      );
      finishLearningPathResolution('confirmed');
      setLearningPathProposal(null);
      await reloadOverview();
      setPathReloadToken((v) => v + 1);
      go({ kind: 'learning-path', pathId: saved.summary.pathId });
      notify(`已保存学习路径「${saved.summary.title}」。`);
    } catch (error) {
      setProposalError(errorText(error, '保存学习路径失败。'));
    } finally {
      setProposalBusy(false);
    }
  };

  useAgentPage('player', {
    label: watching || documentFile ? '视频播放' : '播放器',
    title:
      documentFile?.title ?? watching?.item.title ?? viewLabel(view, overview),
    id: watching?.item.videoId,
  });
  const isWatching = Boolean(watching || documentFile);
  return (
    <PlayerHostContext.Provider value={host}>
      <div
        className={`player-page${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}
      >
        <Sidebar
          view={view}
          channels={host.channels}
          playlists={host.playlists}
          learningPaths={host.learningPaths}
          opening={opening}
          openError={openError}
          onGo={go}
          onOpenLink={openLink}
          onImport={() => setDialog('import')}
          onRefreshOverview={reloadOverview}
          onSettings={() => setDialog('settings')}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
        />
        <main
          ref={mainRef}
          className={`player-main${isWatching ? ' is-watching' : ''}${
            !isWatching &&
            (view.kind === 'learning-path' ||
              view.kind === 'learning-paths-home')
              ? ' is-canvas'
              : ''
          }${!isWatching && view.kind === 'favorites' ? ' is-favorites-board' : ''}`}
        >
          {!documentFile && loadError && !overview && (
            <StateMessage
              kind="error"
              title="无法打开播放器"
              action={
                <button
                  type="button"
                  className="player-button"
                  onClick={() => void reloadOverview()}
                >
                  重试
                </button>
              }
            >
              {loadError}
            </StateMessage>
          )}
          {!documentFile && !loadError && !overview && (
            <StateMessage kind="loading" title="正在打开播放器…" />
          )}
          <div className="player-list-slot" hidden={isWatching}>
            {listView}
          </div>
          {documentFile && (
            <DocumentFileWatch
              key={documentFile.id}
              file={documentFile}
              active={active}
              onBack={() => setDocumentFile(null)}
            />
          )}
          {watching && (
            <WatchView
              key={watching.token}
              watching={watching}
              active={active}
              provider={provider}
              backLabel={`返回${viewLabel(view, overview)}`}
              onBack={() => setWatching(null)}
              onSaved={onProgressSaved}
              onCreateTask={onCreateVideoTask}
              onOpenTask={onOpenTask}
              onExportTranscriptToKnowledge={onExportTranscriptToKnowledge}
              onSaveVideoNoteToKnowledge={onSaveVideoNoteToKnowledge}
              onFindVideoKnowledgeDocument={onFindVideoKnowledgeDocument}
            />
          )}
        </main>
        {notice && (
          <div
            className={`player-toast is-${notice.kind}`}
            role={notice.kind === 'error' ? 'alert' : 'status'}
          >
            <span>{notice.text}</span>
            {notice.action && (
              <button
                type="button"
                className="player-toast-action"
                onClick={() => {
                  const action = notice.action;
                  setNotice(null);
                  action?.onClick();
                }}
              >
                {notice.action.label}
              </button>
            )}
            <button
              type="button"
              className="player-icon-button"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
            >
              ×
            </button>
          </div>
        )}
        {dialog === 'import' && (
          <ImportDialog
            onClose={() => setDialog(null)}
            onImported={handleImported}
          />
        )}
        {dialog === 'settings' && (
          <SettingsDialog
            onClose={() => setDialog(null)}
            onChange={(next) => void saveSettings(next)}
            onRestored={refetchAll}
          />
        )}
        {learningPathProposal && (
          <LearningPathProposalDialog
            proposal={learningPathProposal}
            sourceLabel="ai"
            busy={proposalBusy}
            error={proposalError}
            onCancel={() => {
              finishLearningPathResolution('rejected');
              setLearningPathProposal(null);
            }}
            onConfirm={() => void confirmLearningPathProposal()}
          />
        )}
      </div>
    </PlayerHostContext.Provider>
  );
}
