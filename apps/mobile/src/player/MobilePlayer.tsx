import { useEffect, useRef, useState } from 'react';
import {
  mobilePlayerApi,
  type MediaItem,
  type MediaKind,
  type Playlist,
  type QueueSnapshot,
} from './mobile-player-api';
import { mobileMediaApi } from './mobile-media-api';
import MobilePlayerLibrary from './MobilePlayerLibrary';
import {
  currentYouTubeTime,
  errorText,
  loadYouTubeApi,
  parseDashUrl,
  parseVideoId,
  type YouTubePlayer,
} from './player-source';
import './mobile-player.css';

type Shaka =
  typeof import('shaka-player/dist/shaka-player.compiled.js').default;
type ShakaPlayer = InstanceType<Shaka['Player']>;

interface ActiveMedia {
  mediaId: string;
  kind: MediaKind;
  source: string;
  title: string;
  resumeSeconds: number;
}

export default function MobilePlayer({ onProbe }: { onProbe?: () => void }) {
  const [kind, setKind] = useState<MediaKind>('youtube');
  const [input, setInput] = useState('');
  const [active, setActive] = useState<ActiveMedia | null>(null);
  const [history, setHistory] = useState<MediaItem[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState('');
  const [playlistItems, setPlaylistItems] = useState<MediaItem[]>([]);
  const [queue, setQueue] = useState<QueueSnapshot>({
    items: [],
    activeMediaId: null,
  });
  const [displayTitle, setDisplayTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [textTracks, setTextTracks] = useState<
    Array<{ id: number; label: string }>
  >([]);
  const [heights, setHeights] = useState<number[]>([]);
  const [selectedText, setSelectedText] = useState('off');
  const [selectedHeight, setSelectedHeight] = useState('auto');
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [status, setStatus] = useState('等待播放');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const youtubeMount = useRef<HTMLDivElement | null>(null);
  const youtubePlayer = useRef<YouTubePlayer | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const shakaPlayer = useRef<ShakaPlayer | null>(null);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const lastSaveRef = useRef(new Map<string, number>());
  const queueRef = useRef<QueueSnapshot>({ items: [], activeMediaId: null });
  const backgroundDashRef = useRef(false);
  const lastNativeSyncRef = useRef(0);
  const activeMediaIdRef = useRef<string | null>(null);
  const openSequenceRef = useRef(0);
  activeMediaIdRef.current = active?.mediaId ?? null;

  const refreshQueue = async () => {
    const snapshot = await mobilePlayerApi.queueSnapshot();
    queueRef.current = snapshot;
    setQueue(snapshot);
  };

  const refreshPlaylists = async () =>
    setPlaylists(await mobilePlayerApi.playlists());

  useEffect(() => {
    void mobilePlayerApi
      .history()
      .then(setHistory)
      .catch((cause: unknown) => setError(errorText(cause)));
    void refreshQueue().catch((cause: unknown) => setError(errorText(cause)));
    void refreshPlaylists().catch((cause: unknown) =>
      setError(errorText(cause)),
    );
  }, []);

  useEffect(() => {
    if (!selectedPlaylist) {
      setPlaylistItems([]);
      return;
    }
    let cancelled = false;
    void mobilePlayerApi
      .playlistItems(selectedPlaylist)
      .then((items) => {
        if (!cancelled) setPlaylistItems(items);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlaylist]);

  const updatePosition = (seconds: number, total?: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    positionRef.current = seconds;
    setPosition(seconds);
    if (total && Number.isFinite(total) && total > 0) {
      durationRef.current = total;
      setDuration(total);
    }
  };

  const savePosition = (
    mediaId: string,
    force = false,
    seconds = positionRef.current,
    total = durationRef.current,
  ) => {
    const now = Date.now();
    if (!Number.isFinite(seconds) || seconds < 0) return;
    if (!force && now - (lastSaveRef.current.get(mediaId) ?? 0) < 5_000) return;
    lastSaveRef.current.set(mediaId, now);
    void mobilePlayerApi
      .saveProgress(
        mediaId,
        seconds,
        total > 0 && Number.isFinite(total) ? total : null,
      )
      .catch((cause: unknown) => setError(errorText(cause)));
  };

  const open = async (nextKind: MediaKind, source: string, title: string) => {
    const requestId = ++openSequenceRef.current;
    setBusy(true);
    setError('');
    try {
      const mediaId = await mobilePlayerApi.open(nextKind, source, title);
      const saved = await mobilePlayerApi.watchState(mediaId);
      if (requestId !== openSequenceRef.current) return;
      const resumeSeconds = saved?.resumeSeconds ?? 0;
      positionRef.current = resumeSeconds;
      durationRef.current = saved?.durationSeconds ?? 0;
      setPosition(resumeSeconds);
      setDuration(durationRef.current);
      setKind(nextKind);
      setActive({ mediaId, kind: nextKind, source, title, resumeSeconds });
      setDisplayTitle(title);
      setAuthor('');
      setTextTracks([]);
      setHeights([]);
      setSelectedText('off');
      setSelectedHeight('auto');
      setStatus('正在加载');
      const recent = await mobilePlayerApi.history();
      if (requestId !== openSequenceRef.current) return;
      setHistory(recent);
      if (queueRef.current.items.some((item) => item.mediaId === mediaId)) {
        await mobilePlayerApi.queueSetActive(mediaId);
        await refreshQueue();
      }
    } catch (cause) {
      if (requestId === openSequenceRef.current) {
        setError(errorText(cause));
        setStatus('加载失败');
      }
    } finally {
      if (requestId === openSequenceRef.current) setBusy(false);
    }
  };

  const queueNext = async (mediaId: string) => {
    const snapshot = await mobilePlayerApi.queueSnapshot();
    const index = snapshot.items.findIndex((item) => item.mediaId === mediaId);
    const next = snapshot.items[index + 1];
    if (activeMediaIdRef.current === mediaId && index >= 0 && next)
      await open(next.kind, next.source, next.title);
  };

  const addToQueue = async (mediaId: string) => {
    try {
      await mobilePlayerApi.queueAdd(mediaId);
      await refreshQueue();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const removeFromQueue = async (mediaId: string) => {
    try {
      await mobilePlayerApi.queueRemove(mediaId);
      await refreshQueue();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const createPlaylist = async (name: string): Promise<boolean> => {
    try {
      const created = await mobilePlayerApi.playlistCreate(name);
      await refreshPlaylists();
      setSelectedPlaylist(created.playlistId);
      return true;
    } catch (cause) {
      setError(errorText(cause));
      return false;
    }
  };

  const deletePlaylist = async () => {
    try {
      await mobilePlayerApi.playlistDelete(selectedPlaylist);
      setSelectedPlaylist('');
      await refreshPlaylists();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const removeFromPlaylist = async (mediaId: string) => {
    try {
      await mobilePlayerApi.playlistRemove(selectedPlaylist, mediaId);
      setPlaylistItems(await mobilePlayerApi.playlistItems(selectedPlaylist));
      await refreshPlaylists();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const addToPlaylist = async (mediaId: string) => {
    if (!selectedPlaylist) {
      setError('请先选择或创建列表。');
      return;
    }
    try {
      await mobilePlayerApi.playlistAdd(selectedPlaylist, mediaId);
      setPlaylistItems(await mobilePlayerApi.playlistItems(selectedPlaylist));
      await refreshPlaylists();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const openInput = () => {
    if (kind === 'youtube') {
      const videoId = parseVideoId(input);
      if (!videoId)
        return setError('请输入有效的 YouTube 视频链接或 11 位视频编号。');
      void open('youtube', videoId, `YouTube · ${videoId}`);
      return;
    }
    const url = parseDashUrl(input);
    if (!url) return setError('请输入有效的 HTTPS DASH manifest 地址。');
    void open('dash', url.href, `DASH · ${url.hostname}`);
  };

  useEffect(() => {
    if (!active || active.kind !== 'youtube' || !youtubeMount.current) return;
    let disposed = false;
    let player: YouTubePlayer | null = null;
    let ready = false;
    const mediaId = active.mediaId;
    void loadYouTubeApi()
      .then((api) => {
        if (disposed || !youtubeMount.current) return;
        player = new api.Player(youtubeMount.current, {
          videoId: active.source,
          playerVars: {
            controls: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            playsinline: 1,
            rel: 0,
            start: Math.floor(active.resumeSeconds),
          },
          events: {
            onReady: ({ target }) => {
              if (disposed) return;
              ready = true;
              youtubePlayer.current = target;
              const total = target.getDuration?.() ?? 0;
              const details = target.getVideoData?.();
              if (details?.title) setDisplayTitle(details.title);
              if (details?.author) setAuthor(details.author);
              void mobilePlayerApi
                .updateMetadata(mediaId, {
                  title: details?.title,
                  author: details?.author,
                  durationSeconds: total,
                  thumbnailUrl: `https://i.ytimg.com/vi/${active.source}/hqdefault.jpg`,
                })
                .then(() => mobilePlayerApi.history())
                .then((items) => {
                  if (!disposed) setHistory(items);
                })
                .catch((cause: unknown) => {
                  if (!disposed) setError(errorText(cause));
                });
              updatePosition(active.resumeSeconds, total);
              if (active.resumeSeconds > 0 && active.resumeSeconds < total - 3)
                target.seekTo(active.resumeSeconds, true);
              setStatus('就绪');
            },
            onStateChange: ({ data, target }) => {
              if (disposed) return;
              setStatus(
                (
                  {
                    [-1]: '未开始',
                    0: '已结束',
                    1: '正在播放',
                    2: '已暂停',
                    3: '缓冲中',
                    5: '就绪',
                  } as Record<number, string>
                )[data] ?? '就绪',
              );
              updatePosition(
                currentYouTubeTime(target),
                target.getDuration?.() ?? 0,
              );
              if (data === 0 || data === 2) savePosition(mediaId, true);
              if (data === 0)
                void queueNext(mediaId).catch((cause: unknown) =>
                  setError(errorText(cause)),
                );
            },
            onError: ({ data }) => {
              if (!disposed) {
                setError(`YouTube 播放错误 ${data}`);
                setStatus('播放错误');
              }
            },
          },
        });
      })
      .catch((cause: unknown) => {
        if (!disposed) {
          setError(errorText(cause));
          setStatus('加载失败');
        }
      });
    const clock = window.setInterval(() => {
      if (!player) return;
      updatePosition(currentYouTubeTime(player), player.getDuration?.() ?? 0);
      savePosition(mediaId);
    }, 1_000);
    return () => {
      disposed = true;
      window.clearInterval(clock);
      if (ready)
        savePosition(
          mediaId,
          true,
          currentYouTubeTime(player),
          player?.getDuration?.() ?? 0,
        );
      if (youtubePlayer.current === player) youtubePlayer.current = null;
      player?.destroy();
    };
  }, [active]);

  useEffect(() => {
    if (!active || active.kind !== 'dash' || !video.current) return;
    const element = video.current;
    const mediaId = active.mediaId;
    let disposed = false;
    let player: ShakaPlayer | null = null;
    void import('shaka-player/dist/shaka-player.compiled.js')
      .then(async ({ default: shaka }) => {
        if (disposed) return;
        shaka.polyfill.installAll();
        if (!shaka.Player.isBrowserSupported())
          throw new Error('当前 WebView 不支持 DASH 播放。');
        player = new shaka.Player(element);
        shakaPlayer.current = player;
        player.addEventListener('error', (event) => {
          if (disposed) return;
          const detail = (event as CustomEvent<{ code?: number }>).detail;
          setError(`DASH 播放错误 ${detail?.code ?? ''}`);
          setStatus('播放错误');
        });
        await player.load(active.source);
        if (disposed) return;
        const refreshTracks = () => {
          if (!player || disposed) return;
          setTextTracks(
            player.getTextTracks().map((track) => ({
              id: track.id,
              label: track.label || track.language || `字幕 ${track.id}`,
            })),
          );
          setHeights(
            [
              ...new Set(
                player
                  .getVariantTracks()
                  .map((track) => track.height)
                  .filter(
                    (height): height is number => typeof height === 'number',
                  ),
              ),
            ].sort((left, right) => right - left),
          );
        };
        refreshTracks();
        player.addEventListener('trackschanged', refreshTracks);
        if (
          active.resumeSeconds > 0 &&
          active.resumeSeconds < element.duration - 3
        )
          element.currentTime = active.resumeSeconds;
        updatePosition(element.currentTime, element.duration);
        void mobilePlayerApi
          .updateMetadata(mediaId, { durationSeconds: element.duration })
          .then(() => mobilePlayerApi.history())
          .then((items) => {
            if (!disposed) setHistory(items);
          })
          .catch((cause: unknown) => {
            if (!disposed) setError(errorText(cause));
          });
        setStatus('就绪');
      })
      .catch((cause: unknown) => {
        if (!disposed) {
          setError(errorText(cause));
          setStatus('加载失败');
        }
      });
    return () => {
      disposed = true;
      if (element.readyState >= HTMLMediaElement.HAVE_METADATA)
        savePosition(mediaId, true, element.currentTime, element.duration);
      if (element.readyState >= HTMLMediaElement.HAVE_METADATA)
        void mobileMediaApi
          .sync(active.source, active.title, element.currentTime, false)
          .catch((cause: unknown) => setError(errorText(cause)));
      if (shakaPlayer.current === player) shakaPlayer.current = null;
      if (player) void player.destroy();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const restoreDash = () => {
      if (active.kind !== 'dash' || backgroundDashRef.current) return;
      backgroundDashRef.current = true;
      void mobileMediaApi
        .status()
        .then(async (state) => {
          if (!state.active) return;
          await mobileMediaApi.stop();
          if (activeMediaIdRef.current !== active.mediaId) return;
          const element = video.current;
          if (!element) return;
          element.currentTime = state.positionSeconds;
          updatePosition(
            state.positionSeconds,
            state.durationSeconds ?? undefined,
          );
          savePosition(
            active.mediaId,
            true,
            state.positionSeconds,
            state.durationSeconds ?? element.duration,
          );
          if (state.playing) await element.play();
        })
        .catch((cause: unknown) => setError(errorText(cause)))
        .finally(() => {
          backgroundDashRef.current = false;
        });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (active.kind === 'youtube' && youtubePlayer.current) {
          const seconds = currentYouTubeTime(youtubePlayer.current);
          updatePosition(seconds);
          youtubePlayer.current?.pauseVideo?.();
          savePosition(
            active.mediaId,
            true,
            seconds,
            youtubePlayer.current?.getDuration?.() ?? 0,
          );
        } else if (
          active.kind === 'dash' &&
          video.current &&
          video.current.readyState >= HTMLMediaElement.HAVE_METADATA
        ) {
          const element = video.current;
          updatePosition(element.currentTime, element.duration);
          savePosition(
            active.mediaId,
            true,
            element.currentTime,
            element.duration,
          );
        }
      } else {
        restoreDash();
      }
    };
    const onNativePause = () => {
      if (active.kind === 'youtube' && youtubePlayer.current) {
        savePosition(
          active.mediaId,
          true,
          currentYouTubeTime(youtubePlayer.current),
          youtubePlayer.current?.getDuration?.() ?? 0,
        );
        youtubePlayer.current?.pauseVideo?.();
      } else if (active.kind === 'dash' && video.current) {
        if (video.current.readyState >= HTMLMediaElement.HAVE_METADATA)
          savePosition(
            active.mediaId,
            true,
            video.current.currentTime,
            video.current.duration,
          );
        video.current.pause();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('seamind-native-pause', onNativePause);
    window.addEventListener('seamind-native-resume', restoreDash);
    window.addEventListener('focus', restoreDash);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('seamind-native-pause', onNativePause);
      window.removeEventListener('seamind-native-resume', restoreDash);
      window.removeEventListener('focus', restoreDash);
    };
  }, [active, displayTitle]);

  const playOrPause = () => {
    if (active?.kind === 'youtube') {
      if (status === '正在播放') youtubePlayer.current?.pauseVideo?.();
      else youtubePlayer.current?.playVideo?.();
    } else if (video.current) {
      if (video.current.paused)
        void video.current
          .play()
          .catch((cause: unknown) => setError(errorText(cause)));
      else video.current.pause();
    }
  };

  const seek = (seconds: number) => {
    if (active?.kind === 'youtube')
      youtubePlayer.current?.seekTo(seconds, true);
    else if (video.current) video.current.currentTime = seconds;
    updatePosition(seconds);
    if (active) savePosition(active.mediaId, true);
  };

  const syncDash = (element: HTMLVideoElement, force = false) => {
    if (!active || active.kind !== 'dash') return;
    const now = Date.now();
    if (!force && now - lastNativeSyncRef.current < 1_000) return;
    lastNativeSyncRef.current = now;
    void mobileMediaApi
      .sync(
        active.source,
        displayTitle || active.title,
        element.currentTime,
        !element.paused,
      )
      .catch((cause: unknown) => setError(errorText(cause)));
  };

  const chooseTextTrack = (value: string) => {
    const player = shakaPlayer.current;
    if (!player) return;
    const track =
      value === 'off'
        ? null
        : player.getTextTracks().find((item) => String(item.id) === value);
    if (track === undefined) return;
    player.selectTextTrack(track);
    setSelectedText(value);
  };

  const chooseHeight = (value: string) => {
    const player = shakaPlayer.current;
    if (!player) return;
    if (value === 'auto') player.configure('abr.enabled', true);
    else {
      const track = player
        .getVariantTracks()
        .filter((item) => item.height === Number(value))
        .sort((left, right) => right.bandwidth - left.bandwidth)[0];
      if (!track) return;
      player.configure('abr.enabled', false);
      player.selectVariantTrack(track, true);
    }
    setSelectedHeight(value);
  };

  return (
    <section className="mobile-player" aria-labelledby="mobile-player-title">
      <div className="mobile-player-heading">
        <div>
          <p className="mobile-player-kicker">SEAMIND / PLAYER</p>
          <h1 id="mobile-player-title">播放器</h1>
        </div>
        {onProbe ? (
          <button type="button" onClick={onProbe}>
            验证
          </button>
        ) : null}
      </div>
      <div className="mobile-player-source">
        <div
          className="mobile-player-tabs"
          role="tablist"
          aria-label="媒体类型"
        >
          <button
            type="button"
            role="tab"
            aria-selected={kind === 'youtube'}
            onClick={() => setKind('youtube')}
          >
            YouTube
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={kind === 'dash'}
            onClick={() => setKind('dash')}
          >
            DASH
          </button>
        </div>
        <label htmlFor="mobile-player-input">
          {kind === 'youtube' ? '视频链接或编号' : 'HTTPS DASH manifest'}
        </label>
        <form
          className="mobile-player-input-row"
          onSubmit={(event) => {
            event.preventDefault();
            openInput();
          }}
        >
          <input
            id="mobile-player-input"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="go"
            spellCheck={false}
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
          <button type="submit" disabled={busy}>
            打开
          </button>
        </form>
      </div>
      {active && (
        <div className="mobile-player-active">
          <div className="mobile-player-screen" key={active.mediaId}>
            {active.kind === 'youtube' ? (
              <div ref={youtubeMount} />
            ) : (
              <video
                ref={video}
                controls
                playsInline
                onTimeUpdate={(event) => {
                  updatePosition(
                    event.currentTarget.currentTime,
                    event.currentTarget.duration,
                  );
                  savePosition(active.mediaId);
                  syncDash(event.currentTarget);
                }}
                onPlaying={(event) => {
                  setStatus('正在播放');
                  syncDash(event.currentTarget, true);
                }}
                onPause={(event) => {
                  setStatus('已暂停');
                  syncDash(event.currentTarget, true);
                }}
                onEnded={(event) => {
                  setStatus('已结束');
                  syncDash(event.currentTarget, true);
                  savePosition(active.mediaId, true);
                  void queueNext(active.mediaId).catch((cause: unknown) =>
                    setError(errorText(cause)),
                  );
                }}
              />
            )}
          </div>
          <strong>{displayTitle || active.title}</strong>
          {author && <span className="mobile-player-author">{author}</span>}
          <div className="mobile-player-controls">
            <button type="button" onClick={playOrPause}>
              {status === '正在播放' ? '暂停' : '播放'}
            </button>
            <input
              aria-label="播放进度"
              type="range"
              min="0"
              max={Math.max(1, duration)}
              step="1"
              value={Math.min(position, Math.max(1, duration))}
              disabled={duration <= 0}
              onChange={(event) => seek(Number(event.target.value))}
            />
            <span>
              {Math.floor(position)} /{' '}
              {duration > 0 ? Math.floor(duration) : '—'} 秒
            </span>
          </div>
          <p className="mobile-player-status">{status}</p>
          {active.kind === 'dash' &&
            (textTracks.length > 0 || heights.length > 1) && (
              <div className="mobile-player-track-controls">
                {heights.length > 1 && (
                  <label>
                    画质{' '}
                    <select
                      value={selectedHeight}
                      onChange={(event) => chooseHeight(event.target.value)}
                    >
                      <option value="auto">自动</option>
                      {heights.map((height) => (
                        <option key={height} value={height}>
                          {height}p
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {textTracks.length > 0 && (
                  <label>
                    字幕{' '}
                    <select
                      value={selectedText}
                      onChange={(event) => chooseTextTrack(event.target.value)}
                    >
                      <option value="off">关闭</option>
                      {textTracks.map((track) => (
                        <option key={track.id} value={track.id}>
                          {track.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          <div className="mobile-player-actions">
            <button
              type="button"
              onClick={() => void addToQueue(active.mediaId)}
            >
              加入队列
            </button>
            <button
              type="button"
              onClick={() => void addToPlaylist(active.mediaId)}
            >
              加入列表
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="mobile-player-error" role="alert">
          {error}
        </p>
      )}
      <MobilePlayerLibrary
        queue={queue}
        playlists={playlists}
        selectedPlaylist={selectedPlaylist}
        playlistItems={playlistItems}
        history={history}
        onOpen={(item) => {
          void open(item.kind, item.source, item.title);
        }}
        onAddToQueue={(mediaId) => {
          void addToQueue(mediaId);
        }}
        onRemoveFromQueue={(mediaId) => {
          void removeFromQueue(mediaId);
        }}
        onSelectPlaylist={setSelectedPlaylist}
        onCreatePlaylist={createPlaylist}
        onDeletePlaylist={() => {
          void deletePlaylist();
        }}
        onRemoveFromPlaylist={(mediaId) => {
          void removeFromPlaylist(mediaId);
        }}
      />
    </section>
  );
}
