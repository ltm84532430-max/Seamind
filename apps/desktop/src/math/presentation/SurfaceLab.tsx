import { StageTools } from './InstrumentStage';
import { lazy, useMemo, useState, useRef, useEffect } from 'react';
import { useAgentPage } from '../../agent/active-page';
import { createPortal } from 'react-dom';
import type {
  MathExperimentDoc,
  FormulaParameterItem,
  GradientOptimizerKind,
} from '../domain/math-studio-types';
import type { MathSceneObject } from '../scene-graph/math-scene-types';
import { surfaceExpression } from '../scene-graph/math-scene-evaluator';
import { resolveSurfaceDomain } from '../scene-graph/surface-domain';
import type { Gradient3dResult } from '../solvers/math-solvers';
import { normalizeLatexToDsl } from '../solvers/formula-interpreter';
import {
  classify,
  directional,
  unit,
  compileField,
  type Vec3,
  type Point2,
} from '../solvers/multivariable';
import {
  fieldsFor,
  planeSection,
  section,
  vertex,
  xyz,
  boundsCheck,
  type MeshData,
  type SavedSection,
  type Layer,
  type SurfaceSpec,
} from '../solvers/surface-analysis';
import { vectorAt, type Vec3Strings } from '../solvers/surface-integrals';
import { verificationCode } from '../solvers/surface-verify';
import { runMathPythonCode } from '../engines/PythonMathRunner';
import {
  SurfaceAnalysisViewport,
  type EmbeddedSliceMode,
  type EmbeddedSliceSpec,
} from '../engines/SurfaceAnalysisViewport';
import { computeSliceTelemetry } from '../engines/surface-embedded-slice';
import {
  useAnalysis,
  fmt,
  triplet,
  BoundsEditor,
  examples,
} from './surface-tools';
import {
  graphOverlay,
  probeAt,
  colors,
  boundProbe,
  type Toggles,
} from './surface-overlay';
import { SurfaceIntegrals } from './SurfaceIntegrals';
import './surface-lab.css';
const FieldLab = lazy(() => import('./FieldLab'));

interface Props {
  active: boolean;
  onSaveField: (field: NonNullable<MathExperimentDoc['fieldProblem']>) => void;
  panel: HTMLDivElement | null;
  doc: MathExperimentDoc;
  objects: MathSceneObject[];
  parameters: FormulaParameterItem[];
  gradient: Gradient3dResult | null;
  onClose: () => void;
  onSave: (sections: SavedSection[]) => void;
  pythonPath: string;
}
type Plane = SavedSection['plane'];
const defaultPlane: Plane = [0, 0, 1, 0];
const options = {
  sections: '双向截线',
  tangent: '切向',
  normal: '法向量',
  plane: '切平面',
  gradient: '梯度',
  patch: '二阶近似与误差',
};
const tabs = ['探针', '截面', '积分与场', '复核', '偏微分'];
function parse(spec: SurfaceSpec) {
  boundsCheck(spec.bounds, spec.kind === 'implicit' ? 3 : 2);
  return { fields: fieldsFor(spec), spec };
}
function initial(spec: SurfaceSpec): Vec3 {
  if (spec.kind === 'implicit') return [1, 0, 0];
  return boundProbe(spec, [0, 0, 0]);
}
function sources({ gradient, doc, objects, parameters }: Props) {
  const options: Record<string, SurfaceSpec> = {};
  const tints = new Map<string, string>();
  if (gradient) {
    const g = doc.gradient3d;
    options['当前损失曲面'] = {
      kind: 'graph',
      params: {},
      formulas: [g.expression],
      samples: 96,
      disk: false,
      bounds: [g.xMin, g.xMax, g.yMin, g.yMax, -1, 1],
    };
  }
  for (const [i, o] of objects.entries()) {
    if (o.kind !== 'surface-3d' || !o.visible) continue;
    const b = resolveSurfaceDomain(o.domain);
    const key = '对象 ' + (i + 1) + ' · ' + (o.label || o.raw);
    tints.set(key, o.color);
    options[key] = {
      kind: 'graph',
      params: Object.fromEntries(parameters.map((p) => [p.name, p.value])),
      formulas: [surfaceExpression(o.raw)],
      disk: b.surfaceBoundary === 'disk',
      samples: b.samples,
      bounds: [b.min, b.max, b.min2 ?? b.min, b.max2 ?? b.max, -1, 1],
    };
  }
  return { choices: { ...options, ...examples }, tints };
}

