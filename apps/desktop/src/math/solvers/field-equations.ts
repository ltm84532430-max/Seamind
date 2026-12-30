import { compileField } from './multivariable';
import type { VmAstNode } from '../engines/math-bytecode-vm';
import { boundsCheck, type Bounds } from './surface-analysis';

export type FieldMode = 'heat' | 'wave' | 'poisson' | 'laplace' | 'slice';
export interface FieldProblem {
  mode: FieldMode;
  bounds: Bounds;
  segments: number;
  endTime: number;
  coefficient: number;
  damping: number;
  drift: [number, number];
  initial: string;
  velocity: string;
  source: string;
  boundary: string;
  insulated: boolean;
  reference: string;
  params?: Record<string, number>;
}

export const fieldModes = {
  heat: '热传导',
  wave: '波动',
  poisson: '泊松',
  laplace: '拉普拉斯',
  slice: '标量场切片',
};

export function fieldExample(mode: FieldMode): FieldProblem {
  const base: FieldProblem = {
    mode,
    segments: 48,
    bounds: [0, 1, 0, 1, -1, 1],
    endTime: 1,
    coefficient: 0.1,
    damping: 0,
    drift: [0, 0],
    initial: 'sin(pi*x)*sin(pi*y)',
    velocity: '0',
    source: '0',
    boundary: '0',
    insulated: false,
    reference: '',
  };
  switch (mode) {
    case 'heat':
      return { ...base, reference: 'exp(-0.2*pi^2*t)*sin(pi*x)*sin(pi*y)' };
    case 'wave':
      return {
        ...base,
        coefficient: 1,
        endTime: 2,
        reference: 'cos(sqrt(2)*pi*t)*sin(pi*x)*sin(pi*y)',
      };
    case 'laplace':
      return { ...base, boundary: 'x^2-y^2', reference: 'x^2-y^2' };
    case 'poisson':
      return {
        ...base,
        source: '2*pi^2*sin(pi*x)*sin(pi*y)',
        reference: base.initial,
      };
    case 'slice':
      return {
        ...base,
        bounds: [-2, 2, -2, 2, -2, 2],
        source: 'exp(-((x-z)^2+y^2+z^2/2))',
      };
  }
}

export interface FieldSeries {
  frames: Float64Array[];
  axis: number[];
  errors: number[];
  min: number;
  max: number;
  steps: number;
  dt: number;
  residual?: number;
  converged?: boolean;
  initialMismatch: number;
}
const intervals = 72;
const maxUpdates = 24_000_000;
const tolerance = 1e-7;

function finite(x: number, message: string) {
  if (!Number.isFinite(x) || !Number.isFinite(Math.fround(x)))
    throw new Error(message);
  return x;
}
function usesTime(node: VmAstNode): boolean {
  switch (node.kind) {
    case 'var':
      return node.index === 2;
    case 'num':
      return false;
    case 'bin':
      return usesTime(node.left) || usesTime(node.right);
    case 'call':
      return node.args.some(usesTime);
    default:
      return usesTime(node.arg);
  }
}
function expression(
  problem: FieldProblem,
  text: string,
  label: string,
  axis = '',
) {
  if (!text.trim() || text.length > 512)
    throw new Error(label + ' 需要 1 至 512 个字符');
  try {
    const f = compileField(
      text,
      axis ? ['x', 'y', axis] : ['x', 'y'],
      problem.params,
    );
    const message = label + ' 在采样点无定义或溢出';
    const evaluate = (x: number, y: number, t = 0) =>
      finite(f.checkedValue(x, y, t), message);
    evaluate.dynamic = axis === 't' && usesTime(f.ast);
    return evaluate;
  } catch (err) {
    throw new Error(label + ' · ' + String(err));
  }
}

