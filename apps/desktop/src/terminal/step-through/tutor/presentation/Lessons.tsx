import { useMemo, useState } from 'react';
import { BookProseView } from '../../../TerminalRichContent';
import {
  STRUCTURE_VIEW_LABELS,
  type DetectedStructure,
  type TraceValue,
} from '../../domain/types';
import { buildStepNarration } from '../../domain/diff-engine';
import type { TutorContext } from '../agent/tutor-agent';
import {
  clip,
  focusHeapId,
  focusValue,
  focusTitle,
  heapTitle,
  historyFor,
  lineHit,
  members,
  referencePaths,
  showValue,
  snapshotChanges,
  type TutorFocus,
} from '../domain/inspection';
import type { Concept } from '../knowledge/concepts';
import type { recognize } from '../knowledge/algorithms';

export interface Navigation {
  select: (focus: TutorFocus | null) => void;
  locate: (start: number, end?: number) => void;
  jump: (index: number) => void;
  inspect: (id: string) => void;
  ask: (question: string) => void;
}
type Props = {
  ctx: TutorContext;
  nav: Navigation;
  concepts: Concept[];
  algorithm: ReturnType<typeof recognize>;
};

export function SourceLink({
  ctx,
  nav,
  line,
}: {
  ctx: TutorContext;
  nav: Navigation;
  line: number;
}) {
  const index = lineHit(ctx.trace, line, ctx.index);
  if (line < 1 || line > ctx.lines.length) return null;
  return (
    <span className="stt-links">
      <button type="button" title="定位代码" onClick={() => nav.locate(line)}>
        L{line}
      </button>
      {index !== undefined && (
        <button
          type="button"
          title="回看最近一次执行"
          onClick={() => nav.jump(index)}
        >
          第 {index + 1} 步
        </button>
      )}
    </span>
  );
}

export function Knowledge({ ctx, nav, concepts, algorithm }: Props) {
  const [filter, setFilter] = useState('');
  const line =
    ctx.focus?.kind === 'lines'
      ? ctx.focus.start
      : ctx.trace.steps[ctx.index].line;
  const shown = concepts.filter((c) =>
    c.title.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <>
      <div className="stt-section">
        <input
          className="stt-search"
          type="search"
          aria-label="筛选知识点"
          placeholder={'筛选知识点 · ' + concepts.length + ' 项'}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <small>按源码特征整理，行号可定位，步数可回看。</small>
      </div>
      {algorithm && !filter && (
        <Complexity algorithm={algorithm} ctx={ctx} nav={nav} expanded />
      )}
      {!shown.length && (
        <p className="stt-hint">没有匹配的本地条目，可以选中代码向助教提问。</p>
      )}
      {shown.map((c) => (
        <details className="stt-section stt-concept" key={c.title}>
          <summary>
            {c.title}
            {c.lines.includes(line) && <em>当前行</em>}{' '}
            <small>{c.lines.length} 处</small>
          </summary>
          <p>{c.lessons[ctx.level]}</p>
          {ctx.level !== 'basic' && (
            <p>
              <b>基础</b> {c.lessons.basic}
            </p>
          )}
          {ctx.level !== 'engineering' && (
            <p>
              <b>易错点</b> {c.lessons.engineering}
            </p>
          )}
          <div className="stt-tags">
            {c.lines.slice(0, 8).map((n) => (
              <SourceLink key={n} ctx={ctx} nav={nav} line={n} />
            ))}
          </div>
          <button
            className="stt-link"
            type="button"
            onClick={() => {
              nav.ask(
                '请结合第 ' +
                  c.lines[0] +
                  ' 行讲讲「' +
                  c.more +
                  '」，给我一个最小例子。',
              );
            }}
          >
            继续了解 · {c.more} ↗
          </button>
        </details>
      ))}
    </>
  );
}

