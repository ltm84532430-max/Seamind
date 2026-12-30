import { StageTools } from './InstrumentStage';
import { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  SurfaceAnalysisViewport,
  type Overlay,
} from '../engines/SurfaceAnalysisViewport';
import {
  fieldModes,
  fieldExample,
  type FieldProblem,
  type FieldMode,
  type FieldSeries,
} from '../solvers/field-equations';
import { fieldGrid } from '../solvers/field-grid';
import type { Point2, Vec3 } from '../solvers/multivariable';
import type {
  Bounds,
  SurfaceSpec,
  SectionPoint,
} from '../solvers/surface-analysis';
import { BoundsEditor, fmt, Profile, useAnalysis } from './surface-tools';
import { colors } from './surface-overlay';

const equations = {
  heat: 'uₜ = αΔu − v · ∇u − λu + q',
  wave: 'uₜₜ + γuₜ = c²Δu + q',
  poisson: '−Δu = q(x, y)',
  laplace: 'Δu = 0',
  slice: 'u = F(x, y, z)',
};
interface Props {
  panel: HTMLDivElement | null;
  spec: SurfaceSpec;
  active: boolean;
  saved?: FieldProblem;
  onSave: (p: FieldProblem) => void;
  onBack: () => void;
  onExit: () => void;
}

function fromSurface(spec: SurfaceSpec): FieldProblem {
  if (spec.kind === 'implicit')
    return {
      ...fieldExample('slice'),
      bounds: spec.bounds,
      source: spec.formulas[0],
      params: spec.params,
    };
  const [a, b, c, d] = spec.bounds;
  return {
    ...fieldExample('heat'),
    bounds: spec.bounds,
    initial: spec.formulas[0],
    coefficient: 0.1 * Math.min(b - a, d - c) ** 2,
    insulated: true,
    reference: '',
    params: spec.params,
  };
}