// One rectangular grid. Rows run from yMin to yMax, including both endpoints.
export function solveField(p: FieldProblem): FieldSeries {
  const n = p.segments,
    side = n + 1,
    count = side * side;
  const [x0, x1, y0, y1, z0, z1] = p.bounds;
  const slice = p.mode === 'slice';
  const wave = p.mode === 'wave';
  const steady = p.mode === 'laplace' || p.mode === 'poisson';
  if (!Object.hasOwn(fieldModes, p.mode)) throw new Error('未知方程类型');
  boundsCheck(p.bounds, slice ? 3 : 2);
  if (!Number.isInteger(n) || n < 8 || n > 128)
    throw new Error('每轴分段数应为 8 至 128 的整数');
  const dx = (x1 - x0) / n,
    dy = (y1 - y0) / n,
    wx = 1 / (dx * dx),
    wy = 1 / (dy * dy);
  if (
    !Number.isFinite(wx + wy) ||
    Math.fround(x0 + dx) === Math.fround(x0) ||
    Math.fround(y0 + dy) === Math.fround(y0)
  )
    throw new Error('采样间距过小，请调整范围或网格');
  const xs = Float64Array.from({ length: side }, (_, i) => x0 + i * dx);
  const ys = Float64Array.from({ length: side }, (_, j) => y0 + j * dy);
  const result: FieldSeries = {
    frames: [],
    axis: [],
    errors: [],
    min: Infinity,
    max: -Infinity,
    steps: 0,
    dt: 0,
    initialMismatch: 0,
  };
  const ref =
    !slice && p.reference.trim()
      ? expression(p, p.reference, '对照解', steady ? '' : 't')
      : null;
  function record(values: Float64Array, t: number) {
    let err = 0;
    for (let k = 0; k < count; k++) {
      const value = finite(values[k], '数值解超出显示范围，请检查系数与输入');
      result.min = Math.min(result.min, value);
      result.max = Math.max(result.max, value);
      if (ref)
        err = Math.max(
          err,
          Math.abs(value - ref(xs[k % side], ys[Math.floor(k / side)], t)),
        );
    }
    result.frames.push(values.slice());
    result.axis.push(t);
    if (ref) result.errors.push(err);
  }
  let u = new Float64Array(count);
  if (slice) {
    const sample = expression(p, p.source, '标量场', 'z');
    for (let s = 0; s <= intervals; s++) {
      const z = z0 + ((z1 - z0) * s) / intervals;
      for (let k = 0; k < count; k++)
        u[k] = sample(xs[k % side], ys[Math.floor(k / side)], z);
      record(u, z);
    }
    return result;
  }
  const fixed = steady || !p.insulated;
  const edge = fixed
    ? expression(p, p.boundary, '边界值', steady ? '' : 't')
    : null;
  const source =
    p.mode === 'laplace'
      ? null
      : expression(p, p.source, '源项', steady ? '' : 't');
  const forEdge = (values: Float64Array, t: number, check = false) => {
    if (!edge) return;
    function assign(i: number, j: number) {
      const k = j * side + i,
        value = edge!(xs[i], ys[j], t);
      if (check)
        result.initialMismatch = Math.max(
          result.initialMismatch,
          Math.abs(values[k] - value),
        );
      values[k] = value;
    }
    for (let i = 0; i <= n; i++) {
      assign(i, 0);
      assign(i, n);
      if (i > 0 && i < n) {
        assign(0, i);
        assign(n, i);
      }
    }
  };
  const q = new Float64Array(count);
  const low = fixed ? 1 : 0,
    high = n - low;
  const dynamicSource = source?.dynamic;
  if (source && !dynamicSource) {
    for (let j = low; j <= high; j++)
      for (let i = low; i <= high; i++) q[j * side + i] = source(xs[i], ys[j]);
  }
  if (steady) {
    // Solve -Δu = q with Dirichlet data. Check the actual residual after a complete sweep.
    forEdge(u, 0);
    const diag = 2 * (wx + wy),
      omega = 2 / (1 + Math.sin(Math.PI / n));
    const defect = (k: number) =>
      wx * (u[k - 1] + u[k + 1] - 2 * u[k]) +
      wy * (u[k - side] + u[k + side] - 2 * u[k]) +
      q[k];
    const limit = Math.floor(maxUpdates / count);
    for (let s = 1; s <= limit; s++) {
      for (let j = 1; j < n; j++)
        for (let k = j * side + 1; k < j * side + n; k++)
          u[k] += (omega * defect(k)) / diag;
      result.steps = s;
      if (s % 4 && s !== limit) continue;
      let max = 0;
      for (let j = 1; j < n; j++)
        for (let k = j * side + 1; k < j * side + n; k++)
          max = Math.max(max, Math.abs(defect(k)));
      result.residual = finite(max, '迭代溢出，请检查边界值和源项');
      result.converged = max <= tolerance;
      if (result.converged) break;
    }
    record(u, 0);
    return result;
  }
  const { coefficient: a, damping: g, endTime: T } = p;
  const [vx, vy] = wave ? [0, 0] : p.drift;
  if (![a, g, T, vx, vy].every(Number.isFinite) || a <= 0 || g < 0 || T <= 0)
    throw new Error('系数与时长须为正，衰减或阻尼须非负');
  if (!fixed && (vx !== 0 || vy !== 0))
    throw new Error('有平流时请选择给定边界值');
  // Explicit diffusion + upwind transport or centered damped leapfrog.
  // Subdivide each output interval to satisfy the 2D stability limit.
  const rate = wave
    ? Math.max(g, a * Math.sqrt(wx + wy))
    : 2 * a * (wx + wy) + Math.abs(vx) / dx + Math.abs(vy) / dy + g;
  const stride = Math.max(1, Math.ceil((T * rate) / (0.88 * intervals)));
  const steps = stride * intervals;
  if (steps * count > maxUpdates)
    throw new Error('计算量超出上限，请降低分段数、缩短时长或增大空间范围');
  const dt = T / steps;
  if (!dt) throw new Error('时间步长过小');
  result.dt = dt;
  result.steps = steps;
  const initial = expression(p, p.initial, '初值');
  const speed = wave ? expression(p, p.velocity, '初速度') : null;
  let prev = new Float64Array(count),
    next = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const x = xs[k % side],
      y = ys[Math.floor(k / side)];
    u[k] = initial(x, y);
    if (speed) prev[k] = speed(x, y);
  }
  forEdge(u, 0, true);
  record(u, 0);
  const beta = (g * dt) / 2;
  for (let s = 0; s < steps; s++) {
    for (let j = low; j <= high; j++) {
      for (let i = low; i <= high; i++) {
        const k = j * side + i,
          v = u[k];
        // Mirror ghost cells enforce a centered zero normal derivative.
        const l = u[i === 0 ? k + 1 : k - 1],
          r = u[i === n ? k - 1 : k + 1];
        const b = u[j === 0 ? k + side : k - side],
          t = u[j === n ? k - side : k + side];
        const lap = wx * (l + r - 2 * v) + wy * (b + t - 2 * v);
        const force = dynamicSource ? source!(xs[i], ys[j], s * dt) : q[k];
        if (wave) {
          const acc = a * a * lap + force;
          next[k] =
            s === 0
              ? v + dt * prev[k] + 0.5 * dt * dt * (acc - g * prev[k])
              : (2 * v - (1 - beta) * prev[k] + dt * dt * acc) / (1 + beta);
        } else {
          const adv =
            (vx * (vx >= 0 ? v - l : r - v)) / dx +
            (vy * (vy >= 0 ? v - b : t - v)) / dy;
          next[k] = v + dt * (a * lap - adv - g * v + force);
        }
      }
    }
    forEdge(next, (s + 1) * dt);
    const tmp = prev;
    prev = u;
    u = next;
    next = tmp;
    if ((s + 1) % stride === 0) record(u, (s + 1) * dt);
  }
  return result;
}
