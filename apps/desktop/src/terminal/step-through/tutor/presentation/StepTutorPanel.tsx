import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ProviderSettings } from '../../../../app/app-storage';
import { BookProseView } from '../../../TerminalRichContent';
import type {
  DetectedStructure,
  StepThroughTrace,
  StepDiffSummary,
} from '../../domain/types';
import {
  type Level,
  levels,
  focusTitle,
  type TutorFocus,
} from '../domain/inspection';
import { conceptsFor } from '../knowledge/concepts';
import { recognize } from '../knowledge/algorithms';
import { references, type TutorContext } from '../agent/tutor-agent';
import {
  explainQuestion,
  useTutorSession,
} from '../application/useTutorSession';
import { Knowledge, Lesson, type Navigation } from './Lessons';
import { readPreference, savePreference } from './layout';

interface Props {
  open: boolean;
  width: number;
  overlay: boolean;
  close: () => void;
  provider?: ProviderSettings;
  trace: StepThroughTrace | null;
  index: number;
  lines: string[];
  running: boolean;
  playing: boolean;
  stale: boolean;
  guessing: boolean;
  atBreakpoint: boolean;
  focus: TutorFocus | null;
  pinned: boolean;
  pin: () => void;
  select: Navigation['select'];
  locate: Navigation['locate'];
  jump: Navigation['jump'];
  inspect: Navigation['inspect'];
  detected: Record<string, DetectedStructure>;
  diff: StepDiffSummary;
}

