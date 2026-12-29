import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { CloseSvg, RefreshSvg } from './DocVisualIcons';
import { LabIcon } from './LabIcon';
import { LabWidgets, highlightLabLine } from './LabWidgets';
import {
  branchExample,
  loopScene,
  nextQuestion,
  otherTarget,
  parseSequence,
  validInteger,
  type DocLab as LabData,
  type LabScene,
  type LabStep,
} from './doc-lab-model';
import { LabTutor } from './LabTutor';
import { useLabLinks } from './useLabLinks';
import type { DocVisualPresetId, DocVisualUserPrefs } from './doc-visual-types';
import './doc-lab.css';

const modes = { walk: '推演', compare: '对照', quiz: '预测' };
type Mode = keyof typeof modes;
interface Progress {
  view: Mode;
  scene: number;
  peer: number;
  index: number;
  speed: number;
  numbers: number[];
  target: number;
  second: number;
  linked: boolean;
}
// Small, in-memory session cache. Closing the split does not write the user's
// trial values or Agent conversation into the document.
const progress = new Map<string, Progress>();

function initial(data: LabData, preset: DocVisualPresetId): Progress {
  const numbers = data.kind === 'python-for' ? data.numbers : [];
  const target = data.kind === 'python-for' ? data.target : 0;
  return {
    view:
      preset === 'quiz' ? 'quiz' : preset === 'compare' ? 'compare' : 'walk',
    scene: data.kind === 'trace' ? (data.initialScene ?? 0) : 0,
    peer: data.kind === 'trace' && data.initialScene === 1 ? 0 : 1,
    index: 0,
    speed: 1,
    numbers,
    target,
    second: numbers.length ? otherTarget(numbers, target) : 0,
    linked: true,
  };
}

function Trace({
  scene,
  index,
  onSeek,
  other,
  lane,
  loop,
  onJump,
  quiz,
  children,
}: {
  scene: LabScene;
  index: number;
  onSeek: (i: number) => void;
  other?: LabStep;
  lane?: 'A' | 'B';
  loop?: 'search' | 'filter';
  onJump?: (key: string) => void;
  quiz?: boolean;
  children?: ReactNode;
}) {
  const step = scene.steps[index];
  const previous = scene.steps[index - 1];
  const lines = useMemo(
    () =>
      scene.language === 'text' ? scene.code : scene.code.map(highlightLabLine),
    [scene],
  );
  const codeRef = useRef<HTMLDivElement>(null);
  const outputRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const output = outputRef.current;
    if (output) output.scrollTop = output.scrollHeight;
  }, [step.output]);
  useEffect(() => {
    const root = codeRef.current;
    const line = root?.children[step.line - 1] as HTMLElement | undefined;
    if (!root || !line) return;
    if (
      line.offsetTop < root.scrollTop ||
      line.offsetTop + line.offsetHeight > root.scrollTop + root.clientHeight
    ) {
      root.scrollTop = line.offsetTop - root.clientHeight / 2;
    }
  }, [step.line, scene, lane]);
  return (
    <div className="lab-track" data-lane={lane}>
      {lane && (
        <div className="lab-lane">
          <b>{lane}</b>
          <strong>
            {scene.name}
            {loop && ' · ' + step.vars.target}
          </strong>
          <small>
            {index + 1} / {scene.steps.length}
            {index === scene.steps.length - 1 ? ' · 已结束' : ''}
          </small>
        </div>
      )}
      <LabWidgets
        scene={scene}
        index={index}
        onSeek={onSeek}
        loop={loop}
        onJump={onJump}
        quiz={quiz}
      />
      {children}
      <div className="lab-board">
        <section className="lab-source">
          <div className="lab-row lab-caption">
            <strong>
              <LabIcon name="code" />
              {scene.language === 'text' ? '执行路径' : '代码追踪'}
            </strong>
            <span>
              {scene.language &&
                (scene.language === 'python' ? 'Python' : scene.language) +
                  ' · '}
              L{step.line}
            </span>
          </div>
          <div ref={codeRef} className="lab-lines">
            {scene.code.map((_, i) => {
              const at = scene.steps.findIndex((s) => s.line === i + 1);
              return (
                <button
                  type="button"
                  key={i}
                  disabled={at < 0}
                  title={
                    at < 0
                      ? '本次没有对应的执行步骤'
                      : '跳到第 ' + (at + 1) + ' 步'
                  }
                  aria-current={step.line === i + 1}
                  onClick={() => onSeek(at)}
                >
                  <span>{i + 1}</span>
                  <code>{lines[i] || ' '}</code>
                </button>
              );
            })}
          </div>
        </section>
        <section className="lab-state">
          <div className="lab-caption lab-row">
            <strong>
              <LabIcon name="state" />
              运行状态
            </strong>
            <span>
              {step.cursor === undefined ? '状态快照' : '索引 ' + step.cursor}
            </span>
          </div>
          <dl>
            {Object.entries(step.vars).map(([name, value]) => (
              <div
                key={name}
                className={
                  other
                    ? other.vars[name] !== value
                      ? 'is-different'
                      : ''
                    : previous && previous.vars[name] !== value
                      ? 'is-changed'
                      : ''
                }
              >
                <dt>{name}</dt>
                <dd>
                  {!other &&
                    previous &&
                    Object.hasOwn(previous.vars, name) &&
                    previous.vars[name] !== value && (
                      <small>{previous.vars[name]} → </small>
                    )}
                  <span>{value}</span>
                </dd>
              </div>
            ))}
            {!Object.keys(step.vars).length && <div>暂无变量</div>}
          </dl>
          <div className="lab-output">
            <strong>
              <LabIcon name="console" />
              标准输出 <small>stdout</small>
            </strong>
            <pre
              ref={outputRef}
              className={
                other && other.output !== step.output ? 'is-different' : ''
              }
            >
              {step.output || '暂无输出'}
            </pre>
          </div>
        </section>
      </div>
      {other && (
        <div className="lab-compare-note">
          <strong>{step.title}</strong>
          <p>{step.why}</p>
        </div>
      )}
    </div>
  );
}

