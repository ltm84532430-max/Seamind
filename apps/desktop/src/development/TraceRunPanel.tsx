import { useEffect, useMemo, useState } from 'react';
import {
  developmentApi,
  type DevelopmentRun,
  type DevelopmentRunDetails,
} from './development-api';
import { compareTraces, readTrace, type TraceCall } from './trace-model';
import {
  NotebookRunComparison,
  NotebookRunPanel,
  readNotebookReport,
} from './NotebookRunPanel';
import { notebookError } from '../terminal/codelab-performance';
import { CodePreview } from './CodePreview';
import { DevelopmentFileIcon } from './DevelopmentFileIcon';

export const TRACE_TOOL_LABEL: Record<DevelopmentRun['tool'], string> = {
  viztracer: 'VizTracer',
  appmap: 'AppMap',
  notebook: '实验本性能录制',
  jaeger: 'Jaeger',
  otlp: 'OpenTelemetry',
};
export const RUN_STATUS: Record<DevelopmentRun['status'], string> = {
  success: '完成',
  failed: '失败',
  interrupted: '中止',
  imported: '已导入',
};

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
export const formatRunDate = (time: number) => dateTime.format(time);

function duration(value: number | null) {
  if (value === null) return '—';
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${value.toFixed(value < 1 ? 3 : 2)} ms`;
}

function useRunDetails(id: string) {
  const [loaded, setLoaded] = useState<{
    id: string;
    details: DevelopmentRunDetails | null;
    error: string;
  }>();
  useEffect(() => {
    if (!id) return;
    let current = true;
    void developmentApi.readRun(id).then(
      (details) => {
        if (current) setLoaded({ id, details, error: '' });
      },
      (error: unknown) => {
        if (current) setLoaded({ id, details: null, error: String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [id]);
  return loaded?.id === id ? loaded : null;
}

function comparablePath(path: string) {
  const cleaned = path.replace(/\\/g, '/').replace(/^\/\/\?\//, '');
  return /^[a-z]:\//i.test(cleaned) ? cleaned.toLowerCase() : cleaned;
}

function resolveCallPath(sourceRoot: string, path: string) {
  const root = comparablePath(sourceRoot).replace(/\/$/, '');
  const candidate = comparablePath(path);
  if (candidate.startsWith(`${root}/`))
    return path.replace(/\\/g, '/').slice(root.length + 1);
  if (/^([a-z]:|\/|<)/i.test(candidate)) return null;
  return candidate
    .split('/')
    .every((part) => part && part !== '.' && part !== '..')
    ? path
    : null;
}

function TraceInspector({
  selected,
  run,
  details,
  projectRoot,
}: {
  selected: TraceCall;
  run: DevelopmentRun;
  details: DevelopmentRunDetails;
  projectRoot: string;
}) {
  const root = run.sourceRoot || projectRoot;
  const path =
    selected.path && root ? resolveCallPath(root, selected.path) : null;
  const entry =
    selected.path &&
    details.source &&
    ((run.sourcePath &&
      path &&
      comparablePath(path) === comparablePath(run.sourcePath)) ||
      (!run.sourcePath && /(^|[/\\])editor-cell\.py$/.test(selected.path)));
  const [source, setSource] = useState<{
    path: string;
    root: string;
    text: string | null;
  }>();

  useEffect(() => {
    if (!path || !root || entry) return;
    let current = true;
    void developmentApi.readFile(root, path).then(
      (text) => {
        if (current) setSource({ path, root, text });
      },
      () => {
        if (current) setSource({ path, root, text: null });
      },
    );
    return () => {
      current = false;
    };
  }, [path, root, entry]);
  const text = entry
    ? details.source
    : source?.path === path && source?.root === root
      ? source?.text
      : null;

  return (
    <aside className="dev-inspector">
      <div className="dev-section-title">调用详情</div>
      <strong className="dev-inspector-name">{selected.name}</strong>
      <dl>
        <dt>线程</dt>
        <dd>{selected.lane}</dd>
        <dt>耗时</dt>
        <dd>{duration(selected.durationMs)}</dd>
        {selected.error && (
          <>
            <dt>异常</dt>
            <dd className="dev-negative">{selected.error}</dd>
          </>
        )}
        <dt>源码</dt>
        <dd>
          {selected.path
            ? `${selected.path}${selected.line ? `:${selected.line}` : ''}`
            : '报告无源码位置'}
        </dd>
      </dl>
      {text !== null && text !== undefined && (
        <>
          <div className="dev-subhead">
            {entry ? '运行时源码快照' : '本地源码'}
          </div>
          <CodePreview text={text} line={selected.line} />
        </>
      )}
    </aside>
  );
}

export function TraceRunPanel({
  run,
  projectRoot,
  onUseAsBaseline,
}: {
  run: DevelopmentRun;
  projectRoot: string;
  onUseAsBaseline: () => void;
}) {
  const loaded = useRunDetails(run.id);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filter, setFilter] = useState('');
  const [order, setOrder] = useState<'tree' | 'time'>('tree');
  const [limit, setLimit] = useState(150);
  const trace = useMemo(
    () =>
      readTrace(
        run.tool === 'notebook' ? null : loaded?.details?.report,
        run.tool,
      ),
    [loaded, run.tool],
  );
  const selected = trace.calls.find((call) => call.id === selectedId);
  const shown = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const rows = trace.calls.filter(
      (call) =>
        !query ||
        `${call.name} ${call.path ?? ''} ${call.error ?? ''} ${call.lane}`
          .toLowerCase()
          .includes(query),
    );
    return order === 'time'
      ? rows.sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
      : rows;
  }, [trace, filter, order]);
  const timeline = useMemo(() => {
    const lengths = new Map<string, number>();
    for (const call of trace.calls)
      if (call.startMs !== null && call.durationMs !== null) {
        lengths.set(
          call.lane,
          Math.max(lengths.get(call.lane) ?? 0, call.startMs + call.durationMs),
        );
      }
    return lengths;
  }, [trace]);
  const errors = trace.calls.reduce(
    (count, call) => count + Number(Boolean(call.error)),
    0,
  );
  const details = loaded?.details;
  const notebook =
    run.tool === 'notebook' ? readNotebookReport(details?.report) : null;
  const failure =
    run.status === 'failed' && details?.stderr.trim()
      ? notebookError(details.stderr)
      : null;

  return (
    <main className="dev-main">
      <div className="dev-panel-heading">
        <div>
          <h2 title={run.title}>
            {run.tool === 'notebook' && (
              <DevelopmentFileIcon
                name="notebook.ipynb"
                className="dev-profile-icon"
              />
            )}
            {run.title}
          </h2>
          <p>
            {TRACE_TOOL_LABEL[run.tool]}
            {run.toolVersion ? ` ${run.toolVersion}` : ''} ·{' '}
            {formatRunDate(run.startedAt)} · {RUN_STATUS[run.status]}
          </p>
        </div>
        {run.hasReport && (
          <button onClick={onUseAsBaseline}>设为对比基准</button>
        )}
      </div>
      {run.tool === 'notebook' ? (
        notebook ? (
          <NotebookRunPanel report={notebook} />
        ) : (
          <p className="dev-message">
            {loaded?.error ||
              (details ? '实验本录制格式无法读取。' : '正在读取记录…')}
          </p>
        )
      ) : (
        <>
          <div className="dev-metrics">
            <div>
              <span>运行时间</span>
              <strong>{duration(run.durationMs)}</strong>
            </div>
            <div>
              <span>调用记录</span>
              <strong>
                {details ? trace.calls.length.toLocaleString() : '—'}
              </strong>
            </div>
            <div>
              <span>线程轨道</span>
              <strong>
                {details
                  ? new Set(trace.calls.map((call) => call.lane)).size
                  : '—'}
              </strong>
            </div>
            <div>
              <span>已记录异常</span>
              <strong>
                {details ? Math.max(errors, Number(Boolean(failure))) : '—'}
              </strong>
            </div>
          </div>
          {run.note && <div className="dev-message">{run.note}</div>}
          {failure && <div className="dev-message dev-negative">{failure}</div>}
          {loaded?.error && (
            <div className="dev-message dev-negative">{loaded.error}</div>
          )}
          {!loaded && <div className="dev-empty">正在读取记录…</div>}
          {trace.truncated && (
            <div className="dev-message">
              报告或解析结果已截断，统计只覆盖已读取的事件。
            </div>
          )}
          {details && (details.stdout || details.stderr) && (
            <details
              className="dev-run-log"
              open={
                run.status === 'failed' || run.status === 'interrupted'
                  ? true
                  : undefined
              }
            >
              <summary>
                运行输出
                {run.exitCode !== null ? ` · 退出码 ${run.exitCode}` : ''}
              </summary>
              {details.stdout && <pre>{details.stdout}</pre>}
              {details.stderr && (
                <pre className="dev-negative">{details.stderr}</pre>
              )}
            </details>
          )}
          {details && run.hasReport && !trace.calls.length && (
            <div className="dev-empty">
              这份报告没有可展示的调用。
              {run.tool === 'appmap' &&
                '请核对 AppMap 模块范围和实际执行路径。'}
            </div>
          )}
          {!!trace.calls.length && (
            <div
              className={`dev-trace-body${selected ? ' has-inspector' : ''}`}
            >
              <div className="dev-trace-list">
                <div className="dev-toolbar">
                  <input
                    aria-label="筛选调用"
                    placeholder="筛选函数、路径、线程"
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value);
                      setLimit(150);
                    }}
                  />
                  <select
                    aria-label="调用排序"
                    value={order}
                    onChange={(event) =>
                      setOrder(event.target.value === 'time' ? 'time' : 'tree')
                    }
                  >
                    <option value="tree">调用顺序</option>
                    <option value="time">耗时降序</option>
                  </select>
                </div>
                <div className="dev-data-table-wrap">
                  <table className="dev-data-table">
                    <thead>
                      <tr>
                        <th>调用</th>
                        <th>耗时</th>
                        <th>{timeline.size ? '线程内时间轴' : '状态'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.slice(0, limit).map((call) => {
                        const end = timeline.get(call.lane) ?? 0;
                        return (
                          <tr
                            key={call.id}
                            className={
                              selectedId === call.id ? 'is-current' : undefined
                            }
                          >
                            <td>
                              <button
                                className="dev-call"
                                title={call.name}
                                onClick={() => setSelectedId(call.id)}
                                style={{
                                  paddingInlineStart:
                                    order === 'tree'
                                      ? Math.min(call.depth, 14) * 10 + 4
                                      : 4,
                                }}
                              >
                                {call.name}
                              </button>
                            </td>
                            <td className="dev-numeric">
                              {duration(call.durationMs)}
                            </td>
                            <td>
                              {call.error ? (
                                <span className="dev-negative">
                                  {call.error}
                                </span>
                              ) : end > 0 &&
                                call.startMs !== null &&
                                call.durationMs !== null ? (
                                <div
                                  className="dev-time-track"
                                  title={`起点 ${duration(call.startMs)} · 线程 ${call.lane}`}
                                >
                                  <i
                                    style={{
                                      insetInlineStart: `${Math.min(99, (call.startMs / end) * 100)}%`,
                                      width: `${(call.durationMs / end) * 100}%`,
                                    }}
                                  />
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {shown.length === 0 && (
                    <div className="dev-empty">没有匹配的调用。</div>
                  )}
                  {shown.length > limit && (
                    <button
                      className="dev-load-more"
                      onClick={() => setLimit((current) => current + 150)}
                    >
                      再显示 150 条 · 共 {shown.length.toLocaleString()} 条
                    </button>
                  )}
                </div>
              </div>
              {selected && details && (
                <TraceInspector
                  selected={selected}
                  run={run}
                  details={details}
                  projectRoot={projectRoot}
                />
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}

export function TraceComparePanel({
  runs,
  baselineId,
  targetId,
  onBaseline,
  onTarget,
}: {
  runs: DevelopmentRun[];
  baselineId: string;
  targetId: string;
  onBaseline: (id: string) => void;
  onTarget: (id: string) => void;
}) {
  const available = runs.filter((run) => run.hasReport);
  const baseline = available.find((run) => run.id === baselineId);
  const target = available.find((run) => run.id === targetId);
  const first = useRunDetails(baseline?.id ?? '');
  const second = useRunDetails(target?.id ?? '');
  const [filter, setFilter] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(true);
  const [limit, setLimit] = useState(100);
  const comparison = useMemo(() => {
    if (
      !first?.details ||
      !second?.details ||
      !baseline ||
      !target ||
      baseline.tool !== target.tool ||
      baseline.tool === 'notebook' ||
      target.tool === 'notebook'
    )
      return null;
    const a = readTrace(first.details.report, baseline.tool);
    const b = readTrace(second.details.report, target.tool);
    return {
      rows: compareTraces(a.calls, b.calls),
      truncated: a.truncated || b.truncated,
    };
  }, [first, second, baseline, target]);
  const shown = comparison?.rows.filter((row) => {
    if (!row.name.toLowerCase().includes(filter.trim().toLowerCase()))
      return false;
    return (
      !onlyChanged ||
      row.before?.count !== row.after?.count ||
      row.before?.errors !== row.after?.errors ||
      Math.abs((row.after?.durationMs ?? 0) - (row.before?.durationMs ?? 0)) >=
        0.01
    );
  });
  const comparingNotebook =
    baseline?.tool === 'notebook' && target?.tool === 'notebook';
  const beforeNotebook = comparingNotebook
    ? readNotebookReport(first?.details?.report)
    : null;
  const afterNotebook = comparingNotebook
    ? readNotebookReport(second?.details?.report)
    : null;

  return (
    <main className="dev-main">
      <div className="dev-panel-heading">
        <div>
          <h2>行为对比</h2>
          <p>
            {baseline?.tool === 'notebook'
              ? '比较两次实验本运行的阶段耗时。'
              : '按同一录制工具比较调用次数、异常与累计耗时。'}
          </p>
        </div>
      </div>
      <div className="dev-compare-pickers">
        <label>
          基准
          <select
            value={baselineId}
            aria-label="基准"
            onChange={(event) => {
              onBaseline(event.target.value);
              setLimit(100);
            }}
          >
            <option value="">选择运行记录</option>
            {available
              .filter((run) => run.id !== targetId)
              .map((run) => (
                <option key={run.id} value={run.id}>
                  {TRACE_TOOL_LABEL[run.tool]} · {run.title} ·{' '}
                  {formatRunDate(run.startedAt)}
                </option>
              ))}
          </select>
        </label>
        <label>
          对比
          <select
            value={targetId}
            aria-label="对比"
            onChange={(event) => {
              onTarget(event.target.value);
              setLimit(100);
            }}
          >
            <option value="">选择同工具的另一份记录</option>
            {available
              .filter(
                (run) =>
                  run.id !== baselineId &&
                  (!baseline || run.tool === baseline.tool),
              )
              .map((run) => (
                <option key={run.id} value={run.id}>
                  {TRACE_TOOL_LABEL[run.tool]} · {run.title} ·{' '}
                  {formatRunDate(run.startedAt)}
                </option>
              ))}
          </select>
        </label>
      </div>
      {(first?.error || second?.error) && (
        <div className="dev-message dev-negative">
          {first?.error || second?.error}
        </div>
      )}
      {available.length < 2 && (
        <div className="dev-empty">录制或导入至少两份报告后开始比较。</div>
      )}
      {beforeNotebook && afterNotebook && (
        <NotebookRunComparison before={beforeNotebook} after={afterNotebook} />
      )}
      {baseline &&
        target &&
        !comparison &&
        !(beforeNotebook && afterNotebook) &&
        !first?.error &&
        !second?.error && <div className="dev-empty">正在读取两份报告…</div>}
      {comparison && shown && (
        <>
          {comparison.truncated && (
            <div className="dev-message">
              存在截断记录，差异仅覆盖已读取的事件。
            </div>
          )}
          {!comparison.rows.length && (
            <div className="dev-empty">两份报告均无可比较的调用。</div>
          )}
          <div className="dev-toolbar">
            <input
              aria-label="筛选对比函数"
              placeholder="筛选模块或函数"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setLimit(100);
              }}
            />
            <label className="dev-check">
              <input
                type="checkbox"
                checked={onlyChanged}
                onChange={(event) => setOnlyChanged(event.target.checked)}
              />
              仅显示有差异
            </label>
          </div>
          <div className="dev-data-table-wrap">
            <table className="dev-data-table dev-compare-table">
              <thead>
                <tr>
                  <th>模块 / 函数</th>
                  <th>调用次数</th>
                  <th>累计耗时</th>
                  <th>异常数</th>
                  <th>覆盖</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, limit).map(({ key, name, before, after }) => (
                  <tr key={key}>
                    <td title={name}>{name}</td>
                    <td className="dev-numeric">
                      {before?.count ?? 0} → {after?.count ?? 0}
                    </td>
                    <td className="dev-numeric">
                      {duration(before?.timed ? before.durationMs : null)} →{' '}
                      {duration(after?.timed ? after.durationMs : null)}
                    </td>
                    <td className="dev-numeric">
                      {before?.errors ?? 0} → {after?.errors ?? 0}
                    </td>
                    <td>
                      {before && after
                        ? '两次均观察到'
                        : after
                          ? '仅对比中出现'
                          : '仅基准中出现'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {comparison.rows.length > 0 && shown.length === 0 && (
              <div className="dev-empty">筛选范围内没有差异。</div>
            )}
            {shown.length > limit && (
              <button
                className="dev-load-more"
                onClick={() => setLimit((current) => current + 100)}
              >
                再显示 100 条 · 共 {shown.length.toLocaleString()} 条
              </button>
            )}
          </div>
        </>
      )}
    </main>
  );
}
