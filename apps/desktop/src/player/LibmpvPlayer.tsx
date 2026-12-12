import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { playerApi } from './player-api';
import type { YouTubePlayerHandle } from './YouTubePlayerPanel';
import type { YouTubePlaybackState } from './youtube-player';

interface Props {
  sessionId: string;
  videoId: string;
  startSeconds: number;
  paused: boolean;
  handle: MutableRefObject<YouTubePlayerHandle | null>;
  onTime: (seconds: number) => void;
  onState: (state: YouTubePlaybackState) => void;
  onFrame: () => void;
  onError: (message: string) => void;
  onMute: (mute: boolean) => void;
}

export default function LibmpvPlayer(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef(props);
  current.current = props;
  const [view, setView] = useState({
    time: props.startSeconds,
    duration: 0,
    paused: props.paused,
    volume: 100,
    muted: false,
  });
  const { handle, sessionId, videoId } = props;
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d', { alpha: false });
    if (!ctx) {
      current.current.onError('无法创建播放画布');
      return;
    }
    // A distinct session per mount also isolates React's StrictMode replay.
    const id = sessionId + '-' + Math.random().toString(36).slice(2, 9);
    let live = true,
      started = false,
      first = false,
      ended = false;
    let timer = 0,
      lastView = 0;
    let time = current.current.startSeconds,
      duration = 0,
      rate = 1,
      volume = 100,
      muted = false,
      paused = current.current.paused;
    let state: YouTubePlaybackState = 'loading';
    const publish = () => setView({ time, duration, paused, volume, muted });
    const fail = (error: unknown) => {
      if (!live) return;
      live = false;
      current.current.onError(
        typeof error === 'string' ? error : '内嵌解码器未能显示画面',
      );
    };
    const control = (property: string, value: number) => {
      if (live && started)
        void playerApi.embeddedControl(id, property, value).catch(fail);
    };
    const setMute = (value: boolean) => {
      muted = value;
      control('mute', +value);
      current.current.onMute(value);
      publish();
      return muted;
    };
    const api: YouTubePlayerHandle = {
      getCurrentTime: () => (first ? time : null),
      getDuration: () => duration || null,
      getPlaybackRate: () => rate,
      getVolume: () => volume,
      isMuted: () => muted,
      seekTo(seconds) {
        time = Math.max(0, seconds);
        control('time-pos', time);
        publish();
      },
      setPlaybackRate(value) {
        rate = value;
        control('speed', value);
      },
      setVolume(value) {
        volume = Math.max(0, Math.min(100, value));
        control('volume', volume);
        setMute(volume === 0);
      },
      toggleMute: () => setMute(!muted),
      play() {
        if (ended) api.seekTo(0);
        paused = false;
        control('pause', 0);
      },
      pause() {
        paused = true;
        control('pause', 1);
      },
    };
    handle.current = api;
    const poll = async () => {
      if (!live) return;
      const begin = performance.now();
      try {
        const buffer = await playerApi.embeddedFrame(id);
        if (!live) return;
        const data = new DataView(buffer);
        time = data.getFloat64(0, true);
        duration = data.getFloat64(8, true);
        paused = !!data.getUint8(16);
        const buffering = !!data.getUint8(17);
        ended = !!data.getUint8(18);
        const width = data.getUint32(20, true),
          height = data.getUint32(24, true);
        if (width && height) {
          if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
            ctx.canvas.width = width;
            ctx.canvas.height = height;
          }
          ctx.putImageData(
            new ImageData(new Uint8ClampedArray(buffer, 32), width, height),
            0,
            0,
          );
          if (!first) current.current.onFrame();
          first = true;
        }
        if (first) {
          current.current.onTime(time);
          const next = ended
            ? 'ended'
            : paused
              ? 'paused'
              : buffering
                ? 'buffering'
                : 'playing';
          if (next !== state) {
            state = next;
            current.current.onState(next);
            publish();
          }
          if (begin - lastView > 250) {
            lastView = begin;
            publish();
          }
        }
        timer = window.setTimeout(
          () => void poll(),
          Math.max(
            0,
            (paused && first ? 120 : 32) - (performance.now() - begin),
          ),
        );
      } catch (err) {
        fail(err);
      }
    };
    void playerApi
      .startEmbedded({
        sessionId: id,
        videoId,
        startSeconds: Math.floor(time),
        paused,
      })
      .then(() => {
        if (!live) {
          void playerApi.stopEmbedded(id).catch(() => {});
          return;
        }
        started = true;
        control('pause', +paused);
        if (rate !== 1) control('speed', rate);
        if (volume !== 100) control('volume', volume);
        if (muted) control('mute', 1);
        void poll();
      })
      .catch(fail);
    return () => {
      live = false;
      window.clearTimeout(timer);
      if (handle.current === api) handle.current = null;
      void playerApi.stopEmbedded(id).catch(() => {});
    };
  }, [handle, sessionId, videoId]);
  const toggle = () =>
    view.paused ? handle.current?.play() : handle.current?.pause();
  const fullscreen = () => {
    const stage = canvas.current?.closest('.youtube-player-stage');
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (stage) void stage.requestFullscreen();
  };
  const clock = (s: number) =>
    Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  return (
    <div className="yt-mpv">
      <canvas
        ref={canvas}
        aria-label="内嵌视频"
        onClick={toggle}
        onDoubleClick={fullscreen}
      />
      <div className="yt-mpv-controls">
        <button type="button" onClick={toggle}>
          {view.paused ? '播放' : '暂停'}
        </button>
        <span>
          {clock(view.time)} / {view.duration ? clock(view.duration) : '直播'}
        </span>
        <input
          type="range"
          aria-label="视频进度"
          min={0}
          max={view.duration}
          value={Math.min(view.time, view.duration)}
          disabled={!view.duration}
          onChange={(e) => handle.current?.seekTo(+e.currentTarget.value)}
        />
        <button type="button" onClick={() => handle.current?.toggleMute()}>
          {view.muted ? '取消静音' : '静音'}
        </button>
        <input
          type="range"
          aria-label="音量"
          max={100}
          value={view.muted ? 0 : view.volume}
          onChange={(e) => handle.current?.setVolume(+e.currentTarget.value)}
        />
        <button type="button" onClick={fullscreen}>
          全屏
        </button>
      </div>
    </div>
  );
}
