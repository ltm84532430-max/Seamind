import type { Overlay, Lines } from '../engines/SurfaceAnalysisViewport';
import {
  along,
  directional,
  taylor,
  unit,
  type Field,
  type Vec3,
  type Differential,
} from '../solvers/multivariable';
import {
  implicitProbe,
  paramProbe,
  section,
  type SurfaceSpec,
  type Layer,
} from '../solvers/surface-analysis';

export const colors = ['#38a8e8', '#1fb88a', '#90a4be'];
export type Toggles = {
  sections: boolean;
  tangent: boolean;
  normal: boolean;
  plane: boolean;
  patch: boolean;
  gradient: boolean;
};
export function boundProbe(spec: SurfaceSpec, p: Vec3): Vec3 {
  if (spec.kind === 'implicit') return p;
  const [a, b, c, d] = spec.bounds;
  const r = Math.hypot(p[0], p[1]);
  if (spec.disk && r > b) return [(p[0] * b) / r, (p[1] * b) / r, 0];
  return [Math.max(a, Math.min(b, p[0])), Math.max(c, Math.min(d, p[1])), 0];
}

function patch(spec: SurfaceSpec, f: Field, p: Vec3, d: Differential) {
  const [a, b, c, h] = spec.bounds,
    r = Math.min(b - a, h - c) * 0.16;
  const n = 32,
    positions = new Float32Array((n + 1) ** 2 * 3),
    indices: number[] = [],
    errors: number[] = [];
  const valid: boolean[] = [];
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++) {
      const k = i * (n + 1) + j,
        dx = ((2 * j) / n - 1) * r,
        dy = ((2 * i) / n - 1) * r;
      const x = p[0] + dx,
        y = p[1] + dy,
        z = taylor(d, dx, dy);
      const error = Math.abs(z - f.value(x, y));
      valid[k] =
        x >= a &&
        x <= b &&
        y >= c &&
        y <= h &&
        (!spec.disk || Math.hypot(x, y) <= b) &&
        Number.isFinite(Math.fround(z)) &&
        Number.isFinite(error) &&
        f.connected(p, [x, y, z]);
      errors.push(valid[k] ? error : 0);
      if (valid[k]) positions.set([x, y, z], k * 3);
      if (
        i &&
        j &&
        valid[k] &&
        valid[k - 1] &&
        valid[k - n - 1] &&
        valid[k - n - 2]
      )
        indices.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1);
    }
  return { positions, indices: new Uint32Array(indices), errors };
}
export function probeAt(spec: SurfaceSpec, fields: Field[], probe: Vec3) {
  const [x, y] = probe;
  const param = spec.kind === 'parametric' ? paramProbe(fields, x, y) : null;
  const implicit =
    spec.kind === 'implicit' ? implicitProbe(fields[0], probe) : null;
  const d = spec.kind === 'graph' ? fields[0].at(x, y) : null;
  const point: Vec3 | null =
    d && d.value !== null
      ? [x, y, d.value]
      : (param?.point ?? implicit?.point ?? null);
  const normal =
    d && d.dx !== null && d.dy !== null
      ? unit([-d.dx, -d.dy, 1])
      : (param?.normal ?? implicit?.normal ?? null);
  return { point, param, implicit, d, normal };
}
export function graphOverlay(
  spec: SurfaceSpec,
  fields: Field[],
  probe: Vec3,
  angle: number,
  layer: Layer,
  flags: Toggles,
) {
  const { point, param, normal, d } = probeAt(spec, fields, probe);
  const lines: Lines[] = [],
    arrows: Overlay['arrows'] = [];
  const o: Overlay = {
    point,
    plane: flags.plane ? normal : null,
    lines,
    arrows,
  };
  if (flags.normal && normal)
    arrows.push({ direction: normal, color: '#e2e8f0' });
  if (param && flags.tangent) {
    if (param.du) arrows.push({ direction: param.du, color: colors[0] });
    if (param.dv) arrows.push({ direction: param.dv, color: colors[1] });
  }
  if (!d) return o;
  const [x, y] = probe;
  if (layer !== 'value') {
    return {
      point: d[layer] == null ? null : [x, y, d[layer]],
      lines: [],
      arrows: [],
      plane: null,
    } as Overlay;
  }
  if (flags.patch && point && d.hessian)
    o.patch = patch(spec, fields[0], point, d);
  if (flags.gradient && d.dx !== null && d.dy !== null)
    arrows.push({ direction: [d.dx, d.dy, 0], color: '#d4a238' });
  const radius =
    Math.min(spec.bounds[1] - spec.bounds[0], spec.bounds[3] - spec.bounds[2]) *
    0.16;
  for (const [index, a] of [0, Math.PI / 2, angle].entries()) {
    if (index === 2 && Math.abs(Math.sin(2 * a)) < 1e-9) continue;
    const c = Math.cos(a),
      s = Math.sin(a);
    if (flags.sections) {
      const samples = section(fields[0], spec.bounds, spec.disk, [x, y], a);
      const points: Vec3[] = [];
      samples.forEach(({ point, gap }, i) => {
        if (!gap && point) points.push(samples[i - 1].point!, point);
      });
      lines.push({ points, color: colors[index] });
    }
    const slope =
      index === 0 ? d.dx : index === 1 ? d.dy : directional(d, a).first;
    if (flags.tangent && point && slope != null) {
      const tangent: Vec3 = [c, s, slope];
      lines.push({
        points: [along(point, tangent, -radius), along(point, tangent, radius)],
        color: colors[index],
        dashed: true,
      });
    }
  }
  return o;
}
