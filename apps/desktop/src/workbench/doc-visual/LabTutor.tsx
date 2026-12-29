import { useEffect, useRef, useState } from 'react';
import { stepContext, type LabScene } from './doc-lab-model';
import { explainLabStep } from './doc-visual-runner';
import type { DocVisualUserPrefs } from './doc-visual-types';
import { CloseSvg, StudioMarkIcon } from './DocVisualIcons';

const questions = [
  '为什么执行这一行？',
  '变量如何变化？',
  '去掉这一步会怎样？',
  '底层原理是什么？',
  '分析时间复杂度',
  '出一道类似练习',
];

export function LabTutor({
  scene,
  index,
  prefs,
  peer,
  onClose,
}: {
  scene: LabScene;
  index: number;
  prefs: DocVisualUserPrefs;
  peer?: { scene: LabScene; index: number };
  onClose: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const handle = useRef<ReturnType<typeof explainLabStep> | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const scroll = panel.current?.closest('.lab-scroll');
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }, [reply, error]);
  function cancel() {
    handle.current?.cancel();
    handle.current = null;
  }
  useEffect(() => cancel, []);
  function ask(question: string) {
    if (!question.trim() || busy) return;
    setDraft(question);
    setError('');
    setReply('');
    setBusy(true);
    const run = explainLabStep(
      prefs,
      peer
        ? {
            A: stepContext(scene, index),
            B: stepContext(peer.scene, peer.index),
          }
        : stepContext(scene, index),
      question.trim(),
    );
    handle.current = run;
    void run.promise
      .then((text) => {
        if (handle.current === run) setReply(text);
      })
      .catch((e: unknown) => {
        if (handle.current === run)
          setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (handle.current === run) {
          handle.current = null;
          setBusy(false);
        }
      });
  }
  return (
    <section ref={panel} className="lab-tutor" aria-label="Agent 助教">
      <div className="lab-row">
        <strong>
          <StudioMarkIcon /> Agent 助教 · 第 {index + 1} 步
        </strong>
        <button type="button" aria-label="关闭助教" onClick={onClose}>
          <CloseSvg />
        </button>
      </div>
      <p>
        点击问题或发送时，仅提交{peer ? ' A、B 两侧' : ''}
        当前步骤附近的代码、序列、变量和输出至{' '}
        {prefs.providerKind === 'cli'
          ? prefs.cliEngine
          : prefs.apiModel || '当前 API 模型'}
        。
      </p>
      <div className="lab-questions">
        {(peer ? ['这两组为什么不同？', ...questions] : questions).map((q) => (
          <button type="button" key={q} disabled={busy} onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      {reply && (
        <div className="lab-reply" role="status">
          {reply}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      <form
        className="lab-row"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <input
          placeholder="围绕这一步提问"
          aria-label="向助教提问"
          maxLength={500}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={busy}
        />
        {busy ? (
          <button
            type="button"
            onClick={() => {
              cancel();
              setBusy(false);
            }}
          >
            停止讲解
          </button>
        ) : (
          <button
            type="submit"
            className="lab-primary"
            disabled={!draft.trim()}
          >
            {error ? '重试' : '发送'}
          </button>
        )}
      </form>
    </section>
  );
}