export default function FieldLab({
  panel,
  spec,
  active,
  saved,
  onSave,
  onBack,
  onExit,
}: Props) {
  const [draft, setDraft] = useState(() => saved ?? fieldExample('heat'));
  const [job, setJob] = useState<{ problem: FieldProblem } | null>(() => ({
    problem: draft,
  }));
  const reply = useAnalysis<FieldSeries>(job);
  const { mode } = draft;
  const slice = mode === 'slice',
    heat = mode === 'heat',
    wave = mode === 'wave',
    timed = heat || wave;
  const edited = draft !== job?.problem;
  function change(patch: Partial<FieldProblem>) {
    setDraft({ ...draft, reference: '', ...patch });
  }
  function run(problem: FieldProblem) {
    setDraft(problem);
    setJob({ problem });
  }
  const numeric = (
    name: string,
    value: number,
    update: (v: number) => void,
  ) => (
    <label className="msa-row">
      {name}
      <input
        type="number"
        step="any"
        aria-label={name}
        required
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => update(e.currentTarget.valueAsNumber)}
      />
    </label>
  );
  const formula = (
    name: string,
    key: 'initial' | 'velocity' | 'boundary' | 'reference' | 'source',
  ) => (
    <label className="msa-row">
      {name}
      <input
        aria-label={name}
        required={key !== 'reference'}
        maxLength={512}
        placeholder={key === 'reference' ? '可选，计算网格最大误差' : ''}
        value={draft[key]}
        onChange={(e) => change({ [key]: e.target.value })}
      />
    </label>
  );
  const controls = (
    <div className="msa">
      <div className="msa-header">
        <button type="button" onClick={onBack}>
          ‹ 曲面
        </button>
        <strong>偏微分与场</strong>
        <select
          aria-label="方程类型"
          value={mode}
          onChange={(e) => run(fieldExample(e.target.value as FieldMode))}
        >
          {Object.entries(fieldModes).map(([k, name]) => (
            <option key={k} value={k}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <form
        className="msa-group"
        onSubmit={(e) => {
          e.preventDefault();
          run(draft);
        }}
      >
        <strong className="msa-legend">方程</strong>
        <div className="msa-row">
          <button type="button" onClick={() => run(fieldExample(mode))}>
            恢复示例
          </button>
          {spec.kind !== 'parametric' && (
            <button
              type="button"
              title={spec.disk ? '以圆盘的外接矩形为计算域' : ''}
              onClick={() => run(fromSurface(spec))}
            >
              {spec.kind === 'implicit'
                ? '切片当前 F'
                : spec.disk
                  ? '矩形域导入初值'
                  : '曲面作初值'}
            </button>
          )}
          {saved && (
            <button type="button" onClick={() => run(saved)}>
              载入配置
            </button>
          )}
        </div>
        <div className="msa-equation">{equations[mode]}</div>
        {mode !== 'laplace' && (
          <strong className="msa-legend">
            {timed ? '初值与系数' : slice ? '标量场' : '源项'}
          </strong>
        )}
        {timed && (
          <>
            {formula('初值 u₀', 'initial')}
            {wave && formula('初速度', 'velocity')}
          </>
        )}
        {mode !== 'laplace' &&
          formula(slice ? 'F(x,y,z)' : timed ? 'q(x,y,t)' : 'q(x,y)', 'source')}
        {timed && (
          <>
            <div className="msa-pair">
              {numeric(heat ? '扩散 α' : '波速 c', draft.coefficient, (v) =>
                change({ coefficient: v }),
              )}
              {numeric(heat ? '衰减 λ' : '阻尼 γ', draft.damping, (v) =>
                change({ damping: v }),
              )}
            </div>
            {heat && (
              <div className="msa-pair">
                {numeric('平流 vₓ', draft.drift[0], (v) =>
                  change({ drift: [v, draft.drift[1]] }),
                )}
                {numeric('平流 vᵧ', draft.drift[1], (v) =>
                  change({ drift: [draft.drift[0], v] }),
                )}
              </div>
            )}
          </>
        )}
        {!slice && <strong className="msa-legend">边界条件</strong>}
        {timed && (
          <label className="msa-row">
            边界
            <select
              aria-label="边界条件"
              value={draft.insulated ? 'mirror' : 'fixed'}
              onChange={(e) =>
                change({ insulated: e.target.value === 'mirror' })
              }
            >
              <option value="fixed">给定函数值 · Dirichlet</option>
              <option value="mirror">零法向导数 · Neumann</option>
            </select>
          </label>
        )}
        {!slice &&
          (!timed || !draft.insulated) &&
          formula(timed ? 'g(x,y,t)' : 'g(x,y)', 'boundary')}
        <strong className="msa-legend">
          {slice ? '采样网格' : '求解设置'}
        </strong>
        <div className="msa-pair">
          {timed &&
            numeric('时长 T', draft.endTime, (v) =>
              change({ endTime: v, reference: draft.reference }),
            )}
          <label className="msa-row">
            分段
            <select
              aria-label="方程网格"
              value={draft.segments}
              onChange={(e) =>
                change({
                  segments: +e.target.value,
                  reference: draft.reference,
                })
              }
            >
              {[16, 32, 48, 64, 96, 128].map((n) => (
                <option value={n} key={n}>
                  {n} × {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary>范围与对照 · {slice ? '空间盒' : '矩形域'}</summary>
          <BoundsEditor
            bounds={draft.bounds}
            labels={slice ? 'xyz' : 'xy'}
            onChange={(bounds) => change({ bounds })}
          />
          {!slice && formula('对照解', 'reference')}
          <small>
            {slice
              ? '沿 z 轴等距采样。'
              : '对照解用于比对，不参与求解。更改方程参数后请重新填写。'}
          </small>
        </details>
        {draft.params && Object.keys(draft.params).length > 0 && (
          <small>
            导入参数 ·{' '}
            {Object.entries(draft.params)
              .map(([k, v]) => k + ' = ' + fmt(v))
              .join(' · ')}
          </small>
        )}
        <div className="msa-row">
          <button className="msa-primary" type="submit">
            {slice ? '生成切片' : '求解方程'}
          </button>
          {job && !reply && (
            <button type="button" onClick={() => setJob(null)}>
              停止
            </button>
          )}
          <button
            type="button"
            disabled={!reply?.result || edited || saved === draft}
            onClick={() => onSave(draft)}
          >
            {saved === draft ? '配置已保存' : saved ? '更新配置' : '保存配置'}
          </button>
        </div>
        {edited && job && <small>已修改参数，画布保留上次计算结果。</small>}
        {reply?.error && <span role="alert">{reply.error}</span>}
      </form>
      {reply?.result && job && (
        <Diagnostics series={reply.result} problem={job.problem} />
      )}
    </div>
  );
  return (
    <>
      {panel && createPortal(controls, panel)}
      <div className="msa msa-stage">
        <StageTools>
          <div className="msa msa-toolbar">
            <strong>{fieldModes[job?.problem.mode ?? mode]}</strong>
            <span>{equations[job?.problem.mode ?? mode]}</span>
            <button type="button" onClick={onExit}>
              退出分析
            </button>
          </div>
        </StageTools>
        {reply?.result && job ? (
          <FieldPlayer
            active={active}
            panel={panel}
            series={reply.result}
            problem={job.problem}
          />
        ) : (
          <div className="msa-scene">
            <div role="status">
              {!job ? '已停止计算' : (reply?.error ?? '正在计算网格…')}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
function Diagnostics({
  series: s,
  problem: p,
}: {
  series: FieldSeries;
  problem: FieldProblem;
}) {
  const evolution = s.dt > 0;
  return (
    <div className="msa-group">
      <strong>
        {p.mode === 'heat'
          ? '显式差分 · 迎风平流'
          : p.mode === 'wave'
            ? '中心差分 · 波动传播'
            : p.mode === 'slice'
              ? '等距采样'
              : '五点差分 · 超松弛迭代'}
      </strong>
      <div className="msa-stats">
        <span>
          网格
          <b>
            {p.segments + 1} × {p.segments + 1}
          </b>
        </span>
        {evolution ? (
          <>
            <span>
              时间步数<b>{s.steps}</b>
            </span>
            <span>
              Δt<b>{fmt(s.dt)}</b>
            </span>
          </>
        ) : s.residual != null ? (
          <>
            <span>
              迭代次数<b>{s.steps}</b>
            </span>
            <span>
              最大残差<b>{fmt(s.residual)}</b>
            </span>
          </>
        ) : (
          <span>
            切片层数<b>{s.frames.length}</b>
          </span>
        )}
      </div>
      {s.residual != null && (
        <small
          className="msa-convergence"
          role={s.converged ? 'status' : 'alert'}
        >
          {s.converged ? '已收敛' : '达到迭代上限，尚未收敛'}
        </small>
      )}
      {s.initialMismatch > 1e-8 && (
        <small>
          初值与边界最大相差 {fmt(s.initialMismatch)}，边缘采用给定边界值。
        </small>
      )}
      <small>
        全局值域 {fmt(s.min)} … {fmt(s.max)}
      </small>
    </div>
  );
}

function segments(points: SectionPoint[]) {
  const pairs: Vec3[] = [];
  for (let i = 1; i < points.length; i++)
    pairs.push(points[i - 1].point!, points[i].point!);
  return pairs;
}

function FieldPlayer({
  series,
  problem: p,
  panel,
  active,
}: {
  series: FieldSeries;
  problem: FieldProblem;
  panel: Props['panel'];
  active: boolean;
}) {
  const last = series.frames.length - 1,
    slice = p.mode === 'slice';
  const [frame, setFrame] = useState(slice ? last / 2 : 0);
  const [playing, setPlaying] = useState(false);
  const [flat, setFlat] = useState(false);
  const [copy, setCopy] = useState('');
  const [pos, setPos] = useState<Point2>([p.segments / 2, p.segments / 2]);
  const grid = useMemo(() => fieldGrid(p, series), [p, series]);
  const data = useMemo(() => grid.probe(frame, pos), [grid, frame, pos]);
  const mesh = useMemo(
    () => (flat ? undefined : grid.mesh(frame)),
    [flat, grid, frame],
  );
  const overlay = useMemo<Overlay>(
    () => ({
      point: data.point,
      arrows: [],
      plane: null,
      lines: [
        { points: segments(data.row), color: colors[0] },
        { points: segments(data.column), color: colors[1] },
      ],
    }),
    [data],
  );
  useEffect(() => {
    if (!playing || !active) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setFrame((f) => Math.min(f + 1, last));
    }, 80);
    return () => window.clearInterval(timer);
  }, [active, playing, last]);
  useEffect(() => {
    if (frame === last) setPlaying(false);
  }, [frame, last]);
  const seek = (v: number) => {
    setFrame(v);
    setPlaying(false);
  };
  const pick = ([x, y]: Vec3) => setPos(grid.nearest(x, y));
  const axis = slice ? 'z' : 't';
  return (
    <>
      {panel &&
        createPortal(
          <div className="msa">
            <div className="msa-group">
              <div className="msa-header">
                <strong>网格探针</strong>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        grid.csv(frame, axis),
                      );
                      setCopy('已复制当前帧');
                    } catch {
                      setCopy('剪贴板不可用');
                    }
                  }}
                >
                  复制网格 CSV
                </button>
              </div>
              {copy && <small role="status">{copy}</small>}
              {['x', 'y'].map((label, i) => (
                <label key={label} className="msa-axis">
                  <strong style={{ color: colors[i] }}>{label}</strong>
                  <input
                    type="range"
                    aria-label={label + ' 网格位置'}
                    min={0}
                    max={p.segments}
                    value={pos[i]}
                    onChange={(e) =>
                      setPos(
                        i
                          ? [pos[0], +e.target.value]
                          : [+e.target.value, pos[1]],
                      )
                    }
                  />
                  <span>{fmt(data.point[i])}</span>
                </label>
              ))}
              <div className="msa-stats">
                <span>
                  u <b>{fmt(data.point[2])}</b>
                </span>
                <span>
                  ∂u/∂x <b>{fmt(data.gradient[0])}</b>
                </span>
                <span>
                  ∂u/∂y <b>{fmt(data.gradient[1])}</b>
                </span>
              </div>
              {series.errors.length > 0 && (
                <small>本帧最大绝对误差 {fmt(series.errors[frame])}</small>
              )}
              <small>
                取最近网格点 · 偏导使用中心差分，边缘缺少双侧样本时显示 —。
              </small>
            </div>
          </div>,
          panel,
        )}
      <div className="msa-scene">
        {flat ? (
          <HeatMap
            values={series.frames[frame]}
            n={p.segments}
            bounds={p.bounds}
            series={series}
            pos={pos}
            pick={setPos}
          />
        ) : (
          <SurfaceAnalysisViewport
            mesh={mesh}
            overlay={overlay}
            graph
            onPick={pick}
          />
        )}
        <StageTools>
          <div className="msa msa-map-mode">
            <button
              type="button"
              aria-pressed={!flat}
              onClick={() => setFlat(false)}
            >
              三维
            </button>
            <button
              type="button"
              aria-pressed={flat}
              onClick={() => setFlat(true)}
            >
              热力图
            </button>
          </div>
        </StageTools>
        <div className="msa-caption">
          <span>
            {last ? axis + ' = ' + fmt(series.axis[frame]) + ' · ' : ''}u ={' '}
            {fmt(data.point[2])}
          </span>
          <span>
            {flat
              ? `x = ${fmt(data.point[0])} · y = ${fmt(data.point[1])}`
              : '点击取点 · 拖动旋转'}{' '}
            · {slice && !flat ? '高度表示场值' : '固定色阶'}
          </span>
        </div>
      </div>
      <div className="msa-field-bottom">
        {last > 0 && (
          <div className="msa-row msa-transport">
            <button type="button" onClick={() => seek(0)}>
              起点
            </button>
            <button
              type="button"
              onClick={() => {
                if (frame === last) setFrame(0);
                setPlaying(!playing);
              }}
            >
              {playing ? '暂停' : frame === last ? '重播' : '播放'}
            </button>
            <button
              type="button"
              aria-label="上一帧"
              title="上一帧"
              disabled={frame === 0}
              onClick={() => seek(frame - 1)}
            >
              ◀
            </button>
            <button
              type="button"
              aria-label="下一帧"
              title="下一帧"
              disabled={frame === last}
              onClick={() => seek(frame + 1)}
            >
              ▶
            </button>
            <span>
              {frame + 1} / {last + 1}
            </span>
            <input
              aria-label={slice ? '切片高度' : '演化时间'}
              type="range"
              min={0}
              max={last}
              value={frame}
              onChange={(e) => seek(+e.target.value)}
            />
            <strong>
              {axis} = {fmt(series.axis[frame])}
            </strong>
          </div>
        )}
        <div className="msa-plots">
          <Profile
            points={data.row}
            name="沿 x 截线"
            onPick={pick}
            slope={false}
            color={colors[0]}
          />
          <Profile
            points={data.column}
            name="沿 y 截线"
            onPick={pick}
            slope={false}
            color={colors[1]}
          />
          {last > 0 && (
            <Profile
              points={data.history}
              name={slice ? '沿 z 截线' : '探针时序'}
              onPick={(a) => seek(a[0])}
              slope={false}
              color={colors[2]}
            />
          )}
        </div>
      </div>
    </>
  );
}

const ramp = [
  [50, 77, 155],
  [32, 125, 174],
  [28, 171, 165],
  [130, 202, 154],
  [244, 196, 91],
];
const colorScale =
  'linear-gradient(to right, ' +
  ramp.map((rgb) => 'rgb(' + rgb.join(',') + ')').join(',') +
  ')';
function HeatMap({
  values,
  n,
  bounds,
  series,
  pos,
  pick,
}: {
  values: Float64Array;
  n: number;
  bounds: Bounds;
  series: FieldSeries;
  pos: Point2;
  pick: (p: Point2) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [x0, x1, y0, y1] = bounds;
  const ratio = (x1 - x0) / (y1 - y0);
  const left = (100 * (pos[0] + 0.5)) / (n + 1) + '%';
  const bottom = (100 * (pos[1] + 0.5)) / (n + 1) + '%';
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(n + 1, n + 1);
    for (let k = 0; k < values.length; k++) {
      const s = (4 * (values[k] - series.min)) / (series.max - series.min || 1);
      const band = Math.min(3, Math.floor(s));
      for (let c = 0; c < 3; c++)
        img.data[k * 4 + c] =
          ramp[band][c] + (ramp[band + 1][c] - ramp[band][c]) * (s - band);
      img.data[k * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [values, n, series]);
  return (
    <>
      <div className="msa-color-scale">
        <span>u {fmt(series.min)}</span>
        {series.max > series.min && (
          <>
            <i style={{ background: colorScale }} />
            <span>{fmt(series.max)}</span>
          </>
        )}
      </div>
      <div
        className="msa-map"
        style={{
          aspectRatio: ratio,
          width: `min(88%, calc((100cqh - 100px) * ${ratio}))`,
        }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const index = (v: number) =>
            Math.min(n, Math.max(0, Math.floor(v * (n + 1))));
          pick([
            index((e.clientX - r.left) / r.width),
            index((r.bottom - e.clientY) / r.height),
          ]);
        }}
      >
        <canvas
          aria-label="网格热力图"
          width={n + 1}
          height={n + 1}
          ref={canvas}
        />
        <span className="msa-map-h" style={{ bottom }} />
        <span className="msa-map-v" style={{ left }} />
        <i style={{ left, bottom }} />
        <small className="msa-map-start">
          ({fmt(x0)}, {fmt(y0)})
        </small>
        <small className="msa-map-end">
          ({fmt(x1)}, {fmt(y1)})
        </small>
      </div>
    </>
  );
}
