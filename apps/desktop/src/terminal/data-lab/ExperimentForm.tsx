import type { Field } from './analysis';
import {
  choices,
  defaults,
  dependencies,
  nets,
  names,
  taskNames,
  type Config,
  type History,
  type Task,
} from './experiments';

function toggle<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}
const canTune = (k: string) =>
  [
    'ridge',
    'lasso',
    'rolling',
    'forest',
    'xgb',
    'lgbm',
    'knn',
    'logistic',
    'svm',
  ].includes(k);
export default function ExperimentForm({
  fields,
  c,
  set,
  history,
}: {
  fields: Field[];
  c: Config;
  set: (c: Config) => void;
  history?: History;
}) {
  const patch = (p: Partial<Config>) => set({ ...c, ...p });
  const supervised = ['regression', 'classification'].includes(c.task),
    series = c.task === 'series',
    net = c.models.some((m) => nets.includes(m));
  const available = fields.filter(
    (f) => ![c.asset, c.order, c.target].includes(f.name),
  );
  function col(k: 'asset' | 'order' | 'target', label: string, empty: string) {
    return (
      <label>
        {label}
        <select
          value={c[k]}
          onChange={(e) => {
            const v = e.target.value;
            patch({
              [k]: v,
              features: c.features.filter((x) => x !== v),
              ...(!v && k === 'order' && !series ? { folds: 1 } : {}),
              ...(!v && k === 'asset' ? { features: [] } : {}),
            });
          }}
        >
          <option value="">{empty}</option>
          {fields
            .filter(
              (f) =>
                f.name === c[k] ||
                ![c.asset, c.order, c.target].includes(f.name),
            )
            .map((f) => (
              <option key={f.name} value={f.name}>
                {f.name} · {f.type}
              </option>
            ))}
        </select>
      </label>
    );
  }
  function num(
    k: keyof Config,
    label: string,
    min: number,
    max: number,
    step = 1,
  ) {
    return (
      <label>
        {label}
        <input
          key={k + ':' + String(c[k])}
          type="number"
          min={min}
          max={max}
          step={step}
          defaultValue={String(c[k])}
          onBlur={(e) => {
            const x = e.target.valueAsNumber;
            const v = Number.isFinite(x)
              ? Math.max(min, Math.min(max, step === 1 ? Math.round(x) : x))
              : Number(c[k]);
            e.target.value = String(v);
            if (v !== c[k]) patch({ [k]: v });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </label>
    );
  }
  function select(
    k: keyof Config,
    label: string,
    options: Record<string, string>,
  ) {
    return (
      <label>
        {label}
        <select
          value={String(c[k])}
          onChange={(e) => patch({ [k]: e.target.value })}
        >
          {Object.entries(options).map(([v, title]) => (
            <option value={v} key={v}>
              {title}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const tunable = c.models.some(canTune);
  return (
    <>
      <div className="dl-switch ml-tasks" role="group" aria-label="任务类型">
        {Object.entries(taskNames).map(([task, title]) => (
          <button
            key={task}
            aria-pressed={c.task === task}
            onClick={() => {
              if (c.task !== task) {
                set(defaults(fields, task as Task));
              }
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {c.task !== 'unsupervised' &&
        col('target', series ? '价格或数值' : '预测目标', '选择字段')}
      {(supervised || series) &&
        col('order', '时间字段', series ? '选择时间' : '随机切分')}
      {series && col('asset', '标的列', '单序列')}
      {(!series || c.asset) && (
        <>
          <div className="dl-line">
            <b>
              {series ? '因子' : '特征'} · {c.features.length}
            </b>
            <button
              className="dl-push"
              onClick={() =>
                patch({
                  features: available
                    .filter((f) => f.numeric)
                    .slice(0, series ? 12 : 64)
                    .map((f) => f.name),
                })
              }
            >
              数值列
            </button>
            <button onClick={() => patch({ features: [] })}>清空</button>
          </div>
          <div className="ml-fields">
            {available.map((f) => (
              <label title={f.name + ' · ' + f.type} key={f.name}>
                <input
                  type="checkbox"
                  checked={c.features.includes(f.name)}
                  onChange={() =>
                    patch({ features: toggle(c.features, f.name) })
                  }
                />
                <span>{f.name}</span>
                <small>{f.type}</small>
              </label>
            ))}
          </div>
        </>
      )}
      {!series && (
        <>
          <b>模型 · {c.models.length}</b>
          <div className="ml-options">
            {choices[c.task].map((k) => {
              const dep = dependencies[k],
                missing = dep && history && !history.versions[dep];
              return (
                <button
                  title={missing ? '缺少 ' + dep : names[k]}
                  key={k}
                  aria-pressed={c.models.includes(k)}
                  onClick={() => {
                    const models = toggle(c.models, k);
                    patch({
                      models,
                      ...(!models.some(canTune) ? { search: 'single' } : {}),
                    });
                  }}
                >
                  {names[k]}
                  {missing ? ' · 缺包' : ''}
                </button>
              );
            })}
          </div>
          {select('fill', '数值缺失填补', {
            median: '中位数',
            mean: '均值',
            constant: '填 0',
          })}
          {num('seed', '随机种子', 0, 2147483647)}
        </>
      )}
      {supervised && (
        <>
          <b>
            {c.order ? '按时间切分' : '随机切分'} · 训练{' '}
            {100 - c.test - c.validation}%
          </b>
          <div className="ml-pair">
            {num('validation', '验证 %', 5, 40)}
            {num('test', '测试 %', 5, 40)}
          </div>
          <small>
            按验证集{c.task === 'regression' ? ' MAE 最低' : '宏平均 F1 最高'}
            选优。仅优胜模型评估留出测试集。
          </small>
          {c.models.includes('arima') && (
            <small>ARIMA 仅使用目标历史值，不使用外生特征。</small>
          )}
          {tunable && (
            <>
              {select('search', '自动调参', {
                single: '模型默认值',
                grid: '网格',
                random: '随机',
                tpe: 'Optuna TPE',
              })}
              {c.search !== 'single' && (
                <>
                  {num('trials', '试验次数', 1, c.search === 'tpe' ? 20 : 5)}
                  {c.search !== 'tpe' && num('jobs', '并行数', 1, 2)}
                  <small>
                    每个可调模型搜索一个参数。
                    {c.search === 'tpe' ? '按折剪枝。' : '候选最多 5 组。'}
                  </small>
                </>
              )}
            </>
          )}
        </>
      )}
      {series && (
        <>
          {select('freq', '重采样', {
            '': '按原始日期',
            D: '日',
            'W-FRI': '周五截止',
            ME: '月末',
          })}
          {num('period', '季节周期', 2, 365)}
          {num('horizon', '预测期', 1, 60)}
          {c.asset && num('cost', '成本（基点）', 0, 1000, 0.1)}
          <small>
            按观测日期对齐，缺失价格不向前补。多标的时单序列图展示首个标的。
          </small>
        </>
      )}
      {(series || c.order) && (
        <>
          {num('gap', '隔离行数', 0, 50000)}
          {(series ||
            c.models.some((m) => !nets.includes(m) && m !== 'arima')) &&
            num(
              'folds',
              series ? '滚动折数' : '传统模型滚动折数',
              series ? 3 : 1,
              10,
            )}
        </>
      )}
      {(series ||
        c.models.some((m) => ['rolling', 'cnn', 'lstm'].includes(m))) &&
        num('window', '回看窗口', 2, 120)}
      {(c.models.includes('kmeans') || (series && c.asset)) &&
        num('groups', '分组数', 2, 12)}
      {c.models.includes('dbscan') &&
        num('epsilon', '邻域半径', 0.01, 100, 0.05)}
      {net && (
        <>
          <b>网络设置</b>
          {num('hidden', '隐藏宽度', 2, 512)}
          {num('epochs', '最大轮次', 1, 300)}
          {num('lr', '学习率', 0.000001, 1, 0.0001)}
          {select('optimizer', '优化器', {
            adam: 'Adam',
            sgd: 'SGD',
            momentum: 'Momentum',
          })}
        </>
      )}
      {!series && (
        <label>
          <input
            type="checkbox"
            checked={c.save}
            onChange={(e) => patch({ save: e.target.checked })}
          />
          保存模型文件（含训练参数和预处理）
        </label>
      )}
      <small>
        按当前清洗步骤读取全量数据，忽略预览分页和抽样。配置、代码和样例结果保存在本机。
      </small>
    </>
  );
}