function Coordinate({
  name,
  value,
  onCommit,
}: {
  name: string;
  value: number;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      aria-label={name + ' 精确值'}
      step="any"
      value={draft ?? +value.toPrecision(9)}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={(e) => {
        if (draft !== null && Number.isFinite(e.currentTarget.valueAsNumber))
          onCommit(e.currentTarget.valueAsNumber);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

export default function SurfaceLab(props: Props) {
  const { doc, panel, gradient, onSave, pythonPath, onClose } = props;
  const [{ choices, tints }] = useState(() => sources(props));
  const [source, setSource] = useState(Object.keys(choices)[0]);
  const [draft, setDraft] = useState(choices[source]);
  const [spec, setSpec] = useState(draft);
  const [error, setError] = useState('');
  const [layer, setLayer] = useState<Layer>('value');
  const [tab, setTab] = useState(0);
  const [angle, setAngle] = useState(45);
  const [probe, setProbe] = useState<Vec3>(() => initial(spec));
  const [flags, setFlags] = useState<Toggles>({
    sections: true,
    tangent: true,
    normal: true,
    plane: false,
    gradient: false,
    patch: false,
  });
  const [cut, setCut] = useState<Plane>(defaultPlane);
  const [side, setSide] = useState<-1 | 0 | 1>(0);
  const [cutOn, setCutOn] = useState(spec.kind !== 'graph');
  const [vector, setVector] = useState<Vec3Strings>(['x', 'y', 'z']);
  const [axis, setAxis] = useState<0 | 1 | 2>(1);
  const [sliceMode, setSliceMode] = useState<EmbeddedSliceMode>('fusion');
  const [opt, setOpt] = useState<GradientOptimizerKind>(
    doc.gradient3d.optimizers[0] ?? 'sgd',
  );
  const [step, setStep] = useState(doc.gradient3d.currentStep);
  const [following, setFollowing] = useState(!!gradient);
  const [verify, setVerify] = useState<{ code: string; text: string } | null>(
    null,
  );
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const sections = doc.surfaceSections ?? [];
  const calculated = useMemo(() => {
    try {
      return parse(spec);
    } catch {
      return null;
    }
  }, [spec]);
  const request = useMemo(() => ({ spec, layer }), [spec, layer]);
  const reply = useAnalysis<MeshData>(request);
  const mesh = reply?.result;
  const path =
    source === '当前损失曲面' ? gradient?.trajectories[opt] : undefined;
  const cursor = following ? path?.[Math.min(step, path.length - 1)] : null;
  const target = useMemo<Vec3>(
    () => (cursor ? [cursor.x, cursor.y, 0] : probe),
    [cursor, probe],
  );
  const sample = useMemo(
    () => (calculated ? probeAt(spec, calculated.fields, target) : null),
    [calculated, spec, target],
  );
  const point = sample?.point ?? null;
  const d = sample?.d;
  const rad = (angle * Math.PI) / 180;
  const direction = d ? directional(d, rad) : null;
  const graph = spec.kind === 'graph';
  const implicit = spec.kind === 'implicit';
  const directionAngle = axis === 0 ? 0 : axis === 1 ? Math.PI / 2 : rad;
  const [x, y] = target;
  const profile = useMemo(
    () =>
      graph && calculated
        ? section(
            calculated.fields[0],
            spec.bounds,
            spec.disk,
            [x, y],
            directionAngle,
          )
        : [],
    [graph, calculated, spec, x, y, directionAngle],
  );
  const embeddedSlice = useMemo<EmbeddedSliceSpec | null>(() => {
    if (!graph || layer !== 'value' || !profile.length) return null;
    const valueLabel =
      axis === 0
        ? `沿 x · y₀ = ${fmt(y)}`
        : axis === 1
          ? `沿 y · x₀ = ${fmt(x)}`
          : `方向 ${angle}°`;
    const slopeLabel = ['fₓ', 'fᵧ', 'Dᵤf'][axis];
    return {
      axis,
      angleDeg: angle,
      probe: point,
      points: profile,
      color: colors[axis],
      valueLabel,
      slopeLabel,
      mode: sliceMode,
    };
  }, [graph, layer, profile, axis, angle, x, y, point, sliceMode]);
  const telemetry = useMemo(
    () => computeSliceTelemetry(embeddedSlice),
    [embeddedSlice],
  );
  const normal: Vec3 = [cut[0], cut[1], cut[2]];
  const [a, b, c] = cut;
  // Project only referenced vertices. Translating the plane reuses this range.
  const cutLimits = useMemo(() => {
    if (tab !== 1 || !cutOn || !mesh || layer !== 'value') return null;
    const p = mesh.positions;
    let min = Infinity,
      max = -Infinity;
    for (const index of mesh.indices) {
      const i = index * 3;
      const value = a * p[i] + b * p[i + 1] + c * p[i + 2];
      if (value < min) min = value;
      if (value > max) max = value;
    }
    return min < max && Number.isFinite(max - min) ? { min, max } : null;
  }, [tab, cutOn, mesh, layer, a, b, c]);
  const clip = useMemo(
    () =>
      cutOn && side && layer === 'value' && unit([cut[0], cut[1], cut[2]])
        ? (cut.map((v) => v * side) as Plane)
        : undefined,
    [cutOn, side, layer, cut],
  );
  const cuts = useMemo(
    () =>
      mesh && layer === 'value' && cutOn && unit([cut[0], cut[1], cut[2]])
        ? planeSection(mesh, [cut[0], cut[1], cut[2]], cut[3])
        : [],
    [mesh, layer, cutOn, cut],
  );
  const field = useMemo(() => {
    if (tab !== 2 || !point) return null;
    try {
      return vectorAt(
        vector.map((f) => compileField(f, xyz, spec.params)),
        point,
      );
    } catch {
      return null;
    }
  }, [tab, vector, spec, point]);
  const overlay = useMemo(() => {
    if (!calculated) return null;
    const o = graphOverlay(spec, calculated.fields, target, rad, layer, flags);
    if (
      clip &&
      o.point &&
      clip[0] * o.point[0] + clip[1] * o.point[1] + clip[2] * o.point[2] <
        clip[3] - 1e-7
    )
      return {
        point: null,
        lines: cuts.length ? [{ color: '#ef336c', points: cuts }] : [],
        arrows: [],
        plane: null,
      };
    if (cuts.length) o.lines.push({ color: '#ef336c', points: cuts });
    if (layer === 'value' && field)
      o.arrows.push({ color: '#9138bf', direction: field.vector });
    if (path && layer === 'value' && following) {
      const points: Vec3[] = [];
      for (let i = 1; i <= Math.min(step, path.length - 1); i++) {
        const a = path[i - 1],
          b = path[i];
        points.push([a.x, a.y, a.z], [b.x, b.y, b.z]);
      }
      o.lines.push({ color: '#e34226', points });
    }
    return o;
  }, [
    spec,
    calculated,
    target,
    rad,
    layer,
    flags,
    clip,
    cuts,
    field,
    path,
    following,
    step,
  ]);
  const pick = (p: Vec3, uv?: Point2) => {
    setFollowing(false);
    setProbe(boundProbe(spec, uv ? [...uv, 0] : graph ? [p[0], p[1], 0] : p));
  };
  // An arbitrary level set may not pass near the initial guess.
  useEffect(() => {
    if (
      implicit &&
      mesh &&
      (!point ||
        point.some(
          (v, i) => v < spec.bounds[2 * i] || v > spec.bounds[2 * i + 1],
        ))
    ) {
      const p = vertex(mesh, mesh.indices[0]);
      setProbe((prev) => (prev.every((v, i) => v === p[i]) ? prev : p));
    }
  }, [implicit, mesh, spec, point]);
  function apply(next: SurfaceSpec, name = '', saved?: SavedSection) {
    try {
      parse(next);
      setSource(name);
      setDraft(next);
      setSpec(next);
      setProbe(saved?.probe ?? initial(next));
      setAngle(saved?.angle ?? 45);
      setLayer('value');
      setFollowing(name === '当前损失曲面');
      setError('');
      setCut(saved?.plane ?? defaultPlane);
      setSide(saved?.side ?? 0);
      setCutOn(!!saved || next.kind !== 'graph');
      setTab(saved ? 1 : 0);
    } catch (err) {
      setError(String(err));
    }
  }
  function update(patch: Partial<SurfaceSpec>) {
    setDraft({ ...draft, ...patch });
    setError('');
  }
  const verifyPoint = implicit ? point : target;
  const code = useMemo(() => {
    try {
      return tab === 3 && verifyPoint
        ? verificationCode(spec, verifyPoint)
        : '';
    } catch {
      return '';
    }
  }, [spec, verifyPoint, tab]);
  async function check() {
    if (!code || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const out = await runMathPythonCode(code, pythonPath || null);
      setVerify({
        code,
        text: out.ok
          ? out.stdout
          : out.error || out.stderr || '请检查 Python 和 SymPy 环境',
      });
    } catch (err) {
      setVerify({ code, text: String(err) });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  // Publish measured values only in the review tab. Dragging in the probe tab
  // must not invalidate the global Agent snapshot on each pointer move.
  const evidence = [
    '曲面分析 · 复核（— 表示无法确定）',
    spec.kind,
    'P=' + triplet(point),
    d
      ? [
          d.status,
          'fx=' + fmt(d.dx),
          'fy=' + fmt(d.dy),
          'θ=' + angle + '°',
          'Du=' + fmt(direction?.first),
          'Hxx,xy,yy=' + triplet(d.hessian),
          classify(d),
        ].join(' ')
      : sample?.implicit
        ? '∇F=' +
          triplet(sample.implicit.grad) +
          ' 残差=' +
          fmt(sample.implicit.residual)
        : 'ru=' +
          triplet(sample?.param?.du ?? null) +
          ' rv=' +
          triplet(sample?.param?.dv ?? null),
    'n=' + triplet(sample?.normal ?? null),
  ].join(' · ');
  useAgentPage('math', {
    label: 'Math 工坊',
    title: doc.title,
    id: doc.id,
    detail: tab === 3 ? evidence : '曲面分析 · ' + tabs[tab],
  });
  if (tab === 4)
    return (
      <FieldLab
        panel={panel}
        spec={spec}
        active={props.active}
        saved={doc.fieldProblem}
        onSave={props.onSaveField}
        onBack={() => setTab(0)}
        onExit={onClose}
      />
    );
  const controls = (
    <div className="msa">
      <div className="msa-header">
        <button type="button" onClick={onClose}>
          ‹ 返回
        </button>
        <strong>曲面分析</strong>
        <select
          aria-label="曲面来源与示例"
          value={source}
          onChange={(e) => apply(choices[e.target.value], e.target.value)}
        >
          <option value="" disabled>
            自定义曲面
          </option>
          {Object.keys(choices).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <form
        className="msa-group"
        onSubmit={(e) => {
          e.preventDefault();
          apply({
            ...draft,
            formulas: draft.formulas.map((f) =>
              draft.kind === 'graph'
                ? surfaceExpression(f)
                : normalizeLatexToDsl(f).replace(/\s*=\s*0\s*$/, ''),
            ),
          });
        }}
      >
        {draft.formulas.map((f, i) => (
          <label className="msa-row" key={i}>
            {draft.kind === 'graph'
              ? 'z ='
              : draft.kind === 'implicit'
                ? 'F ='
                : xyz[i] + '(u,v)'}
            <input
              required
              aria-label={'曲面公式 ' + (i + 1)}
              value={f}
              onChange={(e) =>
                update({
                  formulas: draft.formulas.map((v, j) =>
                    j === i ? e.target.value : v,
                  ),
                })
              }
            />
            {draft.kind === 'implicit' && ' = 0'}
          </label>
        ))}
        <div className="msa-row">
          <select
            aria-label="曲面类型"
            value={draft.kind}
            onChange={(e) => {
              const name =
                e.target.value === 'graph'
                  ? '抛物面'
                  : e.target.value === 'parametric'
                    ? '参数球面'
                    : '隐式单位球';
              apply(examples[name], name);
            }}
          >
            <option value="graph">显式曲面</option>
            <option value="parametric">参数曲面</option>
            <option value="implicit">隐式曲面</option>
          </select>
          <select
            aria-label="采样分段"
            value={draft.samples}
            onChange={(e) => update({ samples: +e.target.value })}
          >
            {[
              ...new Set([
                draft.samples,
                ...(draft.kind === 'implicit'
                  ? [24, 32, 40, 56]
                  : [48, 96, 144, 192]),
              ]),
            ]
              .sort((a, b) => a - b)
              .map((n) => (
                <option value={n} key={n}>
                  {n} 段
                </option>
              ))}
          </select>
          <button className="msa-primary" type="submit">
            应用
          </button>
        </div>
        <details>
          <summary>
            采样范围 ·{' '}
            {draft.disk
              ? '圆盘 R = ' + draft.bounds[1]
              : draft.kind === 'implicit'
                ? '空间盒'
                : '矩形'}
          </summary>
          {draft.kind === 'graph' && (
            <label>
              <input
                type="checkbox"
                checked={draft.disk}
                onChange={(e) => {
                  const r =
                    Math.max(
                      Math.abs(draft.bounds[0]),
                      Math.abs(draft.bounds[1]),
                    ) || 3;
                  update({
                    disk: e.target.checked,
                    bounds: [-r, r, -r, r, -1, 1],
                  });
                }}
              />{' '}
              原点圆盘
            </label>
          )}
          {draft.disk ? (
            <label className="msa-row">
              半径
              <input
                type="number"
                min="0.000001"
                step="any"
                value={draft.bounds[1] || ''}
                required
                onChange={(e) => {
                  const r = +e.target.value;
                  update({ bounds: [-r, r, -r, r, -1, 1] });
                }}
              />
            </label>
          ) : (
            <BoundsEditor
              bounds={draft.bounds}
              labels={
                draft.kind === 'parametric'
                  ? 'uv'
                  : draft.kind === 'implicit'
                    ? 'xyz'
                    : 'xy'
              }
              onChange={(bounds) => update({ bounds })}
            />
          )}
        </details>
        {draft !== spec && <small>应用后更新分析，原对象保持不变</small>}
        {error && <span role="alert">{error}</span>}
      </form>
      <div className="msa-tabs">
        {tabs.map((label, i) => (
          <button
            type="button"
            key={label}
            aria-pressed={i === tab}
            onClick={() => {
              setTab(i);
              if (i !== 0) setLayer('value');
              if (i === 1) setCutOn(true);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 0 && graph && (
        <div className="msa-tabs">
          {(['value', 'dx', 'dy'] as const).map((v, i) => (
            <button
              type="button"
              key={v}
              aria-pressed={layer === v}
              onClick={() => setLayer(v)}
            >
              {['原曲面', '∂f / ∂x', '∂f / ∂y'][i]}
            </button>
          ))}
        </div>
      )}
      {path && gradient?.warning && <small>{gradient.warning}</small>}
      {tab === 0 && path?.length ? (
        <div className="msa-group">
          <label className="msa-row">
            <input
              type="checkbox"
              checked={following}
              onChange={(e) => setFollowing(e.target.checked)}
            />
            跟随轨迹
            <select
              aria-label="优化算法"
              value={opt}
              onChange={(e) => {
                setOpt(e.target.value as GradientOptimizerKind);
                setFollowing(true);
              }}
            >
              <option value="sgd">梯度下降</option>
              <option value="adam">Adam</option>
              <option value="momentum">Momentum</option>
            </select>
          </label>
          <label className="msa-row">
            步 {Math.min(step, path.length - 1)}
            <input
              type="range"
              min={0}
              max={path.length - 1}
              value={Math.min(step, path.length - 1)}
              onChange={(e) => {
                setStep(+e.target.value);
                setFollowing(true);
              }}
            />
          </label>
        </div>
      ) : null}
      <div className="msa-group">
        <div className="msa-header">
          <strong>P {triplet(point)}</strong>
          <small>{d?.status ?? (implicit ? 'F = 0' : '参数坐标')}</small>
        </div>
        {!implicit &&
          [0, 1].map((i) => {
            const [a, b] = spec.bounds.slice(i * 2, i * 2 + 2),
              key = (graph ? 'xy' : 'uv')[i];
            function set(v: number) {
              const next: Vec3 = [x, y, 0];
              next[i] = v;
              if (spec.disk) {
                const cap = Math.sqrt(Math.max(0, b * b - v * v));
                next[1 - i] = Math.max(-cap, Math.min(cap, next[1 - i]));
              }
              pick(next);
            }
            return (
              <div className="msa-axis" key={key} style={{ color: colors[i] }}>
                <strong>{key}</strong>
                <input
                  type="range"
                  aria-label={key + ' 坐标'}
                  min={a}
                  max={b}
                  step={(b - a) / 1000}
                  value={target[i]}
                  onChange={(e) => set(+e.target.value)}
                />
                <Coordinate name={key} value={target[i]} onCommit={set} />
              </div>
            );
          })}
        {implicit && (
          <small>点击曲面取点 · 网格交点最大残差 {fmt(mesh?.residual)}</small>
        )}
        {tab === 0 && graph && (
          <label className="msa-axis">
            <strong style={{ color: colors[2] }}>θ</strong>
            <input
              type="range"
              min={0}
              max={360}
              value={angle}
              onChange={(e) => {
                setAngle(+e.target.value);
                setAxis(2);
              }}
            />
            <span>{angle}°</span>
          </label>
        )}
        {d && (
          <div className="msa-stats">
            <span>
              fₓ <b>{fmt(d.dx)}</b>
            </span>
            <span>
              fᵧ <b>{fmt(d.dy)}</b>
            </span>
            <span>
              Dᵤ f <b>{fmt(direction?.first)}</b>
            </span>
          </div>
        )}
        {d && d.dx != null && d.dy != null && (
          <small className="msa-vector">
            ∇f = ({fmt(d.dx)}, {fmt(d.dy)}) · ‖∇f‖ ={' '}
            {fmt(Math.hypot(d.dx, d.dy))}
          </small>
        )}
        {sample?.param && (
          <>
            <small>rᵤ {triplet(sample.param.du)}</small>
            <small>rᵥ {triplet(sample.param.dv)}</small>
          </>
        )}
        {sample?.implicit && (
          <>
            <small>∇F {triplet(sample.implicit.grad)}</small>
            {sample.implicit.dx == null ? (
              <small>
                {sample.normal
                  ? 'Fz ≈ 0，改用其他坐标描述局部曲面'
                  : '奇点，梯度不能确定法向'}
              </small>
            ) : (
              <small>
                zₓ = {fmt(sample.implicit.dx)} · zᵧ = {fmt(sample.implicit.dy)}
              </small>
            )}
          </>
        )}
        {sample?.normal ? (
          <small className="msa-vector">
            单位法向 {triplet(sample.normal)}
          </small>
        ) : (
          <small>当前位置无法确定切平面</small>
        )}
        {tab === 0 && layer === 'value' && (
          <div className="msa-switches">
            {(Object.keys(options) as (keyof Toggles)[])
              .filter(
                (k) =>
                  graph ||
                  k === 'normal' ||
                  k === 'plane' ||
                  (!implicit && k === 'tangent'),
              )
              .map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={flags[k]}
                    disabled={k === 'patch' && !d?.hessian}
                    onChange={(e) =>
                      setFlags({ ...flags, [k]: e.target.checked })
                    }
                  />
                  {options[k]}
                </label>
              ))}
          </div>
        )}
        {layer !== 'value' && (
          <small>画布高度为所选偏导值，P 与曲线读数取自原函数。</small>
        )}
      </div>

      {tab === 0 && d && (
        <div className="msa-group">
          <div className="msa-header">
            <strong>Hessian</strong>
            <span>{classify(d)}</span>
          </div>
          {d.hessian ? (
            <>
              <div className="msa-stats">
                <span>
                  fₓₓ <b>{fmt(d.hessian[0])}</b>
                </span>
                <span>
                  fₓᵧ <b>{fmt(d.hessian[1])}</b>
                </span>
                <span>
                  fᵧᵧ <b>{fmt(d.hessian[2])}</b>
                </span>
              </div>
              <small>
                uᵀHu = {fmt(direction?.second)} · u = (cos θ, sin θ)
              </small>
              {overlay?.patch && (
                <small>
                  二阶泰勒曲面 · 浅绿至红表示 |f − T₂| 从 0 到{' '}
                  {fmt(Math.max(...overlay.patch.errors))}
                </small>
              )}
            </>
          ) : (
            <small>该点缺少可靠的二阶信息</small>
          )}
        </div>
      )}
      {tab === 1 && (
        <div className="msa-group">
          <label>
            <input
              type="checkbox"
              checked={cutOn}
              onChange={(e) => setCutOn(e.target.checked)}
            />{' '}
            显示平面交线 · ax + by + cz = d
          </label>
          <div className="msa-row">
            {Array.from('abcd', (l, i) => (
              <label className="msa-coeff" key={l}>
                {l}
                <input
                  type="number"
                  step="any"
                  value={cut[i]}
                  onChange={(e) => {
                    const next: Plane = [...cut];
                    next[i] = +e.target.value;
                    setCut(next);
                  }}
                />
              </label>
            ))}
          </div>
          <div className="msa-tabs">
            {['x', 'y', 'z'].map((l, i) => (
              <button
                type="button"
                key={l}
                onClick={() => {
                  const next: Plane = [0, 0, 0, 0];
                  next[i] = 1;
                  setCut(next);
                  setCutOn(true);
                }}
              >
                {l} = 0
              </button>
            ))}
          </div>
          {cutOn && cutLimits && (
            <label className="msa-axis">
              <strong>d</strong>
              <input
                aria-label="剖切位置"
                type="range"
                min={cutLimits.min}
                max={cutLimits.max}
                step="any"
                value={cut[3]}
                onChange={(e) => setCut([a, b, c, +e.target.value])}
              />
              <span>{fmt(cut[3])}</span>
            </label>
          )}
          {cutOn && (
            <div className="msa-tabs">
              {([0, 1, -1] as const).map((v, i) => (
                <button
                  type="button"
                  key={v}
                  aria-pressed={v === side}
                  onClick={() => setSide(v)}
                >
                  {['显示两侧', '保留 ≥ d', '保留 ≤ d'][i]}
                </button>
              ))}
            </div>
          )}
          {cutOn && (
            <small>
              {!unit(normal)
                ? '截面法向量不能为零'
                : cuts.length
                  ? '数值交线 · 精度受三角网格影响'
                  : '没有检测到交线'}
            </small>
          )}
          <button
            type="button"
            disabled={!unit(normal) || !mesh}
            onClick={() =>
              onSave([
                {
                  spec,
                  probe: implicit && point ? point : target,
                  angle,
                  plane: cut,
                  side: cutOn ? side : 0,
                },
                ...sections,
              ])
            }
          >
            保存当前截面与探针
          </button>
          {sections.map((s, i) => (
            <div className="msa-row" key={i}>
              <button
                type="button"
                title={s.spec.formulas.join(', ')}
                onClick={() => apply(s.spec, '', s)}
              >
                {i + 1} · {s.spec.formulas[0]} · [{s.plane.join(', ')}]
              </button>
              <button
                type="button"
                onClick={() => onSave(sections.filter((_, j) => j !== i))}
              >
                移除
              </button>
            </div>
          ))}
        </div>
      )}
      {tab === 2 && (
        <>
          <div className="msa-group">
            <div className="msa-header">
              <strong>向量场 V(x,y,z)</strong>
              <button type="button" onClick={() => setVector(['-y', 'x', '0'])}>
                旋转场
              </button>
              <button type="button" onClick={() => setVector(['x', 'y', 'z'])}>
                径向场
              </button>
            </div>
            {vector.map((v, i) => (
              <label className="msa-row" key={i}>
                V{xyz[i]}
                <input
                  value={v}
                  onChange={(e) => {
                    const next: Vec3Strings = [...vector];
                    next[i] = e.target.value;
                    setVector(next);
                  }}
                />
              </label>
            ))}
            {field ? (
              <>
                <small>P 处散度 ∇ · V = {fmt(field.divergence)}</small>
                <small>
                  旋度 ∇ × V = {triplet(field.curl)}
                  {field.estimated ? ' · 数值估计' : ''}
                </small>
              </>
            ) : (
              <small>请检查向量场公式与取点位置</small>
            )}
          </div>
          <SurfaceIntegrals spec={spec} vector={vector} />
        </>
      )}
      {tab === 3 && (
        <div className="msa-group">
          <strong>从取点到局部近似</strong>
          {graph ? (
            <ol>
              <li>
                固定 y = {fmt(y)}，沿 x 的截线斜率为 {fmt(d?.dx)}。固定 x 后，沿
                y 的斜率为 {fmt(d?.dy)}。
              </li>
              <li>
                将梯度投影到 {angle}° 的单位方向，得到 {fmt(direction?.first)}。
              </li>
              <li>
                沿这个方向移动 t，二阶项系数为{' '}
                {direction?.second == null ? '未知' : fmt(direction.second / 2)}
                。{d && classify(d)}。
              </li>
            </ol>
          ) : implicit ? (
            <ol>
              <li>
                求 F = 0，取样点残差为 {fmt(sample?.implicit?.residual)}。
              </li>
              <li>
                非零梯度垂直于切平面。仅当 Fz 非零时用 −Fx/Fz 和 −Fy/Fz
                计算偏导。
              </li>
            </ol>
          ) : (
            <ol>
              <li>将 (u,v) 代入三个坐标公式得到 P。</li>
              <li>
                对两个参数分别求导，叉积 rᵤ × rᵥ
                给出有向法线。叉积退化时需更换参数。
              </li>
            </ol>
          )}
          <details>
            <summary>查看 Agent 当前页依据</summary>
            <pre>{evidence.slice(0, 300)}</pre>
          </details>
          <details>
            <summary>查看 Python 复核脚本</summary>
            <pre>{code || '当前位置或函数不支持复核'}</pre>
          </details>
          <button
            className="msa-primary"
            type="button"
            disabled={!code || busy || !point}
            onClick={() => void check()}
          >
            {busy ? '正在复核…' : '用 Python · SymPy 复核'}
          </button>
          {verify?.code === code && <pre>{verify.text}</pre>}
          <small>
            使用当前 Python 环境。分段函数在尖点的符号约定可能与双侧导数不同。
          </small>
        </div>
      )}
    </div>
  );
  return (
    <>
      {panel && createPortal(controls, panel)}
      <div className="msa msa-stage">
        <StageTools>
          <div className="msa msa-toolbar">
            <strong>
              {graph
                ? layer === 'value'
                  ? 'z = f(x, y)'
                  : layer === 'dx'
                    ? 'z = fₓ'
                    : 'z = fᵧ'
                : implicit
                  ? 'F(x, y, z) = 0'
                  : 'r(u, v)'}
            </strong>
            <span title={spec.formulas.join(', ')}>
              {spec.formulas.join(' · ')}
            </span>
            <button type="button" onClick={onClose}>
              退出分析
            </button>
          </div>
        </StageTools>
        <div className="msa-scene">
          <SurfaceAnalysisViewport
            tint={tints.get(source)}
            clip={clip}
            mesh={mesh}
            graph={graph}
            overlay={overlay}
            embeddedSlice={embeddedSlice}
            onPick={pick}
          />
          {mesh && telemetry && (
            <div className="msa-telemetry-strip" aria-label="截面实时遥测">
              <span className="msa-tel-tag">
                <i style={{ background: telemetry.color }} />
                <b>{telemetry.axisLabel}</b>
              </span>
              <span className="msa-tel-kv">
                <em
                  className="msa-tel-line-solid"
                  style={{ borderColor: telemetry.color }}
                />
                f = <b>{fmt(telemetry.value)}</b>
                {telemetry.valueRange && (
                  <small>
                    [{fmt(telemetry.valueRange[0])} …{' '}
                    {fmt(telemetry.valueRange[1])}]
                  </small>
                )}
              </span>
              <span className="msa-tel-kv">
                <em className="msa-tel-line-dashed" />
                {telemetry.slopeLabel} = <b>{fmt(telemetry.slope)}</b>
                {telemetry.stationary && (
                  <span className="msa-tel-stat">≈0 驻点</span>
                )}
                {telemetry.slopeRange && (
                  <small>
                    [{fmt(telemetry.slopeRange[0])} …{' '}
                    {fmt(telemetry.slopeRange[1])}]
                  </small>
                )}
              </span>
            </div>
          )}
          {(!mesh || !overlay) && (
            <div role="status">{reply?.error ?? '正在计算曲面…'}</div>
          )}
          {mesh && (
            <div className="msa-caption">
              <div className="msa-caption-left">
                {graph && layer === 'value' && profile.length > 0 && (
                  <div
                    className="msa-slice-bar"
                    role="group"
                    aria-label="三维内嵌推演截面控制"
                  >
                    {(['沿 x', '沿 y', `${angle}°`] as const).map((lbl, i) => (
                      <button
                        key={i}
                        type="button"
                        aria-pressed={axis === i}
                        onClick={() => setAxis(i as 0 | 1 | 2)}
                      >
                        <i style={{ background: colors[i] }} />
                        {lbl}
                      </button>
                    ))}
                    <span className="msa-slice-sep" aria-hidden="true" />
                    <button
                      type="button"
                      title="切换内嵌三维截面的展示模式（融合 / 仅背墙 / 仅切面 / 隐藏）"
                      onClick={() =>
                        setSliceMode((m) =>
                          m === 'fusion'
                            ? 'wall'
                            : m === 'wall'
                              ? 'curtain'
                              : m === 'curtain'
                                ? 'off'
                                : 'fusion',
                        )
                      }
                    >
                      {sliceMode === 'fusion'
                        ? '融合截面'
                        : sliceMode === 'wall'
                          ? '仅背墙 2D'
                          : sliceMode === 'curtain'
                            ? '仅玻璃切面'
                            : '隐藏截面'}
                    </button>
                  </div>
                )}
                {clip ? (
                  <button
                    type="button"
                    style={{ pointerEvents: 'auto' }}
                    onClick={() => setSide(0)}
                  >
                    取消剖切
                  </button>
                ) : (
                  <span>点击曲面或拖拽背墙截面取点 · 拖动旋转 · 滚轮缩放</span>
                )}
              </div>
              <span>
                {mesh.indices.length / 3} 面
                {mesh.skipped ? ' · 已跳过无效采样' : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