function Complexity({
  algorithm: a,
  ctx,
  nav,
  expanded = false,
}: Omit<Props, 'concepts'> & { expanded?: boolean }) {
  if (!a) return null;
  return (
    <details className="stt-section stt-concept" open={expanded || undefined}>
      <summary>
        复杂度推导 <small>{a.exact ? '内置范例' : '可能相关'}</small>
      </summary>
      <div className="stt-split">
        <b>{a.name}</b>
        <SourceLink nav={nav} ctx={ctx} line={a.line} />
      </div>
      <p>{a.idea}</p>
      <div className="stt-cost">
        <span>
          时间 <code>{a.time}</code>
        </span>
        <span>
          辅助空间或存储 <code>{a.space}</code>
        </span>
      </div>
      <BookProseView content={'$$\n' + a.formula + '\n$$'} />
      <p>{a.why}</p>
      <small>适用条件 {a.caveat}</small>
      {!a.exact && (
        <small>根据源码特征匹配的典型实现，实际代价需结合完整代码判断。</small>
      )}
    </details>
  );
}

function ObjectValue({
  value,
  ctx,
  nav,
}: {
  value: TraceValue;
  ctx: TutorContext;
  nav: Navigation;
}) {
  const step = ctx.trace.steps[ctx.index];
  if (value.kind !== 'ref')
    return <code>{showValue(value, ctx.trace.language)}</code>;
  const target = step.heap[value.heapId];
  const preview = target?.items
    ?.slice(0, 4)
    .map((item) => showValue(item, ctx.trace.language))
    .join(', ');
  return (
    <button
      type="button"
      className="stt-link"
      disabled={!target}
      title={'查看对象 #' + value.heapId}
      onClick={() => nav.inspect(value.heapId)}
    >
      {target && preview
        ? clip(
            (target.kind === 'tuple' ? '(' : '[') +
              preview +
              (target.items!.length > 4 ? '…' : '') +
              (target.kind === 'tuple' ? ')' : ']'),
            92,
          )
        : target
          ? heapTitle(target)
          : '快照未记录'}{' '}
      ↗
    </button>
  );
}

function Inspection({
  ctx,
  nav,
  detected,
}: {
  ctx: TutorContext;
  nav: Navigation;
  detected: Record<string, DetectedStructure>;
}) {
  const { trace, index, focus } = ctx;
  const step = trace.steps[index];
  const id = focusHeapId(step, focus);
  const obj = id ? step.heap[id] : undefined;
  const val = focusValue(step, focus);
  const paths = useMemo(() => (id ? referencePaths(step, id) : []), [step, id]);
  const history = useMemo(
    () => (focus ? historyFor(trace, focus, index) : []),
    [trace, focus, index],
  );
  const [limit, setLimit] = useState(10);
  if (!focus || focus.kind === 'lines') return null;
  const entries = obj ? members(obj) : [];
  const kind = id && detected[id]?.suggestedKind;
  return (
    <section className="stt-section">
      <div className="stt-split">
        <b>{focusTitle(focus)}</b>
        {obj && (
          <button
            type="button"
            className="stt-link"
            onClick={() => nav.inspect(obj.id)}
          >
            定位内存 ↗
          </button>
        )}
      </div>
      {focus.kind === 'object' && focus.via && (
        <small>所选引用 · {focus.via}</small>
      )}
      {!obj && !val && (
        <small>当前步骤没有记录此项。可回看下面的历史，或恢复跟随。</small>
      )}
      {val && !obj && (
        <p>
          <code>{showValue(val, trace.language)}</code> {val.kind}
        </p>
      )}
      {obj && (
        <>
          <p>
            <code>{heapTitle(obj)}</code>
            {kind && kind !== 'memory' && ' · ' + STRUCTURE_VIEW_LABELS[kind]}
          </p>
          {paths.map((p) => (
            <div key={p} className="stt-path">
              {p}
            </div>
          ))}
          {paths.length > 1 && (
            <small>
              这些路径指向同一个对象，通过任一路径原地修改都会影响其他路径所见的内容。
            </small>
          )}
          {focus.kind === 'object' && focus.via && (
            <small>
              箭头表示源位置保存了目标的引用。沿箭头可以查看目标内容。
            </small>
          )}
          {entries.slice(0, limit).map(([name, value], i) => (
            <div key={i} className="stt-row">
              <code>{name}</code>
              <ObjectValue value={value} ctx={ctx} nav={nav} />
            </div>
          ))}
          {entries.length > limit && (
            <button
              type="button"
              className="stt-link"
              onClick={() => setLimit(limit + 20)}
            >
              继续查看 {entries.length - limit} 项
            </button>
          )}
          {obj.totalLength !== undefined &&
            obj.totalLength > entries.length && (
              <small>追踪器仅记录了部分元素。</small>
            )}
        </>
      )}
      {!!history.length && (
        <details className="stt-history" open>
          <summary>截至此步的变化 · {history.length}</summary>
          {(history.length <= 10
            ? history
            : [history[0], ...history.slice(-9)]
          ).map((r) => (
            <button
              className="stt-row"
              type="button"
              key={r.index}
              onClick={() => nav.jump(r.index)}
            >
              <span>
                第 {r.index + 1} 步{r.line ? ' · L' + r.line : ''}
              </span>
              <span>{r.text}</span>
            </button>
          ))}
          {history.length > 10 && <small>显示首次记录及最近九次变化</small>}
        </details>
      )}
    </section>
  );
}

