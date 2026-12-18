import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';
import type { Environment } from '../weather/state';
import { cityMaterial } from '../materials/facade';
import { bridgePoint, random, type City } from '../world/layout';
import { coastAt, northHeight } from './plan';
import { buildRoads } from '../roads/arteries';

export type Place = (
  name: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  yaw?: number,
  pitch?: number,
) => void;
// Shared instance transforms are used for rendering and aerial collision proxies.
export function landscape(city: City, env: Environment) {
  const { plan, bridge, ground } = city.world;
  const root = new Group(),
    batches = new Map<string, Matrix4[]>(),
    rng = random(709);
  const q = new Quaternion(),
    up = new Vector3(0, 1, 0),
    right = new Vector3(1, 0, 0);
  const place: Place = (name, x, y, z, w, h, d, yaw = 0, pitch = 0) => {
    if (!batches.has(name)) batches.set(name, []);
    q.setFromAxisAngle(up, yaw).multiply(
      new Quaternion().setFromAxisAngle(right, pitch),
    );
    batches
      .get(name)!
      .push(
        new Matrix4().compose(new Vector3(x, y, z), q, new Vector3(w, h, d)),
      );
  };
  // Sloping north shore and cross-slope housing, with foundations embedded in the hillside.
  const g = new PlaneGeometry(6600, 1590, 264, 80).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i) - 2535;
    p.setXYZ(i, p.getX(i), northHeight(p.getX(i), z), z);
  }
  g.computeVertexNormals();
  root.add(new Mesh(g, cityMaterial(env, 'Hillside')));
  place('Concrete', 0, 0, -1743, 6550, 6, 6);
  const hillRoads = plan.routes.filter((r) => r.kind === 'hills');
  for (let iz = 0; iz < 15; iz++)
    for (let ix = 0; ix < 86; ix++) {
      const x = ix * 68 - 2910 + rng() * 29,
        z = -1830 - iz * 77 + rng() * 23;
      if (
        hillRoads.some((r) =>
          r.points.some(([ex, , ez], i) => {
            if (i === 0 || Math.abs(x - ex) > 68 || Math.abs(z - ez) > 68)
              return false;
            const [sx, , sz] = r.points[i - 1],
              dx = ex - sx,
              dz = ez - sz;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((x - sx) * dx + (z - sz) * dz) / (dx * dx + dz * dz),
              ),
            );
            return Math.hypot(x - sx - dx * t, z - sz - dz * t) < 39;
          }),
        )
      )
        continue;
      const y = northHeight(x, z);
      const h =
        iz < 4
          ? 16 + Math.floor(rng() * 12) * 4
          : 6 + Math.floor(rng() * 3) * 3;
      const w = iz < 4 ? 31 : 18,
        d = iz < 4 ? 26 : 14,
        a = Math.sin(x * 0.006 + z * 0.013) * 0.35;
      place(ix % 3 ? 'Smoke' : 'Pale', x, y + h / 2 - 3, z, w, h + 6, d, a);
      place('Roof', x, y + h + 0.45, z, w + 1, 0.9, d + 1, a);
      place('Amber', x, y + 3, z + d * 0.55, 0.47, 0.41, 0.6);
    }
  // Triangulate the waterfront between the sea wall and the city grid.
  const vertices: number[] = [];
  const edge = plan.coast;
  for (let i = 1; i < edge.length; i++) {
    const [x, z] = edge[i - 1],
      [u, v] = edge[i];
    if (z === 0 && v === 0) continue;
    vertices.push(
      x,
      ground,
      z,
      x,
      ground,
      0,
      u,
      ground,
      v,
      u,
      ground,
      v,
      x,
      ground,
      0,
      u,
      ground,
      0,
    );
  }
  const shore = new BufferGeometry();
  shore.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  shore.computeVertexNormals();
  root.add(new Mesh(shore, cityMaterial(env, 'Concrete')));
  for (let x = -3068; x < 3072; x += 8) {
    const a = coastAt(plan, x - 4),
      b = coastAt(plan, x + 4);
    if (a === 0 && b === 0) continue;
    place(
      'Quay',
      x,
      1.5,
      (a + b) / 2,
      0.96,
      5.1,
      Math.hypot(b - a, 8) + 0.12,
      Math.atan2(8, b - a),
    );
  }
  // Promenade, retail pavilions, stepped terraces and a lighted public plaza.
  for (let i = -17; i <= 17; i++) {
    const x = i * 39;
    if (Math.abs(x) % 128 < 17 || Math.abs(x) % 128 > 111) continue;
    const h = 7 + Math.floor(rng() * 3) * 3;
    place('Pale', x, ground + h / 2, 79, 28, h, 36);
    place('Roof', x, ground + h + 0.6, 79, 30, 1.2, 38);
    place('Alloy', x, ground + 4, 59, 28, 0.4, 5);
    place(i % 4 ? 'Amber' : 'Pearl', x, ground + 3.75, 56.6, 21, 0.16, 0.15);
  }
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++)
      place(
        'Concrete',
        s * (44 + j * 3),
        4.25 + j * 0.32,
        38,
        3,
        0.5 + j * 0.64,
        41,
      );
    for (let j = 0; j < 37; j++) {
      const x = s * (22 + 18 * j);
      place('Alloy', x, 5.15, 13, 0.14, 2.3, 0.14);
      place('Amber', x, 6.36, 13, 0.31, 0.34, 0.31);
    }
  }
  // Container rows, alternating stack heights, service aisles and sawtooth sheds.
  for (const side of [-1, 1]) {
    for (let r = 0; r < 8; r++)
      for (let i = 0; i < 40; i++) {
        if (i % 6 === 3 || rng() < 0.09) continue;
        const a = side * (1360 + 14.5 * i),
          z = 157 + r * 37;
        const count = 3 + Math.floor(rng() * 4);
        for (let row = 0; row < count; row++) {
          const layers = 1 + Math.floor(rng() * 3);
          for (let k = 0; k < layers; k++) {
            const [x, y, v] = bridgePoint(
              bridge,
              a,
              5.36 + k * 2.66,
              z + row * 2.76,
            );
            place(
              ['Rust', 'Freight', 'Alloy', 'Steel'][(i * 5 + r + row + k) % 4],
              x,
              y,
              v,
              12.2,
              2.59,
              2.51,
              bridge.yaw,
            );
          }
        }
      }
    for (let j = 0; j < 8; j++)
      for (const aisle of [141, 289, 437, 585]) {
        const [x, , z] = bridgePoint(bridge, side * (1360 + 87 * j), 0, aisle);
        place('Alloy', x, 12, z, 0.31, 16, 0.31);
        place('Alloy', x, 20.31, z, 4.1, 0.53, 1.2, bridge.yaw);
        place('Amber', x, 19.88, z, 3.9, 0.42, 1.1, bridge.yaw);
      }
    for (let i = 0; i < 7; i++) {
      const [x, , z] = bridgePoint(bridge, side * (1410 + 86 * i), 0, -235);
      place('Pale', x, 14, z, 71, 20, 132, bridge.yaw);
      place('Roof', x, 24.6, z, 73, 1.2, 135, bridge.yaw);
      for (let j = -2; j <= 2; j++)
        place('Alloy', x + j * 12, 25.8, z - j * 2.3, 3, 1.4, 115, bridge.yaw);
    }
  }
  buildRoads(plan.routes, place);
  for (const [name, rows] of batches) {
    const mesh = new InstancedMesh(
      new BoxGeometry(),
      cityMaterial(env, name),
      rows.length,
    );
    rows.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.name = name;
    root.add(mesh);
  }
  return root;
}
