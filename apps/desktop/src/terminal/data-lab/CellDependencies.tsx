import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CodeLabCell } from '../terminal-codelab-model';
import {
  createDependencyAnalyzer,
  affected,
  automaticQueue,
  type DependencyNode,
} from './cell-graph';
import './data-lab.css';

interface Props {
  panel: HTMLDivElement | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  cells: CodeLabCell[];
  readCells: () => CodeLabCell[];
  busy: boolean;
  active: boolean;
  identity: string;
  className: string;
  run: (id: string) => Promise<boolean>;
  focus: (id: string) => void;
}
const modes = { manual: '手动', smart: '智能', auto: '自动' };
function sameProgram(a: CodeLabCell, b: CodeLabCell) {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.language === b.language &&
    a.source === b.source &&
    a.sqlConnectionId === b.sqlConnectionId &&
    a.sqlResultVar === b.sqlResultVar
  );
}
export function CellDependencies(props: Props) {
  return <DependencyControl key={props.identity} {...props} />;
}
function DependencyControl(props: Props) {
  const [mode, setMode] = useState<keyof typeof modes>('smart');
  const { open, setOpen, panel } = props;
  const [selected, setSelected] = useState('');
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState('');
  const current = useRef(props);
  current.current = props;
  const lock = useRef(false),
    cancel = useRef(false);
  const analyze = useMemo(createDependencyAnalyzer, []);
  const nodes = useMemo(
    () =>
      props.active && (mode !== 'manual' || open) ? analyze(props.cells) : [],
    [props.cells, props.active, analyze, mode, open],
  );
  const stale = nodes.filter((n) => n.stale);
  const plan = selected ? affected(nodes, new Set([selected])) : stale;
  const pending = useRef(new Set<string>());
  const prior = useRef(props.cells);

  useEffect(
    () => () => {
      cancel.current = true;
    },
    [],
  );

  async function execute(queue: DependencyNode[]) {
    if (!queue.length || lock.current || current.current.busy) return;
    lock.current = true;
    cancel.current = false;
    setRunning(true);
    const snapshot = current.current.cells;
    try {
      for (const { cell, index } of queue) {
        const now = current.current;
        const live = now.readCells();
        if (
          cancel.current ||
          !now.active ||
          live.length !== snapshot.length ||
          live.some((c, i) => !sameProgram(c, snapshot[i]))
        ) {
          setNotice('内容或工作区已改变，执行队列已停止');
          return;
        }
        setNotice('正在执行第 ' + (index + 1) + ' 格');
        if (!(await now.run(cell.id))) {
          setNotice('第 ' + (index + 1) + ' 格未成功，已停止后续执行');
          return;
        }
      }
      setNotice('已更新 ' + queue.length + ' 格');
    } catch (e) {
      setNotice(String(e));
    } finally {
      lock.current = false;
      setRunning(false);
    }
  }

  useEffect(() => {
    const previous = prior.current;
    prior.current = props.cells;
    if (mode !== 'auto' || !props.active) {
      pending.current.clear();
      return;
    }
    // Only edits to existing code trigger execution. Opening/importing a notebook never runs it.
    if (
      previous.length !== props.cells.length ||
      previous.some((c, i) => c.id !== props.cells[i].id)
    ) {
      pending.current.clear();
      return;
    }
    for (const n of nodes)
      if (n.automatic && previous[n.index].source !== n.cell.source)
        pending.current.add(n.cell.id);
    if (running || props.busy || !pending.current.size) return;
    const timer = window.setTimeout(() => {
      const queue = automaticQueue(nodes, pending.current);
      pending.current.clear();
      if (queue.length) void execute(queue);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [mode, props.cells, props.active, props.busy, running, nodes]);

  const blocked = props.busy || running;
  return (
    <>
      <button
        type="button"
        className={props.className + (open ? ' is-active' : '')}
        aria-pressed={open}
        onClick={() => {
          setOpen(!open);
          setSelected('');
        }}
        title={notice || '查看单元格上游依赖，按需更新下游结果'}
      >
        依赖{mode === 'auto' ? ' · 自动' : ''}
        {stale.length ? ' ' + stale.length : ''}
      </button>
      {open &&
        panel &&
        createPortal(
          <section
            className="dl-dialog dl-docked dl-deps"
            aria-label="单元格依赖"
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape' && !e.nativeEvent.isComposing)
                setOpen(false);
            }}
          >
            <header>
              <strong>单元格依赖</strong>
              {(Object.keys(modes) as (keyof typeof modes)[]).map((k) => (
                <button
                  key={k}
                  disabled={blocked}
                  aria-pressed={mode === k}
                  onClick={() => setMode(k)}
                >
                  {modes[k]}
                </button>
              ))}
              <button
                className="dl-push"
                aria-label="关闭"
                onClick={() => setOpen(false)}
              >
                ✕
              </button>
            </header>
            <div className="dl-dep-intro">
              {mode === 'auto'
                ? '只自动更新本次编辑触发的简单 Python 数值赋值及算术下游。函数调用、读写、训练和 SQL 均需手动确认。'
                : mode === 'manual'
                  ? '保留原有逐格执行方式。选择智能模式可按依赖更新。'
                  : '选择一个起点可查看受影响的下游和需要补跑的上游。修改不会自动执行。'}
              <small>
                按文档顺序推断变量和共享表引用。动态赋值、跨内核状态和原地修改可能无法识别。请核对执行清单。
              </small>
            </div>
            <div className="dl-scroll">
              <table>
                <thead>
                  <tr>
                    <th>起点</th>
                    <th>单元格</th>
                    <th>直接上游</th>
                    <th>状态</th>
                    <th>本次执行</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((n) => (
                    <tr key={n.cell.id}>
                      <th>
                        <button
                          disabled={blocked}
                          aria-pressed={selected === n.cell.id}
                          onClick={() => setSelected(n.cell.id)}
                        >
                          #{n.index + 1}
                        </button>
                      </th>
                      <td title={n.cell.source}>
                        <button
                          onClick={() => {
                            props.focus(n.cell.id);
                            setOpen(false);
                          }}
                        >
                          {n.outputs.join(', ') || n.cell.language}
                        </button>
                        <small>{n.cell.source.slice(0, 100)}</small>
                      </td>
                      <td>
                        {n.parents
                          .map((p) => '#' + (p.index + 1))
                          .join(' · ') || '—'}
                      </td>
                      <td>
                        {n.cell.status === 'error'
                          ? '失败'
                          : n.stale
                            ? '待更新'
                            : '已运行'}
                      </td>
                      <td>
                        {mode !== 'manual' && plan.includes(n)
                          ? n.automatic
                            ? '算术'
                            : '需确认'
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!nodes.length && <p>暂无代码格</p>}
            </div>
            <header>
              <span role="status">{notice || stale.length + ' 格待更新'}</span>
              {running ? (
                <button
                  className="dl-push"
                  onClick={() => {
                    cancel.current = true;
                  }}
                >
                  当前格后停止
                </button>
              ) : (
                mode !== 'manual' && (
                  <>
                    <button
                      disabled={blocked}
                      className="dl-push"
                      onClick={() => setSelected('')}
                    >
                      全部待更新
                    </button>
                    <button
                      className="dl-primary"
                      disabled={blocked || !plan.length}
                      onClick={() => void execute(plan)}
                    >
                      确认运行 {plan.length} 格
                    </button>
                  </>
                )
              )}
            </header>
          </section>,
          panel,
        )}
    </>
  );
}
