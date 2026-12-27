import { useState } from 'react';
import { fmt, describe, type ResultModel } from './experiments';
const palette = [
  'var(--accent)',
  '#e48d38',
  '#8590c8',
  '#b8627a',
  '#3a9992',
  '#b8a155',
];
type P = [number, number, string?];
function plotPoints(a: number[][]) {
  return a.map(([x, y]): P => [x, y]);
}
function sampledLine(a: number[]): P[] {
  return a.map((y, x) => [x, y]);
}
export function Plot({
  title,
  points,
  lines = [],
  scatter = false,
  bars = false,
  diagonal = false,
  boundary,
  centers,
  supports,
  labels,
}: {
  title: string;
  points: P[];
  lines?: P[][];
  scatter?: boolean;
  bars?: boolean;
  diagonal?: boolean;
  boundary?: number[][];
  centers?: number[][];
  supports?: P[];
  labels?: string[];
}) {
  const all = [
    ...points,
    ...lines.flat(),
    ...(centers ?? []),
    ...(supports ?? []),
  ].filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (!all.length) return null;
  const xx = all.map((p) => p[0]),
    yy = all.map((p) => p[1]);
  if (boundary) {
    xx.push(-3.125, 3.125);
    yy.push(-3.125, 3.125);
  }
  if (bars) yy.push(0);
  const xmin = Math.min(...xx),
    xmax = Math.max(...xx),
    ymin = Math.min(...yy),
    ymax = Math.max(...yy);
  const x = (v: number) => 10 + (340 * (v - xmin)) / (xmax - xmin || 1),
    y = (v: number) => 142 - (134 * (v - ymin)) / (ymax - ymin || 1);
  const classes = [...new Set(points.map((p) => p[2]).filter(Boolean))];
  const a = Math.max(xmin, ymin),
    b = Math.min(xmax, ymax);
  return (
    <figure className="ml-plot">
      <figcaption>{title}</figcaption>
      <svg viewBox="0 0 360 150" role="img" aria-label={title}>
        {[8, 41.5, 75, 108.5, 142].map((v) => (
          <path key={v} d={'M10 ' + v + 'H350'} stroke="var(--line)" />
        ))}
        {boundary?.map((row, j) =>
          row.map((score, i) => (
            <rect
              key={j * 25 + i}
              x={x(i / 4 - 3.125)}
              y={y(j / 4 - 2.875)}
              width={x(0.25) - x(0) + 0.2}
              height={y(0) - y(0.25) + 0.2}
              fill={palette[Number(score > 0)]}
              opacity={0.06 + Math.min(0.16, Math.abs(score) * 0.1)}
            />
          )),
        )}
        {diagonal && a < b && (
          <line
            x1={x(a)}
            y1={y(a)}
            x2={x(b)}
            y2={y(b)}
            stroke="var(--muted)"
            strokeDasharray="4 3"
          />
        )}
        {bars
          ? points.map(([i, v]) => (
              <line
                key={i}
                x1={x(i)}
                x2={x(i)}
                y1={y(0)}
                y2={y(v)}
                stroke={palette[Number(v < 0)]}
                strokeWidth={Math.min(13, 255 / points.length)}
              >
                <title>
                  {fmt(i)} · {fmt(v)}
                </title>
              </line>
            ))
          : scatter
            ? points.map(([u, v, k], i) => (
                <circle
                  key={i}
                  cx={x(u)}
                  cy={y(v)}
                  r={2.7}
                  fill={
                    palette[Math.max(0, classes.indexOf(k)) % palette.length]
                  }
                  opacity=".72"
                >
                  <title>{[fmt(u), fmt(v), k].join(' ')}</title>
                </circle>
              ))
            : null}
        {(bars || scatter ? lines : [points, ...lines]).map((line, i) => (
          <polyline
            key={i}
            points={line
              .filter((p) => Number.isFinite(p[1]))
              .map(([u, v]) => x(u) + ',' + y(v))
              .join(' ')}
            stroke={palette[i % palette.length]}
            strokeWidth="1.8"
            fill="none"
          />
        ))}
        {centers?.map(([u, v = 0], i) => (
          <path
            key={i}
            d={`M${x(u) - 5} ${y(v)}h10M${x(u)} ${y(v) - 5}v10`}
            stroke="var(--ink)"
            strokeWidth="2.5"
          />
        ))}
        {supports?.map(([u, v], i) => (
          <circle
            key={i}
            cx={x(u)}
            cy={y(v)}
            r="4"
            stroke="var(--ink)"
            strokeWidth=".8"
            fill="none"
          />
        ))}
      </svg>
      <small>
        X {fmt(xmin)} → {fmt(xmax)} Y {fmt(ymin)} → {fmt(ymax)}
      </small>
      {classes.length > 0 && (
        <div className="dl-line">
          {classes.slice(0, 12).map((k, i) => (
            <small key={k} style={{ color: palette[i % palette.length] }}>
              ● {labels?.[Number(k)] ?? k}
            </small>
          ))}
        </div>
      )}
    </figure>
  );
}
export function Loss({ curve }: { curve: number[][] }) {
  return (
    <Plot
      title="损失 · 训练（主色）/ 验证（橙）"
      points={plotPoints(curve)}
      lines={[curve.map(([epoch, , val]): P => [epoch, val])]}
    />
  );
}
function Matrix({
  data,
  labels,
  title,
}: {
  data: number[][];
  labels: string[];
  title: string;
}) {
  const peak = Math.max(1, ...data.flat().map(Math.abs));
  return (
    <section>
      <b>{title}</b>
      <div className="ml-table">
        <table>
          <thead>
            <tr>
              <th />
              {labels.map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row, i) => (
              <tr key={i}>
                <th>{labels[i]}</th>
                {row.map((v, j) => (
                  <td
                    key={j}
                    style={{
                      background: `color-mix(in srgb,var(--accent) ${Math.round((Math.abs(v) * 30) / peak)}%,transparent)`,
                    }}
                  >
                    {fmt(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
export default function Results({
  m,
  layer,
  setLayer,
}: {
  m: ResultModel;
  layer: number;
  setLayer: (i: number) => void;
}) {
  const [iteration, setIteration] = useState<number>();
  const d = m.layers?.[layer],
    path = m.centerPath,
    step = iteration ?? (path?.length ?? 1) - 1;
  if (m.error) return <div className="dl-error">{m.error}</div>;
  return (
    <>
      {m.warning && <div className="dl-error">{m.warning}</div>}
      {m.test && (
        <div className="ml-test">
          <b>留出测试集</b> {describe(m.test)}
        </div>
      )}
      {m.artifact && <small>模型文件 {m.artifact}</small>}
      {m.layers && (
        <>
          <div className="dl-line">
            {m.layers.map((l, i) => (
              <button
                key={i}
                aria-pressed={i === layer}
                onClick={() => setLayer(i)}
              >
                {i + 1} · {l.name.split('(')[0]}
              </button>
            ))}
          </div>
          {d && (
            <>
              <b>{d.name}</b>
              {d.code && (
                <div>
                  <code>{d.code}</code>
                </div>
              )}
              <small>
                {d.input.join(' × ')} → {d.output.join(' × ')} 参数{' '}
                {fmt(d.params)} 梯度范数 {fmt(d.norm)}
              </small>
              <small>
                最佳轮次 {m.bestEpoch} · {m.device}{' '}
                {m.gpuMB != null && ' · 峰值显存 ' + fmt(m.gpuMB) + ' MB'} ·
                学习率 {fmt(m.curve?.at(-1)?.[3])} ·
                最佳权重在首批训练样本上的分布
              </small>
              <div className="ml-plots">
                <Plot
                  title={
                    '激活 · 均值 ' +
                    fmt(d.mean) +
                    ' · ' +
                    fmt(d.min) +
                    ' 至 ' +
                    fmt(d.max)
                  }
                  points={sampledLine(d.activation)}
                  bars
                />
                {d.gradients && (
                  <Plot
                    title="参数梯度 · 频数"
                    points={sampledLine(d.gradients)}
                    bars
                  />
                )}
              </div>
            </>
          )}
        </>
      )}
      {path && (
        <label>
          质心迭代 {step + 1} / {path.length}
          <input
            type="range"
            min={0}
            max={path.length - 1}
            value={step}
            onChange={(e) => setIteration(Number(e.target.value))}
          />
        </label>
      )}
      <div className="ml-plots">
        {m.curve && <Loss curve={m.curve} />}
        {m.fit && (
          <Plot
            title={
              m.fit.field +
              ' · 拟合曲线与验证样本，其他特征固定为第 ' +
              m.fit.reference +
              ' 行'
            }
            points={plotPoints(m.fit.observations)}
            lines={[plotPoints(m.fit.line)]}
            scatter
          />
        )}
        {m.points && (
          <Plot
            title="真实值 × 预测值 · 虚线为理想预测"
            points={plotPoints(m.points)}
            scatter
            diagonal
          />
        )}
        {m.residuals && (
          <Plot
            title="残差分布 · 分箱 / 频数"
            points={sampledLine(m.residuals)}
            bars
          />
        )}
        {m.roc && (
          <Plot
            title="ROC · 假阳性率 / 真阳性率"
            points={plotPoints(m.roc)}
            diagonal
          />
        )}
        {m.projection && (
          <Plot
            title={
              (m.projectionTitle ?? '投影') +
              (m.supports ? ' · 圆环为支持向量' : '')
            }
            points={m.projection}
            scatter
            boundary={m.boundary}
            supports={m.supports}
            labels={m.labels}
            centers={path?.[step] ?? m.centers}
          />
        )}
        {m.key === 'logistic' && m.boundary && (
          <Plot
            title="Sigmoid · 决策分数 / 正类概率"
            points={Array.from(
              { length: 101 },
              (_, i) => [i / 10 - 5, 1 / (1 + Math.exp(5 - i / 10))] as P,
            )}
          />
        )}
        {m.acf && (
          <Plot title="ACF · 自相关" points={sampledLine(m.acf)} bars />
        )}
        {m.pacf && (
          <Plot title="PACF · 偏自相关" points={sampledLine(m.pacf)} bars />
        )}
        {Object.entries(m.series ?? {}).map(([name, rows]) => (
          <Plot
            key={name}
            title={
              m.seriesName +
              ' · ' +
              name +
              ' · ' +
              rows[0]?.[0].slice(0, 10) +
              ' — ' +
              rows.at(-1)?.[0].slice(0, 10)
            }
            points={sampledLine(rows.map((r) => r[1]))}
          />
        ))}
      </div>
      {m.confusion && m.labels && (
        <Matrix
          title="混淆矩阵 · 行为真实类别，列为预测类别"
          data={m.confusion}
          labels={m.labels}
        />
      )}
      {m.importance?.length ? (
        <section>
          <b>特征重要性 / 标准化后系数绝对值</b>
          {m.importance.map(([name, v]) => (
            <div className="ml-weight" key={name}>
              <span title={name}>{name}</span>
              <meter min={0} max={m.importance?.[0][1] || 1} value={v} />
              {fmt(v)}
            </div>
          ))}
        </section>
      ) : null}

      {m.components?.map((component, i) => (
        <div key={i}>
          PC{i + 1} · {describe(Object.fromEntries(component))}
        </div>
      ))}
      {m.factors?.map((f) => (
        <section key={f.name}>
          <b>
            {f.name} · {f.observations} 个有效截面
          </b>
          <p>
            IC {fmt(f.IC)} Rank IC {fmt(f.RankIC)} 高分组换手 {fmt(f.turnover)}{' '}
            扣费后期收益 {fmt(f.net)}
          </p>
          <small>分组均值（低 → 高） {f.groups.map(fmt).join(' / ')}</small>
          <small>IC 衰减（期） {describe(f.decay)}</small>
        </section>
      ))}
      {m.factors && m.correlation && (
        <Matrix
          title="原始观测因子相关性"
          labels={m.factors.map((f) => f.name)}
          data={m.correlation}
        />
      )}
      {m.foldScores && (
        <details open>
          <summary>滚动验证 · {m.foldScores.length} 折</summary>
          {m.foldScores.map((fold, i) => (
            <p key={i}>
              第 {i + 1} 折 {describe(fold)}
            </p>
          ))}
        </details>
      )}
      {!!m.trials?.length && (
        <details open>
          <summary>搜索过程 · {m.trials.length} 次 · 验证损失越低越好</summary>
          <div className="dl-line">
            {m.trials.map((t, i) => (
              <code key={i}>
                {t.parameter}={fmt(t.value)} → {t.pruned ? '剪枝' : fmt(t.loss)}
              </code>
            ))}
          </div>
        </details>
      )}
      {m.examples && (
        <section>
          <b>
            {m.confusion
              ? '误分类样本'
              : m.points
                ? '绝对误差最大的样本'
                : '样本明细'}
          </b>
          <small>行号按清洗后的输入顺序计，从 1 开始。展开查看输入值。</small>
          {!m.examples.length && <p>验证集中没有误分类。</p>}
          {m.examples.map((r) => (
            <details key={r.row}>
              <summary>
                第 {r.row} 行 ·{' '}
                {r.actual != null ? '真实 ' + fmt(r.actual) + ' → ' : ''}结果{' '}
                {fmt(r.predicted)}{' '}
                {r.error != null && !m.confusion
                  ? ' · 误差 ' + fmt(r.error)
                  : ''}
              </summary>
              {Object.entries(r.inputs).map(([k, v]) => (
                <div key={k}>
                  {k} {fmt(v)}
                  {v == null && m.imputation?.[k] != null
                    ? ' → 填补 ' + fmt(m.imputation[k])
                    : ''}
                </div>
              ))}
              {r.transformed && Object.keys(r.transformed).length > 0 && (
                <small>
                  标准化与独热编码后（当前行，最多 48 列） ·{' '}
                  {describe(r.transformed)}
                </small>
              )}
            </details>
          ))}
        </section>
      )}
    </>
  );
}
