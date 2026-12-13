import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  FEED_AUDIO_SPEED_OPTIONS,
  useFeedAudio,
  useFeedAudioProgress,
} from './FeedAudioEngine';
import { PlaySymbol } from './FeedAudioEntry';
import { FeedAudioCaptions } from './FeedAudioCaptions';
import { formatAudioTime } from './feed-audio-model';

interface FeedAudioPlayerBarProps {
  onGenerateMindmap?: (articleId: string, title: string) => void;
  active?: boolean;
  selectedId?: string;
}

function SkipButton({
  seconds,
  skip,
}: {
  seconds: number;
  skip: (seconds: number) => void;
}) {
  const label = seconds > 0 ? '快进 15 秒' : '后退 15 秒';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => skip(seconds)}
    >
      <svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true">
        <path
          d="M6 5.5A9 9 0 1 1 3.4 10M6 1.8v4.5H1.6"
          transform={seconds > 0 ? 'translate(24 0) scale(-1 1)' : undefined}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text
          x="12"
          y="15.9"
          textAnchor="middle"
          fontSize="10"
          fontWeight="650"
          fill="currentColor"
        >
          15
        </text>
      </svg>
    </button>
  );
}

function Timeline({
  fallback,
  seek,
}: {
  fallback: number;
  seek: (value: number) => void;
}) {
  const progress = useFeedAudioProgress();
  const duration = progress.duration || fallback;
  const [preview, setPreview] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const current = dragging && preview !== null ? preview : progress.currentTime;
  const percent = duration > 0 ? Math.min(100, (100 * current) / duration) : 0;
  const timeAt = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(duration, (duration * (e.clientX - rect.left)) / rect.width),
    );
  };
  return (
    <>
      <div
        className="podcast-scrub"
        style={{ '--played': percent + '%' } as CSSProperties}
        onPointerMove={(e) => setPreview(timeAt(e))}
        onPointerLeave={() => {
          if (!dragging) setPreview(null);
        }}
        onPointerDown={(e) => {
          if (duration > 0) {
            setDragging(true);
            setPreview(timeAt(e));
          }
        }}
        onLostPointerCapture={() => {
          setDragging(false);
          setPreview(null);
        }}
      >
        <div className="podcast-track">
          <span style={{ width: progress.bufferedPercent + '%' }} />
          <span />
        </div>
        {preview !== null && duration > 0 && (
          <output
            aria-hidden="true"
            style={{
              left: `clamp(39px, ${(preview / duration) * 100}%, 100% - 39px)`,
            }}
          >
            {formatAudioTime(preview)}
          </output>
        )}
        <input
          type="range"
          aria-label="拖动跳转音频进度"
          disabled={!duration}
          aria-valuetext={
            formatAudioTime(current) + ' / ' + formatAudioTime(duration)
          }
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(current, duration || 0)}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onChange={(e) => {
            const time = e.currentTarget.valueAsNumber;
            if (dragging) setPreview(time);
            else seek(time);
          }}
          onPointerUp={(e) => {
            if (dragging) seek(e.currentTarget.valueAsNumber);
            setDragging(false);
            setPreview(null);
          }}
          onPointerCancel={() => {
            setDragging(false);
            setPreview(null);
          }}
        />
      </div>
      <div className="podcast-clock">
        <time>{formatAudioTime(current)}</time>
        <span>/</span>
        <time>{duration ? formatAudioTime(duration) : '--:--'}</time>
      </div>
    </>
  );
}

type Popup = 'speed' | 'volume' | 'more';

