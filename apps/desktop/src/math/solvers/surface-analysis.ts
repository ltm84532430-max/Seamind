import { sampleSurface } from '../engines/surface-kernel';
import {
  along,
  unitDirection,
  projectSlope,
  compileField,
  cross,
  dot,
  sub,
  unit,
  type Vec3,
  type Field,
  type Point2,
} from './multivariable';
import { implicitMesh } from './surface-implicit';

export type Bounds = [number, number, number, number, number, number];
export type SurfaceSpec = {
  kind: 'graph' | 'parametric' | 'implicit';
  formulas: string[];
  bounds: Bounds;
  disk: boolean;
  samples: number;
  params: Record<string, number>;
};
export interface SavedSection {
  spec: SurfaceSpec;
  probe: Vec3;
  angle: number;
  plane: [number, number, number, number];
  side?: -1 | 0 | 1;
}
export type Layer = 'value' | 'dx' | 'dy';
export interface MeshData {
  /** Keep height, colors and probe transforms fixed throughout a time series. */
  rangeZ?: [number, number];
  positions: Float32Array;
  /** Unit normals in mathematical coordinates, before display scaling. */
  normals?: Float32Array;
  indices: Uint16Array | Uint32Array;
  uv?: Float32Array;
  skipped?: number;
  residual?: number;
}
export const xyz = ['x', 'y', 'z'];
export function fieldsFor(s: SurfaceSpec) {
  const names =
    s.kind === 'graph'
      ? ['x', 'y']
      : s.kind === 'parametric'
        ? ['u', 'v']
        : xyz;
  return s.formulas.map((f) => compileField(f, names, s.params));
}
export function vertex({ positions: p }: MeshData, i: number): Vec3 {
  return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
}
export function boundsCheck(b: Bounds, dim = 3) {
  for (let i = 0; i < dim * 2; i += 2) {
    if (
      !Number.isFinite(Math.fround(b[i])) ||
      !Number.isFinite(Math.fround(b[i + 1])) ||
      b[i] >= b[i + 1]
    )
      throw new Error('各轴下限必须小于上限');
  }
}
export function buildMesh(s: SurfaceSpec, layer: Layer = 'value'): MeshData {
  boundsCheck(s.bounds, s.kind === 'implicit' ? 3 : 2);
  const [min, max, min2, max2] = s.bounds;
  const n = Math.round(s.samples);
  if (!Number.isFinite(n) || n < 8 || n > 192)
    throw new Error('网格范围为 8 到 192');
  if (s.kind === 'graph') {
    const g = sampleSurface(
      s.formulas[0],
      {
        min,
        max,
        min2,
        max2,
        surfaceBoundary: s.disk ? 'disk' : 'custom',
        samples: n,
      },
      s.params,
    );
    if (layer === 'value')
      return {
        positions: g.positions,
        normals: g.normals,
        indices: g.indices,
        skipped: 6 * (g.nx - 1) * (g.ny - 1) - g.indices.length,
      };
    const f = fieldsFor(s)[0];
    const positions = g.positions.slice(),
      indices: number[] = [];
    const ok = new Uint8Array(positions.length / 3);
    for (let i = 0; i < ok.length; i++) {
      const v = f.at(positions[i * 3], positions[i * 3 + 1])[layer];
      if (v != null && Number.isFinite(Math.fround(v))) {
        positions[i * 3 + 2] = v;
        ok[i] = 1;
      }
    }
    for (let i = 0; i < g.indices.length; i += 3) {
      const a = g.indices[i],
        b = g.indices[i + 1],
        c = g.indices[i + 2];
      if (ok[a] && ok[b] && ok[c]) indices.push(a, b, c);
    }
    if (!indices.length) throw new Error('该范围内没有有效偏导曲面');
    return { positions, indices: new Uint32Array(indices) };
  }
  const fields = fieldsFor(s);
  if (s.kind === 'implicit')
    return implicitMesh(fields[0], s.bounds, Math.min(n, 56));
  const count = (n + 1) ** 2,
    positions = new Float32Array(count * 3),
    uv = new Float32Array(count * 2);
  const indices: number[] = [],
    valid = new Uint8Array(count);
  const pair = (i: number): Vec3 => [uv[2 * i], uv[2 * i + 1], 0];
  const guarded = fields.filter((f) => f.guarded);
  function triangle(a: number, b: number, c: number) {
    if (!valid[a] || !valid[b] || !valid[c]) return;
    if (
      guarded.some(
        (f) =>
          !f.connected(pair(a), pair(b)) ||
          !f.connected(pair(a), pair(c)) ||
          !f.connected(pair(b), pair(c)),
      )
    )
      return;
    indices.push(a, b, c);
  }
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const k = j * (n + 1) + i,
        u = min + ((max - min) * i) / n,
        v = min2 + ((max2 - min2) * j) / n;
      uv[2 * k] = u;
      uv[2 * k + 1] = v;
      const p = fields.map((f) => f.value(u, v));
      if (p.every((t) => Number.isFinite(Math.fround(t)))) {
        valid[k] = 1;
        positions.set(p, k * 3);
      }
      if (i && j) {
        triangle(k - n - 2, k - n - 1, k);
        triangle(k - n - 2, k, k - 1);
      }
    }
  if (!indices.length) throw new Error('参数曲面没有有效网格');
  return {
    positions,
    indices: new Uint32Array(indices),
    uv,
    skipped: 6 * n * n - indices.length,
  };
}

