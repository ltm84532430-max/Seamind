import { useEffect, useRef, useState } from 'react';
import {
  loadYouTubeApi,
  parseDashUrl,
  parseVideoId,
  type YouTubePlayer,
} from './player-source';
import './player-probe.css';

type Mode = 'youtube' | 'dash';
type Shaka =
  typeof import('shaka-player/dist/shaka-player.compiled.js').default;
type ShakaPlayer = InstanceType<Shaka['Player']>;

const DEFAULT_DASH_MANIFEST =
  'https://storage.googleapis.com/shaka-demo-assets/angel-one/dash.mpd';

interface PlayerProbeProps {
  onBack: () => void;
}

function messageFrom(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function readYouTubeTime(player: YouTubePlayer | null): number | null {
  if (typeof player?.getCurrentTime !== 'function') return null;
  try {
    const seconds = player.getCurrentTime();
    return Number.isFinite(seconds) ? seconds : null;
  } catch {
    return null;
  }
}

export default function PlayerProbe({ onBack }: PlayerProbeProps) {
  const youtubeMountRef = useRef<HTMLDivElement | null>(null);
  const youtubePlayerRef = useRef<YouTubePlayer | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<ShakaPlayer | null>(null);
  const [mode, setMode] = useState<Mode>('youtube');
  const [videoIdInput, setVideoIdInput] = useState('dQw4w9WgXcQ');
  const [youtubeVideoId, setYoutubeVideoId] = useState('');
  const [dashInput, setDashInput] = useState(DEFAULT_DASH_MANIFEST);
  const [dashManifest, setDashManifest] = useState('');
  const [status, setStatus] = useState('待加载');
  const [error, setError] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [lifecycle, setLifecycle] = useState(
    typeof document === 'undefined' ? 'unknown' : document.visibilityState,
  );

  useEffect(() => {
    if (mode !== 'youtube' || !youtubeVideoId || !youtubeMountRef.current)
      return;

    let disposed = false;
    let player: YouTubePlayer | null = null;
    let ready = false;
    let clock: number | null = null;
    setStatus('正在加载 YouTube 播放器…');
    setError('');

    void loadYouTubeApi()
      .then((api) => {
        if (disposed || !youtubeMountRef.current) return;
        player = new api.Player(youtubeMountRef.current, {
          videoId: youtubeVideoId,
          playerVars: {
            controls: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            playsinline: 1,
            rel: 0,
            start: Math.floor(
              Number(
                localStorage.getItem(
                  `seamind.player-probe.youtube.${youtubeVideoId}`,
                ),
              ) || 0,
            ),
          },
          events: {
            onReady: ({ target }) => {
              if (disposed) return;
              ready = true;
              youtubePlayerRef.current = target;
              const saved = Number(
                localStorage.getItem(
                  `seamind.player-probe.youtube.${youtubeVideoId}`,
                ),
              );
              const duration = target.getDuration?.() ?? 0;
              if (Number.isFinite(saved) && saved > 0 && saved < duration - 3)
                target.seekTo(saved, true);
              setStatus('YouTube 已就绪；点击播放器开始。');
            },
            onStateChange: ({ data, target }) => {
              if (disposed) return;
              const labels: Record<number, string> = {
                [-1]: '未开始',
                0: '播放结束',
                1: '正在播放',
                2: '已暂停',
                3: '缓冲中',
                5: '已就绪',
              };
              setStatus(labels[data] ?? `YouTube 状态 ${data}`);
              const seconds = readYouTubeTime(target);
              if (seconds !== null) setCurrentTime(seconds);
            },
            onError: ({ data }) => {
              if (disposed) return;
              setError(`YouTube 嵌入播放器错误 ${data}`);
              setStatus('播放错误');
            },
          },
        });
        clock = window.setInterval(() => {
          if (!ready) return;
          const seconds = readYouTubeTime(player);
          if (seconds === null) return;
          setCurrentTime(seconds);
          localStorage.setItem(
            `seamind.player-probe.youtube.${youtubeVideoId}`,
            String(seconds),
          );
        }, 1000);
      })
      .catch((loadError: unknown) => {
        if (disposed) return;
        setError(messageFrom(loadError));
        setStatus('加载失败');
      });

    return () => {
      disposed = true;
      if (clock !== null) window.clearInterval(clock);
      if (ready) {
        const seconds = readYouTubeTime(player);
        if (seconds !== null)
          localStorage.setItem(
            `seamind.player-probe.youtube.${youtubeVideoId}`,
            String(seconds),
          );
      }
      if (youtubePlayerRef.current === player) youtubePlayerRef.current = null;
      player?.destroy();
    };
  }, [mode, youtubeVideoId]);

  useEffect(() => {
    const onVisibilityChange = () => {
      const next = document.visibilityState;
      setLifecycle(next);
      const video = videoRef.current;
      if (video && Number.isFinite(video.currentTime)) {
        localStorage.setItem(
          'seamind.player-probe.last-position',
          String(video.currentTime),
        );
      }
      const youtubeSeconds = readYouTubeTime(youtubePlayerRef.current);
      if (youtubeVideoId && youtubeSeconds !== null) {
        setCurrentTime(youtubeSeconds);
        localStorage.setItem(
          `seamind.player-probe.youtube.${youtubeVideoId}`,
          String(youtubeSeconds),
        );
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [youtubeVideoId]);

  useEffect(() => {
    const video = videoRef.current;
    if (mode !== 'dash' || !video || !dashManifest) return;

    let disposed = false;
    let player: ShakaPlayer | null = null;
    setStatus('正在加载 Shaka…');
    setError('');

    const load = async () => {
      try {
        const { default: shaka } =
          await import('shaka-player/dist/shaka-player.compiled.js');
        if (disposed) return;
        shaka.polyfill.installAll();
        player = new shaka.Player(video);
        playerRef.current = player;
        player.addEventListener('error', (event) => {
          if (disposed) return;
          const detail = (
            event as CustomEvent<{ code?: number; message?: string }>
          ).detail;
          setError(
            detail?.message ??
              `Shaka 播放错误${detail?.code ? ` (${detail.code})` : ''}`,
          );
          setStatus('播放错误');
        });
        await player.load(dashManifest);
        if (disposed) return;
        const saved = Number(
          localStorage.getItem('seamind.player-probe.dash-position'),
        );
        if (Number.isFinite(saved) && saved > 0 && saved < video.duration - 3)
          video.currentTime = saved;
        setStatus('DASH 已就绪，点击播放');
      } catch (loadError) {
        if (disposed) return;
        setError(messageFrom(loadError));
        setStatus('加载失败');
      }
    };

    void load();
    return () => {
      disposed = true;
      if (playerRef.current === player) playerRef.current = null;
      if (player) void player.destroy();
    };
  }, [dashManifest, mode]);

  const loadDash = () => {
    const next = parseDashUrl(dashInput);
    if (!next) {
      setError('请使用 HTTPS 的 DASH manifest 地址。');
      setStatus('地址无效');
      return;
    }
    setDashManifest(next.href);
  };

  const loadYouTube = () => {
    const videoId = parseVideoId(videoIdInput);
    if (!videoId) {
      setError('请输入 11 位 YouTube 视频编号或视频链接。');
      setStatus('视频编号无效');
      return;
    }
    setError('');
    setStatus('已加载嵌入播放器；请手动开始播放并检查 WebView 行为。');
    setYoutubeVideoId(videoId);
  };

  const selectMode = (next: Mode) => {
    setMode(next);
    setError('');
    setCurrentTime(0);
    setStatus('待加载');
  };

  return (
    <section className="player-probe" aria-labelledby="player-probe-title">
      <div className="probe-heading">
        <div>
          <p className="probe-kicker">P0 / ANDROID WEBVIEW</p>
          <h1 id="player-probe-title">播放器兼容性验证</h1>
        </div>
        <button className="probe-back" onClick={onBack} type="button">
          返回
        </button>
      </div>

      <p className="probe-description">
        分别验证 YouTube WebView 嵌入播放和 Shaka DASH
        播放。播放源不会自动启动；切到后台再回来可检查生命周期状态。
      </p>

      <div className="probe-tabs" role="tablist" aria-label="播放方式">
        <button
          aria-selected={mode === 'youtube'}
          className={mode === 'youtube' ? 'active' : ''}
          onClick={() => selectMode('youtube')}
          role="tab"
          type="button"
        >
          YouTube WebView
        </button>
        <button
          aria-selected={mode === 'dash'}
          className={mode === 'dash' ? 'active' : ''}
          onClick={() => selectMode('dash')}
          role="tab"
          type="button"
        >
          Shaka DASH
        </button>
      </div>

      {mode === 'youtube' ? (
        <div className="probe-panel">
          <label className="probe-label" htmlFor="probe-video-id">
            YouTube 视频编号或链接
          </label>
          <div className="probe-controls">
            <input
              autoCapitalize="none"
              autoCorrect="off"
              id="probe-video-id"
              onChange={(event) => setVideoIdInput(event.target.value)}
              spellCheck={false}
              value={videoIdInput}
            />
            <button onClick={loadYouTube} type="button">
              加载
            </button>
          </div>
          {youtubeVideoId ? (
            <div className="youtube-frame-wrap" ref={youtubeMountRef} />
          ) : (
            <div className="probe-placeholder">加载视频后在此播放。</div>
          )}
        </div>
      ) : (
        <div className="probe-panel">
          <label className="probe-label" htmlFor="probe-dash-url">
            HTTPS DASH manifest
          </label>
          <div className="probe-controls">
            <input
              autoCapitalize="none"
              autoCorrect="off"
              id="probe-dash-url"
              onChange={(event) => setDashInput(event.target.value)}
              spellCheck={false}
              value={dashInput}
            />
            <button onClick={loadDash} type="button">
              加载
            </button>
          </div>
          <div className="probe-video-wrap">
            <video
              controls
              onError={() => {
                const mediaError = videoRef.current?.error;
                setError(
                  mediaError
                    ? `HTMLMediaElement 错误 ${mediaError.code}`
                    : '媒体播放失败',
                );
                setStatus('播放错误');
              }}
              onLoadedMetadata={() => setStatus('媒体元数据已加载')}
              onPause={() => setStatus('已暂停')}
              onPlaying={() => setStatus('正在播放')}
              onTimeUpdate={(event) => {
                const seconds = event.currentTarget.currentTime;
                setCurrentTime(seconds);
                localStorage.setItem(
                  'seamind.player-probe.dash-position',
                  String(seconds),
                );
              }}
              onWaiting={() => setStatus('缓冲中')}
              playsInline
              ref={videoRef}
            />
          </div>
        </div>
      )}

      <dl className="probe-readout">
        <div>
          <dt>状态</dt>
          <dd>{status}</dd>
        </div>
        <div>
          <dt>位置</dt>
          <dd>{currentTime.toFixed(1)} 秒</dd>
        </div>
        <div>
          <dt>应用</dt>
          <dd>{lifecycle}</dd>
        </div>
        <div>
          <dt>WebView</dt>
          <dd>{navigator.userAgent}</dd>
        </div>
      </dl>
      {error ? (
        <p className="probe-error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="probe-checklist">
        验收：开始/暂停、拖动进度、切到后台并返回、检查错误状态。YouTube 和 DASH
        结果分别记录。
      </p>
    </section>
  );
}