function Target({
  label,
  value,
  onChange,
  onFocus,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onFocus: () => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function commit() {
    if (!/^[+-]?\d{1,3}$/.test(draft.trim()) || !validInteger(Number(draft))) {
      setDraft(String(value));
      return;
    }
    setDraft(String(Number(draft)));
    if (Number(draft) !== value) onChange(Number(draft));
  }
  return (
    <label>
      {label}
      <input
        type="number"
        aria-label={label}
        min={-999}
        max={999}
        step={1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onFocus={onFocus}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}

interface DocLabProps {
  data: LabData;
  versionKey: string;
  preset: DocVisualPresetId;
  prefs: DocVisualUserPrefs;
  canLink: boolean;
  onRebuild?: (index: number) => void;
  onRevealAnchor: (node: Element) => void;
}

export function DocLab({
  data,
  versionKey,
  preset,
  prefs,
  canLink,
  onRevealAnchor,
  onRebuild,
}: DocLabProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState(
    () => progress.get(versionKey) ?? initial(data, preset),
  );
  const { view, scene, peer, numbers, target, second, speed, linked } = state;
  const [playing, setPlaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [choice, setChoice] = useState('');
  const [branch, setBranch] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const [tutor, setTutor] = useState(false);
  const [hidden, setHidden] = useState(false);
  const loop = data.kind === 'python-for';
  const compare = view === 'compare';
  const quiz = view === 'quiz';
  const scenes = useMemo(
    () =>
      data.kind === 'trace'
        ? data.scenes
        : [loopScene(numbers, target, false), loopScene(numbers, target, true)],
    [data, numbers, target],
  );
  const main = scenes[scene];
  const other = useMemo(
    () => (loop ? loopScene(numbers, second, scene === 1) : scenes[peer]),
    [loop, numbers, second, scene, scenes, peer],
  );
  const last =
    Math.max(main.steps.length, compare ? other.steps.length : 0) - 1;
  const index = Math.min(state.index, last);
  const a = Math.min(index, main.steps.length - 1);
  const b = Math.min(index, other.steps.length - 1);
  const current = main.steps[a];
  const question = quiz ? nextQuestion(main, a) : null;
  useEffect(() => {
    const el = scroll.current;
    if (quiz && el && !editing && !branch && !tutor) el.scrollTop = 0;
  }, [quiz, choice, a, main, editing, branch, tutor]);

  useEffect(() => {
    progress.delete(versionKey);
    progress.set(versionKey, state);
    if (progress.size > 16) progress.delete(progress.keys().next().value!);
  }, [versionKey, state]);
  function pause() {
    setPlaying(false);
  }
  function update(patch: Partial<Progress>) {
    pause();
    setChoice('');
    setTutor(false);
    setEditing(false);
    setBranch('');
    setState((prev) => ({ ...prev, ...patch }));
  }
  function seek(i: number) {
    update({ index: Math.max(0, Math.min(last, i)) });
  }
  function jump(key: string) {
    const next = main.steps.findIndex((s, i) => i > a && s.anchor === key);
    const at = next >= 0 ? next : main.steps.findIndex((s) => s.anchor === key);
    if (at >= 0) seek(at);
    else if (loop) {
      pause();
      setBranch(key);
      setTutor(false);
      setEditing(false);
    }
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  const source = useLabLinks(
    ref,
    main,
    current.anchor,
    canLink && linked,
    jump,
    loop,
  );
  const example = branch ? branchExample(branch, numbers, target) : null;
  function play() {
    if (quiz) return;
    if (playing) {
      pause();
      return;
    }
    if (index === last) seek(0);
    setTutor(false);
    setEditing(false);
    setBranch('');
    setPlaying(true);
  }
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) pause();
    };
    document.addEventListener('visibilitychange', onHide);
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            const invisible = !entries[0].isIntersecting;
            setHidden(invisible);
            if (invisible) pause();
          });
    if (ref.current) observer?.observe(ref.current);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
  useEffect(() => {
    if (!playing || hidden) return;
    if (index >= last) {
      pause();
      return;
    }
    const id = window.setTimeout(
      () => setState((prev) => ({ ...prev, index: index + 1 })),
      1450 / speed,
    );
    return () => window.clearTimeout(id);
  }, [playing, hidden, index, last, speed]);

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.nativeEvent.isComposing
    )
      return;
    const el = e.target as HTMLElement;
    if (el.closest('input,select,textarea,[contenteditable=true]')) return;
    if (e.key === 'ArrowLeft') seek(index - 1);
    else if (e.key === 'ArrowRight') seek(index + 1);
    else if (e.key === ' ' && !el.closest('button')) play();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const valid = parseSequence(draft);
  const parameter = scene === 1 ? '阈值' : '目标';
  const loopKind = loop ? (scene === 1 ? 'filter' : 'search') : undefined;
  const diff = compare
    ? [
        ...new Set([
          ...Object.keys(current.vars),
          ...Object.keys(other.steps[b].vars),
        ]),
      ].filter((key) => current.vars[key] !== other.steps[b].vars[key])
    : [];
  const alternative = loop ? otherTarget(numbers, target, scene === 1) : 0;
  return (
    <div
      className="doc-lab"
      ref={ref}
      tabIndex={0}
      onKeyDown={keys}
      role="region"
      aria-label="交互实验室，左右键单步，空格播放"
    >
      <div className="lab-toolbar lab-row">
        <div className="lab-scenes" role="group" aria-label="场景选择">
          <select
            aria-label="演示场景"
            title={main.name}
            value={scene}
            onChange={(e) => {
              const next = Number(e.target.value);
              update({
                scene: next,
                peer: next === peer ? scene : peer,
                index: 0,
                second: loop
                  ? otherTarget(numbers, target, next === 1)
                  : second,
              });
            }}
          >
            {scenes.map((s, i) => (
              <option key={i} value={i}>
                {s.name}
              </option>
            ))}
          </select>
          {compare && !loop && (
            <select
              aria-label="对照场景"
              title={other.name}
              value={peer}
              onChange={(e) =>
                update({ peer: Number(e.target.value), index: 0 })
              }
            >
              {scenes.map(
                (s, i) =>
                  i !== scene && (
                    <option key={i} value={i}>
                      {s.name}
                    </option>
                  ),
              )}
            </select>
          )}
          {onRebuild && (
            <button
              type="button"
              className="lab-rebuild"
              data-doc-visual-trigger="true"
              aria-label="重生成当前场景"
              title="只重生成当前场景，保留其他场景"
              onClick={() => {
                pause();
                onRebuild(scene);
              }}
            >
              <RefreshSvg size={16} />
            </button>
          )}
        </div>
        <div className="lab-view-tools">
          <div className="lab-switch" role="group" aria-label="学习模式">
            {(Object.keys(modes) as Mode[]).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={view === mode}
                onClick={() =>
                  update({
                    view: mode,
                    index:
                      mode === 'quiz' && a === main.steps.length - 1 ? 0 : a,
                  })
                }
              >
                <LabIcon
                  name={
                    mode === 'walk'
                      ? 'trace'
                      : mode === 'quiz'
                        ? 'question'
                        : 'columns'
                  }
                />
                {modes[mode]}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="lab-link"
            aria-label="联动原文"
            aria-pressed={linked && canLink}
            disabled={!canLink}
            title={
              canLink
                ? '高亮原文中的标题、行内术语与流程节点，点击可跳转'
                : '切回阅读视图可联动'
            }
            onClick={() =>
              setState((prev) => ({ ...prev, linked: !prev.linked }))
            }
          >
            <LabIcon name="link" />
            <span>联动原文</span>
          </button>
        </div>
      </div>
      <div className="lab-scroll" ref={scroll}>
        {loop && (
          <div className="lab-params lab-row">
            <strong>
              <LabIcon name="blocks" />
              输入序列 <code>records</code>
            </strong>
            <button
              type="button"
              className="lab-edit"
              onClick={() => {
                pause();
                setDraft(numbers.join(', '));
                setEditing(!editing);
              }}
            >
              <LabIcon name="edit" />
              编辑序列
            </button>
            <Target
              label={(compare ? 'A · ' : '') + parameter}
              value={target}
              onFocus={pause}
              onChange={(v) =>
                update({
                  target: v,
                  index: a,
                  second: !compare
                    ? otherTarget(numbers, v, scene === 1)
                    : second,
                })
              }
            />
            {compare ? (
              <>
                <button
                  type="button"
                  aria-label="互换 A 和 B"
                  title="互换 A 和 B"
                  onClick={() =>
                    update({ target: second, second: target, index })
                  }
                >
                  <LabIcon name="swap" />
                </button>
                <Target
                  label={'B · ' + parameter}
                  value={second}
                  onFocus={pause}
                  onChange={(v) => update({ second: v, index })}
                />
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  update({
                    target: alternative,
                    second: target,
                    index: a,
                  });
                }}
              >
                <LabIcon name="swap" />
                试试 {alternative}
              </button>
            )}
          </div>
        )}
        {editing && (
          <form
            className="lab-sequence-editor"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid)
                update({
                  numbers: valid,
                  index: 0,
                  second: otherTarget(valid, target, scene === 1),
                });
            }}
          >
            <div className="lab-row">
              <input
                autoFocus
                value={draft}
                aria-label="序列内容"
                aria-invalid={!valid}
                maxLength={90}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setEditing(false);
                  }
                }}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button type="submit" disabled={!valid} className="lab-primary">
                更新
              </button>
              <button type="button" onClick={() => setEditing(false)}>
                取消
              </button>
            </div>
            <small>
              输入 1 至 12 个整数，用逗号隔开，取值范围 −999 到 999。
            </small>
          </form>
        )}
        {example && (
          <div className="lab-branch lab-row" role="status">
            <span>
              {compare ? 'A 组' : ''}当前输入没有走到 <code>{branch}</code>。
              {branch === 'break'
                ? '查找命中时会提前退出。'
                : branch === 'else'
                  ? '查找未命中时会执行 else。'
                  : branch === 'print'
                    ? '达到阈值的元素会被输出。'
                    : '低于阈值的元素会被跳过。'}
            </span>
            <button type="button" onClick={() => update(example)}>
              {example.numbers !== numbers ? '首项改为 0，' : ''}试试
              {example.scene === 1 ? '阈值' : '目标'} {example.target}
            </button>
            <button
              type="button"
              aria-label="关闭示例提示"
              onClick={() => setBranch('')}
            >
              <CloseSvg />
            </button>
          </div>
        )}
        {compare && (
          <div className="lab-hint">
            <LabIcon name="columns" />{' '}
            {diff.length
              ? '差异 · ' +
                diff.slice(0, 4).join('、') +
                (diff.length > 4 ? ' 等 ' + diff.length + ' 项' : '')
              : '当前变量一致'}
            {current.output !== other.steps[b].output ? ' · 输出不同' : ''}
            <span>按步数同步，先结束的一侧停在末步</span>
          </div>
        )}
        <div className={'lab-traces' + (compare ? ' is-comparing' : '')}>
          <Trace
            key={'A-' + scene}
            scene={main}
            index={a}
            onSeek={seek}
            lane={compare ? 'A' : undefined}
            other={compare ? other.steps[b] : undefined}
            loop={loopKind}
            onJump={compare || quiz ? undefined : jump}
            quiz={quiz}
          >
            {' '}
            {view === 'walk' && (
              <section className="lab-insight">
                <div className="lab-row">
                  <strong>
                    <LabIcon name="idea" />
                    {current.title}
                  </strong>
                  <small>L{current.line}</small>
                  {source && (
                    <button
                      type="button"
                      onClick={() => {
                        pause();
                        onRevealAnchor(source);
                      }}
                      title={'定位到原文中的 ' + current.anchor}
                    >
                      定位原文
                    </button>
                  )}
                </div>
                <p>{current.why}</p>
              </section>
            )}
            {quiz && (
              <section className="lab-quiz">
                {question ? (
                  <>
                    <strong>当前 · {current.title}。下一步会发生什么？</strong>
                    <div className="lab-questions">
                      {question.options.map((option) => (
                        <button
                          type="button"
                          key={option}
                          aria-pressed={choice === option}
                          data-feedback={
                            choice
                              ? option === question.answer
                                ? 'correct'
                                : option === choice
                                  ? 'wrong'
                                  : undefined
                              : undefined
                          }
                          onClick={() => setChoice(option)}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                    {choice && (
                      <p role="status">
                        {choice === question.answer
                          ? '答对了。'
                          : '下一步是 ' + question.answer + '。'}
                        {question.why}
                      </p>
                    )}
                  </>
                ) : (
                  <div className="lab-row">
                    已到达最后一步。
                    <button type="button" onClick={() => seek(0)}>
                      重新挑战
                    </button>
                  </div>
                )}
              </section>
            )}
          </Trace>
          {compare && (
            <Trace
              key={'B-' + (loop ? scene : peer)}
              scene={other}
              index={b}
              onSeek={seek}
              lane="B"
              loop={loopKind}
              other={current}
            />
          )}
        </div>
        {tutor && !hidden && (
          <LabTutor
            key={scene + '-' + index}
            peer={compare ? { scene: other, index: b } : undefined}
            scene={main}
            index={a}
            prefs={prefs}
            onClose={() => setTutor(false)}
          />
        )}
      </div>
      <footer className="lab-controls">
        <div className="lab-row lab-time">
          <div
            className={last < 40 ? 'lab-progress is-segmented' : 'lab-progress'}
          >
            {last < 40 && (
              <div aria-hidden="true">
                {Array.from({ length: last + 1 }, (_, i) => (
                  <i
                    key={i}
                    className={
                      i < index ? 'past' : i === index ? 'current' : ''
                    }
                  />
                ))}
              </div>
            )}
            <input
              aria-label="推演进度"
              aria-valuetext={
                '第 ' + (index + 1) + ' 步，共 ' + (last + 1) + ' 步'
              }
              type="range"
              min={0}
              max={last}
              value={index}
              onChange={(e) => seek(Number(e.target.value))}
            />
          </div>
          <span>
            {String(index + 1).padStart(2, '0')} / {last + 1}
          </span>
        </div>
        <div className="lab-row lab-buttons">
          <button
            type="button"
            title="返回第一步"
            aria-label="返回第一步"
            onClick={() => seek(0)}
          >
            <LabIcon name="reset" />
          </button>
          <button
            type="button"
            title="上一步（←）"
            disabled={index === 0}
            onClick={() => seek(index - 1)}
          >
            <LabIcon name="prev" />
            上一步
          </button>
          {!quiz && (
            <button
              type="button"
              className="lab-primary"
              title="播放 / 暂停"
              onClick={play}
            >
              <LabIcon name={playing ? 'pause' : 'play'} />
              {playing ? '暂停' : index === last ? '重播' : '播放'}
            </button>
          )}
          <button
            type="button"
            title="下一步（→）"
            className={quiz ? 'lab-primary' : ''}
            disabled={index === last}
            onClick={() => seek(index + 1)}
          >
            <LabIcon name="next" />
            下一步
          </button>
          {!quiz && (
            <select
              aria-label="播放速度"
              value={speed}
              onChange={(e) =>
                setState((prev) => ({ ...prev, speed: Number(e.target.value) }))
              }
            >
              {[0.5, 1, 1.5, 2].map((x) => (
                <option key={x} value={x}>
                  {x}×
                </option>
              ))}
            </select>
          )}
          <span className="lab-keys">
            <kbd>←</kbd>
            <kbd>→</kbd> 步进{' '}
            {!quiz && (
              <>
                <kbd>空格</kbd> 播放
              </>
            )}
          </span>
          <button
            type="button"
            className="lab-ask"
            aria-expanded={tutor}
            onClick={() => {
              pause();
              setTutor(!tutor);
            }}
          >
            {tutor ? <CloseSvg /> : <LabIcon name="idea" />}
            {compare ? '对照讲解' : '本步讲解'}
          </button>
        </div>
      </footer>
    </div>
  );
}
