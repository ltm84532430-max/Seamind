import { memo, useEffect, useRef } from 'react';
import type { GuessChallenge, TraceStep } from '../domain/types';

export type PlaybackSpeed = 'slow' | 'normal' | 'fast';

export interface GuessPromptState {
  challenge: GuessChallenge;
  input: string;
  feedback: null | { correct: boolean; message: string };
}

export interface TimelineBarProps {
  steps: readonly TraceStep[];
  currentIndex: number;
  narration: string;
  playing: boolean;
  speed: PlaybackSpeed;
  breakpoints: ReadonlySet<number>;
  hasNextBreakpoint: boolean;
  guessMode: boolean;
  guessScore: { correct: number; total: number };
  guessPrompt: GuessPromptState | null;
  onSeek: (index: number) => void;
  onFirst: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onLast: () => void;
  onStepOver: () => void;
  onStepOut: () => void;
  onNextBreakpoint: () => void;
  onSetSpeed: (speed: PlaybackSpeed) => void;
  onToggleGuessMode: () => void;
  onGuessInputChange: (val: string) => void;
  onGuessSubmit: () => void;
  onGuessSkip: () => void;
}

export const TimelineBar = memo(function TimelineBar({
  steps,
  currentIndex,
  narration,
  playing,
  speed,
  breakpoints,
  hasNextBreakpoint,
  guessMode,
  guessScore,
  guessPrompt,
  onSeek,
  onFirst,
  onPrev,
  onTogglePlay,
  onNext,
  onLast,
  onStepOver,
  onStepOut,
  onNextBreakpoint,
  onSetSpeed,
  onToggleGuessMode,
  onGuessInputChange,
  onGuessSubmit,
  onGuessSkip,
}: TimelineBarProps) {
  const scrubberRef = useRef<SVGSVGElement>(null);
  const guessInputRef = useRef<HTMLInputElement>(null);
  const draggingRef = useRef(false);

  const total = steps.length;
  const maxDepth = Math.max(
    1,
    steps.reduce((m, s) => Math.max(m, s.stackDepth), 0),
  );
  const atEnd = total > 0 && currentIndex >= total - 1;

  useEffect(() => {
    if (guessPrompt && !guessPrompt.feedback) {
      guessInputRef.current?.focus();
    }
  }, [guessPrompt]);

  const scrubFromClientX = (clientX: number) => {
    const svg = scrubberRef.current;
    if (!svg || total <= 1) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.min(total - 1, Math.floor(ratio * total));
    onSeek(idx);
  };

  return (
    <footer className="st-timeline-bar">
      {/* Row 1: Natural-Language Narration OR Inline Guess Mode Challenge */}
      <div className="st-narration-row" aria-live="polite">
        {guessPrompt ? (
          <form
            className="st-guess-form"
            onSubmit={(e) => {
              e.preventDefault();
              onGuessSubmit();
            }}
          >
            <span className="st-guess-prompt">
              {guessPrompt.challenge.prompt}
            </span>
            <input
              ref={guessInputRef}
              type="text"
              className="st-guess-input"
              placeholder={`输入 ${guessPrompt.challenge.varName} 的值…`}
              value={guessPrompt.input}
              disabled={Boolean(guessPrompt.feedback)}
              onChange={(e) => onGuessInputChange(e.target.value)}
            />
            <button type="submit" className="st-btn is-primary">
              {guessPrompt.feedback ? '继续' : '验证'}
            </button>
            {!guessPrompt.feedback && (
              <button
                type="button"
                className="st-btn is-ghost"
                onClick={onGuessSkip}
              >
                跳过
              </button>
            )}
            {guessPrompt.feedback && (
              <span
                className={`st-guess-feedback${guessPrompt.feedback.correct ? ' is-ok' : ' is-wrong'}`}
              >
                {guessPrompt.feedback.message}
              </span>
            )}
          </form>
        ) : (
          <span className="st-narration-text">{narration}</span>
        )}
      </div>

      {/* Row 2: Call-Depth Flamegraph SVG Timeline Scrubber */}
      {total > 0 && (
        <div className="st-scrubber-wrap">
          <svg
            ref={scrubberRef}
            className="st-scrubber-svg"
            viewBox={`0 0 ${total} 1`}
            preserveAspectRatio="none"
            role="slider"
            aria-label="执行步进时间轴"
            aria-valuemin={1}
            aria-valuemax={total}
            aria-valuenow={currentIndex + 1}
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              scrubFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              scrubFromClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              draggingRef.current = false;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
          >
            {steps.map((s, idx) => {
              const depthRatio =
                0.28 + 0.72 * ((s.stackDepth + 1) / (maxDepth + 1));
              const isPast = idx < currentIndex;
              const isCurr = idx === currentIndex;
              const isErr = s.event === 'exception';
              const hasBp = breakpoints.has(s.line);
              return (
                <g key={s.index}>
                  <rect
                    x={idx}
                    y={1 - depthRatio}
                    width={0.92}
                    height={depthRatio}
                    className={`st-scrub-bar${isErr ? ' is-error' : isCurr ? ' is-current' : isPast ? ' is-past' : ''}`}
                  />
                  {hasBp && (
                    <rect
                      x={idx}
                      y={0}
                      width={0.92}
                      height={0.14}
                      className="st-scrub-bp"
                    />
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {/* Row 3: Playback Transport, Step Over/Out, Breakpoint Jump, Guess Mode & Speed */}
      <div className="st-transport-row">
        <div className="st-transport-left">
          <button
            type="button"
            className="st-btn is-icon"
            title="回到第 1 步 (Home)"
            disabled={total === 0 || currentIndex <= 0}
            onClick={onFirst}
          >
            |◀
          </button>
          <button
            type="button"
            className="st-btn is-icon"
            title="上一步 (←)"
            disabled={total === 0 || currentIndex <= 0}
            onClick={onPrev}
          >
            ◀
          </button>
          <button
            type="button"
            className="st-btn is-primary st-play-btn"
            title="播放 / 暂停 (Space)"
            disabled={total === 0}
            onClick={onTogglePlay}
          >
            {playing ? '暂停' : atEnd ? '重播' : '播放'}
          </button>
          <button
            type="button"
            className="st-btn is-icon"
            title="下一步 (→)"
            disabled={total === 0 || atEnd}
            onClick={onNext}
          >
            ▶
          </button>
          <button
            type="button"
            className="st-btn is-icon"
            title="跳到最后一步 (End)"
            disabled={total === 0 || atEnd}
            onClick={onLast}
          >
            ▶|
          </button>

          <span className="st-transport-sep" aria-hidden="true" />

          <button
            type="button"
            className="st-btn"
            title="跨过子函数调用 (Shift + →)"
            disabled={total === 0 || atEnd}
            onClick={onStepOver}
          >
            跨过
          </button>
          <button
            type="button"
            className="st-btn"
            title="跳出当前函数栈帧 (Shift + ↑)"
            disabled={
              total === 0 ||
              atEnd ||
              (steps[currentIndex]?.stackDepth ?? 0) === 0
            }
            onClick={onStepOut}
          >
            跳出
          </button>

          {breakpoints.size > 0 && (
            <button
              type="button"
              className="st-btn is-bp"
              title="跳至下一个断点"
              disabled={!hasNextBreakpoint}
              onClick={onNextBreakpoint}
            >
              下一断点
            </button>
          )}

          <span className="st-step-counter">
            {total > 0 ? `第 ${currentIndex + 1} / ${total} 步` : '未运行'}
          </span>
        </div>

        <div className="st-transport-right">
          <button
            type="button"
            className={`st-btn st-guess-toggle${guessMode ? ' is-active' : ''}`}
            title="猜测模式：在标量变量更新前暂停，由你先预测结果"
            onClick={onToggleGuessMode}
          >
            猜测模式
            {guessMode && guessScore.total > 0
              ? ` ${guessScore.correct}/${guessScore.total}`
              : ''}
          </button>

          <div className="st-speed-seg" role="group" aria-label="播放速度">
            {(
              [
                ['slow', '慢'],
                ['normal', '中'],
                ['fast', '快'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`st-speed-btn${speed === id ? ' is-active' : ''}`}
                onClick={() => onSetSpeed(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
});
