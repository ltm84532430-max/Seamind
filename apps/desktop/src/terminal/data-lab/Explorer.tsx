import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { terminalApi } from '../terminal-api';
import {
  DATALAB_STORAGE_EVENT,
  loadDataLabConnections,
  loadDataLabFiles,
  saveDataLabFiles,
  type DataLabMountedFile,
} from '../terminal-codelab-model';
import {
  analysisNotebook,
  analysisPython,
  axes,
  datasetSql,
  initSpec,
  inspect,
  plots,
  steps,
  type Action,
  type Chart,
  type DataSource,
  type Result,
  type Spec,
  type Stat,
} from './analysis';
import type { ExplorerProps } from './DataTools';
import {
  LabChevronRightIcon,
  LabCloseIcon,
  LabCopyIcon,
  LabPlusIcon,
  LabResetIcon,
  LabSearchIcon,
} from '../CodeLabIcons';
import { DatabaseTree, PanelToggle } from './LabPanels';
import './data-lab.css';
const DataChart = lazy(() => import('./DataChart'));
const ExperimentLab = lazy(() => import('./ExperimentLab'));
const fmt = (v: unknown) =>
  v == null
    ? '—'
    : typeof v === 'number'
      ? v.toLocaleString('zh-CN', { maximumSignificantDigits: 6 })
      : String(v);
const count = (n: number) => n.toLocaleString('zh-CN');
const fileSource = (f: DataLabMountedFile): DataSource => ({
  kind: 'file',
  name: f.alias,
  path: f.path,
  info: f.format,
});
const equal = (a: DataSource, b: DataSource) =>
  a.kind === b.kind && a.name === b.name && a.path === b.path;
const scopes = { all: '全表', sample: '抽样', page: '当前页' };
const modes = {
  rows: '数据',
  quality: '质量',
  corr: '相关性',
  plot: '图表',
  compare: '对比',
};
const metricGroups = { overview: '概览', quantiles: '分位数', all: '全部' };
type MetricGroup = keyof typeof metricGroups;
function Histogram({ bins }: { bins: number[] }) {
  const peak = Math.max(1, ...bins);
  return (
    <span className="dl-hist">
      {bins.map((value, i) => (
        <i
          key={i}
          title={count(value) + ' 行'}
          style={{ height: (100 * value) / peak + '%' }}
        />
      ))}
    </span>
  );
}