function BucketDiagram({ ctx, nav }: { ctx: TutorContext; nav: Navigation }) {
  const step = ctx.trace.steps[ctx.index];
  const ref = Object.values(step.heap)
    .flatMap((o) => o.fields ?? [])
    .find((f) => f.name === 'buckets')?.value;
  const table = ref?.kind === 'ref' ? step.heap[ref.heapId] : undefined;
  if (!table?.items?.length) return null;
  const counts = table.items.map((v) =>
    v.kind === 'ref' ? step.heap[v.heapId]?.items?.length : undefined,
  );
  const full =
    counts.every((n) => n != null) &&
    (table.totalLength ?? counts.length) === counts.length &&
    table.items.every(
      (v, i) =>
        v.kind === 'ref' &&
        (step.heap[v.heapId]?.totalLength ?? counts[i]) === counts[i],
    );
  const total = counts.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const crowded = counts.findIndex((n) => n !== undefined && n > 1);
  return (
    <section className="stt-section">
      <h4>
        桶分布 <small>当前快照</small>
      </h4>
      {full && (
        <p>
          {total} 项分布在 {counts.length} 个桶中，负载因子 α = {total} /{' '}
          {counts.length} = {Number((total / counts.length).toFixed(3))}。
        </p>
      )}
      <div className="stt-buckets">
        {table.items.slice(0, 32).map((v, i) => {
          const bin = v.kind === 'ref' ? step.heap[v.heapId] : undefined;
          const n = bin?.totalLength ?? bin?.items?.length;
          return (
            <button
              type="button"
              key={i}
              className={n && n > 1 ? 'has-many' : ''}
              disabled={!bin}
              title={'查看 buckets[' + i + ']'}
              onClick={() => bin && nav.inspect(bin.id)}
            >
              <small>[{i}]</small>
              <b>{n ?? '–'}</b>
            </button>
          );
        })}
      </div>
      <small>
        数字为各桶的元素数，点击可查看键值。
        {table.items.length > 32 ? '只显示前 32 项。' : ''}
      </small>
      {crowded >= 0 && (
        <p>
          第 {crowded} 号桶已有 {counts[crowded]}{' '}
          项。下标一致时仍需比较键，才能找到对应的值。
        </p>
      )}
    </section>
  );
}

