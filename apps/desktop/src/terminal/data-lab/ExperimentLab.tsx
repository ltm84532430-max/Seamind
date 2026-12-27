import { useEffect, useRef, useState } from 'react';
import type { ExplorerProps } from './DataTools';
import type { Action, DataSource, Field } from './analysis';
import {
  defaults,
  taskNames,
  names,
  fmt,
  describe,
  problem,
  comparable,
  request,
  report,
  type Status,
  type History,
  type Experiment,
  type Summary,
  type ResultModel,
} from './experiments';
import { explain, openMath } from './experiment-links';
import ExperimentForm from './ExperimentForm';
import Results, { Loss } from './ExperimentResults';
import { LabCloseIcon, LabResetIcon } from '../CodeLabIcons';
import { PanelToggle } from './LabPanels';
import './experiment-lab.css';

type Props = ExplorerProps & {
  initialSide: 'history' | 'env';
  source?: DataSource;
  fields: Field[];
  actions: Action[];
  getKernel: () => Promise<string>;
  back: () => void;
  close: () => void;
};
const stateNames: Record<string, string> = {
  running: '运行中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
function errorText(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
export default function ExperimentLab({
  visible = true,
  afterInsert,
  initialSide,
  source,
  fields,
  actions,
  getKernel,
  back,
  close,
  insertPython,
  saveNote,
  provider,
  origin,
}: Props) {
  const [c, set] = useState(() => defaults(fields));
  const [history, setHistory] = useState<History>();
  const [kernel, setKernel] = useState('');
  const [page, setPage] = useState(0);
  const [left, setLeft] = useState(true);
  const [right, setRight] = useState(true);
  const [refresh, bump] = useState(0);
  const [id, select] = useState('');
  const [status, setStatus] = useState<Status>();
  const [run, setRun] = useState<Experiment>();
  const [baseline, pin] = useState<Experiment>();
  const [index, pick] = useState(0);
  const [layer, setLayer] = useState(0);
  const [m, detail] = useState<ResultModel>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [notice, info] = useState('');
  const [side, view] = useState<'history' | 'tutor' | 'env'>(initialSide);
  const [question, ask] = useState(
    '这个模型的结果说明什么？如何判断过拟合或数据泄漏？',
  );
  const [answer, reply] = useState('');
  const [talking, talk] = useState(false);
  const abort = useRef<AbortController | undefined>(undefined);
  const init = useRef(getKernel);
  function choose(newId: string) {
    if (newId === id) return;
    select(newId);
    setStatus(undefined);
    setRun(undefined);
    pick(0);
    detail(undefined);
    fail('');
    info('');
  }
  useEffect(() => {
    let live = true;
    init
      .current()
      .then((k) => {
        if (live) setKernel(k);
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!kernel) return;
    let live = true;
    request<History>(kernel, { op: 'history', offset: page * 20 })
      .then((data) => {
        if (!live) return;
        setHistory(data);
        if (page === 0)
          select(
            (current) =>
              current ||
              data.items.find((x) => x.state === 'running')?.id ||
              '',
          );
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [kernel, refresh, page]);
  // The worker keeps training when another editor tab has focus.
  const pausePolling = !visible && status?.state === 'running';
  useEffect(() => {
    if (pausePolling || !id || !kernel) return;
    let live = true,
      timer: number | undefined;
    async function poll() {
      try {
        const s = await request<Status>(kernel, { op: 'status', id });
        if (!live) return;
        setStatus(s);
        if (s.state === 'running') {
          timer = window.setTimeout(poll, 1500);
          return;
        }
        setHistory(
          (h) =>
            h && {
              ...h,
              items: h.items.map((item) =>
                item.id === id ? { ...item, state: s.state } : item,
              ),
            },
        );
        if (s.state === 'done') {
          const summary = await request<Summary>(kernel, { op: 'detail', id });
          if (!live) return;
          pick(
            Math.max(
              0,
              summary.models.findIndex((model) => model.test),
            ),
          );
          setRun({ summary, status: s });
        }
      } catch (e) {
        if (live) fail(errorText(e));
      }
    }
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [kernel, id, refresh, pausePolling]);
  useEffect(() => {
    detail(undefined);
    setLayer(0);
    reply('');
    talk(false);
    let live = true;
    if (run)
      request<ResultModel>(kernel, { op: 'detail', id: run.status.id, index })
        .then((v) => {
          if (live) detail(v);
        })
        .catch((e) => {
          if (live) fail(errorText(e));
        });
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, [kernel, run, index]);
  const problemText = !source
    ? '先在数据探索器中选择文件或变量。'
    : !history
      ? '正在读取 Python 环境…'
      : problem(c, fields, actions, history.versions);
  const running = status?.state === 'running';
  async function action(fn: () => Promise<void>) {
    if (busy) return;
    fail('');
    info('');
    wait(true);
    try {
      await fn();
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  function start() {
    if (problemText || busy || running) return;
    void action(async () => {
      const next = await request<{ id: string }>(kernel, {
        op: 'start',
        source,
        config: c,
        actions,
        origin,
      });
      choose(next.id);
      view('history');
      setPage(0);
      bump((n) => n + 1);
    });
  }
  function copy(text: string) {
    void action(async () => {
      await navigator.clipboard.writeText(text);
      info('已复制');
    });
  }
  function code() {
    void action(async () => {
      const src = await request<string>(kernel, { op: 'recipe', id });
      if (insertPython) {
        insertPython(src);
        (afterInsert ?? close)();
      } else {
        await navigator.clipboard.writeText(src);
        info('复现代码已复制');
      }
    });
  }
  async function tutor() {
    if (!m || !provider || !run || !question.trim()) return;
    const ctl = new AbortController();
    abort.current = ctl;
    talk(true);
    fail('');
    try {
      const text = await explain(provider, run, m, layer, question, ctl.signal);
      if (!ctl.signal.aborted) reply(text);
    } catch (e) {
      if (!ctl.signal.aborted) fail(errorText(e));
    } finally {
      if (abort.current === ctl) talk(false);
    }
  }
  const same = run && baseline && comparable(run, baseline);
  const snap = status?.request;
  const compatible =
    source &&
    snap &&
    source.name === snap.source.name &&
    source.path === snap.source.path &&
    source.kind === snap.source.kind &&
    JSON.stringify(actions) === JSON.stringify(snap.actions);
  const pending = busy || !kernel;
  return (
    <section
      className="dl-dialog dl-docked ml-dialog"
      aria-label="模型实验"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) back();
      }}
    >
      <header className="dl-toolbar">
        <PanelToggle
          side="left"
          label="实验配置"
          shown={left}
          toggle={() => setLeft(!left)}
        />
        <button onClick={back}>‹ 数据探索器</button>
        <strong>模型实验</strong>
        <span className="dl-meta" title={source?.path ?? source?.name}>
          {source?.name ?? '实验档案'}
        </span>
        <span className="dl-push" role="status" title={notice}>
          {busy ? '处理中…' : notice}
        </span>
        <button
          onClick={() => {
            setRight(true);
            view('env');
          }}
          title="查看 Python 环境"
        >
          {history?.versions.python
            ? 'Python ' + history.versions.python
            : '环境'}
        </button>
        <PanelToggle
          side="right"
          label="实验侧栏"
          shown={right}
          toggle={() => setRight(!right)}
        />
        <button className="dl-icon" aria-label="关闭模型实验" onClick={back}>
          <LabCloseIcon />
        </button>
      </header>
      {error && (
        <div role="alert" className="dl-error">
          {error}
          <button onClick={() => fail('')}>关闭</button>
        </div>
      )}
      <div className="ml-body" data-left={left} data-right={right}>
        <aside className="ml-config">
          <div className="ml-scroll">
            <div className="dl-line">
              <b>新实验</b>
              {source && (
                <button
                  className="dl-push"
                  onClick={() => set(defaults(fields))}
                >
                  重置
                </button>
              )}
            </div>
            {source ? (
              <ExperimentForm
                c={c}
                fields={fields}
                set={set}
                history={history}
              />
            ) : (
              <button onClick={back}>选择数据</button>
            )}
          </div>
          <div className="ml-launch">
            {problemText && <small>{problemText}</small>}
            <button
              className="dl-primary"
              disabled={pending || running || !!problemText}
              onClick={start}
            >
              {running
                ? '正在运行'
                : c.task === 'series'
                  ? '开始分析'
                  : '开始训练'}
            </button>
          </div>
        </aside>
        <main className="ml-scroll" key={id}>
          {!id ? (
            <div className="ml-empty">
              <strong>从数据开始一次实验</strong>
              <p>在左侧选择任务、特征和模型，或从右侧查看历史结果。</p>
              <small>
                训练在独立进程中执行，关闭面板后可以继续。在历史记录中重新打开即可查看进度。
              </small>
            </div>
          ) : !status ? (
            <p>读取实验…</p>
          ) : (
            <>
              <div className="dl-line">
                <strong>
                  {snap
                    ? snap.source.name + ' · ' + taskNames[snap.config.task]
                    : '模型实验'}
                </strong>
                <code>{id.slice(0, 8)}</code>
                <span
                  className="dl-push ml-state"
                  data-state={status.state}
                  role="status"
                >
                  {stateNames[status.state]}
                  {running && status.message ? ' · ' + status.message : ''}
                </span>
                {running && (
                  <button
                    disabled={pending}
                    onClick={() =>
                      void action(async () => {
                        await request(kernel, { op: 'cancel', id });
                        info('已请求取消');
                      })
                    }
                  >
                    停止
                  </button>
                )}
              </div>
              {!running && status.state !== 'done' && (
                <div className="dl-error">{status.message}</div>
              )}
              {running && status.progress.curve && (
                <Loss curve={status.progress.curve} />
              )}
              {running && status.progress.trials && (
                <small>
                  {status.progress.trials
                    .map((t) => fmt(t.value) + ' → ' + fmt(t.loss))
                    .join(' ')}
                </small>
              )}
              {snap && (
                <details>
                  <summary>
                    实验配置 · {snap.config.features.length} 个输入字段 ·{' '}
                    {snap.config.models.map((k) => names[k]).join(' / ')}
                  </summary>
                  <p>{snap.origin}</p>
                  <p>数据源 {snap.source.path ?? snap.source.name}</p>
                  <p>实验目录 {status.folder}</p>
                  <p>{describe(snap.versions)}</p>
                  <pre>
                    {JSON.stringify(
                      { config: snap.config, actions: snap.actions },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              )}
              <div className="dl-line">
                <button
                  disabled={!snap || !compatible}
                  title={
                    compatible
                      ? '恢复到左侧，不自动运行'
                      : '请先打开相同数据并使用相同的清洗步骤'
                  }
                  onClick={() => {
                    if (snap) {
                      setLeft(true);
                      set(snap.config);
                      info('已恢复配置，点击开始以重跑');
                    }
                  }}
                >
                  恢复参数
                </button>
                <button disabled={pending} onClick={code}>
                  {insertPython ? '插入复现代码' : '复制复现代码'}
                </button>
                <button onClick={() => copy(status.folder)}>复制目录</button>
                {run && m && (
                  <>
                    <button onClick={() => copy(report(run, m, answer))}>
                      复制报告
                    </button>
                    {saveNote && (
                      <button
                        disabled={pending}
                        onClick={() =>
                          void action(async () => {
                            if (
                              await saveNote(
                                '模型实验 · ' +
                                  status.request.source.name +
                                  ' ' +
                                  id.slice(0, 8),
                                report(run, m, answer),
                              )
                            )
                              info('报告已存入知识库');
                            else fail('报告未保存');
                          })
                        }
                      >
                        存入知识库
                      </button>
                    )}
                  </>
                )}
              </div>

              {run && (
                <>
                  <small>
                    版本 {run.summary.version.slice(0, 12)} ·{' '}
                    {['series', 'unsupervised'].includes(
                      run.status.request.config.task,
                    )
                      ? '观测 ' + run.summary.counts[0]
                      : '训练 / 验证 / 测试 ' +
                        run.summary.counts.join(' / ') +
                        ' · 缺失目标剔除 ' +
                        run.summary.dropped}
                    {' · '}耗时 {fmt(run.summary.seconds)} s
                    {run.summary.peakMB != null
                      ? ' · 峰值 ' +
                        fmt(run.summary.peakMB) +
                        ' MB · CPU ' +
                        fmt(run.summary.cpuSeconds) +
                        ' s'
                      : ''}
                  </small>
                  <div className="dl-line">
                    <b>
                      {['series', 'unsupervised'].includes(
                        run.status.request.config.task,
                      )
                        ? '分析结果'
                        : '验证集对比'}
                    </b>
                    {!['series', 'unsupervised'].includes(
                      run.status.request.config.task,
                    ) && (
                      <button
                        className="dl-push"
                        aria-pressed={baseline?.status.id === id}
                        onClick={() =>
                          pin(baseline?.status.id === id ? undefined : run)
                        }
                      >
                        对比基准
                      </button>
                    )}
                  </div>
                  {baseline && baseline.status.id !== id && (
                    <small>
                      基准 {baseline.status.id.slice(0, 8)} ·{' '}
                      {same
                        ? '显示同模型验证指标差值'
                        : '数据版本、任务或切分不一致，已跳过对比'}{' '}
                      <button onClick={() => pin(undefined)}>取消对比</button>
                    </small>
                  )}
                  <div className="ml-ranks">
                    {run.summary.models.map((r, i) => {
                      const prev = same
                        ? baseline?.summary.models.find((z) => z.key === r.key)
                        : undefined;
                      const diffs = Object.entries(r.metrics ?? {}).flatMap(
                        ([key, v]) => {
                          const p = prev?.metrics?.[key];
                          return p != null && v != null
                            ? [key + ' ' + (v > p ? '+' : '') + fmt(v - p)]
                            : [];
                        },
                      );
                      return (
                        <button
                          key={r.key}
                          aria-pressed={index === i}
                          onClick={() => pick(i)}
                        >
                          <b>
                            {names[r.key]}
                            {r.test ? ' · 优选' : ''}
                          </b>
                          <span>{r.error ?? describe(r.metrics)}</span>
                          <small>
                            {describe(r.params)}{' '}
                            {r.seconds != null && fmt(r.seconds) + ' s'}
                          </small>
                          {!!diffs.length && baseline?.status.id !== id && (
                            <small>Δ {diffs.join(' · ')}</small>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {m && (
                    <>
                      <div className="dl-line">
                        <strong>{names[m.key]}</strong>
                        <button
                          className="dl-push"
                          onClick={() => {
                            setRight(true);
                            view('tutor');
                          }}
                        >
                          Agent 讲解
                        </button>
                        {m.fit && m.surface && (
                          <button
                            disabled={pending}
                            onClick={() =>
                              void action(async () => {
                                await openMath(run, m, true);
                                close();
                              })
                            }
                          >
                            Math 工坊 · 拟合曲线
                          </button>
                        )}
                        {!m.error && (
                          <button
                            disabled={pending}
                            onClick={() =>
                              void action(async () => {
                                await openMath(run, m);
                                close();
                              })
                            }
                          >
                            {m.surface
                              ? 'Math 工坊 · 校准损失'
                              : 'Math 工坊 · 图形'}
                          </button>
                        )}
                      </div>
                      <Results
                        key={m.key}
                        m={m}
                        layer={layer}
                        setLayer={(i) => {
                          setLayer(i);
                          abort.current?.abort();
                          reply('');
                        }}
                      />
                    </>
                  )}
                </>
              )}
            </>
          )}
        </main>
        <aside className="ml-scroll ml-side">
          <div className="dl-switch ml-nav" role="group" aria-label="实验侧栏">
            {(['history', 'tutor', 'env'] as const).map((v, i) => (
              <button key={v} aria-pressed={side === v} onClick={() => view(v)}>
                {['实验记录', 'Agent', '环境'][i]}
              </button>
            ))}
          </div>
          {side === 'history' ? (
            <>
              <div className="dl-line">
                <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
                  ‹
                </button>
                第 {page + 1} 页
                <button
                  disabled={!history?.more}
                  onClick={() => setPage((p) => p + 1)}
                >
                  ›
                </button>
                <button
                  className="dl-push dl-icon"
                  title="刷新实验记录"
                  aria-label="刷新实验记录"
                  onClick={() => bump((n) => n + 1)}
                >
                  <LabResetIcon size={14} />
                </button>
              </div>
              {history?.items.map((item) => (
                <button
                  className="ml-history"
                  key={item.id}
                  aria-pressed={item.id === id}
                  onClick={() => choose(item.id)}
                >
                  <b title={item.name}>{item.name}</b>
                  <span className="ml-state" data-state={item.state}>
                    {stateNames[item.state]}
                  </span>
                  <small className="ml-models" title={String(item.models)}>
                    {taskNames[item.task]} · {item.models}
                  </small>
                  <small title={new Date(item.created * 1000).toLocaleString()}>
                    {new Date(item.created * 1000).toLocaleString()}
                  </small>
                  <small title={item.id}>{item.id.slice(0, 8)}</small>
                </button>
              ))}
              {!history?.items.length && <small>暂无本地实验记录</small>}
            </>
          ) : side === 'env' ? (
            <>
              <b>当前解释器</b>
              <small className="ml-executable">{history?.executable}</small>
              <button onClick={() => bump((n) => n + 1)}>重新检测依赖</button>
              {Object.entries(history?.versions ?? {}).map(([name, v]) => (
                <div className="dl-line" key={name}>
                  <span>{name}</span>
                  <span className="dl-push">
                    {v ?? (
                      <button
                        title="复制安装命令，不自动安装"
                        onClick={() =>
                          copy(
                            '& "' +
                              history?.executable +
                              '" -X utf8 -m pip install ' +
                              name,
                          )
                        }
                      >
                        缺包 · 复制命令
                      </button>
                    )}
                  </span>
                </div>
              ))}
              <small>
                按需在 PowerShell 执行复制的命令。PyTorch
                默认安装版本取决于环境。
              </small>
            </>
          ) : (
            <>
              <b>只读实验讲解</b>
              {!provider && <small>请先配置模型服务。</small>}
              {!m && <small>请先打开一条已完成的实验记录。</small>}
              {m && (
                <strong>
                  {names[m.key]} {m.layers?.[layer]?.name}
                </strong>
              )}
              <small>
                发送问题和实验指标、模型参数及当前层统计，不附带原始样本或文件路径。
              </small>
              <textarea
                value={question}
                rows={4}
                maxLength={2000}
                onChange={(e) => ask(e.target.value)}
              />
              {talking ? (
                <button onClick={() => abort.current?.abort()}>停止讲解</button>
              ) : (
                <button
                  disabled={!provider || !m || !!m.error || !question.trim()}
                  className="dl-primary"
                  onClick={() => void tutor()}
                >
                  发送问题
                </button>
              )}
              {answer && (
                <>
                  <div className="ml-reply">{answer}</div>
                  <button onClick={() => copy(answer)}>复制讲解</button>
                  <small>保存实验报告时会附上这段讲解。</small>
                </>
              )}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
