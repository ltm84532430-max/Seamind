import { useEffect, useRef, useState } from 'react';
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
        <svg viewBox="0 0 24 24" width="60%" height="60%" fill="currentColor">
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

function Timeline({ meta }: { meta: ActiveMediaMeta }) {
  const media = useGlobalMedia();
  const progress = useActiveMediaProgress();
  const duration = progress.duration || meta.duration;
  const canTime = Number.isFinite(duration) && duration > 0;
  const time = canTime
    ? Math.min(duration, progress.currentTime)
    : progress.currentTime;
  const source = meta.kind === 'podcast' ? '播客' : '视频';
  const mute = meta.muted ? '取消静音' : '静音';
  return (
    <>
      <div className="media-details">
        <span>
          {source} · {statusText[meta.status]}
        </span>
        <strong>{formatMiniTime(time)}</strong>
        <small>{canTime ? `共 ${formatMiniTime(duration)}` : '时长未知'}</small>
      </div>
      <div className="media-actions">
        <button
          type="button"
          onClick={() => media.toggleMuteActive()}
          title={mute}
          aria-label={mute}
          aria-pressed={meta.muted}
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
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
          title="停止播放并关闭"
          aria-label="停止播放并关闭"
          onClick={() => media.dismissMiniPlayer()}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M3 3l10 10M3 13L13 3"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
      <div className="media-track">
        <span style={{ width: `${progress.bufferedPercent}%` }} />
        <span style={{ width: `${canTime ? (time / duration) * 100 : 0}%` }} />
        {meta.canSeek && canTime && (
          <input
            type="range"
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
  const step = meta.kind === 'podcast' ? 15 : 10;
  const live = isLivePlaybackStatus(meta.status);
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

  const skip = (forward: boolean) => {
    const label = `${forward ? '快进' : '快退'} ${step} 秒`;
    return (
      <button
        type="button"
        title={label}
        aria-label={label}
        disabled={!meta.canSeek}
        onClick={() => media.skipActive(forward ? step : -step)}
      >
        <svg
          width="21"
          height="18"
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
    <div
      ref={panel}
      className="topbar-mini-player"
      data-expanded={expanded}
      data-kind={meta.kind}
      data-status={meta.status}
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
          }, 250);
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
          {expanded && <small>{meta.subtitle || source}</small>}
        </span>
      </button>
      <div className="media-transport">
        {expanded && skip(false)}
        <button
          type="button"
          className="media-play"
          onClick={() => media.togglePlayActive()}
          aria-label={playLabel}
          title={playLabel}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="currentColor"
            aria-hidden="true"
          >
            {live ? (
              <>
                <rect x="3" y="2" width="4" height="14" rx="1" />
                <rect x="11" y="2" width="4" height="14" rx="1" />
              </>
            ) : (
              <path d="M4 2v14l12-7z" />
            )}
          </svg>
        </button>
        {expanded && skip(true)}
      </div>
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
        {expanded ? (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path
              d="M2 9l5-5 5 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <span className="media-wave" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
      </button>
      {expanded && <Timeline meta={meta} />}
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
