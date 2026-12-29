import { useEffect, useRef, type ComponentType } from 'react';
import { type LabScene, type LabWidget, labWidgets } from './doc-lab-model';
import { LabIcon } from './LabIcon';

interface WidgetProps {
  scene: LabScene;
  index: number;
  onSeek: (step: number) => void;
  quiz?: boolean;
}

function useFollow(
  index: number | undefined,
  verticalOnly = false,
  fallback?: number,
) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    const current =
      root?.querySelector<HTMLElement>('[aria-current=true]') ??
      (fallback === undefined ? null : root?.children.item(fallback));
    if (!root || !current) return;
    const box = current.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    if (!verticalOnly && (box.left < bounds.left || box.right > bounds.right))
      root.scrollLeft +=
        box.left - bounds.left + (box.width - root.clientWidth) / 2;
    if (box.top < bounds.top || box.bottom > bounds.bottom)
      root.scrollTop +=
        box.top - bounds.top + (box.height - root.clientHeight) / 2;
  }, [index, verticalOnly, fallback]);
  return ref;
}

function Collection({
  scene,
  index,
  onSeek,
  kind,
  loop = false,
}: WidgetProps & {
  kind: 'sequence' | 'linked' | 'stack' | 'bars';
  loop?: boolean;
}) {
  const step = scene.steps[index];
  const items = step.items ?? scene.items;
  // Before iter() and after exhaustion there is no active element.
  const strip = useFollow(
    step.cursor,
    false,
    index === 0 ? 0 : loop ? items.length - 1 : undefined,
  );
  const bars = kind === 'bars';
  const max = bars ? Math.max(0, ...items.map(Number)) : 0;
  const min = bars ? Math.min(0, ...items.map(Number)) : 0;
  const magnitude = Math.max(max, -min) || 1;
  const scale = 100 / (max / magnitude - min / magnitude || 1);
  const zero = (-min / magnitude) * scale;
  const visited = new Set(scene.steps.slice(0, index).map((s) => s.cursor));
  if (!items.length)
    return (
      <div className="lab-hint">
        {kind === 'stack' ? '空栈' : '当前序列为空'}
      </div>
    );
  return (
    <div
      className={'lab-items lab-' + kind}
      ref={strip}
      role="group"
      aria-label={labWidgets[kind]}
    >
      {items.map((value, i) => {
        const at = scene.steps.findIndex(
          (s) => s.cursor === i && (s.items ?? scene.items)[i] === value,
        );
        const active = step.cursor === i;
        const done = !active && visited.has(i);
        const height = bars ? (Number(value) / magnitude) * scale : 0;
        return (
          <button
            key={i}
            type="button"
            aria-current={active}
            className={done ? 'is-past' : ''}
            disabled={at < 0}
            onClick={() => onSeek(at)}
            title={value + (at >= 0 ? ' · 跳到第 ' + (at + 1) + ' 步' : '')}
          >
            {bars ? (
              <>
                <small>{value}</small>
                <span className="lab-plot">
                  <i style={{ bottom: zero + '%' }} />
                  <b
                    style={{
                      bottom: Math.max(0, zero + Math.min(0, height)) + '%',
                      height: Math.abs(height) + '%',
                    }}
                  />
                </span>
              </>
            ) : (
              <>
                <span className="lab-pointer">
                  {active ? (loop ? 'x' : '↓') : null}
                </span>
                <b>
                  <span>{value}</span>
                  {done && loop && <LabIcon name="success" />}
                </b>
              </>
            )}
            <small>
              {kind === 'stack' && i === items.length - 1 ? '栈顶 · ' : ''}[{i}]
            </small>
          </button>
        );
      })}
    </div>
  );
}

