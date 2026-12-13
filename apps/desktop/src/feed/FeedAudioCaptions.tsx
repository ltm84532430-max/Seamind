import { useEffect, useMemo, useRef, useState } from 'react';
import { useFeedAudio, useFeedAudioProgress } from './FeedAudioEngine';
import { activeCaptionIndex, formatAudioTime } from './feed-audio-model';

export function FeedAudioCaptions({
  onClose,
  expanded,
}: {
  onClose: () => void;
  expanded: boolean;
}) {
  const {
    captionEnabled,
    captionBusy,
    captionStatus,
    captionError,
    captionDownload,
    captionMode,
    captionCues,
    partialCaption,
    isPlaying,
    seekTo,
    toggleCaptions,
  } = useFeedAudio();
  const { currentTime } = useFeedAudioProgress();
  // Seeking backwards can append earlier segments to the recognition queue.
  const cues = useMemo(
    () => [...captionCues].sort((a, b) => a.start - b.start),
    [captionCues],
  );
  const current = activeCaptionIndex(cues, currentTime);
  const atTail = currentTime >= (cues[cues.length - 1]?.end ?? 0);
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<{ top: number; height: number } | null>(null);
  const [height, setHeight] = useState(192);
  const [follow, setFollow] = useState(true);
  const available =
    captionMode === 'podcast'
      ? captionStatus?.modelInstalled
      : captionStatus?.streamingModelInstalled;

  useEffect(() => {
    if (!follow || !list.current) return;
    const el = list.current;
    const row =
      el.querySelector<HTMLElement>('[aria-current="true"]') ??
      (partialCaption || atTail ? el.lastElementChild : null);
    if (!row) return;
    const box = row.getBoundingClientRect(),
      bounds = el.getBoundingClientRect();
    if (box.top < bounds.top || box.bottom > bounds.bottom)
      el.scrollTop += box.top - bounds.top - (bounds.height - box.height) / 2;
  }, [current, follow, cues, partialCaption, atTail, height, expanded]);

  return (
    <section
      className="podcast-transcript"
      aria-label="播客实时字幕"
      style={expanded ? undefined : { height }}
    >
      {!expanded && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="调整字幕高度"
          aria-valuemin={112}
          aria-valuemax={480}
          aria-valuenow={height}
          className="podcast-resize"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              top: e.clientY,
              height: e.currentTarget.parentElement!.clientHeight,
            };
          }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            setHeight(
              Math.max(
                112,
                Math.min(
                  480,
                  Math.round(
                    drag.current.height + drag.current.top - e.clientY,
                  ),
                ),
              ),
            );
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onDoubleClick={() => setHeight(192)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            setHeight((v) =>
              Math.max(
                112,
                Math.min(480, v + (e.key === 'ArrowUp' ? 24 : -24)),
              ),
            );
          }}
        />
      )}
      <header>
        <strong>实时字幕</strong>
        <span>
          {captionMode === 'podcast' ? '播客句读' : '低延迟'} · 本机识别
        </span>
        {!follow && (
          <button
            type="button"
            className="podcast-follow"
            onClick={() => setFollow(true)}
          >
            回到当前
          </button>
        )}
        <button
          className="podcast-hide"
          aria-label="收起字幕"
          title="收起字幕"
          type="button"
          disabled={captionBusy}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <div
        className="podcast-lines"
        ref={list}
        tabIndex={0}
        onWheel={() => setFollow(false)}
        onPointerDown={() => setFollow(false)}
        onKeyDown={(e) => {
          if (
            [
              'ArrowUp',
              'ArrowDown',
              'PageUp',
              'PageDown',
              'Home',
              'End',
            ].includes(e.key)
          ) {
            e.stopPropagation();
            setFollow(false);
          }
        }}
      >
        {captionBusy ? (
          <p role="status">
            {captionDownload.label || '正在准备本地字幕模型'}{' '}
            {captionDownload.totalBytes > 0 &&
              Math.round(
                (100 * captionDownload.downloadedBytes) /
                  captionDownload.totalBytes,
              ) + '%'}
          </p>
        ) : (
          !captionEnabled && (
            <div className="podcast-caption-start">
              <span role="status">
                {captionError ||
                  (available
                    ? '开启后在本机识别音频。'
                    : captionMode === 'podcast'
                      ? '首次使用需下载约 160 MB 的字幕模型和语音切分模型。'
                      : '首次使用需下载低延迟字幕模型。')}
              </span>
              <button type="button" onClick={() => void toggleCaptions()}>
                {captionError ? '重试' : available ? '开启字幕' : '下载并开启'}
              </button>
            </div>
          )
        )}
        {cues.map((cue, index) => (
          <button
            type="button"
            key={cue.start + '-' + cue.text}
            aria-current={index === current}
            onClick={() => {
              seekTo(cue.start);
              setFollow(true);
            }}
          >
            <time>{formatAudioTime(cue.start)}</time>
            <span>{cue.text}</span>
          </button>
        ))}
        {partialCaption && (
          <div className="podcast-partial" aria-live="polite">
            <time>{formatAudioTime(partialCaption.start)}</time>
            <span>{partialCaption.text}</span>
          </div>
        )}
        {captionEnabled && !partialCaption && !captionCues.length && (
          <p role="status">
            {isPlaying ? '正在识别播放中的音频…' : '播放后开始识别'}
          </p>
        )}
      </div>
    </section>
  );
}