export function FeedAudioPlayerBar({
  onGenerateMindmap,
  active = true,
  selectedId,
}: FeedAudioPlayerBarProps) {
  const {
    article,
    isPlaying,
    duration,
    speedIndex,
    volume,
    isMuted,
    captionEnabled,
    captionBusy,
    captionMode,
    captionStatus,
    closePlayer,
    togglePlay,
    skip,
    seekTo,
    selectSpeed,
    setVolumeLevel,
    toggleMute,
    toggleCaptions,
    selectCaptionMode,
  } = useFeedAudio();
  const [expanded, setExpanded] = useState(false);
  const [showCaptions, setShowCaptions] = useState(captionEnabled);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const controls = useRef<HTMLDivElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const volumeTimer = useRef<number | undefined>(undefined);
  const muted = isMuted || volume === 0;
  const captionReady =
    captionMode === 'podcast'
      ? captionStatus?.modelInstalled
      : captionStatus?.streamingModelInstalled;
  const captionVisible = showCaptions || captionEnabled || captionBusy;
  const togglePanel = () => {
    if (captionBusy) return;
    setPopup(null);
    setShowCaptions(!captionVisible);
    if (captionEnabled || (!captionVisible && captionReady))
      void toggleCaptions();
  };
  useEffect(() => {
    setExpanded(false);
    setPopup(null);
  }, [active, selectedId]);
  useEffect(() => () => window.clearTimeout(volumeTimer.current), []);
  useEffect(() => {
    if (!active || (!popup && !expanded)) return;
    const outside = (event: Event) => {
      if (!controls.current?.contains(event.target as Node)) setPopup(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (popup) {
        controls.current
          ?.querySelector<HTMLButtonElement>('[data-popup="' + popup + '"]')
          ?.focus();
        setPopup(null);
      } else if (expanded) {
        setExpanded(false);
        expandButton.current?.focus();
      }
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [popup, expanded, active]);
  if (!article?.audioUrl) return null;

  const playLabel = isPlaying ? '暂停' : '播放';
  const expandLabel = expanded ? '返回阅读' : '沉浸收听';
  const volumeLabel = muted ? '取消静音' : '静音';
  const togglePopup = (next: Popup) =>
    setPopup((current) => (current === next ? null : next));
  const cover = (
    <span className="podcast-art">
      {article.imageUrl && !imageFailed ? (
        <img
          src={article.imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <svg
          viewBox="0 0 40 40"
          width="65%"
          height="65%"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        >
          <path d="M5 17v6m6-12v18m6-24v30m6-24v18m6-15v12m6-9v6" />
        </svg>
      )}
    </span>
  );
  return (
    <aside
      className="podcast-player"
      aria-label="播客播放面板"
      data-expanded={expanded}
    >
      {expanded && (
        <div className="podcast-stage">
          <div className="podcast-hero">
            {cover}
            <div>
              <strong>{article.title}</strong>
              <span>{article.channelTitle}</span>
            </div>
          </div>
        </div>
      )}
      {captionVisible && (
        <FeedAudioCaptions onClose={togglePanel} expanded={expanded} />
      )}
      <div className="podcast-dock">
        <Timeline
          fallback={duration || article.audioDuration || 0}
          seek={seekTo}
        />
        {!expanded && (
          <button
            type="button"
            className="podcast-identity"
            onClick={() => {
              setExpanded(true);
              expandButton.current?.focus({ preventScroll: true });
            }}
            title={'沉浸收听 · ' + article.title}
          >
            {cover}
            <span>
              <strong>{article.title}</strong>
              <small>{article.channelTitle}</small>
            </span>
          </button>
        )}
        <div className="podcast-transport">
          <SkipButton seconds={-15} skip={skip} />
          <button
            type="button"
            className="podcast-disc"
            aria-label={playLabel}
            title={playLabel}
            onClick={togglePlay}
          >
            <PlaySymbol playing={isPlaying} />
          </button>
          <SkipButton seconds={15} skip={skip} />
        </div>
        <div className="podcast-tools" ref={controls}>
          <button
            type="button"
            title="播放倍速"
            aria-label="播放倍速"
            data-popup="speed"
            aria-expanded={popup === 'speed'}
            onClick={() => togglePopup('speed')}
          >
            {FEED_AUDIO_SPEED_OPTIONS[speedIndex]}×
          </button>
          {popup === 'speed' && (
            <div
              className="podcast-pop podcast-rates"
              role="group"
              aria-label="选择播放倍速"
            >
              {FEED_AUDIO_SPEED_OPTIONS.map((rate, i) => (
                <button
                  type="button"
                  aria-pressed={speedIndex === i}
                  key={rate}
                  onClick={() => {
                    selectSpeed(i);
                    setPopup(null);
                  }}
                >
                  {rate}×
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="podcast-cc"
            title={captionVisible ? '收起字幕' : '实时字幕'}
            aria-label="实时字幕"
            disabled={captionBusy}
            aria-expanded={captionVisible}
            onClick={togglePanel}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.55"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <rect x="1.8" y="3.5" width="16.4" height="13" rx="2.6" />
              <path d="M5 9h2m3 0h5M5 12.5h6m3 0h1" />
            </svg>
          </button>
          <div
            className="podcast-volume"
            onPointerEnter={(e) => {
              window.clearTimeout(volumeTimer.current);
              if (e.pointerType === 'mouse' && !popup) setPopup('volume');
            }}
            onPointerLeave={() => {
              volumeTimer.current = window.setTimeout(() => {
                if (
                  !controls.current?.querySelector(
                    '.podcast-volume :focus-visible, .podcast-volume input:active',
                  )
                )
                  setPopup((value) => (value === 'volume' ? null : value));
              }, 240);
            }}
          >
            <button
              type="button"
              aria-label={volumeLabel}
              title={volumeLabel}
              data-popup="volume"
              aria-expanded={popup === 'volume'}
              onClick={() => {
                toggleMute();
                setPopup('volume');
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  setPopup('volume');
                  setVolumeLevel(
                    Math.max(
                      0,
                      Math.min(
                        1,
                        volume + (e.key === 'ArrowUp' ? 0.05 : -0.05),
                      ),
                    ),
                  );
                }
              }}
            >
              <svg
                viewBox="0 0 20 20"
                width="18"
                height="18"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 7h3l5-4v14l-5-4H2z" />
                <path
                  d={muted ? 'M13 8l5 5m0-5-5 5' : 'M13 7q3 3 0 6m2-9q6 6 0 12'}
                />
              </svg>
            </button>
            {popup === 'volume' && (
              <div className="podcast-pop podcast-volume-pop">
                <input
                  type="range"
                  aria-label="调节音量"
                  min={0}
                  max={1}
                  step={0.01}
                  value={muted ? 0 : volume}
                  onChange={(e) =>
                    setVolumeLevel(e.currentTarget.valueAsNumber)
                  }
                />
                <output>{Math.round((muted ? 0 : volume) * 100)}%</output>
              </div>
            )}
          </div>
          <button
            type="button"
            title="更多操作"
            aria-label="更多操作"
            data-popup="more"
            aria-expanded={popup === 'more'}
            onClick={() => togglePopup('more')}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <circle cx="4" cy="10" r="1.6" />
              <circle cx="10" cy="10" r="1.6" />
              <circle cx="16" cy="10" r="1.6" />
            </svg>
          </button>
          {popup === 'more' && (
            <div
              className="podcast-pop podcast-more"
              role="group"
              aria-label="播客操作"
            >
              {onGenerateMindmap && (
                <button
                  type="button"
                  onClick={() => {
                    setPopup(null);
                    onGenerateMindmap(article.id, article.title);
                  }}
                >
                  转为思维导图
                </button>
              )}
              <span>字幕识别模式</span>
              {(['podcast', 'streaming'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  disabled={captionBusy}
                  aria-pressed={mode === captionMode}
                  onClick={() => {
                    selectCaptionMode(mode);
                    setPopup(null);
                  }}
                >
                  {mode === 'podcast' ? '播客句读' : '低延迟'}
                </button>
              ))}
              <button
                type="button"
                className="podcast-stop"
                onClick={closePlayer}
              >
                停止播放并关闭
              </button>
            </div>
          )}
          <button
            type="button"
            className="podcast-expand"
            ref={expandButton}
            aria-label={expandLabel}
            title={expandLabel}
            aria-expanded={expanded}
            onClick={() => {
              setExpanded(!expanded);
              setPopup(null);
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={expanded ? 'M3 6l5 5 5-5' : 'M3 10l5-5 5 5'} />
            </svg>
          </button>
        </div>
      </div>
    </aside>
  );
}