export function Lesson({
  ctx,
  nav,
  concepts,
  algorithm,
  detected,
  atBreakpoint,
}: Props & {
  detected: Record<string, DetectedStructure>;
  atBreakpoint: boolean;
}) {
  const { trace, index, focus, level, diff, lines } = ctx;
  const step = trace.steps[index];
  const range = focus?.kind === 'lines' ? focus : null;
  const line = range?.start ?? step.line;
  const end = range?.end ?? line;
  const active = concepts.filter((c) =>
    c.lines.some((n) => n >= line && n <= end),
  );
  const rows = snapshotChanges(
    trace.steps[index - 1],
    step,
    diff,
    trace.language,
  );
  const call = trace.callTree.nodes[step.callId];
  const message =
    step.event === 'return'
      ? '函数返回 · ' + step.funcName
      : step.event === 'finish' && trace.truncated
        ? '已到追踪上限。'
        : buildStepNarration(step, trace.language);
  const meaningful = step.event !== 'finish' || !!range;
  const first = active[0];
  return (
    <>
      <section className="stt-section">
        <div className="stt-split">
          <h4>
            {range
              ? '选中代码'
              : atBreakpoint
                ? '当前断点'
                : step.event === 'exception'
                  ? '异常位置'
                  : '当前执行'}
          </h4>
          {meaningful && <SourceLink ctx={ctx} nav={nav} line={line} />}
        </div>
        {meaningful && line > 0 && lines[line - 1] !== undefined && (
          <pre className="stt-statement">
            {clip(
              lines
                .slice(line - 1, Math.min(end, line + 9))
                .join('\n')
                .trim(),
              900,
            )}
            {end >= line + 10 ? '\n…' : ''}
          </pre>
        )}
        <p>{message}</p>
        {step.prevLine && (
          <div className="stt-split">
            <small>刚执行完</small>
            <SourceLink ctx={ctx} nav={nav} line={step.prevLine} />
          </div>
        )}
        {call && step.callId !== trace.callTree.rootId && (
          <button
            type="button"
            className="stt-link"
            onClick={() => nav.jump(call.entryStep)}
          >
            回到调用 · {clip(call.name + '(' + call.argsSummary + ')', 100)}
          </button>
        )}
        {step.frames.length > 1 && (
          <details className="stt-history">
            <summary>调用路径 · {step.frames.length} 个栈帧</summary>
            {step.frames.map((f) => {
              const node = trace.callTree.nodes[f.callId];
              return (
                <button
                  type="button"
                  className="stt-row"
                  key={f.id}
                  disabled={!node || node.entryStep > index}
                  onClick={() => node && nav.jump(node.entryStep)}
                >
                  <span>
                    {f.depth} {f.name}
                  </span>
                  <code>
                    {node ? clip(node.argsSummary || '无参数', 72) : '当前帧'}
                  </code>
                </button>
              );
            })}
          </details>
        )}
        {step.event === 'exception' && (
          <button
            type="button"
            className="stt-link"
            onClick={() =>
              nav.ask('请定位异常原因，解释涉及的变量并给出最小修复方案。')
            }
          >
            分析异常 ↗
          </button>
        )}
      </section>
      <Inspection
        ctx={ctx}
        nav={nav}
        detected={detected}
        key={focusTitle(focus)}
      />
      {first && meaningful && (
        <section className="stt-section">
          <h4>
            {first.title} <small>本地讲解</small>
          </h4>
          <p>{first.lessons[level]}</p>
          {active.length > 1 && (
            <div className="stt-tags">
              {active.slice(1, 4).map((c) => (
                <button
                  key={c.title}
                  className="stt-link"
                  type="button"
                  onClick={() =>
                    nav.ask('结合第 ' + line + ' 行深入讲讲' + c.title + '。')
                  }
                >
                  {c.title} ↗
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      {algorithm?.name === '链地址哈希表' && (
        <BucketDiagram ctx={ctx} nav={nav} />
      )}
      {(rows.length > 0 || !!step.stdoutDelta) && (
        <section className="stt-section">
          <h4>{index ? '上一步带来的变化' : '初始状态'}</h4>
          {rows.slice(0, 10).map((r, i) => (
            <button
              type="button"
              className="stt-row"
              key={i}
              onClick={() => nav.select(r.focus)}
            >
              <code>{r.name}</code>
              <code>{r.value}</code>
            </button>
          ))}
          {rows.length > 10 && (
            <small>其余 {rows.length - 10} 项请查看内存图。</small>
          )}
          {step.stdoutDelta && (
            <pre className="stt-statement">{clip(step.stdoutDelta, 360)}</pre>
          )}
        </section>
      )}
      <Complexity
        ctx={ctx}
        nav={nav}
        algorithm={algorithm}
        expanded={level === 'algorithm'}
      />
      <section className="stt-section">
        <h4>继续追问</h4>
        {[
          focus && focus.kind !== 'lines'
            ? '这个值从哪里来，为什么会变化？'
            : '这一步为什么这样写？',
          algorithm
            ? '请结合代码推导实际复杂度。'
            : '这段代码的边界条件是什么？',
        ].map((q) => (
          <button
            type="button"
            className="stt-link stt-prompt"
            key={q}
            onClick={() => nav.ask(q)}
          >
            {q} ↗
          </button>
        ))}
      </section>
    </>
  );
}
