import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildTrackWaveform,
  computeLiveBarScale,
  MINI_WAVEFORM_BAR_COUNT,
  resolveWaveformBarState,
} from './audio-waveform';
import {
  isLivePlaybackStatus,
  useActiveMediaProgress,
  useGlobalMedia,
  useMiniPlayerState,
  type ActiveMediaMeta,
  type MediaSourceKind,
} from './global-media-store';

interface TopbarMiniPlayerProps {
  onJumpToSource: (kind: MediaSourceKind, id: string) => void;
}

function formatMiniTime(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const statusText = {
  idle: '待播放',
  loading: '载入中',
  buffering: '缓冲中',
  playing: '播放中',
  paused: '已暂停',
  ended: '已结束',
  error: '播放失败',
};

function Cover({ meta }: { meta: ActiveMediaMeta }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="media-cover" aria-hidden="true">
      {meta.artworkUrl && !failed ? (
        <img
          src={meta.artworkUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <svg viewBox="0 0 24 24" width="58%" height="58%" fill="currentColor">
          {meta.kind === 'podcast' ? (
            <path d="M3 9h2v6H3zm4-5h2v16H7zm4 3h2v10h-2zm4-5h2v20h-2zm4 7h2v6h-2z" />
          ) : (
            <path d="M7 4v16l13-8z" />
          )}
        </svg>
      )}
    </span>
  );
}

function CaptionMarquee({
  text,
  compact = false,
}: {
  text: string;
  compact?: boolean;
}) {
  const viewportRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [marquee, setMarquee] = useState({ shift: 0, duration: 0 });

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = textRef.current;
    if (!viewport || !content) return undefined;

    const measure = () => {
      const overflow = Math.ceil(content.scrollWidth - viewport.clientWidth);
      if (overflow > 4) {
        const shift = overflow + 10;
        const duration = Number(
          Math.max(5.5, Math.min(20, shift / 32)).toFixed(2),
        );
        setMarquee({ shift, duration });
      } else {
        setMarquee((prev) =>
          prev.shift === 0 && prev.duration === 0
            ? prev
            : { shift: 0, duration: 0 },
        );
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    return () => observer.disconnect();
  }, [text]);

  const overflowing = marquee.shift > 0;
  return (
    <span
      ref={viewportRef}
      className={`media-marquee${compact ? ' is-compact' : ''}`}
      data-overflow={overflowing}
      title={text}
    >
      <span
        key={text}
        ref={textRef}
        className="media-marquee-text"
        style={
          overflowing
            ? ({
                '--marquee-shift': `-${marquee.shift}px`,
                '--marquee-duration': `${marquee.duration}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </span>
  );
}

function WaveformScrubber({
  meta,
  time,
  duration,
  canTime,
  bufferedPercent,
}: {
  meta: ActiveMediaMeta;
  time: number;
  duration: number;
  canTime: boolean;
  bufferedPercent: number;
}) {
  const media = useGlobalMedia();
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const isPlaying = meta.status === 'playing';
  const playedRatio = canTime ? Math.max(0, Math.min(1, time / duration)) : 0;
  const bufferedRatio = Math.max(
    playedRatio,
    Math.min(1, (bufferedPercent || 0) / 100),
  );

  const envelope = useMemo(
    () =>
      buildTrackWaveform(
        `${meta.kind}:${meta.id}:${meta.title}`,
        MINI_WAVEFORM_BAR_COUNT,
      ),
    [meta.kind, meta.id, meta.title],
  );

  const latestRef = useRef({
    playedRatio,
    isPlaying,
    isMuted: meta.muted,
    envelope,
  });
  latestRef.current = {
    playedRatio,
    isPlaying,
    isMuted: meta.muted,
    envelope,
  };

  useEffect(() => {
    const applyScales = (phase: number) => {
      const state = latestRef.current;
      const total = state.envelope.length;
      for (let i = 0; i < total; i += 1) {
        const el = barRefs.current[i];
        if (!el) continue;
        const scale = computeLiveBarScale(
          state.envelope[i],
          i,
          total,
          state.playedRatio,
          phase,
          state.isPlaying,
          state.isMuted,
        );
        el.style.transform = `scaleY(${scale})`;
      }
    };

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isPlaying || meta.muted || reducedMotion) {
      applyScales(0);
      return undefined;
    }

    let rafId = 0;
    let lastTick = 0;
    const startTime = performance.now();
    const tick = (now: number) => {
      if (now - lastTick >= 60) {
        lastTick = now;
        const phase = (now - startTime) / 1000;
        applyScales(phase);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    applyScales(0);
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, meta.muted, envelope, playedRatio]);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!meta.canSeek || !canTime) return;
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    setHoverRatio(Math.max(0, Math.min(1, ratio)));
  };

  const canSeek = meta.canSeek && canTime;
  const hoverTime =
    hoverRatio !== null && canTime ? hoverRatio * duration : null;

  return (
    <div
      ref={trackRef}
      className="media-waveform"
      data-seekable={canSeek}
      data-muted={meta.muted}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setHoverRatio(null)}
    >
      <div className="media-waveform-bars" aria-hidden="true">
        {envelope.map((value, idx) => {
          const state = resolveWaveformBarState(
            idx,
            envelope.length,
            playedRatio,
            bufferedRatio,
            canSeek ? hoverRatio : null,
          );
          return (
            <span
              key={idx}
              ref={(node) => {
                barRefs.current[idx] = node;
              }}
              className="media-waveform-bar"
              data-state={state}
              style={{ transform: `scaleY(${value})` }}
            />
          );
        })}
      </div>

      {canTime && (
        <span
          className="media-waveform-head"
          style={{ left: `${playedRatio * 100}%` }}
          aria-hidden="true"
        />
      )}

      {hoverTime !== null && hoverRatio !== null && (
        <span
          className="media-waveform-tooltip"
          style={{ left: `${Math.max(8, Math.min(92, hoverRatio * 100))}%` }}
          aria-hidden="true"
        >
          {formatMiniTime(hoverTime)}
        </span>
      )}

      {canSeek && (
        <input
          type="range"
          className="media-waveform-input"
          aria-label="播放进度"
          aria-valuetext={`${formatMiniTime(time)} / ${formatMiniTime(duration)}`}
          min={0}
          max={duration}
          step={0.5}
          value={time}
          onChange={(e) => media.seekActive(e.currentTarget.valueAsNumber)}
        />
      )}
    </div>
  );
}

function ExpandedControls({
  meta,
  onCollapse,
}: {
  meta: ActiveMediaMeta;
  onCollapse: () => void;
}) {
  const media = useGlobalMedia();
  const progress = useActiveMediaProgress();
  const duration = progress.duration || meta.duration;
  const canTime = Number.isFinite(duration) && duration > 0;
  const time = canTime
    ? Math.min(duration, progress.currentTime)
    : progress.currentTime;
  const step = meta.kind === 'podcast' ? 15 : 10;
  const live = isLivePlaybackStatus(meta.status);
  const playLabel = live ? '暂停' : '继续播放';
  const muteLabel = meta.muted ? '取消静音' : '静音';

  const renderSkip = (forward: boolean) => {
    const label = `${forward ? '快进' : '快退'} ${step} 秒`;
    return (
      <button
        type="button"
        className="media-skip-btn"
        title={label}
        aria-label={label}
        disabled={!meta.canSeek}
        onClick={() => media.skipActive(forward ? step : -step)}
      >
        <svg
          width="15"
          height="13"
          viewBox="0 0 24 18"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            transform={forward ? undefined : 'translate(24 0) scale(-1 1)'}
            d="M2 2v14l10-7v7l10-7L12 2v7z"
          />
        </svg>
      </button>
    );
  };

  return (
    <>
      <div className="media-actions">
        <button
          type="button"
          className={`media-util-btn${meta.muted ? ' is-muted' : ''}`}
          onClick={() => media.toggleMuteActive()}
          title={muteLabel}
          aria-label={muteLabel}
          aria-pressed={meta.muted}
        >
          <svg
            viewBox="0 0 20 20"
            width="14"
            height="14"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M2 7h3l5-4v14l-5-4H2z" />
            <path
              d={
                meta.muted ? 'M13 8l5 5m0-5-5 5' : 'M13 7q3 3 0 6m2-9q6 6 0 12'
              }
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <button
          type="button"
          className="media-util-btn is-close"
          title="停止播放并关闭"
          aria-label="停止播放并关闭"
          onClick={() => media.dismissMiniPlayer()}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M3.5 3.5l9 9M3.5 12.5l9-9"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <button
          type="button"
          className="media-util-btn"
          title="收起播放控制"
          aria-label="收起播放控制"
          aria-expanded={true}
          onClick={onCollapse}
        >
          <svg width="13" height="13" viewBox="0 0 14 14" aria-hidden="true">
            <path
              d="M2.5 8.8 7 4.4l4.5 4.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      <div className="media-deck">
        <div className="media-transport">
          {renderSkip(false)}
          <button
            type="button"
            className="media-play is-primary"
            onClick={() => media.togglePlayActive()}
            aria-label={playLabel}
            title={playLabel}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 18 18"
              fill="currentColor"
              aria-hidden="true"
            >
              {live ? (
                <>
                  <rect x="3.5" y="2.5" width="3.8" height="13" rx="1.1" />
                  <rect x="10.7" y="2.5" width="3.8" height="13" rx="1.1" />
                </>
              ) : (
                <path d="M4.5 2.5v13l11-6.5z" />
              )}
            </svg>
          </button>
          {renderSkip(true)}
        </div>

        <WaveformScrubber
          meta={meta}
          time={time}
          duration={duration}
          canTime={canTime}
          bufferedPercent={progress.bufferedPercent}
        />

        <div className="media-time">
          <strong>{formatMiniTime(time)}</strong>
          <span>{canTime ? `/ ${formatMiniTime(duration)}` : '--:--'}</span>
        </div>
      </div>
    </>
  );
}

function MediaIsland({
  meta,
  onJumpToSource,
}: TopbarMiniPlayerProps & { meta: ActiveMediaMeta }) {
  const media = useGlobalMedia();
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const source = meta.kind === 'podcast' ? '播客' : '视频';
  const live = isLivePlaybackStatus(meta.status);
  const activeCaption = meta.activeCaption?.trim() || null;
  const playLabel = live ? '暂停' : '继续播放';
  const expandLabel = expanded ? '收起播放控制' : '展开播放控制';

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: PointerEvent | FocusEvent) => {
      if (!panel.current?.contains(event.target as Node)) setExpanded(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (panel.current?.contains(document.activeElement)) {
        toggle.current?.focus();
        event.stopPropagation();
      }
      setExpanded(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [expanded]);

  return (
    <div
      ref={panel}
      className="topbar-mini-player"
      data-expanded={expanded}
      data-kind={meta.kind}
      data-status={meta.status}
      data-muted={meta.muted}
      data-has-caption={Boolean(activeCaption)}
      role="region"
      aria-label={`后台${source}播放控制 · ${meta.title}`}
      onPointerDown={() => window.clearTimeout(timer.current)}
      onPointerEnter={(e) => {
        window.clearTimeout(timer.current);
        if (e.pointerType === 'mouse' && !expanded)
          timer.current = window.setTimeout(() => setExpanded(true), 220);
      }}
      onPointerLeave={(e) => {
        window.clearTimeout(timer.current);
        if (e.pointerType === 'mouse' && expanded)
          timer.current = window.setTimeout(() => {
            if (!panel.current?.querySelector(':focus-visible, input:active'))
              setExpanded(false);
          }, 260);
      }}
    >
      <button
        type="button"
        className="media-source"
        onClick={() => onJumpToSource(meta.kind, meta.id)}
        aria-label={`返回${source} · ${meta.title}`}
        title={`${meta.title} · 返回${source}播放页`}
      >
        <Cover key={meta.artworkUrl} meta={meta} />
        <span className="media-copy">
          <strong>{meta.title}</strong>
          {!expanded && activeCaption && (
            <CaptionMarquee text={activeCaption} compact />
          )}
          {expanded && (
            <small className="media-subline">
              <span className="media-status-dot" aria-hidden="true" />
              <span className="media-status-label">
                {source} · {statusText[meta.status]}
              </span>
              {meta.subtitle && <span className="media-subtitle-sep">·</span>}
              {meta.subtitle && (
                <span className="media-subtitle-text">{meta.subtitle}</span>
              )}
            </small>
          )}
        </span>
      </button>

      {!expanded && (
        <div className="media-compact-actions">
          <button
            type="button"
            className="media-play"
            onClick={() => media.togglePlayActive()}
            aria-label={playLabel}
            title={playLabel}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 18 18"
              fill="currentColor"
              aria-hidden="true"
            >
              {live ? (
                <>
                  <rect x="3.5" y="2.5" width="3.8" height="13" rx="1.1" />
                  <rect x="10.7" y="2.5" width="3.8" height="13" rx="1.1" />
                </>
              ) : (
                <path d="M4.5 2.5v13l11-6.5z" />
              )}
            </svg>
          </button>
          <button
            className="media-toggle"
            type="button"
            ref={toggle}
            title={expandLabel}
            aria-label={expandLabel}
            aria-expanded={expanded}
            onClick={() => {
              window.clearTimeout(timer.current);
              setExpanded((value) => !value);
            }}
          >
            <span className="media-wave" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          </button>
        </div>
      )}

      {expanded && activeCaption && (
        <div
          className="media-caption-strip"
          role="status"
          aria-live="off"
          aria-label="当前字幕"
        >
          <span className="media-caption-badge" aria-hidden="true">
            CC
          </span>
          <CaptionMarquee text={activeCaption} />
        </div>
      )}

      {expanded && (
        <ExpandedControls
          meta={meta}
          onCollapse={() => {
            window.clearTimeout(timer.current);
            setExpanded(false);
          }}
        />
      )}
    </div>
  );
}

export function TopbarMiniPlayer(props: TopbarMiniPlayerProps) {
  const mini = useMiniPlayerState();
  return mini ? (
    <MediaIsland
      key={`${mini.meta.kind}:${mini.meta.id}`}
      meta={mini.meta}
      {...props}
    />
  ) : null;
}
