import { terminalApi } from '../terminal-api';
import type { Action, DataSource, Field } from './analysis';
import jobs from './jobs.py?raw';
import explore from './explore.py?raw';
import models from './models.py?raw';
import series from './series.py?raw';
import neural from './neural.py?raw';

export const taskNames = {
  regression: '回归',
  classification: '分类',
  unsupervised: '无监督',
  series: '时序与因子',
};
export type Task = keyof typeof taskNames;
export const names = {
  linear: '线性回归',
  ridge: 'Ridge',
  lasso: 'Lasso',
  rolling: '滑窗 Ridge',
  arima: 'ARIMA',
  logistic: '逻辑回归',
  svm: 'SVM',
  knn: 'KNN',
  forest: '随机森林',
  xgb: 'XGBoost',
  lgbm: 'LightGBM',
  kmeans: 'K-Means',
  dbscan: 'DBSCAN',
  pca: 'PCA',
  umap: 'UMAP',
  isolation: '孤立森林',
  mlp: 'MLP',
  cnn: '1D CNN',
  lstm: 'LSTM',
  series: '滚动分析',
};
export type Model = keyof typeof names;
export const nets: Model[] = ['mlp', 'cnn', 'lstm'];
const shared: Model[] = ['forest', 'xgb', 'lgbm', ...nets];
export const choices: Record<Task, Model[]> = {
  regression: ['linear', 'ridge', 'lasso', 'rolling', 'arima', ...shared],
  classification: ['logistic', 'svm', 'knn', ...shared],
  unsupervised: ['pca', 'kmeans', 'dbscan', 'umap', 'isolation'],
  series: ['series'],
};
export const dependencies: Partial<Record<Model, string>> = {
  arima: 'statsmodels',
  mlp: 'torch',
  cnn: 'torch',
  lstm: 'torch',
  xgb: 'xgboost',
  lgbm: 'lightgbm',
  umap: 'umap-learn',
};
export function defaults(fields: Field[], task: Task = 'regression') {
  const target =
    task === 'unsupervised'
      ? ''
      : (fields.find((f) => /^(y|target|label|close|price)$/i.test(f.name))
          ?.name ??
        fields.filter((f) => f.numeric).at(-1)?.name ??
        fields.at(-1)?.name ??
        '');
  const order =
    task === 'series'
      ? (fields.find((f) => /date|time|日期|时间/i.test(f.name + f.type))
          ?.name ?? '')
      : '';
  return {
    task,
    target,
    order,
    asset: '',
    features:
      task === 'series'
        ? []
        : fields
            .filter((f) => f.numeric && f.name !== target && f.name !== order)
            .slice(0, 12)
            .map((f) => f.name),
    models: choices[task].slice(0, task === 'regression' ? 2 : 1),
    seed: 42,
    test: 15,
    validation: 15,
    gap: 0,
    fill: 'median',
    folds: task === 'series' ? 3 : 1,
    search: 'single',
    jobs: 1,
    trials: 5,
    groups: 3,
    epsilon: 0.5,
    window: 5,
    epochs: 30,
    hidden: 32,
    lr: 0.001,
    optimizer: 'adam',
    horizon: 1,
    cost: 5,
    period: 7,
    freq: '',
    save: false,
  };
}
export type Config = ReturnType<typeof defaults>;
export type Request = {
  source: DataSource;
  config: Config;
  actions: Action[];
  origin?: string;
  versions: Record<string, string | null>;
};
export type HistoryItem = {
  id: string;
  name: string;
  created: number;
  state: string;
  task: Task;
  models: string;
};
export type History = {
  items: HistoryItem[];
  more: boolean;
  versions: Request['versions'];
  executable: string;
};
export type Status = {
  id: string;
  state: string;
  message: string;
  progress: { curve?: number[][]; trials?: Trial[] };
  folder: string;
  request: Request;
};
type Metrics = Record<string, number | null>;
type Trial = {
  value: number;
  loss?: number;
  parameter: string;
  pruned?: boolean;
};
export type Layer = {
  code?: string;
  name: string;
  input: number[];
  output: number[];
  params: number;
  activation: number[];
  gradients?: number[];
  norm?: number;
  min: number;
  max: number;
  mean: number;
};
export type ResultModel = {
  key: Model;
  error?: string;
  warning?: string;
  metrics?: Metrics;
  test?: Metrics;
  seconds?: number;
  params?: Record<string, unknown>;
  artifact?: string;
  labels?: string[];
  confusion?: number[][];
  roc?: number[][];
  points?: number[][];
  fit?: {
    field: string;
    reference: number;
    line: number[][];
    observations: number[][];
  };
  residuals?: number[];
  importance?: [string, number][];
  imputation?: Metrics;
  projection?: [number, number, string][];
  projectionTitle?: string;
  centers?: number[][];
  centerPath?: number[][][];
  boundary?: number[][];
  supports?: [number, number, string][];
  components?: [string, number][][];
  axis?: string;
  surface?: number[];
  trials?: Trial[];
  foldScores?: Metrics[];
  layers?: Layer[];
  curve?: number[][];
  bestEpoch?: number;
  device?: string;
  gpuMB?: number;
  examples?: {
    row: number;
    actual: unknown;
    predicted: unknown;
    error?: number;
    inputs: Record<string, unknown>;
    transformed?: Record<string, unknown>;
  }[];
  seriesName?: string;
  series?: Record<string, [string, number][]>;
  acf?: number[];
  pacf?: number[];
  factors?: {
    name: string;
    IC: number;
    RankIC: number;
    observations: number;
    groups: number[];
    turnover: number;
    net: number;
    decay: Metrics;
  }[];
  correlation?: number[][];
};
export type Summary = {
  version: string;
  evaluation: string;
  counts: number[];
  dropped: number;
  models: ResultModel[];
  seconds: number;
  peakMB?: number;
  cpuSeconds?: number;
};
export type Experiment = { status: Status; summary: Summary };
export function comparable(a: Experiment, b: Experiment) {
  const x = a.status.request.config,
    y = b.status.request.config;
  return (
    a.summary.version === b.summary.version &&
    a.summary.evaluation === b.summary.evaluation &&
    x.target === y.target &&
    x.task === y.task &&
    x.task !== 'series' &&
    x.task !== 'unsupervised'
  );
}
export function problem(
  c: Config,
  fields: Field[],
  actions: Action[],
  versions: Request['versions'],
) {
  if (actions.some((a) => ['median', 'mean', 'outlier'].includes(a.op)))
    return '请先撤销全表均值、中位数或异常筛选，实验内可按训练集填补。';
  if (!c.models.length) return '选择至少一个模型';
  if (c.task !== 'unsupervised' && !c.target) return '选择目标字段';
  if (
    c.task !== 'series' &&
    !c.features.length &&
    !(c.models.length === 1 && c.models[0] === 'arima')
  )
    return '选择输入特征';
  if (c.features.length > (c.task === 'series' ? 12 : 64))
    return c.task === 'series' ? '因子最多 12 列' : '特征最多 64 列';
  if (c.task === 'series' && c.features.length && !c.asset)
    return '做横截面分析请指定标的列，单序列可清空因子。';
  if (
    [c.target, c.order, c.asset, ...c.features].some(
      (k) => k && !fields.some((f) => f.name === k),
    )
  )
    return '原实验字段不在当前数据中，请切回原数据或重选字段。';
  if (
    !c.order &&
    (c.folds > 1 ||
      c.task === 'series' ||
      c.models.some((m) => ['rolling', 'arima', 'lstm', 'cnn'].includes(m)))
  )
    return '请指定时间字段';
  if (c.validation + c.test > 90) return '训练集比例过低';
  const need = [
    'duckdb',
    'scikit-learn',
    'pandas',
    'numpy',
    ...c.models.map((k) => dependencies[k]),
    c.search === 'tpe' ? 'optuna' : undefined,
  ].filter((k): k is string => !!k && !versions[k]);
  if (need.length)
    return '缺少 ' + [...new Set(need)].join('、') + '，请查看环境';
  return '';
}
export function controlCode(data: Record<string, unknown>) {
  const payload = JSON.stringify(
    data.op === 'start'
      ? { ...data, modules: { models, series, neural, explore } }
      : data,
  );
  return (
    '(lambda s: exec(s, {"__name__":"__seamind_ml__", "env":globals(), "script":s, "req":__import__("json").loads(' +
    JSON.stringify(payload) +
    ')}))(' +
    JSON.stringify(jobs) +
    ')'
  );
}
export async function request<T>(
  kernel: string,
  data: Record<string, unknown>,
): Promise<T> {
  let json = '',
    chunk = 0;
  for (;;) {
    const code = controlCode({ ...data, chunk });
    if (new TextEncoder().encode(code).length > 120000)
      throw new Error('配置超出内核上限，请减少筛选条件');
    const res = await terminalApi.evalPythonKernel({ kernelId: kernel, code });
    if (!res.ok)
      throw new Error(
        (res.error || res.stderr || '实验请求失败').trim().split('\n').at(-1),
      );
    const page = JSON.parse(res.stdout);
    json += page.chunk;
    if (!page.more) return JSON.parse(json) as T;
    chunk += 24000;
  }
}
export const fmt = (v: unknown) =>
  v == null
    ? '—'
    : typeof v === 'number'
      ? v.toLocaleString('zh-CN', { maximumSignificantDigits: 5 })
      : String(v);
