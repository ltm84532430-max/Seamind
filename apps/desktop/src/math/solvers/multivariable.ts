import {
  compileVmAst,
  parseVmExpression,
  runBytecodeFast,
  type VmAstNode,
} from '../engines/math-bytecode-vm';
import { domainGuard } from '../engines/domain-guard';

export type Vec3 = [number, number, number];
export type Point2 = [number, number];
export const dot = (a: Vec3, b: Vec3) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const along = (p: Vec3, d: Vec3, t: number): Vec3 => [
  p[0] + d[0] * t,
  p[1] + d[1] * t,
  p[2] + d[2] * t,
];
export function unit(a: Vec3): Vec3 | null {
  const length = Math.hypot(...a);
  return length > 0 && Number.isFinite(length)
    ? [a[0] / length, a[1] / length, a[2] / length]
    : null;
}

// Second-order forward jets. Keep one extra first partial for implicit surfaces and vector fields.
interface Jet {
  v: number;
  x: number;
  y: number;
  z: number;
  xx: number;
  xy: number;
  yy: number;
  constant: boolean;
}
function scalar(v: number): Jet {
  return { v, x: 0, y: 0, z: 0, xx: 0, xy: 0, yy: 0, constant: true };
}
function add(a: Jet, b: Jet): Jet {
  return {
    v: a.v + b.v,
    x: a.x + b.x,
    y: a.y + b.y,
    z: a.z + b.z,
    xx: a.xx + b.xx,
    xy: a.xy + b.xy,
    yy: a.yy + b.yy,
    constant: a.constant && b.constant,
  };
}
function mul(a: Jet, b: Jet): Jet {
  return {
    v: a.v * b.v,
    x: a.x * b.v + a.v * b.x,
    y: a.y * b.v + a.v * b.y,
    z: a.z * b.v + a.v * b.z,
    xx: a.xx * b.v + 2 * a.x * b.x + a.v * b.xx,
    xy: a.xy * b.v + a.x * b.y + a.y * b.x + a.v * b.xy,
    yy: a.yy * b.v + 2 * a.y * b.y + a.v * b.yy,
    constant: a.constant && b.constant,
  };
}
function chain(a: Jet, v: number, d: number, dd: number): Jet {
  if (a.constant) return scalar(v);
  return {
    v,
    x: d * a.x,
    y: d * a.y,
    z: d * a.z,
    xx: d * a.xx + dd * a.x * a.x,
    xy: d * a.xy + dd * a.x * a.y,
    yy: d * a.yy + dd * a.y * a.y,
    constant: false,
  };
}
function power(a: Jet, b: Jet): Jet {
  const p = b.v,
    t = a.v;
  if (!b.constant) return unary('exp', mul(b, unary('ln', a)));
  if (p === 0) return scalar(1);
  if (p === 1) return a;
  return chain(a, t ** p, p * t ** (p - 1), p * (p - 1) * t ** (p - 2));
}
function unary(fn: string, a: Jet): Jet {
  const t = a.v;
  switch (fn) {
    case 'sin':
      return chain(a, Math.sin(t), Math.cos(t), -Math.sin(t));
    case 'cos':
      return chain(a, Math.cos(t), -Math.sin(t), -Math.cos(t));
    case 'tan': {
      const v = Math.tan(t),
        d = 1 + v * v;
      return chain(a, v, d, 2 * v * d);
    }
    case 'atan': {
      const d = 1 / (1 + t * t);
      return chain(a, Math.atan(t), d, -2 * t * d * d);
    }
    case 'acos':
    case 'asin': {
      const d = (fn === 'acos' ? -1 : 1) / Math.sqrt(1 - t * t);
      return chain(
        a,
        fn === 'acos' ? Math.acos(t) : Math.asin(t),
        d,
        (t * d) / (1 - t * t),
      );
    }
    case 'sinh':
      return chain(a, Math.sinh(t), Math.cosh(t), Math.sinh(t));
    case 'cosh':
      return chain(a, Math.cosh(t), Math.sinh(t), Math.cosh(t));
    case 'tanh': {
      const v = Math.tanh(t),
        d = 1 - v * v;
      return chain(a, v, d, -2 * v * d);
    }
    case 'exp': {
      const v = Math.exp(t);
      return chain(a, v, v, v);
    }
    case 'log':
    case 'log10':
    case 'log2':
    case 'ln': {
      const k = fn === 'log2' ? Math.LOG2E : fn === 'log10' ? Math.LOG10E : 1;
      return chain(a, Math.log(t) * k, k / t, -k / (t * t));
    }
    case 'sqrt':
      return power(a, scalar(0.5));
    case 'cbrt': {
      const v = Math.cbrt(t);
      return chain(a, v, 1 / (3 * v * v), -2 / (9 * v ** 5));
    }
    case 'abs':
    case 'relu':
      if (!t && !a.constant) throw new Error('尖点');
      return fn === 'abs'
        ? chain(a, Math.abs(t), Math.sign(t), 0)
        : chain(a, Math.max(t, 0), t > 0 ? 1 : 0, 0);
    case 'sigmoid': {
      const v = 1 / (1 + Math.exp(-t)),
        d = v * (1 - v);
      return chain(a, v, d, d * (1 - 2 * v));
    }
    default:
      throw new Error('需数值估计');
  }
}
function differentiate(n: VmAstNode, slots: Float64Array, dim: number): Jet {
  const visit = (arg: VmAstNode) => differentiate(arg, slots, dim);
  switch (n.kind) {
    case 'num':
      return scalar(n.value);
    case 'var': {
      const a = scalar(slots[n.index]);
      if (n.index < dim) {
        a.constant = false;
        a[(['x', 'y', 'z'] as const)[n.index]] = 1;
      }
      return a;
    }
    case 'neg':
      return mul(scalar(-1), visit(n.arg));
    case 'postfix':
      if (n.op === '!') throw new Error('离散运算');
      return mul(scalar(n.op === '%' ? 0.01 : Math.PI / 180), visit(n.arg));
    case 'bin': {
      const a = visit(n.left),
        b = visit(n.right);
      switch (n.op) {
        case '+':
          return add(a, b);
        case '-':
          return add(a, mul(scalar(-1), b));
        case '*':
          return mul(a, b);
        case '/':
          return mul(a, power(b, scalar(-1)));
        case '^':
          return power(a, b);
      }
      break;
    }
    case 'call': {
      const a = visit(n.args[0]);
      if (n.fn === 'pow') return power(a, visit(n.args[1]));
      if (n.fn === 'min' || n.fn === 'max') {
        const args = n.args
          .map(visit)
          .sort((a, b) => (n.fn === 'max' ? b.v - a.v : a.v - b.v));
        if (args[0].v === args[1]?.v) throw new Error('分支交界');
        return args[0];
      }
      return unary(n.fn, a);
    }
  }
  throw new Error('不支持的运算');
}