export function paramProbe(fields: Field[], u: number, v: number) {
  const values = fields.map((f) => f.at(u, v));
  const point = values.every((d) => d.value != null)
    ? (values.map((d) => d.value) as Vec3)
    : null;
  const du = values.every((d) => d.dx != null)
    ? (values.map((d) => d.dx) as Vec3)
    : null;
  const dv = values.every((d) => d.dy != null)
    ? (values.map((d) => d.dy) as Vec3)
    : null;
  const normal =
    du && dv && Math.hypot(...cross(du, dv)) > 1e-12
      ? unit(cross(du, dv))
      : null;
  return { point, du, dv, normal };
}
export function implicitProbe(field: Field, p: Vec3) {
  let point = p;
  // Snap a mesh hit back onto the level set along its gradient.
  for (let i = 0; i < 8; i++) {
    const { value, dx, dy, dz } = field.at(...point);
    if (value === null || dx === null || dy === null || dz === null) break;
    const grad: Vec3 = [dx, dy, dz],
      normal = unit(grad);
    if (Math.abs(value) < 1e-10) {
      const vertical = normal === null || Math.abs(normal[2]) < 1e-8;
      return {
        point,
        grad,
        normal,
        dx: vertical ? null : -dx / dz,
        dy: vertical ? null : -dy / dz,
        residual: Math.abs(value),
      };
    }
    if (!normal) break;
    point = along(point, grad, -value / dot(grad, grad));
  }
  return null;
}

export interface SectionPoint {
  t: number;
  point: Vec3 | null;
  slope: number | null;
  gap: boolean;
}
export function section(
  f: Field,
  b: Bounds,
  disk: boolean,
  [x, y]: Point2,
  angle: number,
  count = 160,
): SectionPoint[] {
  const [c, s] = unitDirection(angle);
  let lo = -Infinity,
    hi = Infinity;
  if (disk) {
    const shift = x * c + y * s;
    const root = Math.sqrt(Math.max(0, b[1] ** 2 - (x * s - y * c) ** 2));
    lo = -shift - root;
    hi = -shift + root;
  } else {
    for (const [d, p, min, max] of [
      [c, x, b[0], b[1]],
      [s, y, b[2], b[3]],
    ]) {
      if (Math.abs(d) < 1e-14) continue;
      const a = (min - p) / d,
        h = (max - p) / d;
      lo = Math.max(lo, Math.min(a, h));
      hi = Math.min(hi, Math.max(a, h));
    }
  }
  const out: SectionPoint[] = [];
  let prev: Vec3 | null = null;
  for (let i = 0; i <= count; i++) {
    const t = lo + ((hi - lo) * i) / count,
      px = x + t * c,
      py = y + t * s;
    const d = f.at(px, py),
      value = d.value;
    const point: Vec3 | null = value === null ? null : [px, py, value];
    const gap = !point || !prev || !f.connected(prev, point);
    const slope = projectSlope(d, c, s);
    out.push({ t, point, slope, gap });
    prev = point;
  }
  return out;
}

// Triangle/plane intersection, in mathematical coordinates a*x+b*y+c*z=d.
export function planeSection(mesh: MeshData, normal: Vec3, d: number) {
  if (!unit(normal)) throw new Error('截面法向量不能为零');
  const points: Vec3[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const p = [0, 1, 2].map((j) => vertex(mesh, mesh.indices[i + j]));
    const heights = p.map((q) => dot(q, normal) - d);
    const cuts: Vec3[] = [];
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3;
      const a = heights[j],
        b = heights[k];
      if (a === 0) cuts.push(p[j]);
      else if (a * b < 0) cuts.push(along(p[j], sub(p[k], p[j]), a / (a - b)));
    }
    if (cuts.length === 2) points.push(...cuts);
  }
  return points;
}