export const describe = (m?: Record<string, unknown>) =>
  Object.entries(m ?? {})
    .map(([k, v]) => k + ' ' + fmt(v))
    .join(' · ');
export function report(e: Experiment, model: ResultModel, answer: string) {
  const { source, origin, config, actions, versions } = e.status.request;
  return [
    '# ' + source.name + ' · ' + taskNames[config.task] + '实验',
    origin,
    '实验编号 ' + e.status.id,
    '数据版本 ' + e.summary.version,
    '特征 ' + config.features.join('、'),
    '目标 ' + (config.target || '无'),
    '训练 / 验证 / 测试 ' + e.summary.counts.join(' / '),
    ...e.summary.models.map(
      (m) =>
        '## ' +
        names[m.key] +
        '\n' +
        (m.error ?? describe(m.metrics)) +
        (m.test ? '\n\n留出测试 ' + describe(m.test) : ''),
    ),
    model.importance &&
      '特征权重 ' + describe(Object.fromEntries(model.importance)),
    model.factors && JSON.stringify(model.factors),
    answer && '## Agent 讲解 · ' + names[model.key] + '\n' + answer,
    '## 复现设置',
    JSON.stringify({ config, actions, versions }, null, 2),
  ]
    .filter(Boolean)
    .join('\n\n');
}
