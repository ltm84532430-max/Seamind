import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  bilibiliEmbedUrl,
  parseBilibiliVideoId,
  type BiliPlaybackResolution,
} from './bilibili';
import BilibiliAuthCard from './BilibiliAuthCard';
import { formatDuration } from './format';
import { errorText, playerApi } from './player-api';
import {
  getYouTubeProxyEndpoint,
  isProxiedYouTubeUrl,
  toProxyUrl,
} from './youtube-proxy';
import type {
  YouTubePlayerHandle,
  YouTubePlayerPanelProps,
} from './YouTubePlayerPanel';
import {
  youtubePlaybackStateLabels,
  type YouTubePlaybackState,
} from './youtube-player';
import { HoldBoostOverlay, useHoldBoost } from './use-hold-boost';

type Shaka =
  typeof import('shaka-player/dist/shaka-player.compiled.js').default;
type ShakaPlayer = InstanceType<Shaka['Player']>;
type ShakaNetworkingEngine = NonNullable<
  ReturnType<ShakaPlayer['getNetworkingEngine']>
>;
type ShakaRequestFilter = Parameters<
  ShakaNetworkingEngine['registerRequestFilter']
>[0];

let shakaPromise: Promise<Shaka> | null = null;
function loadShaka(): Promise<Shaka> {
  shakaPromise ??= import('shaka-player/dist/shaka-player.compiled.js')
    .then(({ default: shaka }) => {
      shaka.polyfill.installAll();
      return shaka;
    })
    .catch((error: unknown) => {
      shakaPromise = null;
      throw error;
    });
  return shakaPromise;
}

export interface BilibiliPlayerPanelProps extends YouTubePlayerPanelProps {
  onSelectPage?: (videoId: string) => void;
  onOpenSeason?: (listId: string) => void;
}

