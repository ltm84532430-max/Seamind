import { Channel } from '@tauri-apps/api/core';
import type { ExternalPlayerEvent } from './player-api';
import LibmpvPlayer from './LibmpvPlayer';
import {
  classifyFailure,
  safeFailure,
  retryPlan,
  localStreams,
  nativeStreams,
  validateStreams,
  type Stage,
  type Route,
  type Problem,
} from './playback-pipeline';
import './playback-pipeline.css';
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
import { HoldBoostOverlay, useHoldBoost } from './use-hold-boost';
import { buildYouTubeEmbedUrl } from './youtube';
import type { NativePlayback } from './youtube-native';
import { resolveNativePlayback } from './youtube-native';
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
  onDiagnostics?: () => void;
  children?: React.ReactNode;
}

type PlayerMode = 'embed' | 'native' | 'local';

type NativeState =
  | { phase: 'idle' }
  | { phase: 'resolving' }
  | { phase: 'ready'; playback: NativePlayback };

const EMBED_TIMEOUT_MS = 15_000;
/** How long the page waits for an embedded video to start by itself before it says what to try. */
const AUTOPLAY_HINT_MS = 12_000;
const PLAYER_TIMEOUT_MS = 30_000;
const iframePermissions =
  'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share';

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
  onDiagnostics,
  children,
}: YouTubePlayerPanelProps) {
  const isDialog = variant === 'dialog';
  const [preloaded] = useState(selection.playback ?? null);
  const [preferResolution] = useState(readPreferNative);
  const [mode, setMode] = useState<PlayerMode>(
    preloaded ? 'native' : preferResolution ? 'local' : 'embed',
  );
  const [status, setStatus] = useState<YouTubePlaybackState>(
    preferResolution || preloaded ? 'resolving' : 'loading',
  );
  const [embedSession, setEmbedSession] = useState(0);
  const [iframeError, setIframeError] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [native, setNative] = useState<NativeState>({ phase: 'idle' });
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
  const holdBoost = useHoldBoost(
    () => stageRef.current?.querySelector('video') ?? null,
    mode === 'native' || mode === 'local',
  );
  const wheelDeltaRef = useRef(0);
  const volumeHudTimerRef = useRef<number | null>(null);
  const nativeAbortRef = useRef<AbortController | null>(null);
  const resumeRef = useRef(selection.startSeconds);
  const requestIdRef = useRef(newRequestId());
  const autoFallbackTriedRef = useRef(false);
  const embedPlayedRef = useRef(false);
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
    const video = stageRef.current?.querySelector('video');
    const position = libRef.current?.getCurrentTime() ?? video?.currentTime;
    if (position && Number.isFinite(position))
      resumeRef.current = Math.floor(position);
    libRef.current?.pause();
    video?.pause();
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

  type Browser = 'firefox' | 'edge' | 'chrome';
  const [stage, setStage] = useState<Stage>('metadata');
  const [backend, setBackend] = useState(
    preloaded ? 'Shaka' : preferResolution ? '本地解析' : 'YouTube',
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [verified, setVerified] = useState('');
  const [previous, setPrevious] = useState('');
  const [libSession, setLibSession] = useState('');
  const libRef = useRef<YouTubePlayerHandle | null>(null);
  const routeRef = useRef<Route>('auto');
  const refreshedRef = useRef(false);
  const frameRef = useRef(false);
  const [firstFrame, setFirstFrame] = useState(false);
  const [externalName, setExternalName] = useState('');
  const advance = (step: Stage) => setStage(step);
  const showFrame = () => {
    if (!frameRef.current) {
      frameRef.current = true;
      setFirstFrame(true);
      advance('frame');
    }
  };
  const playbackState = (value: YouTubePlaybackState) => {
    if (value === 'playing') {
      showFrame();
      advance('play');
    }
    setStatus(value);
  };

  function fallbackFromHtml5() {
    captureResume();
    setPrevious('HTML5 未能加载视频，尝试内嵌 libmpv');
    setLocalSource('');
    routeRef.current = 'embedded';
    setBackend('libmpv');
    setStatus('loading');
    frameRef.current = false;
    setFirstFrame(false);
    advance('decode');
    setLibSession(requestIdRef.current);
  }
  function fail(error: unknown, step: Stage) {
    if (nativeAbortRef.current?.signal.aborted) return;
    const text = safeFailure(error);
    const issue = classifyFailure(text, step);
    const next =
      issue === 'decoder' &&
      routeRef.current === 'embedded' &&
      !refreshedRef.current &&
      /无法读取或解码/.test(text)
        ? 'embedded'
        : retryPlan(routeRef.current, issue, refreshedRef.current);
    if (next) {
      const refresh = routeRef.current === next;
      setPrevious(text);
      void run(next, {
        refresh,
        automatic: true,
        preferSplit: refresh && step !== 'resolve',
      });
      return;
    }
    if (frameRef.current) captureResume();
    setProblem(issue);
    setNotice(text);
    setFailure(text);
    setStatus('error');
    setLocalSource('');
    setLibSession('');
    setNative({ phase: 'idle' });
    setMpvLaunched(false);
    setMpvBusy(false);
    setLocalBusy(false);
    setMessage('');
    frameRef.current = false;
    advance(step);
  }

  async function run(
    route: Route = 'auto',
    opts: {
      browser?: Browser;
      refresh?: boolean;
      preferSplit?: boolean;
      automatic?: boolean;
      prepared?: NativePlayback;
    } = {},
  ) {
    if (!opts.automatic) {
      setPrevious('');
      if (active) suppressAutoPlayRef.current = false;
    }
    captureResume();
    cancelBackgroundWork();
    const controller = new AbortController();
    const { signal } = controller;
    nativeAbortRef.current = controller;
    const requestId = newRequestId();
    requestIdRef.current = requestId;
    routeRef.current = route;
    refreshedRef.current = !!opts.browser || !!(opts.refresh && opts.automatic);
    autoFallbackTriedRef.current = true;
    frameRef.current = false;
    setFirstFrame(false);
    setProblem(null);
    setVerified('');
    setExternalName('');
    setFailure(null);
    setNotice('');
    setMessage(
      opts.automatic
        ? opts.refresh
          ? '重新获取播放地址…'
          : '切换到内置 Shaka 播放…'
        : '',
    );
    setLocalSource('');
    setLibSession('');
    setMpvLaunched(false);
    setMpvBusy(route === 'external');
    setLocalBusy(route !== 'native');
    setMode(route === 'native' ? 'native' : 'local');
    setNative(route === 'native' ? { phase: 'resolving' } : { phase: 'idle' });
    setStatus('resolving');
    setBackend(route === 'native' ? 'Shaka' : '本地解析');
    let step: Stage = 'resolve';
    advance(step);
    try {
      if (route === 'native') {
        const playback =
          opts.prepared ??
          (await resolveNativePlayback(selection.id, { signal }));
        if (signal.aborted) return;
        step = 'probe';
        advance(step);
        const media = await validateStreams(nativeStreams(playback), signal);
        if (signal.aborted) return;
        setVerified(media);
        setBackend('Shaka · ' + playback.source.kind.toUpperCase());
        setNative({ phase: 'ready', playback });
        setMessage('');
        setStatus('loading');
        advance('decode');
        return;
      }
      const args = { videoId: selection.id, requestId };
      const resolution = opts.browser
        ? await playerApi.resolveYouTubePlaybackWithBrowser({
            ...args,
            browser: opts.browser,
          })
        : await playerApi.resolveYouTubePlayback({
            ...args,
            refresh: opts.refresh,
            preferSplit: opts.preferSplit,
          });
      if (signal.aborted) return;
      step = 'probe';
      advance(step);
      setBackend(resolution.provider);
      const media = await validateStreams(localStreams(resolution), signal);
      if (signal.aborted) return;
      setVerified(media);
      setLocalBusy(false);
      setMessage('');
      step = 'decode';
      advance(step);
      setStatus('loading');
      if (route === 'external') {
        setBackend('外部播放器');
        const events = new Channel<ExternalPlayerEvent>();
        events.onmessage = (event) => {
          if (signal.aborted) return;
          setExternalName(event.backend);
          setBackend(event.backend);
          setMpvBusy(event.phase === 'starting');
          setMpvLaunched(event.phase === 'playing');
          if (event.phase === 'playing') {
            advance('play');
            setStatus('external');
            setMessage(event.backend + ' 已报告开始播放');
          } else if (event.phase === 'closed') {
            setStatus('paused');
            setMessage('外部窗口已关闭');
          } else if (event.phase === 'timeout' || event.phase === 'failed') {
            fail(
              event.backend +
                (event.phase === 'timeout'
                  ? ' 启动超时'
                  : ' 未能正常播放或异常退出'),
              'decode',
            );
          }
        };
        await playerApi.openYouTubeWithMpv({
          ...args,
          startSeconds: Math.floor(resumeRef.current),
          events,
        });
        return;
      }
      if (route !== 'embedded' && resolution.backend === 'html5') {
        setBackend('HTML5');
        setLocalSource(resolution.url);
      } else {
        setBackend('libmpv');
        setLibSession(requestId);
      }
    } catch (error) {
      if (signal.aborted) return;
      fail(error, step);
    }
  }

  const startNative = async (auto: boolean) =>
    run('native', { automatic: auto });
  const resolveLocally = (browser?: Browser) => run('auto', { browser });
  const launchWithMpv = () => run('external');
  const initialRun = useRef(run);
  useEffect(() => {
    startNativeRef.current = startNative;
    initialRun.current = run;
  });
  useEffect(() => {
    if (preloaded)
      void initialRun.current('native', {
        prepared: preloaded,
        automatic: true,
      });
    else if (preferResolution)
      void initialRun.current('auto', { automatic: true });
    return () => {
      cancelBackgroundWork();
    };
  }, [preferResolution, preloaded, selection.id]);

  const returnToEmbed = () => {
    captureResume();
    cancelBackgroundWork();
    suppressAutoPlayRef.current = false;
    autoFallbackTriedRef.current = true;
    setNative({ phase: 'idle' });
    setProblem(null);
    setFailure(null);
    setVerified('');
    setPrevious('');
    frameRef.current = false;
    setFirstFrame(false);
    setBackend('YouTube');
    setMpvBusy(false);
    setLocalBusy(false);
    setExternalName('');
    setLibSession('');
    setLocalSource('');
    setNotice('');
    setMessage('');
    setMpvLaunched(false);
    setIframeError(null);
    setStatus('loading');
    advance('decode');
    setMode('embed');
    setEmbedSession((session) => session + 1);
  };

  const handleNativeFailure = (failure: NativePlayerFailure) => {
    fail(
      failure.kind === 'expired' ? '播放地址已过期' : failure.message,
      'decode',
    );
  };
  const handleNativePlaybackFallback = (
    playback: NativePlayback,
    resumeAt: number,
  ) => {
    if (resumeAt > 1) resumeRef.current = Math.floor(resumeAt);
    void run('native', { prepared: playback, automatic: true, refresh: true });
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
                  playbackState('playing');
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
      (status !== 'loading' &&
        status !== 'buffering' &&
        !(mode !== 'embed' && !firstFrame && status === 'ready')) ||
      (mode === 'native' && native.phase !== 'ready')
    )
      return;
    if (mpvBusy) return;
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
  }, [mode, status, native.phase, mpvBusy, firstFrame]);

  useEffect(() => {
    if (
      mode === 'local' &&
      localSource &&
      (status === 'timeout' || status === 'stalled')
    ) {
      fallbackFromHtml5();
      return;
    }
    if (mode !== 'embed' && (status === 'stalled' || status === 'timeout')) {
      fail('等待视频画面超时', 'decode');
    }
  }, [mode, status]);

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
        if (libRef.current) return libRef.current.getCurrentTime();
        const element = video();
        if (element) return finite(element.currentTime);
        try {
          return finite(embedPlayerRef.current?.getCurrentTime());
        } catch {
          return null;
        }
      },
      getDuration() {
        if (libRef.current) return libRef.current.getDuration();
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
        if (libRef.current) return libRef.current.seekTo(seconds);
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
        if (libRef.current) return libRef.current.setPlaybackRate(rate);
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
        if (libRef.current) return libRef.current.getPlaybackRate();
        const element = video();
        if (element) return element.playbackRate;
        try {
          return finite(embedPlayerRef.current?.getPlaybackRate()) ?? 1;
        } catch {
          return 1;
        }
      },
      getVolume() {
        if (libRef.current) return libRef.current.getVolume();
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
        if (libRef.current) return libRef.current.setVolume(volume);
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
        if (libRef.current) return libRef.current.isMuted();
        const element = video();
        if (element) return element.muted;
        try {
          return embedPlayerRef.current?.isMuted() ?? false;
        } catch {
          return false;
        }
      },
      toggleMute() {
        if (libRef.current) return libRef.current.toggleMute();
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
        if (libRef.current) return libRef.current.play();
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
        if (libRef.current) return libRef.current.pause();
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
      if (!frameRef.current) return;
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
          : youtubePlayerErrorMessage(iframeError)
        : '播放失败。');
  const loadingText =
    stage === 'probe'
      ? '正在验证媒体数据…'
      : mpvBusy
        ? '正在等待外部播放器响应…'
        : localBusy
          ? '正在用 yt-dlp 解析播放格式（最长 60 秒）…'
          : resolvingNative
            ? '正在解析播放地址…'
            : mode === 'embed'
              ? '正在连接 YouTube 播放器…'
              : '正在载入视频…';
  const openOfficial = () => {
    captureResume();
    const at = Math.max(0, Math.floor(resumeRef.current));
    openInSystemBrowser(
      'https://www.youtube.com/watch?v=' +
        selection.id +
        (at ? '&t=' + at + 's' : ''),
    );
  };
  const showEmbedFallbackBar =
    mode === 'embed' &&
    !fallbackBannerDismissed &&
    status !== 'playing' &&
    status !== 'loading' &&
    status !== 'resolving' &&
    !stageNotice &&
    autoplayStalled;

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
          disabled={localBusy}
          onClick={() => void run('auto', { refresh: true })}
        >
          {localBusy ? '解析中…' : '重新解析'}
        </button>
        <button
          type="button"
          className="youtube-player-action"
          onClick={openOfficial}
        >
          {problem === 'auth' ? '到 YouTube 验证' : '官网打开'}
        </button>
        <label className="yt-route">
          切换播放方式
          <select
            aria-label="切换播放方式"
            value=""
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'embed') returnToEmbed();
              else if (value === 'external') void launchWithMpv();
              else if (value === 'native') void startNative(false);
              else if (value === 'embedded') void run('embedded');
              else if (value === 'auto') void run();
            }}
          >
            <option value="" disabled>
              选择方式
            </option>
            <option value="auto">自动解析</option>
            <option value="embedded">内嵌 libmpv</option>
            <option value="native">内置 Shaka</option>
            <option value="embed">YouTube 嵌入页</option>
            <option value="external">外部 MPV / ffplay</option>
          </select>
        </label>
      </div>
      <div className="yt-pipeline" aria-label="播放流程">
        <div>
          <strong>{backend}</strong>
          <span>
            {mode === 'native'
              ? '可选 · 本地解析'
              : mode === 'embed'
                ? '可选 · 自动解析'
                : '备用 · Shaka'}
          </span>
        </div>
        {mode !== 'embed' && (
          <ol>
            {(
              [
                'metadata',
                'resolve',
                'probe',
                'decode',
                'frame',
                'play',
              ] as const
            ).map((item, i, items) => {
              const current = items.indexOf(stage);
              const state =
                i < current
                  ? 'done'
                  : i === current
                    ? failed
                      ? 'failed'
                      : item === 'play' || (firstFrame && item === 'frame')
                        ? 'done'
                        : 'pending'
                    : 'idle';
              const text = [
                '视频信息',
                '解析地址',
                '媒体验证',
                '解码器',
                '首帧',
                '播放',
              ][i];
              const hidden =
                (item === 'frame' && externalName) ||
                (item === 'probe' && i < current && !verified);
              return (
                <li
                  key={item}
                  data-state={hidden ? 'idle' : state}
                  title={item === 'probe' ? verified : undefined}
                >
                  {hidden
                    ? '–'
                    : state === 'done'
                      ? '✓'
                      : state === 'failed'
                        ? '×'
                        : state === 'pending'
                          ? '…'
                          : '○'}{' '}
                  {text}
                </li>
              );
            })}
          </ol>
        )}
        {verified && <small>{verified}验证通过</small>}
        {previous && <small>上次尝试 · {previous}</small>}
        {problem === 'auth' && (
          <p>
            请在官方页面完成验证。普通重试不会读取登录信息，需要登录时可在诊断中手动选择浏览器会话。
          </p>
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
          data-state={status}
          aria-live="polite"
        >
          <span className="youtube-player-state-dot" aria-hidden="true" />
          {mpvLaunched
            ? externalName + ' 播放中'
            : youtubePlaybackStateLabels[status]}
        </span>
        <span>{backend}</span>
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
        <div
          ref={stageRef}
          className="youtube-player-stage"
          {...holdBoost.bind}
        >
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
                onState={playbackState}
                onFrame={showFrame}
                onFailure={handleNativeFailure}
                onPlaybackFallback={handleNativePlaybackFallback}
                onVolumeChange={(isNowMuted) => {
                  setMuted(isNowMuted);
                  callbacks.current.onMutedChange?.(isNowMuted);
                }}
                onTime={(seconds) => {
                  if (frameRef.current) resumeRef.current = Math.floor(seconds);
                }}
              />
            </Suspense>
          )}
          {mode === 'local' && libSession && (
            <LibmpvPlayer
              key={libSession}
              sessionId={libSession}
              videoId={selection.id}
              handle={libRef}
              paused={isDialog || suppressAutoPlayRef.current}
              startSeconds={resumeRef.current}
              onFrame={showFrame}
              onState={playbackState}
              onError={(error) => fail(error, 'decode')}
              onTime={(seconds) => {
                resumeRef.current = Math.floor(seconds);
              }}
              onMute={(value) => {
                setMuted(value);
                callbacks.current.onMutedChange?.(value);
              }}
            />
          )}
          {mode === 'local' && localSource && (
            <video
              className="youtube-player-video"
              src={localSource}
              controls
              playsInline
              autoPlay={!isDialog && !suppressAutoPlayRef.current}
              preload="auto"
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
              onLoadedData={showFrame}
              onTimeUpdate={(e) => {
                if (frameRef.current)
                  resumeRef.current = Math.floor(e.currentTarget.currentTime);
              }}
              onPlaying={() => playbackState('playing')}
              onPause={() => setStatus('paused')}
              onWaiting={() => setStatus('buffering')}
              onEnded={() => setStatus('ended')}
              onVolumeChange={(event) => {
                const isNowMuted =
                  event.currentTarget.muted || event.currentTarget.volume === 0;
                setMuted(isNowMuted);
                callbacks.current.onMutedChange?.(isNowMuted);
              }}
              onError={fallbackFromHtml5}
            />
          )}
          <HoldBoostOverlay
            active={holdBoost.boosting}
            rate={holdBoost.activeRate}
          />
          {(status === 'loading' || status === 'resolving') && (
            <div className="youtube-player-loading" role="status">
              {loadingText}
            </div>
          )}
          {externalName && !failed && !mpvBusy && (
            <div className="youtube-player-notice" role="status">
              <section className="yt-notice-body">
                <strong>{message}</strong>
                <div className="yt-auth-buttons">
                  <button type="button" onClick={() => void run()}>
                    返回内嵌播放
                  </button>
                </div>
              </section>
            </div>
          )}
          {stageNotice && (
            <div className="youtube-player-notice" role="alert">
              <section className="yt-notice-body">
                <strong>
                  {problem === 'auth'
                    ? 'YouTube 需要验证'
                    : problem === 'network'
                      ? '网络连接异常'
                      : problem === 'expired'
                        ? '媒体链接已失效'
                        : problem === 'decoder'
                          ? '视频解码失败'
                          : problem === 'media'
                            ? '媒体检查失败'
                            : '暂时无法播放'}
                </strong>
                <p>{stageNotice}</p>
                <div className="yt-auth-buttons">
                  <button type="button" onClick={openOfficial}>
                    {problem === 'auth' ? '在 YouTube 验证' : '官网打开'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void run('auto', { refresh: true })}
                  >
                    {problem === 'auth' ? '验证后重试' : '重新解析'}
                  </button>
                  {onDiagnostics && (
                    <button type="button" onClick={onDiagnostics}>
                      查看诊断
                    </button>
                  )}
                </div>
              </section>
            </div>
          )}
          {showEmbedFallbackBar && (
            <div className="youtube-player-fallback-bar" role="status">
              <div className="youtube-player-fallback-text">
                视频未自动开始。可切换到解析播放，或在官方页面检查登录状态。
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
                  onClick={openOfficial}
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
