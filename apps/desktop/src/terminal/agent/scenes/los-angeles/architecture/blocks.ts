import { BoxGeometry, BufferGeometry, Float32BufferAttribute } from 'three';
import { type Building, random } from '../world/layout';
const cube = new BoxGeometry();
const { position, normal } = cube.attributes;
// Batch non-overlapping building parts per district into a single draw.
export function blockGeometry(
  buildings: Building[],
  tier: number,
  ground: number,
) {
  const vertices: number[] = [],
    normals: number[] = [],
    attributes: number[] = [],
    indices: number[] = [];
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: number,
    seed: number,
  ) {
    const offset = vertices.length / 3;
    for (let i = 0; i < position.count; i++) {
      vertices.push(
        x + position.getX(i) * w,
        y + position.getY(i) * h,
        z + position.getZ(i) * d,
      );
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      attributes.push(mat, seed, 0);
    }
    for (const i of cube.index!.array) indices.push(offset + i);
  }
  for (const [x, z, w, d, h, type, seed] of buildings) {
    const roof = ground + h,
      rng = random(seed);
    const high = h >= 72;
    const wall = high ? type % 4 : type < 2 ? type : (type % 2) + 4;
    const setback = high && seed % 3 === 1;
    const base = setback ? h - 28 : h;
    box(x, ground + base / 2, z, w, base, d, wall, seed);
    if (setback) box(x, roof - 14, z, w * 0.82, 28, d * 0.84, wall, seed);
    if (!tier) continue;
    const a = setback ? w * 0.82 : w,
      b = setback ? d * 0.84 : d;
    box(x, roof + 0.35, z, a + 0.45, 0.7, b + 0.45, 6, seed + 5);
    box(x, roof + 2, z, a * 0.47, 3.45, b * 0.38, 6, seed);
    if (high) {
      box(x, ground + 3, z, w + 3, 6, d + 3, 2, seed);
      for (const s of [-1, 1]) {
        box(
          x + s * (a * 0.48),
          roof + 1,
          z + b * 0.48,
          0.64,
          0.74,
          0.64,
          12,
          seed,
        );
        box(x, roof + 1, z + s * b * 0.493, a, 0.86, 0.43, 8, seed);
      }
      if (seed % 4 === 0 || seed % 5 === 1) {
        box(x, roof - 7, z + b * 0.5 + 0.24, a * 0.31, 3.3, 0.6, 12, seed);
        for (let i = -5; i <= 5; i++)
          box(
            x + i * a * 0.024,
            roof - 7,
            z + b * 0.5 + 0.58,
            a * 0.014,
            1 + 0.68 * rng(),
            0.13,
            11,
            seed,
          );
      }
      if (seed % 3 === 0) box(x + 6, roof + 7, z + 4, 0.42, 14, 0.42, 7, seed);
    }
    if (high && tier === 2) {
      for (const s of [-1, 1]) {
        box(x + s * a * 0.49, roof + 1, z, 0.46, 0.8, b, 8, seed);
        for (let j = 0; j < 5; j++)
          box(
            x,
            roof + 1.2 + j * 0.53,
            z + s * b * 0.192,
            a * 0.4,
            0.22,
            0.36,
            10,
            seed,
          );
      }
      if (seed % 5 === 1) {
        box(x + a * 0.28, roof + 4, z - 5, 5.4, 8, 5.5, 8, seed);
        for (let j = 0; j < 6; j++)
          box(
            x + a * 0.28,
            roof + 1 + j * 1.24,
            z - 5,
            5.6,
            0.19,
            5.8,
            7,
            seed,
          );
      }
    }
    if (tier === 2) {
      for (let i = 0; i < (high ? 8 : 2); i++) {
        const px = x + (rng() - 0.5) * a * 0.72,
          pz = z + (rng() > 0.5 ? 1 : -1) * b * 0.32;
        box(px, roof + 1.66, pz, 2 + rng() * 3, 2, 2.7, 8, seed + i);
        box(px, roof + 2.7, pz, 1.7, 0.2, 1.7, 10, seed);
      }
      if (high)
        for (let i = 1; i <= 11; i++)
          box(
            x + w * (i / 12 - 0.5),
            ground + base / 2,
            z + d * 0.502,
            0.42,
            base,
            0.37,
            7,
            seed,
          );
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setAttribute('info', new Float32BufferAttribute(attributes, 3));
  g.setIndex(indices);
  return g;
}
