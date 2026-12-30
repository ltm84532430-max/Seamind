import {
  compileField,
  sub,
  dot,
  cross,
  type Vec3,
  type Field,
} from './multivariable';
import {
  vertex,
  xyz,
  boundsCheck,
  type MeshData,
  type Bounds,
} from './surface-analysis';

export function vectorAt(fields: Field[], p: Vec3) {
  const [a, b, c] = fields.map((f) => f.at(...p));
  if (
    [a, b, c].some(
      (d) =>
        d.value === null || d.dx === null || d.dy === null || d.dz === null,
    )
  )
    return null;
  const curl: Vec3 = [c.dy! - b.dz!, a.dz! - c.dx!, b.dx! - a.dy!];
  return {
    divergence: a.dx! + b.dy! + c.dz!,
    curl,
    vector: [a.value!, b.value!, c.value!] as Vec3,
    estimated: [a, b, c].some((d) => d.status !== '自动微分'),
  };
}
export interface IntegralQuery {
  kind: 'double' | 'triple' | 'surface' | 'flux';
  bounds: Bounds;
  density: string;
  vector: Vec3Strings;
  n: number;
  region: 'box' | 'disk' | 'inside';
  reverse: boolean;
}
export type Vec3Strings = [string, string, string];
export interface IntegralResult {
  value: number;
  delta?: number;
  area?: number;
  count: number;
}
export function integrate(
  q: IntegralQuery,
  params: Record<string, number>,
  mesh?: MeshData,
  level?: Field,
): IntegralResult {
  const { kind, bounds: b, region } = q;
  const field =
    kind === 'flux'
      ? null
      : compileField(q.density, kind === 'double' ? ['x', 'y'] : xyz, params);
  const vector =
    kind === 'flux' ? q.vector.map((v) => compileField(v, xyz, params)) : [];
  if (kind === 'surface' || kind === 'flux') {
    if (!mesh) throw new Error('请先生成曲面');
    let area = 0,
      value = 0;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = vertex(mesh, mesh.indices[i]),
        c = vertex(mesh, mesh.indices[i + 1]),
        d = vertex(mesh, mesh.indices[i + 2]);
      const normal = cross(sub(c, a), sub(d, a));
      const size = Math.hypot(...normal) / 2;
      if (!size) continue;
      const p: Vec3 = [
        (a[0] + c[0] + d[0]) / 3,
        (a[1] + c[1] + d[1]) / 3,
        (a[2] + c[2] + d[2]) / 3,
      ];
      area += size;
      value += field
        ? field.value(...p) * size
        : dot(normal, vector.map((f) => f.value(...p)) as Vec3) *
          (q.reverse ? -0.5 : 0.5);
    }
    if (!Number.isFinite(value) || !area)
      throw new Error('存在无定义的被积函数或退化曲面');
    return { value, area, count: mesh.indices.length / 3 };
  }
  boundsCheck(b, kind === 'double' ? 2 : 3);
  const disk = region === 'disk' && kind === 'double';
  if (region === 'inside' && !level) throw new Error('请先设置隐式曲面');
  if (disk && b[1] <= 0) throw new Error('半径必须大于零');
  if (!Number.isInteger(q.n) || q.n < 4 || q.n > 96)
    throw new Error('采样分段必须在 4 到 96 之间');
  function midpoint(n: number) {
    const dx = (disk ? b[1] : b[1] - b[0]) / n,
      dy = (disk ? Math.PI * 2 : b[3] - b[2]) / n,
      dz = kind === 'double' ? 1 : (b[5] - b[4]) / n;
    let sum = 0,
      count = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const r = (i + 0.5) * dx,
          angle = (j + 0.5) * dy;
        const x = disk ? r * Math.cos(angle) : b[0] + r,
          y = disk ? r * Math.sin(angle) : b[2] + angle;
        for (let k = 0; k < (kind === 'double' ? 1 : n); k++) {
          const z = kind === 'double' ? 0 : b[4] + (k + 0.5) * dz;
          if (region === 'inside' && level) {
            const v = level.value(x, y, z);
            if (!Number.isFinite(v)) throw new Error('体域判定遇到无定义点');
            if (v > 0) continue;
          }
          const v = field!.value(x, y, z);
          if (!Number.isFinite(v)) throw new Error('积分区域内采到了无定义点');
          sum += v * (disk ? r : 1);
          count++;
        }
      }
    return { value: sum * dx * dy * dz, count };
  }
  const coarse = midpoint(Math.floor(q.n / 2)),
    fine = midpoint(q.n);
  if (!fine.count || !Number.isFinite(fine.value))
    throw new Error('没有有效样本或积分溢出');
  return { ...fine, delta: Math.abs(fine.value - coarse.value) };
}