function Summary({
  group,
  stats,
  total,
  onInspect,
}: {
  group: MetricGroup;
  stats: Stat[];
  total: number;
  onInspect: (field: string, op: 'missing' | 'outlier') => void;
}) {
  const overview = group !== 'quantiles';
  const ranges = group !== 'overview';
  const metrics = [
    ...(overview ? (['distinct', 'mean', 'std'] as const) : []),
    ...(ranges ? (['min', 'q1', 'median', 'q3', 'max', 'skew'] as const) : []),
  ];
  const labels = {
    distinct: '唯一值',
    mean: '均值',
    std: '标准差',
    min: '最小',
    q1: 'Q1',
    median: '中位数',
    q3: 'Q3',
    max: '最大',
    skew: '偏度',
  };
  return (
    <table className="dl-summary">
      <thead>
        <tr>
          <th>字段</th>
          {overview && (
            <>
              <th>分布</th>
              <th>缺失</th>
            </>
          )}
          {metrics.map((k) => (
            <th key={k}>{labels[k]}</th>
          ))}
          <th>定位</th>
        </tr>
      </thead>
      <tbody>
        {stats.map((s) => (
          <tr key={s.name}>
            <th title={s.name + ' · ' + s.type}>
              <span>{s.name}</span>
              <small>{s.type}</small>
            </th>
            {overview && (
              <>
                <td>{s.bins ? <Histogram bins={s.bins} /> : '—'}</td>
                <td>
                  {s.missing ? (
                    <button
                      onClick={() => onInspect(s.name, 'missing')}
                      title="定位缺失行"
                    >
                      {count(s.missing)} ·{' '}
                      {total ? ((s.missing * 100) / total).toFixed(1) : 0}%
                    </button>
                  ) : (
                    '0'
                  )}
                </td>
              </>
            )}
            {metrics.map((k) => (
              <td key={k} title={String(s[k] ?? '')}>
                {fmt(s[k])}
              </td>
            ))}
            <td>
              {s.bins && (
                <button onClick={() => onInspect(s.name, 'outlier')}>
                  异常值
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function ChartEditor({
  fields,
  chart,
  change,
}: {
  fields: Result['fields'];
  chart: Chart;
  change: (c: Chart) => void;
}) {
  const available = axes(chart.kind);
  const optional = (axis: string) =>
    axis === 'volume' || (axis === 'z' && ['line', 'bar'].includes(chart.kind));
  return (
    <div className="dl-chart-editor">
      <select
        aria-label="图表类型"
        value={chart.kind}
        onChange={(e) =>
          change({ ...chart, kind: e.target.value as Chart['kind'], z: '' })
        }
      >
        {Object.entries(plots).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      {['bar', 'line', 'heat'].includes(chart.kind) && (
        <select
          aria-label="聚合方法"
          value={chart.agg}
          onChange={(e) =>
            change({ ...chart, agg: e.target.value as Chart['agg'] })
          }
        >
          {Object.entries({
            avg: '均值',
            sum: '总和',
            min: '最小',
            max: '最大',
            count: '计数',
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      )}
      {available.map((axis) => (
        <label
          key={axis}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const name = e.dataTransfer.getData('text/plain');
            if (fields.some((f) => f.name === name))
              change({ ...chart, [axis]: name });
          }}
        >
          {axis === 'z' && optional(axis) ? 'Y2' : axis.toUpperCase()}
          <select
            value={chart[axis]}
            onChange={(e) => change({ ...chart, [axis]: e.target.value })}
          >
            <option value="">{optional(axis) ? '可选' : '拖入字段'}</option>
            {fields.map((f) => (
              <option key={f.name}>{f.name}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export default function Explorer(props: ExplorerProps & { close: () => void }) {
  const [experiments, showExperiments] = useState<'history' | 'env' | null>(
    null,
  );
  const [files, setFiles] = useState(() => props.files ?? loadDataLabFiles());
  const [kernel, setKernel] = useState<DataSource[]>([]);
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const [left, setLeft] = useState(true);
  const [right, setRight] = useState(true);
  const [metrics, setMetrics] = useState<MetricGroup>('overview');
  const [localDbs, setLocalDbs] = useState(() =>
    props.connections ? [] : loadDataLabConnections(),
  );
  useEffect(() => {
    if (props.connections) return;
    const sync = () => setLocalDbs(loadDataLabConnections());
    window.addEventListener(DATALAB_STORAGE_EVENT, sync);
    return () => window.removeEventListener(DATALAB_STORAGE_EVENT, sync);
  }, [props.connections]);
  const [source, setSource] = useState<DataSource>();
  const [spec, setSpec] = useState(initSpec);
  const [result, setResult] = useState<Result>();
  const [comp, setComp] = useState<{ source: DataSource; result: Result }>();
  const [field, setField] = useState('');
  const [op, setOp] = useState<Action['op']>('contains');
  const [value, setValue] = useState('');
  const [undo, setUndo] = useState<Action[][]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [chart, setChart] = useState(initSpec.chart);
  const [codeTab, setCodeTab] = useState<'' | 'Python' | 'SQL'>('');
  const ticket = useRef(0);
  const kernelPromise = useRef<Promise<string | null> | null>(null);
  const getKernel = async () => {
    if (props.unavailable) throw new Error(props.unavailable);
    const id = await (kernelPromise.current ??= props
      .ensureKernel()
      .finally(() => {
        kernelPromise.current = null;
      }));
    if (!id) throw new Error('请先启动桌面端本地 Python 内核');
    return id;
  };
  const updateSources = async () => {
    try {
      const id = props.kernelId;
      const [vars, bus] = await Promise.all([
        id ? terminalApi.varsPythonKernel({ kernelId: id }) : [],
        terminalApi
          .getDataBusInfo({ sessionId: props.sessionId })
          .catch(() => null),
      ]);
      setKernel([
        ...vars
          .filter((v) => ['DataFrame', 'Table', 'Series'].includes(v.typeName))
          .map((v) => ({
            kind: 'variable' as const,
            name: v.name,
            info: v.preview,
          })),
        ...(bus?.tables ?? []).map((b) => ({
          kind: 'bus' as const,
          path: b.path,
          name: b.name,
          info: b.format,
        })),
      ]);
    } catch (e) {
      setError(String(e));
    }
  };
  useEffect(() => {
    return () => {
      ticket.current++;
    };
  }, []);
  useEffect(() => {
    if (props.visible === false) return;
    if (!props.files) setFiles(loadDataLabFiles());
    void updateSources();
  }, [props.kernelId, props.sessionId, props.visible]);
  const sources = useMemo(
    () => [...files.map(fileSource), ...kernel],
    [files, kernel],
  );
  const run = async (src: DataSource, next: Spec, preview?: Result) => {
    const id = ++ticket.current;
    setBusy(true);
    setMessage('');
    setError('');
    setCodeTab('');
    try {
      let data = preview;
      if (!data) {
        const k = await getKernel();
        if (ticket.current !== id) return;
        data = await inspect(k, src, next);
      }
      if (ticket.current !== id) return;
      if (next.mode === 'compare') {
        setComp({ source: src, result: data });
        return;
      }
      if (!source || !equal(source, src)) {
        setUndo([]);
        setComp(undefined);
        setOp('contains');
        setValue('');
        const find = (key: string) =>
          data.fields.find((f) => f.name.toLowerCase() === key)?.name || '';
        const x = data.fields[0]?.name || '';
        const y =
          data.fields.find((f) => f.numeric && f.name !== x)?.name ||
          data.fields[1]?.name ||
          x;
        setChart({
          ...initSpec.chart,
          x,
          y,
          agg: data.fields.find((f) => f.name === y)?.numeric ? 'avg' : 'count',
          open: find('open'),
          close: find('close'),
          high: find('high'),
          low: find('low'),
          volume: find('volume'),
        });
      } else if (spec.actions !== next.actions) {
        setUndo((h) =>
          next.actions === h.at(-1)
            ? h.slice(0, -1)
            : [...h.slice(-24), spec.actions],
        );
        setComp(undefined);
      }
      setField(
        (prev) =>
          data.fields.find((f) => f.name === prev)?.name ??
          data.fields[0]?.name ??
          '',
      );
      setSource(src);
      setResult(data);
      setSpec({ ...next, page: data.page });
    } catch (e) {
      if (ticket.current === id)
        setError(
          (e instanceof Error ? e.message : String(e)) +
            (result ? ' · 已保留上一次成功的结果' : ''),
        );
    } finally {
      if (ticket.current === id) setBusy(false);
    }
  };
  const change = (patch: Partial<Spec>) => {
    if (source) void run(source, { ...spec, ...patch });
  };
  const apply = (actions: Action[]) =>
    change({ mode: 'rows', actions, page: 0, columnPage: 0 });
  const add = (a: Action) => apply([...spec.actions, a]);
  const perform = async (fn: () => Promise<string> | string) => {
    setMessage('');
    setError('');
    try {
      setMessage(await fn());
    } catch (e) {
      setError(String(e));
    }
  };
  const pick = async () => {
    const paths = await open({
      multiple: true,
      directory: false,
      filters: [
        {
          name: '数据文件',
          extensions: [
            'csv',
            'tsv',
            'parquet',
            'pq',
            'json',
            'jsonl',
            'ndjson',
            'xls',
            'xlsx',
            'feather',
            'arrow',
            'ipc',
          ],
        },
      ],
    });
    if (!paths?.length) return '';
    // Validate before publishing a mount to every notebook's SQL context.
    const id = ++ticket.current;
    setBusy(true);
    try {
      const k = await getKernel();
      const rejected: string[] = [];
      let first: { src: DataSource; data: Result } | undefined;
      for (const path of paths) {
        if (id !== ticket.current) return '';
        let data: Result;
        try {
          data = await inspect(
            k,
            { kind: 'file', name: 'preview', path },
            initSpec,
          );
        } catch (e) {
          rejected.push(
            (path.split(/[\\/]/).pop() || path) +
              ' · ' +
              (e instanceof Error ? e.message : String(e)),
          );
          continue;
        }
        if (id !== ticket.current) return '';
        const next = loadDataLabFiles();
        const existing = next.find((f) => f.path === path);
        if (existing) {
          first ??= { src: fileSource(existing), data };
          continue;
        }
        const base =
          (path.split(/[\\/]/).pop() || 'data')
            .replace(/\.[^.]+$/, '')
            .replace(/[^\w\u4e00-\u9fa5]/g, '_')
            .replace(/^(?=\d)/, 'data_') || 'data';
        let alias = base;
        for (
          let i = 2;
          next.some((f) => f.alias.toLowerCase() === alias.toLowerCase());
          i++
        )
          alias = base + '_' + i;
        const ext = path.split('.').pop()!.toLowerCase();
        const formats: Record<string, string> = {
          xls: 'excel',
          xlsx: 'excel',
          pq: 'parquet',
          ndjson: 'jsonl',
        };
        const file = {
          id: crypto.randomUUID(),
          path,
          alias,
          format: formats[ext] ?? ext,
          rowCount: data.total,
          updatedAt: Date.now(),
        };
        saveDataLabFiles([file, ...next]);
        first ??= { src: fileSource(file), data };
      }
      setFiles(loadDataLabFiles());
      setQuery('');
      if (first) await run(first.src, initSpec, first.data);
      if (rejected.length)
        setError('以下文件未能读取 · ' + rejected.join(' / '));
      return first ? '文件已挂载，原始内容不变' : '';
    } finally {
      if (id === ticket.current) setBusy(false);
    }
  };
  const show = (mode: Spec['mode']) => {
    if (mode === 'compare') {
      setSpec({ ...spec, mode });
      setCodeTab('');
      return;
    }
    if (
      mode === 'plot' &&
      axes(chart.kind).some(
        (axis) =>
          !chart[axis] &&
          axis !== 'volume' &&
          !(axis === 'z' && ['line', 'bar'].includes(chart.kind)),
      )
    ) {
      if (spec.mode !== 'plot' && result) {
        setSpec({ ...spec, mode, chart });
        setResult({ ...result, rows: [], plotSql: undefined });
        setCodeTab('');
      }
      setError('请先选择图表所需字段');
      return;
    }
    change({
      mode,
      columnPage: 0,
      chart: mode === 'plot' ? chart : spec.chart,
    });
  };
  const locate = (filters: Action[]) =>
    change({
      mode: 'rows',
      scope: 'all',
      actions: [...spec.actions, ...filters],
      page: 0,
      columnPage: 0,
    });
  const start = spec.columnPage * 8;
  const fields = result?.fields ?? [];
  const rows = result?.rows ?? [];
  const py = result && source ? analysisPython(source, result, spec.chart) : '';
  const sql = result && source ? datasetSql(source, result) : '';
  const maxPage = Math.ceil(
    (spec.scope === 'sample' ? (result?.total ?? 0) : (result?.rawTotal ?? 0)) /
      25,
  );
  const dbs = props.connections ?? localDbs;
  const variableSource = source?.kind === 'variable';
  const columnPages = Math.ceil(
    (spec.mode === 'corr' ? fields.filter((f) => f.numeric) : fields).length /
      8,
  );
  const needsValue = [
    'contains',
    '=',
    '!=',
    '<',
    '<=',
    '>',
    '>=',
    'fill',
    'cast',
  ].includes(op);
  return (
    <>
      <section
        className="dl-dialog dl-docked"
        hidden={!!experiments}
        aria-label="数据探索器"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) props.close();
        }}
      >
        <header className="dl-toolbar">
          <PanelToggle
            side="left"
            label="数据集"
            shown={left}
            toggle={() => setLeft(!left)}
          />
          <strong title={source?.path ?? source?.name}>
            {source?.name ?? '数据探索器'}
          </strong>
          {result && (
            <span className="dl-meta">
              {scopes[spec.scope]} · {count(result.total)}
              {result.total !== result.rawTotal &&
                ' / ' + count(result.rawTotal)}{' '}
              行 · {fields.length} 列
            </span>
          )}
          <span className="dl-push" role="status" title={message}>
            {busy ? '计算中…' : message}
          </span>
          <button
            disabled={busy || !!props.unavailable}
            title={
              result?.runtime
                ? result.runtime.executable +
                  ' · DuckDB ' +
                  result.runtime.duckdb
                : '检查当前 Python 解释器及依赖'
            }
            onClick={() => showExperiments('env')}
          >
            {result?.runtime ? 'Python ' + result.runtime.python : '环境'}
          </button>
          <button
            className="dl-primary"
            disabled={busy || !!props.unavailable}
            onClick={() => showExperiments('history')}
          >
            模型实验
          </button>
          {source && (
            <PanelToggle
              side="right"
              label="字段与处理"
              shown={right}
              toggle={() => setRight(!right)}
            />
          )}
          <button
            className="dl-icon"
            onClick={props.close}
            aria-label="关闭数据探索器"
          >
            <LabCloseIcon />
          </button>
        </header>
        {error && (
          <div role="alert" className="dl-error">
            {error}
            <button onClick={() => setError('')}>关闭</button>
          </div>
        )}
        <div
          className="dl-body"
          data-left={left}
          data-right={!!source && right}
        >
          <aside className="dl-sources">
            <div className="dl-line dl-side-head">
              <strong>数据集</strong>
              <button
                className="dl-icon dl-push"
                aria-label="刷新变量与共享表"
                title="刷新变量与共享表"
                onClick={() => void updateSources()}
              >
                <LabResetIcon size={14} />
              </button>
              {!props.locked && (
                <button
                  className="dl-icon"
                  aria-label="挂载本地数据文件"
                  title="挂载本地数据文件"
                  disabled={busy}
                  onClick={() => void perform(pick)}
                >
                  <LabPlusIcon size={15} />
                </button>
              )}
            </div>
            <label className="dl-search">
              <LabSearchIcon size={13} />
              <input
                type="search"
                aria-label="搜索数据集、库或表"
                placeholder="搜索数据集、库或表"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="dl-source-scroll">
              {(['file', 'variable', 'bus'] as const).map((k) => {
                const entries = sources.filter(
                  (s) => s.kind === k && s.name.toLowerCase().includes(term),
                );
                if (term && !entries.length) return null;
                return (
                  <details
                    className="dl-group"
                    key={k + (term ? 'search' : 'all')}
                    open={!!entries.length}
                  >
                    <summary
                      title={k === 'bus' ? 'SQL / Python / R' : undefined}
                    >
                      <LabChevronRightIcon size={11} />
                      {
                        {
                          file: '本地文件',
                          variable: '内核变量',
                          bus: '共享表',
                        }[k]
                      }
                      <small>{entries.length}</small>
                    </summary>
                    {entries.map((s) => (
                      <div key={s.path ?? s.name} className="dl-source">
                        <button
                          className="dl-resource"
                          title={[s.name, s.path ?? s.info]
                            .filter(Boolean)
                            .join(' · ')}
                          aria-pressed={!!source && equal(s, source)}
                          disabled={busy}
                          onClick={() =>
                            void run(
                              s,
                              source &&
                                equal(s, source) &&
                                spec.mode !== 'compare'
                                ? spec
                                : initSpec,
                            )
                          }
                        >
                          <b>{s.name}</b>
                          {k === 'file' && (
                            <small>{s.info?.toUpperCase()}</small>
                          )}
                        </button>
                        {k === 'file' && !props.locked && (
                          <button
                            disabled={busy}
                            className="dl-icon"
                            aria-label={'移除引用 ' + s.name}
                            title="移除共享挂载，保留磁盘文件"
                            onClick={() => {
                              const next = loadDataLabFiles().filter(
                                (f) => f.path !== s.path,
                              );
                              saveDataLabFiles(next);
                              setFiles(next);
                              if (comp?.source.path === s.path)
                                setComp(undefined);
                              if (source && equal(s, source)) {
                                setSource(undefined);
                                setResult(undefined);
                                setSpec(initSpec);
                              }
                              setMessage('已移除挂载 · ' + s.name);
                            }}
                          >
                            <LabCloseIcon size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                    {!entries.length && (
                      <small>
                        {k === 'variable'
                          ? '运行生成 DataFrame 的代码后刷新'
                          : '暂无数据'}
                      </small>
                    )}
                  </details>
                );
              })}
              {!!dbs.length && (
                <DatabaseTree
                  connections={dbs}
                  term={term}
                  insert={!!props.insertSql}
                  query={(code, id) => {
                    if (props.insertSql) {
                      props.insertSql(
                        code,
                        id,
                        'sample_' + crypto.randomUUID().slice(0, 8),
                      );
                      props.close();
                    } else
                      void perform(async () => {
                        await navigator.clipboard.writeText(code);
                        return '已复制只读 SQL';
                      });
                  }}
                />
              )}
              {term && (
                <small className="dl-search-empty">没有匹配的数据源或表</small>
              )}
            </div>
          </aside>
          <main>
            {!result || !source ? (
              <div className="dl-empty">
                <h2>选择要分析的数据集</h2>
                <p>从左侧选择本地文件、共享表或内核变量。原始数据保持不变。</p>
                <p>
                  {props.unavailable ||
                    '使用当前 Python 内核和 DuckDB。点击上方「环境」查看解释器和依赖。'}
                </p>
              </div>
            ) : (
              <>
                {source.kind === 'bus' && (
                  <small>
                    全表指已导出的共享数据，可能只包含原查询的部分行。
                  </small>
                )}
                <div className="dl-line dl-tabs">
                  {(Object.keys(modes) as Spec['mode'][]).map((mode) => (
                    <button
                      key={mode}
                      disabled={busy}
                      aria-pressed={spec.mode === mode}
                      onClick={() => show(mode)}
                    >
                      {modes[mode]}
                    </button>
                  ))}
                  {spec.mode !== 'compare' && (
                    <>
                      <select
                        className="dl-push"
                        aria-label="统计范围"
                        value={spec.scope}
                        disabled={busy}
                        onChange={(e) =>
                          change({
                            scope: e.target.value as Spec['scope'],
                            page: e.target.value === 'page' ? spec.page : 0,
                          })
                        }
                      >
                        <option value="all">全表</option>
                        <option value="sample">抽样 · 最多 2,000 行</option>
                        <option value="page">当前页 · 25 行</option>
                      </select>
                      <button
                        className="dl-icon"
                        aria-label="重新查询"
                        title="重新查询"
                        disabled={busy}
                        onClick={() => change({})}
                      >
                        <LabResetIcon size={14} />
                      </button>
                    </>
                  )}
                </div>
                {spec.mode === 'plot' && (
                  <>
                    <ChartEditor
                      fields={fields}
                      chart={chart}
                      change={setChart}
                    />
                    <div className="dl-line">
                      <small>
                        从右侧拖入字段，或直接选择。
                        {!['hist', 'density', 'surface', 'scatter3d'].includes(
                          spec.chart.kind,
                        ) && '点击图中数据可按坐标筛选全表。'}
                        {chart !== spec.chart
                          ? '配置有改动，当前仍展示上次结果。'
                          : ''}
                      </small>
                      <button
                        disabled={busy}
                        className="dl-primary dl-push"
                        onClick={() => show('plot')}
                      >
                        绘制图表
                      </button>
                    </div>
                  </>
                )}
                {spec.mode === 'quality' && (
                  <div className="dl-line dl-quality-tools">
                    <div
                      className="dl-switch"
                      role="group"
                      aria-label="质量指标"
                    >
                      {(Object.keys(metricGroups) as MetricGroup[]).map((k) => (
                        <button
                          key={k}
                          aria-pressed={metrics === k}
                          onClick={() => setMetrics(k)}
                        >
                          {metricGroups[k]}
                        </button>
                      ))}
                    </div>
                    <button
                      className="dl-push"
                      title="不含每组首行，点击按全表定位"
                      disabled={busy || !result.duplicates}
                      onClick={() =>
                        locate([{ op: 'repeated', field: '', value: '' }])
                      }
                    >
                      重复行 {count(result.duplicates ?? 0)}
                    </button>
                  </div>
                )}
                {result.limited && (
                  <small>
                    预览已限制为前 500
                    个点或缩短了长文本，导出代码使用所选范围。
                  </small>
                )}
                <div className="dl-scroll" aria-busy={busy}>
                  {spec.mode === 'rows' && (
                    <table>
                      <thead>
                        <tr>
                          <th>#</th>
                          {fields.slice(start, start + 8).map((f) => (
                            <th key={f.name}>
                              <button
                                disabled={busy}
                                onClick={() =>
                                  change({
                                    sort:
                                      spec.sort?.field === f.name &&
                                      spec.sort.desc
                                        ? undefined
                                        : {
                                            field: f.name,
                                            desc: spec.sort?.field === f.name,
                                          },
                                    page: 0,
                                  })
                                }
                              >
                                {f.name}{' '}
                                {spec.sort?.field === f.name
                                  ? spec.sort.desc
                                    ? '↓'
                                    : '↑'
                                  : '↕'}
                              </button>
                              <small>{f.type}</small>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={i}>
                            <th>{spec.page * 25 + i + 1}</th>
                            {r.map((v, j) => (
                              <td key={j} title={String(v)}>
                                {v == null ? <em>NULL</em> : String(v)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {spec.mode === 'rows' && !rows.length && (
                    <p>当前条件没有匹配行，可撤销右侧步骤。</p>
                  )}
                  {spec.mode === 'quality' && (
                    <Summary
                      group={metrics}
                      stats={result.stats ?? []}
                      total={result.total}
                      onInspect={(field, op) =>
                        locate([{ field, op, value: '' }])
                      }
                    />
                  )}
                  {spec.mode === 'corr' &&
                    (!result.names?.length ? (
                      <p>没有数值字段</p>
                    ) : (
                      <table>
                        <thead>
                          <tr>
                            <th>Pearson</th>
                            {result.names.map((n) => (
                              <th key={n}>{n}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {result.names.map((n, i) => (
                            <tr key={n}>
                              <th>{n}</th>
                              {result.names!.map((k, j) => {
                                const v =
                                  result.values?.[i * result.names!.length + j];
                                return (
                                  <td
                                    key={k}
                                    style={{
                                      background:
                                        typeof v === 'number'
                                          ? 'rgba(' +
                                            (v < 0
                                              ? '219,117,40,'
                                              : '30,151,139,') +
                                            Math.abs(v) * 0.38 +
                                            ')'
                                          : undefined,
                                    }}
                                  >
                                    {typeof v === 'number' ? v.toFixed(3) : '—'}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ))}
                  {spec.mode === 'plot' && (
                    <Suspense fallback="正在加载图表…">
                      <DataChart
                        rows={rows}
                        chart={spec.chart}
                        onPoint={(row) => {
                          if (busy) return;
                          const axes = ['heat', 'scatter'].includes(
                            spec.chart.kind,
                          )
                            ? [spec.chart.x, spec.chart.y]
                            : [spec.chart.x];
                          if (
                            axes.some((_, i) => String(row[i]).endsWith('…'))
                          ) {
                            setError('坐标文本已截断，请通过右侧字段筛选');
                            return;
                          }
                          locate(
                            axes.map((field, i) => ({
                              field,
                              op: row[i] == null ? 'missing' : '=',
                              value: String(row[i] ?? ''),
                            })),
                          );
                        }}
                      />
                    </Suspense>
                  )}
                  {spec.mode === 'compare' && (
                    <>
                      <p>将当前处理后的全表与另一个原始数据集比较。</p>
                      <select
                        aria-label="对照数据集"
                        disabled={busy}
                        value={
                          comp
                            ? sources.findIndex((v) => equal(v, comp.source))
                            : -1
                        }
                        onChange={(e) =>
                          void run(sources[Number(e.target.value)], {
                            ...initSpec,
                            mode: 'compare',
                          })
                        }
                      >
                        <option value="-1" disabled>
                          选择对照数据集
                        </option>
                        {sources.map((s, i) => (
                          <option key={i} value={i}>
                            {s.name} · {s.kind}
                          </option>
                        ))}
                      </select>
                      {comp && (
                        <table>
                          <thead>
                            <tr>
                              <th>字段</th>
                              <th>
                                {source.name} · {count(result.rawTotal)} 行
                              </th>
                              <th>
                                {comp.source.name} · {count(comp.result.total)}{' '}
                                行
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {[
                              ...new Set(
                                [...fields, ...comp.result.fields].map(
                                  (f) => f.name,
                                ),
                              ),
                            ].map((name) => {
                              const a = fields.find(
                                  (f) => f.name === name,
                                )?.type,
                                b = comp.result.fields.find(
                                  (f) => f.name === name,
                                )?.type;
                              return (
                                <tr key={name}>
                                  <th>{name}</th>
                                  <td>{a ?? '—'}</td>
                                  <td>{a === b ? b : <em>{b ?? '—'}</em>}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </>
                  )}
                </div>
                <div className="dl-line dl-pager">
                  {(spec.mode === 'rows' || spec.scope === 'page') &&
                    maxPage > 1 &&
                    spec.mode !== 'compare' && (
                      <>
                        <button
                          disabled={busy || !spec.page}
                          onClick={() => change({ page: spec.page - 1 })}
                        >
                          上一页
                        </button>
                        <input
                          className="dl-page"
                          key={spec.page}
                          aria-label="跳转页码"
                          type="number"
                          min={1}
                          max={maxPage}
                          defaultValue={spec.page + 1}
                          onKeyDown={(e) => {
                            if (
                              e.key === 'Enter' &&
                              e.currentTarget.validity.valid &&
                              e.currentTarget.value
                            )
                              change({
                                page: Number(e.currentTarget.value) - 1,
                              });
                          }}
                        />{' '}
                        / {count(maxPage)}
                        <button
                          disabled={busy || spec.page + 1 >= maxPage}
                          onClick={() => change({ page: spec.page + 1 })}
                        >
                          下一页
                        </button>
                      </>
                    )}
                  {columnPages > 1 &&
                    spec.mode !== 'plot' &&
                    spec.mode !== 'compare' && (
                      <>
                        <button
                          className="dl-push"
                          disabled={busy || !spec.columnPage}
                          onClick={() =>
                            change({ columnPage: spec.columnPage - 1 })
                          }
                        >
                          前 8 列
                        </button>
                        {spec.columnPage + 1} / {columnPages}
                        <button
                          disabled={busy || spec.columnPage + 1 >= columnPages}
                          onClick={() =>
                            change({ columnPage: spec.columnPage + 1 })
                          }
                        >
                          后 8 列
                        </button>
                      </>
                    )}
                </div>
                {codeTab && <pre>{codeTab === 'SQL' ? sql : py}</pre>}
                {spec.mode !== 'compare' && (
                  <div className="dl-line dl-bottom">
                    {(['Python', 'SQL'] as const).map((t) => (
                      <button
                        key={t}
                        aria-pressed={codeTab === t}
                        onClick={() => setCodeTab(codeTab === t ? '' : t)}
                      >
                        {t}
                      </button>
                    ))}
                    <button
                      onClick={() =>
                        void perform(async () => {
                          await navigator.clipboard.writeText(
                            codeTab === 'SQL' ? sql : py,
                          );
                          return '代码已复制';
                        })
                      }
                    >
                      <LabCopyIcon /> 复制 {codeTab || 'Python'}
                    </button>
                    {!variableSource && (
                      <button
                        title="在数据分析分类中创建独立实验本"
                        onClick={() =>
                          void perform(
                            () =>
                              '已保存到数据分析 · ' +
                              analysisNotebook(source, py),
                          )
                        }
                      >
                        新建分析本
                      </button>
                    )}
                    {props.saveNote && (
                      <button
                        onClick={() =>
                          void perform(async () => {
                            const title = source.name + ' · 数据分析';
                            const body = [
                              '# ' + title,
                              '数据范围 · ' +
                                scopes[spec.scope] +
                                ' ' +
                                result.total +
                                ' 行 / ' +
                                fields.length +
                                ' 列',
                              ...(result.stats ?? []).map(
                                (s) =>
                                  '- ' +
                                  s.name +
                                  ' · 缺失 ' +
                                  s.missing +
                                  ' · 唯一值 ' +
                                  s.distinct,
                              ),
                              '\u0060\u0060\u0060python',
                              py,
                              '\u0060\u0060\u0060',
                            ].join('\n');
                            return (await props.saveNote!(title, body))
                              ? '已保存至知识库'
                              : '未能保存';
                          })
                        }
                      >
                        存入知识库
                      </button>
                    )}
                    {props.insertPython && (
                      <button
                        className="dl-primary dl-push"
                        disabled={busy}
                        title="仅插入代码，由你确认后执行"
                        onClick={() => {
                          props.insertPython!(py);
                          (props.afterInsert ?? props.close)();
                        }}
                      >
                        插入 Python
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </main>
          {source && result && (
            <aside className="dl-inspector">
              <div className="dl-line dl-side-head">
                <strong>字段与处理</strong>
                <small className="dl-push">{fields.length} 列</small>
              </div>
              {spec.mode === 'plot' && <small>拖动字段到图表坐标轴</small>}
              <div className="dl-fields">
                {fields.map((f) => (
                  <button
                    draggable
                    key={f.name}
                    title={f.name}
                    aria-pressed={field === f.name}
                    onDragStart={(e) =>
                      e.dataTransfer.setData('text/plain', f.name)
                    }
                    onClick={() => setField(f.name)}
                  >
                    <span>{f.name}</span>
                    <small>{f.type}</small>
                  </button>
                ))}
              </div>
              <h4>筛选与清洗 · 全表</h4>
              <select
                aria-label="字段"
                value={field}
                onChange={(e) => setField(e.target.value)}
              >
                {fields.map((f) => (
                  <option key={f.name}>{f.name}</option>
                ))}
              </select>
              <select
                aria-label="处理方法"
                value={op}
                onChange={(e) => {
                  setOp(e.target.value as Action['op']);
                  setValue(e.target.value === 'cast' ? 'DOUBLE' : '');
                }}
              >
                {Object.entries(steps).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {needsValue &&
                (op === 'cast' ? (
                  <select
                    aria-label="目标类型"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  >
                    {[
                      'DOUBLE',
                      'BIGINT',
                      'DATE',
                      'TIMESTAMP',
                      'VARCHAR',
                      'BOOLEAN',
                    ].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={value}
                    placeholder="输入条件或填充值"
                    onChange={(e) => setValue(e.target.value)}
                  />
                ))}
              {op === 'cast' && <small>无法转换的值记为空值。</small>}
              {(op === 'mean' || op === 'median') && (
                <small>
                  仅用于探索。建模时需先切分数据，再从训练集计算填充值。
                </small>
              )}
              <button
                className="dl-add"
                disabled={
                  busy || !field || (needsValue && op !== 'fill' && !value)
                }
                onClick={() => add({ op, field, value })}
              >
                ＋ 添加步骤
              </button>
              <div className="dl-line dl-steps-head">
                <b>步骤 {spec.actions.length}</b>
                <button
                  className="dl-push"
                  disabled={busy || !undo.length}
                  onClick={() => apply(undo.at(-1)!)}
                >
                  撤销
                </button>
                <button
                  disabled={busy || !spec.actions.length}
                  onClick={() => apply([])}
                >
                  清空
                </button>
              </div>
              {spec.actions.map((a, i) => (
                <div className="dl-step" key={i}>
                  <span>
                    {i + 1} ·{' '}
                    {a.op === 'dedup' || a.op === 'repeated' ? '' : a.field}{' '}
                    {steps[a.op]} {a.value}
                  </span>
                  {[-1, 1].map((d) => (
                    <button
                      key={d}
                      disabled={busy || !spec.actions[i + d]}
                      title={d < 0 ? '上移' : '下移'}
                      onClick={() => {
                        const list = [...spec.actions];
                        [list[i], list[i + d]] = [list[i + d], a];
                        apply(list);
                      }}
                    >
                      {d < 0 ? '↑' : '↓'}
                    </button>
                  ))}
                  <button
                    title="删除"
                    disabled={busy}
                    onClick={() =>
                      apply(spec.actions.filter((_, j) => j !== i))
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
            </aside>
          )}
        </div>
      </section>
      {experiments && (
        <Suspense fallback={<span role="status">加载实验室…</span>}>
          <ExperimentLab
            {...props}
            getKernel={getKernel}
            source={source}
            fields={fields}
            actions={spec.actions}
            initialSide={experiments}
            back={() => showExperiments(null)}
          />
        </Suspense>
      )}
    </>
  );
}