function Flow({ scene, index, onSeek, quiz }: WidgetProps) {
  const ref = useFollow(index);
  return (
    <div className="lab-flow" ref={ref} aria-label="步骤路径">
      {scene.steps.slice(0, quiz ? index + 1 : undefined).map((s, i) => (
        <button
          type="button"
          key={i}
          aria-current={i === index}
          onClick={() => onSeek(i)}
          title={s.title}
        >
          <small>{i + 1}</small>
          <span>{s.title}</span>
        </button>
      ))}
    </div>
  );
}
function Table({ scene, index, onSeek, quiz }: WidgetProps) {
  const ref = useFollow(index, true);
  const steps = quiz ? scene.steps.slice(0, index + 1) : scene.steps;
  const columns = Array.from(
    new Set(steps.flatMap((step) => Object.keys(step.vars))),
  );
  return (
    <div ref={ref} className="lab-matrix">
      <table aria-label="各步状态对照">
        <thead>
          <tr>
            <th>步骤</th>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {steps.map((s, i) => (
            <tr key={i} aria-current={i === index}>
              <th>
                <button type="button" onClick={() => onSeek(i)}>
                  {i + 1} · {s.title}
                </button>
              </th>
              {columns.map((c) => (
                <td key={c}>{Object.hasOwn(s.vars, c) ? s.vars[c] : '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const renderers: Record<LabWidget, ComponentType<WidgetProps>> = {
  sequence: (p) => <Collection {...p} kind="sequence" />,
  linked: (p) => <Collection {...p} kind="linked" />,
  stack: (p) => <Collection {...p} kind="stack" />,
  bars: (p) => <Collection {...p} kind="bars" />,
  flow: Flow,
  table: Table,
};

function LoopDecision({
  scene,
  index,
  filter,
  onJump,
  quiz,
}: WidgetProps & { filter: boolean; onJump: (key: string) => void }) {
  const step = scene.steps[index];
  const { anchor, vars } = step;
  const result = vars[filter ? 'x < target' : 'x == target'];
  const finished = anchor === 'else' || anchor === 'StopIteration';
  const start = anchor === 'iter';
  const rows = filter
    ? [
        ['跳过本轮', 'continue', 'continue'],
        ['保留并输出', 'print', 'print'],
        ['遍历完成', '结束', 'StopIteration'],
      ]
    : [
        ['继续取值', 'next()', 'next'],
        ['命中退出', 'break', 'break'],
        ['自然结束', 'else', 'else'],
      ];
  const route = finished
    ? 2
    : result === '—'
      ? -1
      : filter
        ? result === 'True'
          ? 0
          : 1
        : result === 'True'
          ? 1
          : 0;
  const active = quiz ? -1 : route;
  return (
    <div className="lab-decision">
      <button
        type="button"
        className="lab-condition"
        onClick={() => onJump(start ? 'iter' : 'if')}
        title={start ? '创建迭代器' : '跳到条件判断'}
      >
        <small>{start ? '准备遍历' : finished ? '遍历结束' : '条件判断'}</small>
        <code>
          {start
            ? 'iter(records)'
            : finished
              ? 'StopIteration'
              : vars.x + (filter ? ' < ' : ' == ') + vars.target}
        </code>
        <span data-result={result}>
          {start
            ? '就绪'
            : finished
              ? '已耗尽'
              : result === '—'
                ? '待判断'
                : result}
        </span>
      </button>
      <svg viewBox="0 0 64 120" preserveAspectRatio="none" aria-hidden="true">
        {rows.map((row, i) => {
          const y = 18 + 42 * i;
          return (
            <path
              key={row[2]}
              className={active === i ? 'is-active' : ''}
              d={
                'M0 60 H21 Q32 60 32 ' +
                (i * 10 + 50) +
                ' V' +
                (y + (1 - i) * 10) +
                ' Q32 ' +
                y +
                ' 43 ' +
                y +
                ' H61 M55 ' +
                (y - 5) +
                ' l6 5 -6 5'
              }
            />
          );
        })}
      </svg>
      <div className="lab-routes">
        {rows.map(([label, code, key], i) => (
          <button
            type="button"
            key={key}
            aria-current={active === i}
            onClick={() => onJump(key)}
          >
            <LabIcon name={i === 0 ? 'repeat' : i === 1 ? 'exit' : 'end'} />
            {label}
            <code>{code}</code>
          </button>
        ))}
      </div>
    </div>
  );
}

export function LabWidgets({
  loop,
  onJump,
  ...props
}: WidgetProps & {
  loop?: 'search' | 'filter';
  onJump?: (key: string) => void;
}) {
  if (loop)
    return (
      <div className={'lab-stage' + (onJump ? ' has-branch' : '')}>
        <Collection {...props} kind="sequence" loop />
        {onJump && (
          <LoopDecision {...props} filter={loop === 'filter'} onJump={onJump} />
        )}
      </div>
    );
  const { scene } = props;
  const widgets: LabWidget[] = scene.widgets ?? [
    scene.items.length ? 'sequence' : 'flow',
  ];
  return (
    <div className={'lab-stage' + (widgets.length > 1 ? ' is-pair' : '')}>
      {widgets.map((id) => {
        const Widget = renderers[id];
        return (
          <div key={id} className="lab-widget">
            <Widget {...props} />
          </div>
        );
      })}
    </div>
  );
}

const tokenPattern =
  /(#.*|\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:for|while|in|of|do|if|elif|else|break|continue|def|class|function|return|yield|let|const|var|import|from|as|True|False|None|null|SELECT|JOIN|WHERE|GROUP|ORDER|BY|LIMIT|ON|AND|OR|AS|FROM)\b|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*(?=\())/gi;
export function highlightLabLine(line: string) {
  return (line || ' ').split(tokenPattern).map((part, i, parts) => {
    if (!(i % 2)) return part;
    const tone = /^#|^\/\//.test(part)
      ? 'comment'
      : /^['"]/.test(part)
        ? 'string'
        : /^\d/.test(part)
          ? 'number'
          : parts[i + 1]?.startsWith('(')
            ? 'call'
            : 'keyword';
    return (
      <span key={i} className={'lab-tok-' + tone}>
        {part}
      </span>
    );
  });
}
