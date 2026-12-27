import exploreSource from './explore.py?raw';
import { terminalApi } from '../terminal-api';
import {
  makeCodeLabCellId,
  upsertCodeLabFile,
  type CodeLabCell,
} from '../terminal-codelab-model';

export type DataSource = {
  kind: 'file' | 'bus' | 'variable';
  name: string;
  path?: string;
  info?: string;
};
export type Field = { name: string; type: string; numeric: boolean };
export type Stat = Field & {
  missing: number;
  distinct: number;
  min?: number;
  max?: number;
  mean?: number;
  std?: number;
  skew?: number;
  q1?: number;
  median?: number;
  q3?: number;
  bins?: number[];
};
export const steps = {
  contains: '包含',
  '=': '等于',
  '!=': '不等于',
  '>': '大于',
  '>=': '大于等于',
  '<': '小于',
  '<=': '小于等于',
  missing: '仅看空值',
  drop: '删除空值行',
  outlier: '仅看异常值 · IQR',
  dedup: '整行去重',
  repeated: '仅看重复组',
  median: '中位数填补',
  mean: '均值填补',
  fill: '固定值填补',
  trim: '去首尾空格',
  cast: '转换类型',
};
export type Action = { op: keyof typeof steps; field: string; value: string };
export const plots = {
  line: '折线图',
  bar: '柱状图',
  scatter: '散点图',
  hist: '直方图',
  density: '密度图',
  box: '箱线图',
  heat: '热力图',
  candle: 'K 线与成交量',
  scatter3d: '三维散点',
  surface: '三维曲面',
};
export type Chart = {
  kind: keyof typeof plots;
  agg: 'sum' | 'avg' | 'count' | 'min' | 'max';
  x: string;
  y: string;
  z: string;
  open: string;
  close: string;
  low: string;
  high: string;
  volume: string;
};
export type Axis = Exclude<keyof Chart, 'kind' | 'agg'>;
export function axes(kind: Chart['kind']): Axis[] {
  if (kind === 'hist' || kind === 'density') return ['x'];
  if (kind === 'box' || kind === 'scatter') return ['x', 'y'];
  if (kind === 'candle') return ['x', 'open', 'close', 'low', 'high', 'volume'];
  return ['x', 'y', 'z'];
}
export const emptyChart: Chart = {
  kind: 'line',
  agg: 'avg',
  x: '',
  y: '',
  z: '',
  open: '',
  close: '',
  low: '',
  high: '',
  volume: '',
};
export type Mode = 'rows' | 'quality' | 'corr' | 'plot' | 'compare';
export type Spec = {
  mode: Mode;
  scope: 'page' | 'sample' | 'all';
  page: number;
  columnPage: number;
  actions: Action[];
  sort?: { field: string; desc: boolean };
  chart: Chart;
};
export const initSpec: Spec = {
  mode: 'rows',
  scope: 'all',
  page: 0,
  columnPage: 0,
  actions: [],
  chart: emptyChart,
};
export type Value = string | number | boolean | null;
export interface Result {
  runtime?: { executable: string; python: string; duckdb: string };
  rawTotal: number;
  total: number;
  fields: Field[];
  rows?: Value[][];
  limited?: boolean;
  stats?: Stat[];
  duplicates?: number;
  names?: string[];
  values?: Value[];
  page: number;
  expr: string;
  sql: string;
  scoped: string;
  plotSql?: string;
}
export function requestCode(source: DataSource, spec: Spec) {
  // Only JSON data crosses into the helper namespace. No notebook names are assigned.
  const payload = JSON.stringify({ source, ...spec });
  return (
    'exec(' +
    JSON.stringify(exploreSource) +
    ', {"__name__":"__seamind_explorer__", "env":globals(), "req":__import__("json").loads(' +
    JSON.stringify(payload) +
    ')})'
  );
}
export async function inspect(
  kernelId: string,
  source: DataSource,
  spec: Spec,
): Promise<Result> {
  const res = await terminalApi.evalPythonKernel({
    kernelId,
    code: requestCode(source, spec),
  });
  if (!res.ok)
    throw new Error(
      (res.error || res.stderr || '数据检查失败').trim().split('\n').at(-1),
    );
  try {
    return JSON.parse(res.stdout);
  } catch {
    throw new Error('数据预览响应不完整，请减少字段后重试');
  }
}
function withPlot(query: string, plotSql?: string) {
  if (!plotSql) return query;
  return (
    'WITH scoped AS (\n' +
    query +
    '\n)\nSELECT * FROM (\n' +
    plotSql +
    '\n) AS plotted'
  );
}
export function datasetSql(source: DataSource, result: Result) {
  const name = '"' + source.name.replaceAll('"', '""') + '"';
  const table =
    source.kind !== 'variable' && result.expr.startsWith('_db.')
      ? result.expr.slice(4).replace(/^([^(]+)\(.+\)$/, '$1') +
        "('" +
        source.path?.replaceAll("'", "''") +
        "')"
      : name;
  const query = result.scoped.replace(
    'FROM "source_data"',
    () => 'FROM ' + table,
  );
  return (
    (table === name
      ? '-- 请先在 DuckDB 将数据注册为 ' + name.replace(/[\r\n]/g, ' ') + '\n'
      : '') +
    withPlot(query, result.plotSql) +
    ';'
  );
}
export function analysisPython(
  source: DataSource,
  result: Result,
  chart: Chart,
) {
  const load =
    source.kind !== 'variable' && result.expr.startsWith('_db.')
      ? result.expr + '.create_view("source_data")'
      : '_db.register("source_data", ' + result.expr + ')';
  const query = withPlot(result.scoped, result.plotSql);
  const output =
    source.kind === 'variable' && source.name === 'df_analysis'
      ? 'df_analysis_result'
      : 'df_analysis';
  const py = [
    'import duckdb as _duckdb',
    'with _duckdb.connect(":memory:", config={"threads": 2}) as _db:',
    '    ' + load,
    '    ' + output + ' = _db.execute(' + JSON.stringify(query) + ').df()',
  ];
  if (!result.plotSql) return [...py, output].join('\n');
  py.push('import matplotlib.pyplot as plt', '_d = ' + output + '.copy()');
  const label = JSON.stringify(source.name + ' · ' + plots[chart.kind]);
  switch (chart.kind) {
    case 'box':
      py.push(
        'plt.figure().subplots().bxp([dict(label=str(n), whislo=lo, q1=a, med=b, q3=c, whishi=hi) for n, lo, a, b, c, hi in _d.itertuples(index=False, name=None)], showfliers=False)',
      );
      break;
    case 'heat':
      py.push(
        'plt.imshow(_d.pivot(index=_d.columns[1], columns=_d.columns[0], values=_d.columns[2]), aspect="auto")',
        'plt.colorbar()',
      );
      break;
    case 'surface':
    case 'scatter3d':
      py.push(
        '_ax = plt.figure().add_subplot(projection="3d")',
        '_ax.' +
          (chart.kind === 'surface' ? 'plot_trisurf' : 'scatter') +
          '(_d.iloc[:, 0], _d.iloc[:, 1], _d.iloc[:, 2])',
      );
      break;
    case 'candle':
      py.push(
        '_ax = plt.figure().subplots()',
        '_x = range(len(_d))',
        '_open, _close, _low, _high = (_d.iloc[:,i].astype(float) for i in range(1,5))',
        '_colors = ["#db574a" if c >= o else "#15977b" for o,c in zip(_open,_close)]',
        '_ax.vlines(_x, _low, _high, color=_colors)',
        '_ax.bar(_x, _close - _open, bottom=_open, color=_colors, edgecolor=_colors, width=0.65)',
        '_ticks = _x[::max(1,len(_d)//8)]',
        '_ax.set_xticks(list(_ticks), _d.iloc[list(_ticks),0].astype(str), rotation=30)',
        'if len(_d.columns) == 6:',
        '    _ax.twinx().bar(_x, _d.iloc[:,5], color="#8c9ca8", alpha=0.2)',
      );
      break;
    case 'density':
      py.push(
        'plt.plot(_d.iloc[:,0], _d.iloc[:,1] / _d.iloc[:,1].sum() / (_d.iloc[1,0]-_d.iloc[0,0] if len(_d)>1 else 1))',
      );
      break;
    default:
      py.push(
        '_d.plot(x=0, kind="' +
          (chart.kind === 'hist' ? 'bar' : chart.kind) +
          '"' +
          (chart.kind === 'scatter' ? ', y=1' : '') +
          ')',
      );
  }
  return [
    ...py,
    'plt.title(' + label + ')',
    'plt.tight_layout()',
    'plt.show()',
  ].join('\n');
}
export function analysisNotebook(source: DataSource, python: string) {
  const id = makeCodeLabCellId();
  const title =
    source.name.replace(/[\\/:*?"<>|\r\n]/g, '_') +
    ' · 分析 ' +
    id.slice(-4) +
    '.ipynb';
  const cells: CodeLabCell[] = [
    {
      id: makeCodeLabCellId(),
      kind: 'code',
      language: 'python',
      source: python,
      stdinInput: '',
      executionCount: null,
      status: 'idle',
      outputs: [],
    },
  ];
  upsertCodeLabFile({
    id: 'codelab-' + id,
    title,
    folder: '数据分析',
    language: 'python',
    cells,
    tags: ['Python', '数据分析'],
    starred: false,
  });
  return title;
}
