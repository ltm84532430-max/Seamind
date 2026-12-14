import { useEffect, useState } from 'react';
import type {
  MathGuessChallenge,
  MathProcessTrace,
} from './math-process-types';

export type ProcessPlaySpeed = 'slow' | 'normal' | 'fast';

interface MathProcessTimelineProps {
  trace: MathProcessTrace;
  currentStepIndex: number;
  tau: number;
  playing: boolean;
  speed: ProcessPlaySpeed;
  guessMode: boolean;
  guessScore: { correct: number; total: number };
  pendingGuess: {
    targetStepIndex: number;
    challenge: MathGuessChallenge;
  } | null;
  onStepChange: (index: number) => void;
  onStepDelta: (delta: -1 | 1) => void;
  onReset: () => void;
  onTogglePlay: () => void;
  onChangeSpeed: (speed: ProcessPlaySpeed) => void;
  onChangeTau: (tau: number) => void;
  onToggleGuessMode: () => void;
  onResolveGuess: (correct: boolean) => void;
  onSkipGuess: () => void;
}

const SPEED_OPTIONS: ReadonlyArray<{ id: ProcessPlaySpeed; label: string }> = [
  { id: 'slow', label: '慢' },
  { id: 'normal', label: '标' },
  { id: 'fast', label: '快' },
];