const tabs = ['讲解', '知识点', '对话'] as const;
const options = Object.keys(levels) as Level[];
const Answer = memo(function Answer({
  text,
  index,
  ctx,
  nav,
}: {
  text: string;
  index: number;
  ctx: TutorContext;
  nav: Navigation;
}) {
  const links = references(text, ctx.trace, index, ctx.lines);
  return (
    <div className="stt-answer">
      <BookProseView content={text} />
      {!!links.length && (
        <div className="stt-tags">
          {links.map((tag) => (
            <button
              type="button"
              className="stt-link"
              key={tag}
              onClick={() => {
                if (tag.startsWith('L')) nav.locate(+tag.slice(1));
                else if (tag.startsWith('S')) nav.jump(+tag.slice(1) - 1);
                else {
                  nav.jump(index);
                  nav.inspect(tag.slice(2));
                }
              }}
            >
              {tag.startsWith('H:')
                ? '对象 #' + tag.slice(2)
                : tag.startsWith('S')
                  ? '第 ' + tag.slice(1) + ' 步'
                  : tag}{' '}
              ↗
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

export function StepTutorPanel({
  open,
  width,
  overlay,
  close,
  trace,
  index,
  lines,
  provider,
  playing,
  running,
  stale,
  guessing,
  atBreakpoint,
  focus,
  pinned,
  pin,
  select,
  locate,
  jump,
  inspect,
  detected,
  diff,
}: Props) {
  const [tab, setTab] = useState<(typeof tabs)[number]>('讲解');
  const [level, setLevel] = useState<Level>(
    () => options[readPreference('depth', 0)] ?? 'basic',
  );
  const [automatic, setAutomatic] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const step = trace?.steps[index];
  const ctx = useMemo<TutorContext | null>(
    () => (trace && step ? { trace, index, lines, focus, level, diff } : null),
    [trace, step, index, lines, focus, level, diff],
  );
  const enabled = !!(
    open &&
    ctx &&
    !running &&
    !stale &&
    !playing &&
    !guessing
  );
  const chat = useTutorSession(
    ctx,
    provider,
    enabled,
    automatic && tab === '讲解',
  );
  const lessons = useMemo(
    () =>
      open && trace && !stale
        ? {
            concepts: conceptsFor(trace.combinedSource, trace.language),
            algorithm: recognize(trace.source, trace.language),
          }
        : null,
    [open, trace, stale],
  );
  useEffect(() => {
    setAutomatic(false);
  }, [trace, provider?.model, provider?.baseUrl, open]);
  useEffect(() => {
    if (focus) setTab('讲解');
  }, [focus]);
  useEffect(() => {
    if (scroll.current)
      scroll.current.scrollTop =
        tab === '对话' ? scroll.current.scrollHeight : 0;
  }, [tab, focus, open, chat.turns.length]);
  const nav: Navigation = {
    select,
    locate,
    jump,
    inspect,
    ask: (q) => {
      chat.setQuestion(q);
      setTab('对话');
      requestAnimationFrame(() => input.current?.focus());
    },
  };
  if (!open) return null;
  const locked = running
    ? '正在记录新的执行轨迹…'
    : stale
      ? '代码、输入或驱动已变更。请重新追踪后再讲解。'
      : !ctx
        ? '点击「运行追踪」，即可查看当前步骤、变量变化和相关知识。'
        : guessing
          ? '猜测模式中已暂停模型与历史答案。退出猜测模式后可继续提问。'
          : playing
            ? '正在播放，暂停后可以向模型提问。'
            : !chat.available
              ? '当前使用本地讲解。配置模型后可深入提问。'
              : '';
  return (
    <aside
      className={'stt-panel' + (overlay ? ' is-overlay' : '')}
      style={{ width }}
      aria-label="Agent 算法助教"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="stt-head">
        <b>算法助教</b>
        <select
          aria-label="讲解深度"
          value={level}
          onChange={(e) => {
            const v = e.target.value as Level;
            setLevel(v);
            savePreference('depth', options.indexOf(v));
          }}
        >
          {options.map((k) => (
            <option value={k} key={k}>
              {levels[k]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="stt-close"
          aria-label="收起助教"
          onClick={close}
        >
          ×
        </button>
      </header>
      <nav className="stt-tabs" aria-label="助教栏目">
        {tabs.map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={t === tab}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>
      {step && !stale && (
        <div className="stt-context">
          <small>
            第 {index + 1} 步 · L{step.line}
          </small>
          <span title={focusTitle(focus)}>{focusTitle(focus)}</span>
          {focus && (
            <button
              className="stt-link"
              type="button"
              onClick={pin}
              aria-pressed={pinned}
            >
              {pinned ? '取消固定' : '固定'}
            </button>
          )}
          {focus && (
            <button
              className="stt-link"
              type="button"
              onClick={() => select(null)}
            >
              跟随
            </button>
          )}
        </div>
      )}
      <div className="stt-scroll" ref={scroll}>
        {locked && <p className="stt-hint">{locked}</p>}
        {ctx && lessons && !running && (
          <>
            {tab === '讲解' && (
              <>
                {!guessing && chat.answer && (
                  <section className="stt-section">
                    <h4>
                      Agent 讲解 <small>{provider?.model}</small>
                    </h4>
                    <Answer
                      text={chat.answer}
                      index={index}
                      ctx={ctx}
                      nav={nav}
                    />
                  </section>
                )}
                <Lesson
                  ctx={ctx}
                  nav={nav}
                  {...lessons}
                  detected={detected}
                  atBreakpoint={atBreakpoint}
                />
              </>
            )}
            {tab === '知识点' && <Knowledge ctx={ctx} nav={nav} {...lessons} />}
            {tab === '对话' && !guessing && (
              <>
                {chat.turns.length > 0 ? (
                  <>
                    <div className="stt-section stt-split">
                      <small>本次追踪 · 最近 {chat.turns.length} 轮</small>
                      <button
                        type="button"
                        className="stt-link"
                        onClick={chat.clear}
                      >
                        新对话
                      </button>
                    </div>
                    {chat.turns.map((turn, i) =>
                      turn.index > index ? (
                        <p key={i} className="stt-hint">
                          已隐藏后续第 {turn.index + 1} 步的对话。
                        </p>
                      ) : (
                        <section key={i} className="stt-section">
                          <button
                            type="button"
                            className="stt-link"
                            onClick={() => jump(turn.index)}
                          >
                            第 {turn.index + 1} 步 · {turn.subject} ↗
                          </button>
                          <p className="stt-question">{turn.question}</p>
                          <small>
                            {turn.model} · {levels[turn.level]}
                          </small>
                          <Answer
                            text={turn.answer}
                            ctx={ctx}
                            nav={nav}
                            index={turn.index}
                          />
                        </section>
                      ),
                    )}
                  </>
                ) : (
                  <section className="stt-section">
                    <h4>围绕当前步骤提问</h4>
                    <p>
                      点击变量、对象或连线，或选择一段源码，助教会带上对应的运行状态。可固定目标后继续步进。
                    </p>
                    {[
                      '这一步改变了什么？',
                      '从基础语法解释这段代码。',
                      '这段实现最坏情况下会怎样？',
                    ].map((q) => (
                      <button
                        key={q}
                        type="button"
                        className="stt-link stt-prompt"
                        onClick={() => nav.ask(q)}
                      >
                        {q} ↗
                      </button>
                    ))}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>
      {chat.error && (
        <div role="alert" className="stt-error">
          {chat.error}
          <button
            className="stt-link"
            type="button"
            onClick={() =>
              void chat.ask(
                chat.retry || explainQuestion,
                chat.retry ? 'chat' : 'explain',
              )
            }
          >
            重试
          </button>
        </div>
      )}
      {ctx && !stale && !running && (
        <footer className="stt-compose" data-chat={tab === '对话'}>
          {tab === '讲解' && (
            <div className="stt-split">
              <label title="仅本次追踪，暂停 600 毫秒后发送当前快照，可随时关闭">
                <input
                  type="checkbox"
                  checked={automatic}
                  disabled={!chat.available || guessing}
                  onChange={(e) => {
                    setAutomatic(e.target.checked);
                    if (!e.target.checked && chat.pending === 'explain')
                      chat.stop();
                  }}
                />{' '}
                暂停后自动讲解
              </label>
              {!chat.pending && (
                <button
                  type="button"
                  className="stt-link"
                  disabled={!!locked}
                  onClick={() => void chat.ask(explainQuestion, 'explain')}
                >
                  {chat.answer ? '重新讲解' : '深入讲解'} ↗
                </button>
              )}
            </div>
          )}
          <textarea
            aria-label="向算法助教提问"
            rows={2}
            ref={input}
            value={chat.question}
            maxLength={2000}
            placeholder="询问当前步骤、变量或选中代码…"
            onChange={(e) => chat.setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                if (!locked && chat.question.trim() && !chat.pending) {
                  setTab('对话');
                  void chat.ask(chat.question);
                }
              }
            }}
          />
          <div className="stt-split">
            <small title="模型请求仅附带附近代码、选区、变量和输出摘要。对话仅在本次追踪内保留。">
              {provider?.model || '本地'} ·{' '}
              {chat.pending ? '思考中…' : '附带代码和运行摘要'}
            </small>
            {chat.pending ? (
              <button type="button" className="st-btn" onClick={chat.stop}>
                停止
              </button>
            ) : (
              <button
                type="button"
                className="st-btn is-active"
                disabled={!!locked || !chat.question.trim()}
                onClick={() => {
                  setTab('对话');
                  void chat.ask(chat.question);
                }}
              >
                发送 ↑
              </button>
            )}
          </div>
        </footer>
      )}
    </aside>
  );
}
