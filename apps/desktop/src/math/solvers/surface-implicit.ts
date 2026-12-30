import { along, sub, cross, dot, type Field, type Vec3 } from './multivariable';
import type { MeshData, Bounds } from './surface-analysis';

// All six tetrahedra share the 0–7 body diagonal. Neighbouring cubes
// consequently use the same diagonals and the same cached edge roots.
const tetrahedra = [
  [0, 1, 3, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 6, 4, 7],
  [0, 4, 5, 7],
  [0, 5, 1, 7],
];
export function implicitMesh(f: Field, b: Bounds, n: number): MeshData {
  const side = n + 1,
    stride = side * side,
    count = side ** 3;
  function point(id: number): Vec3 {
    return [
      b[0] + ((b[1] - b[0]) * (id % side)) / n,
      b[2] + ((b[3] - b[2]) * (Math.floor(id / side) % side)) / n,
      b[4] + ((b[5] - b[4]) * Math.floor(id / stride)) / n,
    ];
  }
  const values = Float64Array.from({ length: count }, (_, i) =>
    f.value(...point(i)),
  );
  const roots = new Map<number, number>(),
    vertices: Vec3[] = [],
    indices: number[] = [];
  let residual = 0,
    skipped = 0;
  function root(i: number, j: number) {
    const key = values[j] === 0 ? -j - 1 : j * count + i;
    const cached = roots.get(key);
    if (cached !== undefined) return cached;
    const a = point(i),
      e = point(j),
      dir = sub(e, a);
    if (!f.connected(a, e)) {
      roots.set(key, -1);
      return -1;
    }
    let lo = 0,
      hi = 1,
      p = e,
      r = values[j];
    for (let k = 0; k < 24 && Math.abs(r) > 1e-11; k++) {
      const t = (lo + hi) * 0.5;
      p = along(a, dir, t);
      r = f.value(...p);
      if (!Number.isFinite(r)) break;
      if (r < 0) lo = t;
      else hi = t;
    }
    if (
      !Number.isFinite(r) ||
      Math.abs(r) > 1e-6 * Math.max(1, Math.abs(values[j] - values[i]))
    ) {
      roots.set(key, -1);
      return -1;
    }
    residual = Math.max(residual, Math.abs(r));
    const id = vertices.push(p) - 1;
    roots.set(key, id);
    return id;
  }
  function triangle(a: number, c: number, d: number, toward: Vec3) {
    if (a < 0 || c < 0 || d < 0) {
      skipped++;
      return;
    }
    if (a === c || a === d || c === d) return;
    const normal = cross(
      sub(vertices[c], vertices[a]),
      sub(vertices[d], vertices[a]),
    );
    if (dot(normal, toward) < 0) indices.push(a, d, c);
    else indices.push(a, c, d);
  }
  const offsets = [
    0,
    1,
    side,
    side + 1,
    stride,
    stride + 1,
    stride + side,
    stride + side + 1,
  ];
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const id = x + y * side + z * stride;
        if (
          !offsets.some((k) => values[id + k] < 0) ||
          !offsets.some((k) => values[id + k] >= 0)
        )
          continue;
        for (const tet of tetrahedra) {
          const inside: number[] = [],
            outside: number[] = [];
          for (const k of tet) {
            const i = id + offsets[k];
            if (Number.isFinite(values[i]))
              (values[i] < 0 ? inside : outside).push(i);
          }
          if (inside.length + outside.length < 4) {
            skipped++;
            continue;
          }
          if (!inside.length || !outside.length) continue;
          const toward = sub(point(outside[0]), point(inside[0]));
          const hits = inside.flatMap((i) => outside.map((j) => root(i, j)));
          triangle(hits[0], hits[1], hits[2], toward);
          if (hits.length === 4) triangle(hits[1], hits[2], hits[3], toward);
        }
      }
  if (!indices.length)
    throw new Error('采样范围内没有找到有效零等值面，请调整范围或提高分辨率');
  return {
    positions: new Float32Array(vertices.flat()),
    indices: new Uint32Array(indices),
    residual,
    skipped,
  };
}