export interface Differential {
  value: number | null;
  dx: number | null;
  dy: number | null;
  dz: number | null;
  hessian: Vec3 | null;
  status: '自动微分' | '数值估计' | '无定义' | '定义域边界' | '不可微或不连续';
}
export function compileField(
  expression: string,
  variables: readonly string[] = ['x', 'y'],
  params: Record<string, number> = {},
) {
  const keys = Object.keys(params).filter(
    (k) => !variables.includes(k.toLowerCase()),
  );
  const names = [...variables, ...keys];
  const ast = parseVmExpression(expression, names);
  const program = compileVmAst(ast, names);
  const guard = domainGuard(ast, names);
  const slots = Float64Array.from([
    ...variables.map(() => 0),
    ...keys.map((k) => params[k]),
  ]);
  const other = slots.slice();
  const set = (s: Float64Array, x: number, y: number, z: number) => {
    s[0] = x;
    s[1] = y;
    if (variables.length === 3) s[2] = z;
  };
  function value(x: number, y: number, z = 0) {
    set(slots, x, y, z);
    return runBytecodeFast(program, slots);
  }
  function checkedValue(x: number, y: number, z = 0) {
    const f = value(x, y, z);
    return guard && !guard(slots, slots) ? NaN : f;
  }
  function connected(a: Vec3, b: Vec3) {
    if (!guard) return true;
    set(slots, ...a);
    set(other, ...b);
    return guard(slots, other);
  }
  function at(x: number, y: number, z = 0): Differential {
    const f = checkedValue(x, y, z);
    const invalid: Differential = {
      value: null,
      dx: null,
      dy: null,
      dz: null,
      hessian: null,
      status: '无定义',
    };
    if (!Number.isFinite(f)) return invalid;
    try {
      const j = differentiate(ast, slots, variables.length);
      if ([j.v, j.x, j.y, j.z].every(Number.isFinite)) {
        return {
          value: f,
          dx: j.x,
          dy: j.y,
          dz: variables.length === 3 ? j.z : null,
          hessian: [j.xx, j.xy, j.yy].every(Number.isFinite)
            ? [j.xx, j.xy, j.yy]
            : null,
          status: '自动微分',
        };
      }
    } catch {
      /* Compare both sides independently at unsupported operations and corners. */
    }
    let boundary = false;
    const slopes = variables.map((_, i) => {
      const p: Vec3 = [x, y, z],
        base = p[i],
        h = 1e-5 * Math.max(1, Math.abs(base));
      const quotient = (step: number) => {
        p[i] = base + step;
        return (value(...p) - f) / step;
      };
      const l = quotient(-h),
        r = quotient(h),
        l2 = quotient(-h / 2),
        r2 = quotient(h / 2);
      if (![l, r, l2, r2].every(Number.isFinite)) {
        boundary = true;
        return null;
      }
      const left = 2 * l2 - l,
        right = 2 * r2 - r;
      if (
        Math.abs(left - right) >
        1e-5 * Math.max(1, Math.abs(left), Math.abs(right))
      )
        return null;
      return (left + right) / 2;
    });
    return {
      value: f,
      dx: slopes[0],
      dy: slopes[1],
      dz: slopes[2] ?? null,
      hessian: null,
      status: boundary
        ? '定义域边界'
        : slopes.includes(null)
          ? '不可微或不连续'
          : '数值估计',
    };
  }
  return { ast, value, checkedValue, at, connected, guarded: !!guard };
}
export type Field = ReturnType<typeof compileField>;
export function unitDirection(angle: number): Point2 {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return [Math.abs(c) < 1e-14 ? 0 : c, Math.abs(s) < 1e-14 ? 0 : s];
}
export function projectSlope({ dx, dy }: Differential, c: number, s: number) {
  if ((dx === null && c !== 0) || (dy === null && s !== 0)) return null;
  return (dx ?? 0) * c + (dy ?? 0) * s;
}
export function directional(d: Differential, angle: number) {
  const [c, s] = unitDirection(angle);
  const first = projectSlope(d, c, s);
  const h = d.hessian;
  return {
    first,
    second: h ? h[0] * c * c + 2 * h[1] * s * c + h[2] * s * s : null,
  };
}
export function classify(d: Differential) {
  if (d.dx === null || d.dy === null || !d.hessian) return '条件不足';
  if (Math.hypot(d.dx, d.dy) > 1e-8) return '非驻点';
  const [a, b, c] = d.hessian;
  const det = a * c - b * b;
  if (Math.abs(det) <= 1e-10 * Math.max(1, a * a, b * b, c * c))
    return '二阶判别无结论';
  return det < 0 ? '鞍点' : a > 0 ? '局部极小' : '局部极大';
}
export function taylor(d: Differential, x: number, y: number) {
  if (d.value === null || d.dx === null || d.dy === null || !d.hessian)
    return NaN;
  const [a, b, c] = d.hessian;
  return (
    d.value + d.dx * x + d.dy * y + (a * x * x + 2 * b * x * y + c * y * y) / 2
  );
}
