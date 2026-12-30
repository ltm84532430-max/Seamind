import type { FieldProblem, FieldSeries } from './field-equations';
import type { Point2, Vec3 } from './multivariable';
import type { MeshData, SectionPoint } from './surface-analysis';

export function fieldGrid(
  { bounds, segments: n }: FieldProblem,
  series: FieldSeries,
) {
  const [x0, x1, y0, y1] = bounds;
  const dx = (x1 - x0) / n,
    dy = (y1 - y0) / n,
    side = n + 1;
  const indices = new Uint16Array(n * n * 6);
  const xy = new Float32Array(side * side * 3);
  let k = 0;
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const a = j * side + i;
      xy[3 * a] = x0 + i * dx;
      xy[3 * a + 1] = y0 + j * dy;
      if (i < n && j < n) {
        indices.set([a, a + 1, a + side + 1, a, a + side + 1, a + side], k);
        k += 6;
      }
    }
  const clamp = (i: number) => Math.min(n, Math.max(0, Math.round(i)));
  const nearest = (x: number, y: number): Point2 => [
    clamp((x - x0) / dx),
    clamp((y - y0) / dy),
  ];
  function mesh(frame: number): MeshData {
    const values = series.frames[frame],
      positions = xy.slice();
    for (let i = 0; i < values.length; i++) positions[3 * i + 2] = values[i];
    return { positions, indices, rangeZ: [series.min, series.max] };
  }
  function probe(frame: number, [i, j]: Point2) {
    const u = series.frames[frame],
      offset = j * side + i;
    const point = (a: number, b: number): Vec3 => [
      x0 + a * dx,
      y0 + b * dy,
      u[b * side + a],
    ];
    const gradient = (index: number, stride: number, h: number) => {
      if (index === 0 || index === n) return null;
      return (u[offset + stride] - u[offset - stride]) / (2 * h);
    };
    function profile(axis: 0 | 1) {
      const result: SectionPoint[] = [];
      for (let a = 0; a <= n; a++) {
        const p = axis ? point(i, a) : point(a, j);
        result.push({
          point: p,
          t: axis ? a - j : a - i,
          gap: false,
          slope: null,
        });
      }
      return result;
    }
    const history = series.frames.map((f, index): SectionPoint => ({
      t: index - frame,
      point: [index, 0, f[offset]],
      slope: null,
      gap: false,
    }));
    return {
      point: point(i, j),
      gradient: [gradient(i, 1, dx), gradient(j, side, dy)],
      row: profile(0),
      column: profile(1),
      history,
    };
  }
  function csv(frame: number, axis: string) {
    const rows = ['x,y,' + axis + ',u'];
    const values = series.frames[frame];
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++)
        rows.push(
          [
            x0 + i * dx,
            y0 + j * dy,
            series.axis[frame],
            values[j * side + i],
          ].join(','),
        );
    return rows.join('\n');
  }
  return { nearest, mesh, probe, csv };
}
