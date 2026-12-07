import { playerApi } from './player-api';
import { browserApi, isTauriDesktopRuntime } from '../browser/browser-api';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import YouTubeDiagnostics from './YouTubeDiagnostics';
import { buildYouTubeEmbedUrl } from './youtube';
import type { NativePlayback } from './youtube-native';
import { resolveNativePlayback } from './youtube-native';
import { NativePlaybackError } from './youtube-native-errors';
import type {
  YouTubeIframePlayer,
  YouTubePlaybackState,
} from './youtube-player';
import {
  loadYouTubeIframeApi,
  readPreferNative,
  youtubePlaybackStateLabels,
  youtubePlayerErrorMessage,
} from './youtube-player';
import type { NativePlayerFailure } from './YouTubeNativePlayer';

const YouTubeNativePlayer = lazy(() => import('./YouTubeNativePlayer'));

export interface YouTubePreviewSelection {
  id: string;
  title: string;
  startSeconds: number;
  /** A stream that was already resolved; the dialog opens straight into the built-in player. */
  playback?: NativePlayback;
}

/** What the page around the player can do with it, whichever way the video is being played. */
export interface YouTubePlayerHandle {
  getCurrentTime(): number | null;
  getDuration(): number | null;
  seekTo(seconds: number): void;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  getVolume(): number;
  setVolume(volume: number): void;
  isMuted(): boolean;
  toggleMute(): boolean;
  play(): void;
  pause(): void;
}

export interface PlayerProgress {
  seconds: number;
  duration: number | null;
  playing: boolean;
}

export interface YouTubePlayerPanelProps {
  selection: YouTubePreviewSelection;
  /**
   * "dialog" is the modal opened from a mind map card. "page" sits in the player page, which has
   * its own heading and starts the video by itself.
   */
  variant?: 'dialog' | 'page';
  active?: boolean;
  pauseWhenHidden?: boolean;
  stopToken?: number;
  onClose?: () => void;
  /** About once a second while playing, and once more when playback pauses or ends. */
  onProgress?: (progress: PlayerProgress) => void;
  onStatusChange?: (status: YouTubePlaybackState) => void;
  onEnded?: () => void;
  onModeChange?: (info: {
    mode: 'embed' | 'native' | 'local';
    mpvLaunched: boolean;
  }) => void;
  onMutedChange?: (muted: boolean) => void;
  /** The controls, once there is a player to control; null when it goes away. */
  onHandle?: (handle: YouTubePlayerHandle | null) => void;
  /** Optional page sidebar target for playback actions and diagnostics. */
  controlsTarget?: HTMLElement | null;
  children?: React.ReactNode;
}

type PlayerMode = 'embed' | 'native' | 'local';

type NativeState =
  | { phase: 'idle' }
  | { phase: 'resolving' }
  | { phase: 'ready'; playback: NativePlayback }
  | { phase: 'failed'; error: NativePlaybackError };

const EMBED_TIMEOUT_MS = 15_000;
/** How long the page waits for an embedded video to start by itself before it says what to try. */
const AUTOPLAY_HINT_MS = 12_000;
const PLAYER_TIMEOUT_MS = 30_000;
const EXPIRED_RELOAD_INTERVAL_MS = 120_000;
const iframePermissions =
  'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share';

function messageOf(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error) return error;
  return error instanceof Error && error.message ? error.message : fallback;
}