export default function BilibiliPlayerPanel({
  selection,
  active = true,
  pauseWhenHidden = false,
  stopToken = 0,
  onProgress,
  onStatusChange,
  onEnded,
  onModeChange,
  onMutedChange,
  onHandle,
  controlsTarget,
  onSelectPage,
  onOpenSeason,
  children,
}: BilibiliPlayerPanelProps) {
  const parsedId = useMemo(
    () => parseBilibiliVideoId(selection.id),
    [selection.id],
  );
  const bvid = parsedId?.bvid ?? '';
  const page = parsedId?.page ?? 1;

  const [mode, setMode] = useState<'native' | 'embed'>('native');
  const [status, setStatus] = useState<YouTubePlaybackState>('resolving');
  const [resolution, setResolution] = useState<BiliPlaybackResolution | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [heights, setHeights] = useState<number[]>([]);
  const [activeHeight, setActiveHeight] = useState<number | null>(null);
  const [manualHeight, setManualHeight] = useState<number | null>(null);
  const [showAuthPanel, setShowAuthPanel] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const shakaRef = useRef<ShakaPlayer | null>(null);
  const holdBoost = useHoldBoost(() => videoRef.current, mode === 'native');
  const resumeRef = useRef(selection.startSeconds);
  const lastStopTokenRef = useRef(stopToken);
  const callbacksRef = useRef({
    onProgress,
    onStatusChange,
    onEnded,
    onModeChange,
    onMutedChange,
    onHandle,
  });
  callbacksRef.current = {
    onProgress,
    onStatusChange,
    onEnded,
    onModeChange,
    onMutedChange,
    onHandle,
  };

  useEffect(() => {
    callbacksRef.current.onStatusChange?.(status);
  }, [status]);

  useEffect(() => {
    callbacksRef.current.onModeChange?.({ mode, mpvLaunched: false });
  }, [mode]);

  // Resolve Bilibili stream via Python engine
  useEffect(() => {
    if (!bvid) {
      setErrorMsg('无效的 Bilibili 视频编号。');
      setStatus('error');
      return;
    }
    if (mode === 'embed') {
      setStatus('ready');
      return;
    }

    let cancelled = false;
    setStatus('resolving');
    setErrorMsg(null);
    setResolution(null);

    void (async () => {
      try {
        const res = await playerApi.bilibiliResolvePlayback({
          bvid,
          page,
          qn: 80,
        });
        if (cancelled) return;
        setResolution(res);
      } catch (reason) {
        if (cancelled) return;
        setErrorMsg(errorText(reason, '解析 Bilibili 视频流失败'));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bvid, page, mode, reloadNonce]);

  // Attach Shaka Player when DASH MPD is ready
  useEffect(() => {
    if (mode !== 'native' || !resolution) return;
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let player: ShakaPlayer | null = null;

    const refreshTracks = () => {
      if (cancelled || !player) return;
      const variants = player.getVariantTracks();
      const uniqueHeights = [
        ...new Set(
          variants.map((t) => t.height).filter((h): h is number => Boolean(h)),
        ),
      ].sort((a, b) => b - a);
      setHeights(uniqueHeights);
      setActiveHeight(variants.find((t) => t.active)?.height ?? null);
    };

    const reportProgress = () => {
      if (cancelled) return;
      const dur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : resolution.durationSeconds || null;
      resumeRef.current = video.currentTime;
      callbacksRef.current.onProgress?.({
        seconds: video.currentTime,
        duration: dur,
        playing: !video.paused && !video.ended,
      });
    };

    const onLoadedData = () => {
      if (!cancelled) setStatus('ready');
    };
    const onPlaying = () => {
      if (!cancelled) setStatus('playing');
      reportProgress();
    };
    const onPause = () => {
      if (!cancelled && !video.ended) setStatus('paused');
      reportProgress();
    };
    const onWaiting = () => {
      if (!cancelled) setStatus('buffering');
    };
    const onEndedEvt = () => {
      if (!cancelled) {
        setStatus('ended');
        reportProgress();
        callbacksRef.current.onEnded?.();
      }
    };
    const onVolumeChange = () => {
      if (!cancelled) {
        callbacksRef.current.onMutedChange?.(video.muted || video.volume === 0);
      }
    };

    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('ended', onEndedEvt);
    video.addEventListener('volumechange', onVolumeChange);

    const progressTimer = window.setInterval(() => {
      if (!video.paused && !video.ended) reportProgress();
    }, 1000);

    const handle: YouTubePlayerHandle = {
      getCurrentTime: () =>
        Number.isFinite(video.currentTime) ? video.currentTime : null,
      getDuration: () =>
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : resolution.durationSeconds || null,
      seekTo: (seconds: number) => {
        const clamped = Math.max(0, seconds);
        resumeRef.current = clamped;
        video.currentTime = clamped;
      },
      setPlaybackRate: (rate: number) => {
        video.playbackRate = rate;
      },
      getPlaybackRate: () => video.playbackRate || 1,
      getVolume: () => Math.round((video.volume ?? 1) * 100),
      setVolume: (volume: number) => {
        const clamped = Math.max(0, Math.min(100, volume)) / 100;
        video.volume = clamped;
        if (clamped > 0 && video.muted) video.muted = false;
      },
      isMuted: () => video.muted || video.volume === 0,
      toggleMute: () => {
        video.muted = !video.muted;
        return video.muted;
      },
      play: () => {
        void video.play().catch(() => undefined);
      },
      pause: () => {
        video.pause();
      },
    };
    callbacksRef.current.onHandle?.(handle);

    void (async () => {
      try {
        const [shaka, endpoint] = await Promise.all([
          loadShaka(),
          getYouTubeProxyEndpoint(),
        ]);
        if (cancelled) return;
        if (!shaka.Player.isBrowserSupported()) {
          setErrorMsg('当前 WebView 不支持 MSE 播放，请切换官方嵌入模式。');
          setStatus('error');
          return;
        }
        if (!resolution.dashMpd) {
          setErrorMsg(
            '该视频未提供 DASH 音视频分离流，可点击下方切换官方嵌入播放器播放。',
          );
          setStatus('error');
          return;
        }

        player = new shaka.Player();
        shakaRef.current = player;
        await player.attach(video);
        if (cancelled) return;

        const networkingEngine = player.getNetworkingEngine();
        const proxyPrefix = `${endpoint.origin}/fetch?`;
        const filter: ShakaRequestFilter = (_type, request) => {
          request.uris = request.uris.map((uri) =>
            !uri.startsWith(proxyPrefix) && isProxiedYouTubeUrl(uri)
              ? toProxyUrl(endpoint, uri)
              : uri,
          );
          if (request.uris.some((uri) => uri.startsWith(proxyPrefix))) {
            request.headers['x-seamind-token'] = endpoint.token;
            if (resolution.userAgent) {
              request.headers['x-seamind-ua'] = resolution.userAgent;
            }
          }
          request.allowCrossSiteCredentials = false;
        };
        networkingEngine?.registerRequestFilter(filter);

        const retryParameters = {
          maxAttempts: 4,
          baseDelay: 500,
          backoffFactor: 2,
          fuzzFactor: 0.4,
          timeout: 25_000,
        };
        player.configure({
          streaming: {
            bufferingGoal: 60,
            rebufferingGoal: 2,
            bufferBehind: 90,
            retryParameters,
          },
          manifest: { retryParameters },
          abr: {
            enabled: true,
            defaultBandwidthEstimate: 1_800_000,
            useNetworkInformation: false,
          },
        });

        player.addEventListener('variantchanged', refreshTracks);
        player.addEventListener('trackschanged', refreshTracks);
        player.addEventListener('adaptation', refreshTracks);
        player.addEventListener('error', (event: Event) => {
          if (cancelled) return;
          const detail = (event as CustomEvent<{ code?: number }>).detail;
          setErrorMsg(
            `Bilibili 原生流播放出错（Shaka ${detail?.code ?? ''}），可刷新流地址或切换官方嵌入模式。`,
          );
          setStatus('error');
        });

        const manifestUri = `data:application/dash+xml;charset=utf-8,${encodeURIComponent(resolution.dashMpd)}`;
        const startAt = resumeRef.current > 0 ? resumeRef.current : null;
        await player.load(manifestUri, startAt, 'application/dash+xml');
        if (cancelled) return;
        refreshTracks();
        setStatus('ready');
        void video.play().catch(() => undefined);
      } catch (reason) {
        if (cancelled) return;
        setErrorMsg(
          errorText(reason, 'Bilibili DASH 流加载失败，可切换官方嵌入播放。'),
        );
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      window.clearInterval(progressTimer);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('ended', onEndedEvt);
      video.removeEventListener('volumechange', onVolumeChange);
      callbacksRef.current.onHandle?.(null);
      shakaRef.current = null;
      if (player) {
        void player.destroy().catch(() => undefined);
      }
    };
  }, [mode, resolution]);

  // Pause when workspace hidden or stopToken bumps
  useEffect(() => {
    if (!active && pauseWhenHidden && videoRef.current) {
      videoRef.current.pause();
    }
  }, [active, pauseWhenHidden]);

  useEffect(() => {
    if (stopToken !== lastStopTokenRef.current) {
      lastStopTokenRef.current = stopToken;
      videoRef.current?.pause();
    }
  }, [stopToken]);

  const selectHeight = useCallback((height: number | null) => {
    const player = shakaRef.current;
    setManualHeight(height);
    if (!player) return;
    if (height === null) {
      player.configure({ abr: { enabled: true } });
      return;
    }
    const candidates = player
      .getVariantTracks()
      .filter((t) => t.height === height)
      .sort((a, b) => b.bandwidth - a.bandwidth);
    if (candidates[0]) {
      player.configure({ abr: { enabled: false } });
      player.selectVariantTrack(candidates[0], true);
      setActiveHeight(height);
    }
  }, []);

  const refreshStream = useCallback(() => {
    setManualHeight(null);
    setMode('native');
    setReloadNonce((n) => n + 1);
  }, []);

  const sidebarControls = (
    <div className="bili-sidebar-controls">
      <div className="bili-control-group">
        <span className="bili-control-label">Bilibili 播放引擎</span>
        <div className="bili-control-row">
          <button
            type="button"
            className={`player-button${mode === 'native' ? ' is-primary' : ''}`}
            onClick={() => setMode('native')}
          >
            原生 DASH 流
          </button>
          <button
            type="button"
            className={`player-button${mode === 'embed' ? ' is-primary' : ''}`}
            onClick={() => setMode('embed')}
          >
            官方嵌入
          </button>
          {mode === 'native' && (
            <button
              type="button"
              className="player-button"
              onClick={refreshStream}
            >
              重新解析
            </button>
          )}
        </div>
      </div>

      {mode === 'native' && heights.length > 0 && (
        <div className="bili-control-group">
          <span className="bili-control-label">
            清晰度{activeHeight ? `（当前 ${activeHeight}p）` : ''}
          </span>
          <div className="bili-control-row">
            <button
              type="button"
              className={`player-button${manualHeight === null ? ' is-primary' : ''}`}
              onClick={() => selectHeight(null)}
            >
              自动
            </button>
            {heights.map((h) => (
              <button
                key={h}
                type="button"
                className={`player-button${manualHeight === h ? ' is-primary' : ''}`}
                onClick={() => selectHeight(h)}
              >
                {h}p
              </button>
            ))}
          </div>
        </div>
      )}

      {resolution?.ugcSeason && onOpenSeason && (
        <div className="bili-control-group">
          <span className="bili-control-label">所属合集</span>
          <button
            type="button"
            className="player-button"
            onClick={() => onOpenSeason(resolution.ugcSeason!.listId)}
          >
            打开合集：{resolution.ugcSeason.title || '查看全部'}
          </button>
        </div>
      )}

      <div className="bili-control-group">
        <span className="bili-control-label">
          Bilibili 账号（解锁高清/字幕）
        </span>
        <BilibiliAuthCard
          compact
          onAuthChanged={() => {
            setReloadNonce((n) => n + 1);
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="youtube-player-panel is-page bili-player-panel">
      <div className="youtube-player-stage">
        {mode === 'embed' ? (
          <iframe
            key={`${bvid}:${page}:embed`}
            className="bili-embed-iframe"
            src={bilibiliEmbedUrl(bvid, page, resolution?.cid)}
            title={selection.title}
            allowFullScreen
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
          />
        ) : (
          <div className="bili-native-stage" {...holdBoost.bind}>
            <video
              ref={videoRef}
              className="youtube-native-video"
              controls
              playsInline
              aria-label={selection.title}
            />
            <HoldBoostOverlay
              active={holdBoost.boosting}
              rate={holdBoost.activeRate}
            />
            {status === 'resolving' && (
              <div className="bili-stage-overlay" role="status">
                <span>正在通过 Python 引擎解析 Bilibili 视频流…</span>
              </div>
            )}
            {errorMsg && (
              <div className="bili-stage-overlay is-error" role="alert">
                <p>{errorMsg}</p>
                <div className="bili-overlay-actions">
                  <button
                    type="button"
                    className="player-button is-primary"
                    onClick={refreshStream}
                  >
                    重试原生解析
                  </button>
                  <button
                    type="button"
                    className="player-button"
                    onClick={() => setMode('embed')}
                  >
                    切换官方嵌入播放器
                  </button>
                  <button
                    type="button"
                    className="player-button"
                    onClick={() => setShowAuthPanel((v) => !v)}
                  >
                    扫码登录 B站
                  </button>
                </div>
                {showAuthPanel && (
                  <div className="bili-inline-auth">
                    <BilibiliAuthCard
                      compact
                      onAuthChanged={() => {
                        setShowAuthPanel(false);
                        refreshStream();
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {children}
      </div>

      {/* Compact status & quick action strip */}
      <div className="bili-status-strip">
        <span className="bili-source-badge">Bilibili · Python DASH</span>
        <span className="bili-status-text">
          {youtubePlaybackStateLabels[status] ?? status}
          {activeHeight ? ` · ${activeHeight}p` : ''}
          {resolution && !resolution.loggedIn ? ' · 游客模式' : ''}
        </span>
        <div className="bili-strip-actions">
          {mode === 'native' && heights.length > 1 && (
            <select
              className="bili-quality-select"
              aria-label="选择清晰度"
              value={manualHeight === null ? 'auto' : String(manualHeight)}
              onChange={(e) =>
                selectHeight(
                  e.target.value === 'auto' ? null : Number(e.target.value),
                )
              }
            >
              <option value="auto">
                自动{activeHeight ? ` (${activeHeight}p)` : ''}
              </option>
              {heights.map((h) => (
                <option key={h} value={String(h)}>
                  {h}p
                </option>
              ))}
            </select>
          )}
          {resolution && !resolution.loggedIn && (
            <button
              type="button"
              className="bili-strip-btn"
              onClick={() => setShowAuthPanel((v) => !v)}
            >
              扫码解锁高清/字幕
            </button>
          )}
          {resolution?.ugcSeason && onOpenSeason && (
            <button
              type="button"
              className="bili-strip-btn"
              onClick={() => onOpenSeason(resolution.ugcSeason!.listId)}
            >
              合集：{resolution.ugcSeason.title}
            </button>
          )}
          <button
            type="button"
            className="bili-strip-btn"
            onClick={() =>
              setMode((m) => (m === 'native' ? 'embed' : 'native'))
            }
          >
            {mode === 'native' ? '官方嵌入' : '切回原生流'}
          </button>
        </div>
      </div>

      {showAuthPanel && !errorMsg && (
        <div className="bili-inline-auth-drawer">
          <BilibiliAuthCard
            compact
            onAuthChanged={() => {
              setShowAuthPanel(false);
              refreshStream();
            }}
          />
        </div>
      )}

      {/* Multi-P selector strip */}
      {resolution && resolution.pages.length > 1 && onSelectPage && (
        <div className="bili-pages-strip" role="region" aria-label="分 P 选集">
          <span className="bili-pages-label">
            分P ({resolution.pages.length})
          </span>
          <div className="bili-pages-list">
            {resolution.pages.map((item) => {
              const isCurrent = item.page === resolution.page;
              return (
                <button
                  key={item.cid || item.page}
                  type="button"
                  className={`bili-page-chip${isCurrent ? ' is-active' : ''}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  title={`P${item.page} ${item.part}`}
                  onClick={() => {
                    if (!isCurrent) onSelectPage(item.videoId);
                  }}
                >
                  <span className="bili-page-num">P{item.page}</span>
                  <span className="bili-page-part">{item.part}</span>
                  {item.durationSeconds > 0 && (
                    <span className="bili-page-dur">
                      {formatDuration(item.durationSeconds)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {controlsTarget && createPortal(sidebarControls, controlsTarget)}
    </div>
  );
}