export function MathProcessTimeline({
  trace,
  currentStepIndex,
  tau,
  playing,
  speed,
  guessMode,
  guessScore,
  pendingGuess,
  onStepChange,
  onStepDelta,
  onReset,
  onTogglePlay,
  onChangeSpeed,
  onChangeTau,
  onToggleGuessMode,
  onResolveGuess,
  onSkipGuess,
}: MathProcessTimelineProps) {
  const [answerDraft, setAnswerDraft] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    setAnswerDraft('');
    setShowHint(false);
    setFeedback(null);
  }, [pendingGuess?.challenge.id]);

  const step = trace.steps[currentStepIndex] ?? trace.steps[0];
  const totalSteps = trace.steps.length;

  const submitNumericGuess = () => {
    if (!pendingGuess) return;
    const ch = pendingGuess.challenge;
    const parsed = Number(answerDraft.trim());
    if (!Number.isFinite(parsed)) {
      setFeedback({ ok: false, text: '请输入有效数字后再验证。' });
      return;
    }
    const tol = ch.tolerance ?? 0.05;
    const expected = ch.expectedNumber ?? 0;
    const ok = Math.abs(parsed - expected) <= tol;
    if (ok) {
      setFeedback({ ok: true, text: `正确！答案就是 ${ch.answerDisplay}。` });
      onResolveGuess(true);
    } else {
      setFeedback({
        ok: false,
        text: `还差一点（你填了 ${parsed}），可看提示或直接跳过揭示答案。`,
      });
    }
  };

  const submitChoiceGuess = (choice: string) => {
    if (!pendingGuess) return;
    const ch = pendingGuess.challenge;
    const ok = choice === ch.expectedChoice;
    if (ok) {
      setFeedback({ ok: true, text: `正确！${ch.answerDisplay}` });
      onResolveGuess(true);
    } else {
      setFeedback({
        ok: false,
        text: `不是「${choice}」，再思考一下或点击揭示。`,
      });
    }
  };

  return (
    <div className="math-proc-timeline-wrap">
      {pendingGuess && (
        <div
          className="math-proc-guess-card"
          role="dialog"
          aria-label="元认知预测挑战"
        >
          <div className="math-proc-guess-head">
            <span className="math-proc-guess-badge">预测下一步</span>
            <button
              type="button"
              className="math-proc-guess-link"
              onClick={() => setShowHint((v) => !v)}
            >
              {showHint ? '收起提示' : '查看提示'}
            </button>
          </div>
          <p className="math-proc-guess-prompt">
            {pendingGuess.challenge.prompt}
          </p>
          {showHint && (
            <p className="math-proc-guess-hint">
              {pendingGuess.challenge.hint}
            </p>
          )}

          {pendingGuess.challenge.choices &&
          pendingGuess.challenge.choices.length > 0 ? (
            <div className="math-proc-guess-choices">
              {pendingGuess.challenge.choices.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="math-proc-guess-choice-btn"
                  onClick={() => submitChoiceGuess(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          ) : (
            <div className="math-proc-guess-input-row">
              <input
                type="text"
                inputMode="decimal"
                placeholder="输入预测数值..."
                value={answerDraft}
                onChange={(e) => setAnswerDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submitNumericGuess();
                  }
                }}
              />
              <button
                type="button"
                className="math-proc-guess-submit"
                onClick={submitNumericGuess}
              >
                验证
              </button>
              <button
                type="button"
                className="math-proc-guess-skip"
                onClick={onSkipGuess}
              >
                跳过揭示 ({pendingGuess.challenge.answerDisplay})
              </button>
            </div>
          )}

          {feedback && (
            <div
              className={`math-proc-guess-fb ${feedback.ok ? 'is-ok' : 'is-err'}`}
            >
              {feedback.text}
            </div>
          )}
        </div>
      )}

      <div className="math-proc-timeline">
        {/* Segmented Phase Bar */}
        <div className="math-proc-phase-bar">
          {trace.phases.map((phase) => {
            const weight = Math.max(1, phase.endStep - phase.startStep + 1);
            const isActivePhase =
              currentStepIndex >= phase.startStep &&
              currentStepIndex <= phase.endStep;
            const isPastPhase = currentStepIndex > phase.endStep;
            const stepsInPhase: number[] = [];
            for (let i = phase.startStep; i <= phase.endStep; i += 1) {
              stepsInPhase.push(i);
            }

            return (
              <div
                key={phase.id}
                className={`math-proc-phase-seg ${isActivePhase ? 'is-active' : ''} ${isPastPhase ? 'is-past' : ''}`}
                style={{ flex: weight }}
              >
                <button
                  type="button"
                  className="math-proc-phase-label"
                  onClick={() => onStepChange(phase.startStep)}
                >
                  <i
                    className="math-proc-phase-dot"
                    style={{ backgroundColor: phase.accent }}
                  />
                  <span>{phase.label}</span>
                </button>
                <div className="math-proc-phase-dots">
                  {stepsInPhase.map((sIdx) => {
                    const sObj = trace.steps[sIdx];
                    const active = sIdx === currentStepIndex;
                    const done = sIdx < currentStepIndex;
                    return (
                      <button
                        key={sIdx}
                        type="button"
                        title={
                          sObj
                            ? `${sIdx + 1}. ${sObj.title}`
                            : `第 ${sIdx + 1} 步`
                        }
                        className={`math-proc-step-bar-cell ${active ? 'is-active' : ''} ${done ? 'is-done' : ''}`}
                        onClick={() => onStepChange(sIdx)}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Playback & Sub-step Morph Controls */}
        <div className="math-proc-controls">
          <div className="math-proc-ctrl-left">
            <button
              type="button"
              className="math-proc-icon-btn"
              title="回到第 1 步"
              onClick={onReset}
              disabled={currentStepIndex === 0 && tau === 0}
            >
              ⏮
            </button>
            <button
              type="button"
              className="math-proc-icon-btn"
              title="上一步"
              onClick={() => onStepDelta(-1)}
              disabled={currentStepIndex <= 0}
            >
              ◀
            </button>
            <button
              type="button"
              className="math-proc-play-btn"
              onClick={onTogglePlay}
            >
              {playing ? '⏸ 暂停' : '▶ 自动推演'}
            </button>
            <button
              type="button"
              className="math-proc-icon-btn"
              title="下一步"
              onClick={() => onStepDelta(1)}
              disabled={currentStepIndex >= totalSteps - 1}
            >
              ▶
            </button>
            <span className="math-proc-counter">
              {currentStepIndex + 1} / {totalSteps}
            </span>
          </div>

          {step?.supportsMorph && (
            <div className="math-proc-morph-wrap">
              <span className="math-proc-morph-label">
                形变 τ = {tau.toFixed(2)}
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={tau}
                onChange={(e) => onChangeTau(Number(e.target.value))}
                aria-label="当前步骤连续形变进度"
              />
            </div>
          )}

          <div className="math-proc-ctrl-right">
            <div className="math-proc-speed-group" aria-label="推演速度">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`math-proc-speed-btn ${speed === opt.id ? 'is-active' : ''}`}
                  onClick={() => onChangeSpeed(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`math-proc-guess-toggle ${guessMode ? 'is-active' : ''}`}
              onClick={onToggleGuessMode}
              title="开启后在关键步骤前暂停，先预测结果再揭示验证"
            >
              <span>预测模式</span>
              {guessScore.total > 0 && (
                <span className="math-proc-guess-score">
                  {guessScore.correct}/{guessScore.total}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