function newRequestId(): string {
  return `yt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function YouTubePlayerPanel({
  selection,
  variant = 'dialog',
  active = true,
  pauseWhenHidden = false,
  stopToken = 0,
  onClose,
  onProgress,
  onStatusChange,
  onEnded,
  onModeChange,
  onMutedChange,
  onHandle,
  controlsTarget,
  children,
}: YouTubePlayerPanelProps) {
  const isDialog = variant === 'dialog';
  const [preloaded] = useState(selection.playback ?? null);
  const [initialPreferNative] = useState(
    () => !preloaded && readPreferNative(),
  );
  const [mode, setMode] = useState<PlayerMode>(
    preloaded || initialPreferNative ? 'native' : 'embed',
  );
  const [status, setStatus] = useState<YouTubePlaybackState>(
    initialPreferNative ? 'resolving' : 'loading',
  );
  const [embedSession, setEmbedSession] = useState(0);
  const [iframeError, setIframeError] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [native, setNative] = useState<NativeState>(
    preloaded
      ? { phase: 'ready', playback: preloaded }
      : initialPreferNative
        ? { phase: 'resolving' }
        : { phase: 'idle' },
  );
  const [localSource, setLocalSource] = useState('');
  const [localBusy, setLocalBusy] = useState(false);
  const [mpvBusy, setMpvBusy] = useState(false);
  const [mpvLaunched, setMpvLaunched] = useState(false);
  const [volumePercent, setVolumePercent] = useState(100);
  const [muted, setMuted] = useState(false);
  const [volumeHudVisible, setVolumeHudVisible] = useState(false);
  const [fallbackBannerDismissed, setFallbackBannerDismissed] = useState(false);

  const embedHostRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const volumeButtonRef = useRef<HTMLButtonElement | null>(null);
  const embedPlayerRef = useRef<YouTubeIframePlayer | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const wheelDeltaRef = useRef(0);
  const volumeHudTimerRef = useRef<number | null>(null);
  const nativeAbortRef = useRef<AbortController | null>(null);
  const resumeRef = useRef(selection.startSeconds);
  const requestIdRef = useRef(newRequestId());
  const autoFallbackTriedRef = useRef(false);
  const embedPlayedRef = useRef(false);
  const hadPlaybackRef = useRef(preloaded !== null);
  const lastReloadRef = useRef(0);
  const latest = useRef({ mode, status });
  const suppressAutoPlayRef = useRef(false);
  const lastStopTokenRef = useRef(stopToken);
  const startNativeRef = useRef<(auto: boolean) => Promise<void>>(
    async () => undefined,
  );

  useEffect(() => {
    latest.current = { mode, status };
  });

  useEffect(() => {
    if (active) {
      suppressAutoPlayRef.current = false;
    } else if (pauseWhenHidden) {
      suppressAutoPlayRef.current = true;
    }
  }, [active, pauseWhenHidden]);

  useEffect(() => {
    onModeChange?.({ mode, mpvLaunched });
  }, [mode, mpvLaunched, onModeChange]);

  /** Remembers where the playing video was and pauses it before another player takes over. */
  const captureResume = () => {
    stageRef.current?.querySelector('video')?.pause();
    const player = embedPlayerRef.current;
    if (!player) return;
    try {
      const seconds = player.getCurrentTime();
      if (Number.isFinite(seconds) && seconds > 1)
        resumeRef.current = Math.floor(seconds);
      player.pauseVideo();
    } catch {
      // The player may not be ready yet; the link's start time is used instead.
    }
  };

  const cancelBackgroundWork = () => {
    nativeAbortRef.current?.abort();
    void playerApi
      .cancelYouTubeRequest({ requestId: requestIdRef.current })
      .catch(() => undefined);
  };

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const close = () => {
    cancelBackgroundWork();
    onCloseRef.current?.();
  };

  const openInSystemBrowser = useCallback((url: string) => {
    if (isTauriDesktopRuntime()) {
      void browserApi.openExternal(url).catch(() => {
        window.open(url, '_blank', 'noopener,noreferrer');
      });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  /** The latest call wins: starting again aborts a resolution that is still running. */
  const startNative = async (auto: boolean) => {
    if (!auto) suppressAutoPlayRef.current = false;
    setFallbackBannerDismissed(false);
    captureResume();
    nativeAbortRef.current?.abort();
    const controller = new AbortController();
    nativeAbortRef.current = controller;
    const previousStatus = latest.current.status;
    setNative({ phase: 'resolving' });
    setStatus('resolving');
    setNotice('');
    setMessage(auto ? '内嵌播放器不可用，正在改用内置播放器…' : '');
    try {
      const playback = await resolveNativePlayback(selection.id, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      hadPlaybackRef.current = true;
      setNative({ phase: 'ready', playback });
      setMode('native');
      setStatus('loading');
      setFailure(null);
      setMessage(
        `内置播放器 · ${playback.client} 客户端${auto ? '（内嵌播放器不可用，已自动切换）' : ''}`,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      const reason =
        error instanceof NativePlaybackError
          ? error
          : new NativePlaybackError('unknown', messageOf(error, ''));
      setNative({ phase: 'failed', error: reason });
      // NativePlaybackError.message already includes its detail.
      setFailure(reason.message);
      setMessage(reason.message);
      if (latest.current.mode === 'native' && !hadPlaybackRef.current) {
        // Native was the first choice and never produced a picture: fall back to YouTube's player.
        autoFallbackTriedRef.current = true;
        setMode('embed');
        setEmbedSession((session) => session + 1);
      } else {
        setStatus(previousStatus === 'resolving' ? 'ready' : previousStatus);
      }
    }
  };

  useEffect(() => {
    startNativeRef.current = startNative;
  });

  useEffect(() => {
    if (initialPreferNative) void startNativeRef.current(false);
  }, [initialPreferNative]);

  useEffect(
    () => () => {
      nativeAbortRef.current?.abort();
      void playerApi
        .cancelYouTubeRequest({ requestId: requestIdRef.current })
        .catch(() => undefined);
    },
    [],
  );

  const launchWithMpv = async () => {
    captureResume();
    setMpvBusy(true);
    setNotice('');
    try {
      await playerApi.openYouTubeWithMpv({
        videoId: selection.id,
        startSeconds: resumeRef.current,
        requestId: requestIdRef.current,
      });
      setMpvLaunched(true);
      setMessage('mpv 已启动，正在外部窗口加载视频。');
    } catch (error) {
      setMpvLaunched(false);
      const text = messageOf(error, '无法启动外部播放器。');
      setMessage(text);
      setFailure(text);
    } finally {
      setMpvBusy(false);
    }
  };

  const resolveLocally = async (browser?: 'firefox' | 'edge' | 'chrome') => {
    if (localBusy) return;
    suppressAutoPlayRef.current = false;
    captureResume();
    setLocalBusy(true);
    setNotice('');
    setMessage('');
    setMpvLaunched(false);
    const previousStatus = latest.current.status;
    setStatus('resolving');
    try {
      const resolution = browser
        ? await playerApi.resolveYouTubePlaybackWithBrowser({
            videoId: selection.id,
            browser,
            requestId: requestIdRef.current,
          })
        : await playerApi.resolveYouTubePlayback({
            videoId: selection.id,
            requestId: requestIdRef.current,
          });
      if (resolution.backend === 'html5') {
        setLocalSource(resolution.url);
        setMode('local');
        setStatus('loading');
        setMessage('本地解析 · 已取得兼容的 MP4 流，使用 HTML5 播放。');
      } else {
        setStatus('ready');
        await playerApi.openYouTubeWithMpv({
          videoId: selection.id,
          startSeconds: resumeRef.current,
          requestId: requestIdRef.current,
        });
        setMpvLaunched(true);
        setMessage(`${resolution.reason} 已交由 mpv 外部播放。`);
      }
    } catch (error) {
      const text = messageOf(error, '无法解析或启动兼容的播放方式。');
      setMessage(text);
      setFailure(text);
      setStatus(previousStatus === 'resolving' ? 'ready' : previousStatus);
    } finally {
      setLocalBusy(false);
    }
  };

  const returnToEmbed = () => {
    suppressAutoPlayRef.current = false;
    nativeAbortRef.current?.abort();
    setLocalSource('');
    setNotice('');
    setMessage('');
    setMpvLaunched(false);
    setIframeError(null);
    setStatus('loading');
    setMode('embed');
    setEmbedSession((session) => session + 1);
  };

  const handleNativeFailure = (playerFailure: NativePlayerFailure) => {
    if (
      playerFailure.kind === 'expired' &&
      Date.now() - lastReloadRef.current > EXPIRED_RELOAD_INTERVAL_MS
    ) {
      lastReloadRef.current = Date.now();
      setMessage('播放地址已过期，正在重新解析…');
      void startNativeRef.current(false);
      return;
    }
    setNotice(playerFailure.message);
    setFailure(playerFailure.message);
    if (!autoFallbackTriedRef.current) {
      autoFallbackTriedRef.current = true;
      setNotice('');
      setMessage('内置播放器启动失败，正在切回 YouTube 内嵌播放器…');
      setStatus('loading');
      setMode('embed');
      setEmbedSession((session) => session + 1);
      return;
    }
    setStatus('error');
  };

  const handleNativePlaybackFallback = (
    fallbackPlayback: NativePlayback,
    resumeAt: number,
  ) => {
    if (Number.isFinite(resumeAt) && resumeAt > 1)
      resumeRef.current = Math.floor(resumeAt);
    setNotice('');
    setFailure(null);
    setMessage('正在切换到 WEB 客户端和 PO Token 重试…');
    setStatus('loading');
    setNative({ phase: 'ready', playback: fallbackPlayback });
  };

  // The YouTube IFrame player lives in an element this component creates, so the API can remove it
  // on destroy without React ever holding a node that no longer exists.
  useEffect(() => {
    if (mode !== 'embed') return;
    const host = embedHostRef.current;
    if (!host) return;
    const src = buildYouTubeEmbedUrl(selection.id, resumeRef.current, {
      autoplay: !isDialog,
    });
    if (!src) {
      setStatus('error');
      return;
    }
    const iframe = document.createElement('iframe');
    iframe.title = `播放 ${selection.title}`;
    iframe.src = src;
    iframe.allow = iframePermissions;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.allowFullscreen = true;
    host.replaceChildren(iframe);
    setStatus('loading');
    setIframeError(null);

    let cancelled = false;
    let player: YouTubeIframePlayer | null = null;
    void loadYouTubeIframeApi()
      .then((api) => {
        if (cancelled) return;
        player = new api.Player(iframe, {
          events: {
            onReady: () => {
              if (cancelled) return;
              if (suppressAutoPlayRef.current) {
                try {
                  player?.pauseVideo();
                } catch {
                  // ignore
                }
                setStatus('paused');
                return;
              }
              setStatus('ready');
            },
            onStateChange: (event) => {
              if (cancelled) return;
              switch (event.data) {
                case api.PlayerState.PLAYING:
                  embedPlayedRef.current = true;
                  setAutoplayStalled(false);
                  setStatus('playing');
                  break;
                case api.PlayerState.PAUSED:
                  setStatus('paused');
                  break;
                case api.PlayerState.BUFFERING:
                  setStatus('buffering');
                  break;
                case api.PlayerState.ENDED:
                  setStatus('ended');
                  break;
                default:
                  setStatus('ready');
              }
            },
            onError: (event) => {
              if (cancelled) return;
              setIframeError(event.data);
              setStatus('error');
            },
          },
        });
        embedPlayerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });

    return () => {
      cancelled = true;
      embedPlayerRef.current = null;
      try {
        player?.destroy();
      } catch {
        // The iframe is removed below either way.
      }
      host.replaceChildren();
    };
  }, [mode, embedSession, selection.id, selection.title]);

  // When the embedded player cannot play the video, try the built-in one once without being asked.
  useEffect(() => {
    if (
      mode === 'embed' &&
      (status === 'error' || status === 'timeout') &&
      !autoFallbackTriedRef.current
    ) {
      autoFallbackTriedRef.current = true;
      void startNativeRef.current(true);
    }
  }, [mode, status]);

  useEffect(() => {
    if (
      (status !== 'loading' && status !== 'buffering') ||
      (mode === 'native' && native.phase !== 'ready')
    )
      return;
    const waiting = status;
    const timeout = window.setTimeout(
      () =>
        setStatus((current) => {
          if (current !== waiting) return current;
          return waiting === 'buffering' ? 'stalled' : 'timeout';
        }),
      mode === 'embed' ? EMBED_TIMEOUT_MS : PLAYER_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [mode, status, native.phase]);

  // A ready iframe can still be showing YouTube's sign-in or bot check, which the API cannot read.
  const [autoplayStalled, setAutoplayStalled] = useState(false);
  useEffect(() => {
    embedPlayedRef.current = false;
    setAutoplayStalled(false);
  }, [mode, embedSession, selection.id]);

  useEffect(() => {
    if (
      mode !== 'embed' ||
      (status !== 'ready' && status !== 'paused') ||
      embedPlayedRef.current
    )
      return undefined;
    const timer = window.setTimeout(() => {
      if (embedPlayedRef.current) return;
      setAutoplayStalled(true);
      if (
        !isDialog &&
        active &&
        !suppressAutoPlayRef.current &&
        status === 'ready' &&
        !autoFallbackTriedRef.current
      ) {
        autoFallbackTriedRef.current = true;
        void startNativeRef.current(true);
      }
    }, AUTOPLAY_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [isDialog, active, mode, status]);

  useEffect(() => {
    if (!isDialog) return undefined;
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeButtonRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    if (!isDialog) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      nativeAbortRef.current?.abort();
      void playerApi
        .cancelYouTubeRequest({ requestId: requestIdRef.current })
        .catch(() => undefined);
      onCloseRef.current?.();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, []);

  const callbacks = useRef({
    onProgress,
    onStatusChange,
    onEnded,
    onMutedChange,
  });
  const onHandleRef = useRef(onHandle);
  useEffect(() => {
    callbacks.current = {
      onProgress,
      onStatusChange,
      onEnded,
      onMutedChange,
    };
    onHandleRef.current = onHandle;
  });

  const handle = useMemo<YouTubePlayerHandle>(() => {
    const video = () => stageRef.current?.querySelector('video') ?? null;
    const finite = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : null;
    return {
      getCurrentTime() {
        const element = video();
        if (element) return finite(element.currentTime);
        try {
          return finite(embedPlayerRef.current?.getCurrentTime());
        } catch {
          return null;
        }
      },
      getDuration() {
        const element = video();
        if (element) return finite(element.duration);
        try {
          const duration = finite(embedPlayerRef.current?.getDuration());
          return duration && duration > 0 ? duration : null;
        } catch {
          return null;
        }
      },
      seekTo(seconds) {
        const element = video();
        if (element) {
          element.currentTime = Math.max(0, seconds);
          return;
        }
        try {
          embedPlayerRef.current?.seekTo(Math.max(0, seconds), true);
        } catch {
          // The player may not be ready yet.
        }
      },
      setPlaybackRate(rate) {
        const element = video();
        if (element) {
          element.playbackRate = rate;
          return;
        }
        try {
          embedPlayerRef.current?.setPlaybackRate(rate);
        } catch {
          // The player may not be ready yet.
        }
      },
      getPlaybackRate() {
        const element = video();
        if (element) return element.playbackRate;
        try {
          return finite(embedPlayerRef.current?.getPlaybackRate()) ?? 1;
        } catch {
          return 1;
        }
      },
      getVolume() {
        const element = video();
        if (element) return Math.round(element.volume * 100);
        try {
          const volume = finite(embedPlayerRef.current?.getVolume()) ?? 100;
          return Math.max(0, Math.min(100, Math.round(volume)));
        } catch {
          return 100;
        }
      },
      setVolume(volume) {
        const next = Math.max(0, Math.min(100, Math.round(volume)));
        const element = video();
        if (element) {
          element.volume = next / 100;
          element.muted = next === 0;
          callbacks.current.onMutedChange?.(next === 0);
          return;
        }
        try {
          const player = embedPlayerRef.current;
          if (!player) return;
          player.setVolume(next);
          if (next === 0) player.mute();
          else player.unMute();
          callbacks.current.onMutedChange?.(next === 0);
        } catch {
          // The player may not be ready yet.
        }
      },
      isMuted() {
        const element = video();
        if (element) return element.muted;
        try {
          return embedPlayerRef.current?.isMuted() ?? false;
        } catch {
          return false;
        }
      },
      toggleMute() {
        const element = video();
        if (element) {
          element.muted = !element.muted;
          callbacks.current.onMutedChange?.(element.muted);
          return element.muted;
        }
        try {
          const player = embedPlayerRef.current;
          if (!player) return false;
          if (player.isMuted()) {
            player.unMute();
            callbacks.current.onMutedChange?.(false);
            return false;
          }
          player.mute();
          callbacks.current.onMutedChange?.(true);
          return true;
        } catch {
          return false;
        }
      },
      play() {
        suppressAutoPlayRef.current = false;
        const element = video();
        if (element) {
          void element.play().catch(() => {
            setStatus('paused');
          });
          return;
        }
        if (latest.current.mode === 'native') {
          setStatus('loading');
        }
        try {
          embedPlayerRef.current?.playVideo();
        } catch {
          // The player may not be ready yet.
        }
      },
      pause() {
        const element = video();
        if (element) element.pause();
        else
          try {
            embedPlayerRef.current?.pauseVideo();
          } catch {
            // The player may not be ready yet.
          }
      },
    };
  }, []);

  const showVolumeHud = useCallback(() => {
    setVolumeHudVisible(true);
    if (volumeHudTimerRef.current !== null) {
      window.clearTimeout(volumeHudTimerRef.current);
    }
    volumeHudTimerRef.current = window.setTimeout(() => {
      volumeHudTimerRef.current = null;
      setVolumeHudVisible(false);
    }, 950);
  }, []);

  useEffect(() => {
    return () => {
      if (volumeHudTimerRef.current !== null) {
        window.clearTimeout(volumeHudTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (stopToken === lastStopTokenRef.current) return;
    lastStopTokenRef.current = stopToken;
    suppressAutoPlayRef.current = true;
    cancelBackgroundWork();
    handle.pause();
    setStatus((current) =>
      current === 'loading' ||
      current === 'resolving' ||
      current === 'playing' ||
      current === 'buffering'
        ? 'paused'
        : current,
    );
  }, [stopToken, handle]);

  useEffect(() => {
    setVolumePercent(handle.getVolume());
    setMuted(handle.isMuted());
  }, [handle, mode, status]);

  useEffect(() => {
    if (mode !== 'embed') return undefined;
    const button = volumeButtonRef.current;
    if (!button) return undefined;
    wheelDeltaRef.current = 0;

    const adjustVolume = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();

      const pixelsPerUnit =
        event.deltaMode === 1
          ? 40
          : event.deltaMode === 2
            ? (stageRef.current?.clientHeight ?? 720)
            : 1;
      wheelDeltaRef.current += event.deltaY * pixelsPerUnit;
      const notches = Math.trunc(wheelDeltaRef.current / 100);
      if (notches === 0) return;
      wheelDeltaRef.current -= notches * 100;

      const next = Math.max(0, Math.min(100, handle.getVolume() - notches * 5));
      handle.setVolume(next);
      setVolumePercent(next);
      setMuted(next === 0);
      callbacks.current.onMutedChange?.(next === 0);
      showVolumeHud();
    };

    button.addEventListener('wheel', adjustVolume, { passive: false });
    return () => {
      button.removeEventListener('wheel', adjustVolume);
      wheelDeltaRef.current = 0;
    };
  }, [handle, mode, showVolumeHud]);

  useEffect(() => {
    onHandleRef.current?.(handle);
    return () => onHandleRef.current?.(null);
  }, [handle]);

  useEffect(() => {
    callbacks.current.onStatusChange?.(status);
    if (status === 'ended') callbacks.current.onEnded?.();
  }, [status]);

  useEffect(() => {
    const report = () => {
      const seconds = handle.getCurrentTime();
      if (seconds === null) return;
      callbacks.current.onProgress?.({
        seconds,
        duration: handle.getDuration(),
        playing: status === 'playing',
      });
    };
    report();
    if (status !== 'playing') return undefined;
    const timer = window.setInterval(report, 250);
    return () => window.clearInterval(timer);
  }, [status, handle]);

  const resolvingNative = native.phase === 'resolving';
  const playback = native.phase === 'ready' ? native.playback : null;
  const title = playback?.title || selection.title;
  const failed = status === 'error' || status === 'timeout';
  const stageNotice = !failed
    ? ''
    : notice ||
      (mode === 'embed'
        ? status === 'timeout'
          ? 'YouTube 播放器连接超时。'
          : `${youtubePlayerErrorMessage(iframeError)}${native.phase === 'failed' ? ` 内置播放器：${native.error.message}` : ''}`
        : '播放失败。');
  const loadingText = localBusy
    ? '正在用 yt-dlp 解析播放格式（最长 60 秒）…'
    : resolvingNative
      ? '正在解析播放地址…'
      : mode === 'embed'
        ? '正在连接 YouTube 播放器…'
        : '正在载入视频…';
  const watchUrl = `https://www.youtube.com/watch?v=${selection.id}${
    resumeRef.current > 0 ? `&t=${resumeRef.current}s` : ''
  }`;
  const showEmbedFallbackBar =
    mode === 'embed' &&
    !fallbackBannerDismissed &&
    status !== 'playing' &&
    status !== 'loading' &&
    status !== 'resolving' &&
    !stageNotice &&
    (native.phase === 'failed' || autoplayStalled);

  const controls = (
    <>
      {message && (
        <div className="youtube-player-route-message" role="status">
          {message}
        </div>
      )}
      {!message && autoplayStalled && (
        <div className="youtube-player-route-message" role="status">
          <span>
            视频没有自动开始。YouTube
            可能正在要求登录或网络验证。点击“内置播放器”尝试备用播放方式。
          </span>
          <button
            type="button"
            className="youtube-player-action"
            onClick={() => void startNative(false)}
            disabled={resolvingNative}
          >
            {resolvingNative ? '正在解析…' : '立即尝试内置播放器'}
          </button>
        </div>
      )}
      <div className="youtube-player-actions">
        <button
          type="button"
          className="youtube-player-action"
          onClick={() => void startNative(false)}
          disabled={resolvingNative}
        >
          {resolvingNative
            ? '正在解析…'
            : mode === 'native'
              ? '重新解析'
              : '内置播放器'}
        </button>
        {mode !== 'local' && (
          <button
            type="button"
            className="youtube-player-action"
            onClick={() => void resolveLocally()}
            disabled={localBusy}
          >
            {localBusy ? '正在解析…' : '本地解析（yt-dlp）'}
          </button>
        )}
        <button
          type="button"
          className="youtube-player-action"
          onClick={() => void launchWithMpv()}
          disabled={mpvBusy || localBusy}
        >
          {mpvBusy ? '正在启动 mpv…' : '用 mpv 外部播放'}
        </button>
        {mode !== 'embed' && (
          <button
            type="button"
            className="youtube-player-action"
            onClick={returnToEmbed}
          >
            返回 YouTube 内嵌播放
          </button>
        )}
      </div>
      <YouTubeDiagnostics
        videoId={selection.id}
        failure={failure}
        busy={localBusy}
        onBrowserSession={(browser) => void resolveLocally(browser)}
      />
      <div className="youtube-player-meta">
        <span
          className="youtube-player-state"
          data-state={mpvLaunched ? 'ready' : status}
          aria-live="polite"
        >
          <span className="youtube-player-state-dot" aria-hidden="true" />
          {mpvLaunched ? 'mpv 已启动' : youtubePlaybackStateLabels[status]}
        </span>
        <span>
          {mode === 'native'
            ? '内置播放器（经本地代理）'
            : mode === 'local'
              ? '本地 HTML5 媒体播放'
              : '视频由 YouTube 提供'}
        </span>
        <a
          href={watchUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            event.preventDefault();
            openInSystemBrowser(watchUrl);
          }}
        >
          在系统浏览器打开
        </a>
      </div>
    </>
  );

  const panel = (
    <>
      <section
        className={`youtube-player-dialog${isDialog ? '' : ' is-page'}`}
        role={isDialog ? 'dialog' : undefined}
        aria-modal={isDialog ? 'true' : undefined}
        aria-labelledby={isDialog ? 'youtube-player-title' : undefined}
        aria-label={isDialog ? undefined : `播放器：${title}`}
      >
        {isDialog && (
          <div className="youtube-player-heading">
            <div>
              <span className="pane-kicker">YOUTUBE PLAYER</span>
              <h2 id="youtube-player-title">{title}</h2>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              className="dialog-close youtube-player-close"
              aria-label="关闭 YouTube 播放器"
              onClick={close}
            >
              ×
            </button>
          </div>
        )}
        <div ref={stageRef} className="youtube-player-stage">
          {mode === 'embed' && volumeHudVisible && (
            <span
              className="youtube-player-volume-hud"
              role="status"
              aria-live="polite"
            >
              {muted || volumePercent === 0
                ? '已静音'
                : `音量 ${volumePercent}%`}
            </span>
          )}
          {mode === 'embed' && (
            <button
              ref={volumeButtonRef}
              type="button"
              className="youtube-player-volume-control"
              aria-label={`${muted ? '取消静音' : '静音'}；当前音量 ${volumePercent}%，滚轮可调节`}
              aria-pressed={muted}
              title={`滚轮调节音量（${volumePercent}%），点击切换静音`}
              disabled={status === 'loading' || status === 'resolving'}
              onClick={() => {
                setMuted(handle.toggleMute());
                setVolumePercent(handle.getVolume());
                showVolumeHud();
              }}
            />
          )}
          {mode === 'embed' && (
            <div
              key={embedSession}
              ref={embedHostRef}
              className="youtube-embed-host"
            />
          )}
          {mode === 'native' && playback && (
            <Suspense fallback={null}>
              <YouTubeNativePlayer
                playback={playback}
                startSeconds={resumeRef.current}
                autoPlay={!suppressAutoPlayRef.current}
                onState={setStatus}
                onFailure={handleNativeFailure}
                onPlaybackFallback={handleNativePlaybackFallback}
                onVolumeChange={(isNowMuted) => {
                  setMuted(isNowMuted);
                  callbacks.current.onMutedChange?.(isNowMuted);
                }}
                onTime={(seconds) => {
                  resumeRef.current = Math.floor(seconds);
                }}
              />
            </Suspense>
          )}
          {mode === 'local' && localSource && (
            <video
              className="youtube-player-video"
              src={localSource}
              controls
              playsInline
              autoPlay={!isDialog && !suppressAutoPlayRef.current}
              preload="metadata"
              onLoadedMetadata={(event) => {
                const video = event.currentTarget;
                if (
                  resumeRef.current > 0 &&
                  Number.isFinite(video.duration) &&
                  resumeRef.current < video.duration
                )
                  video.currentTime = resumeRef.current;
                if (suppressAutoPlayRef.current) {
                  video.pause();
                  setStatus('paused');
                } else {
                  setStatus('ready');
                }
              }}
              onPlay={() => setStatus('playing')}
              onPause={() => setStatus('paused')}
              onWaiting={() => setStatus('buffering')}
              onEnded={() => setStatus('ended')}
              onVolumeChange={(event) => {
                const isNowMuted =
                  event.currentTarget.muted || event.currentTarget.volume === 0;
                setMuted(isNowMuted);
                callbacks.current.onMutedChange?.(isNowMuted);
              }}
              onError={() => {
                setNotice('浏览器无法播放该媒体流，或者播放地址已过期。');
                setStatus('error');
              }}
            />
          )}
          {(status === 'loading' || status === 'resolving') && (
            <div className="youtube-player-loading" role="status">
              {loadingText}
            </div>
          )}
          {stageNotice && (
            <div className="youtube-player-notice" role="alert">
              {stageNotice}
            </div>
          )}
          {showEmbedFallbackBar && (
            <div className="youtube-player-fallback-bar" role="status">
              <div className="youtube-player-fallback-text">
                {native.phase === 'failed'
                  ? `内置解析失败（${native.error.message}）。内嵌页的“登录”弹窗会被桌面容器拦截，可换节点后重试、用 yt-dlp 本地解析或在系统浏览器打开。`
                  : '视频未自动开始，可能触发了 YouTube 人机验证；内嵌页的“登录”无法直接弹窗，可重试内置解析、本地解析或在系统浏览器打开。'}
              </div>
              <div className="youtube-player-fallback-actions">
                <button
                  type="button"
                  className="youtube-player-fallback-btn"
                  onClick={() => void startNative(false)}
                  disabled={resolvingNative}
                >
                  {resolvingNative ? '正在解析…' : '重试内置解析'}
                </button>
                <button
                  type="button"
                  className="youtube-player-fallback-btn"
                  onClick={() => void resolveLocally()}
                  disabled={localBusy}
                >
                  {localBusy ? '正在解析…' : '本地解析 (yt-dlp)'}
                </button>
                <button
                  type="button"
                  className="youtube-player-fallback-btn is-primary"
                  onClick={() => openInSystemBrowser(watchUrl)}
                >
                  在浏览器打开
                </button>
                <button
                  type="button"
                  className="youtube-player-fallback-dismiss"
                  aria-label="收起提示"
                  title="收起提示"
                  onClick={() => setFallbackBannerDismissed(true)}
                >
                  ×
                </button>
              </div>
            </div>
          )}
          {children}
        </div>
        {isDialog && controls}
      </section>
    </>
  );
  if (!isDialog) {
    return (
      <>
        {panel}
        {controlsTarget !== undefined
          ? controlsTarget
            ? createPortal(controls, controlsTarget)
            : null
          : controls}
      </>
    );
  }
  return (
    <div
      className="youtube-player-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {panel}
    </div>
  );
}
