import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import type { Environment } from '../weather/state';
import { cityMaterial } from '../materials/facade';
import { type City, type XYZ, random } from './layout';
// Small accessory geometry is batched by finish. Both approach aprons use bridge-local coordinates.
export function waterfront(env: Environment, city: City) {
  const { bridge: b, ground } = city.world;
  const port = new Group(),
    r = random(city.world.terrain.portSeed);
  const batch = new Map<string, Matrix4[]>();
  function box(
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    angle = 0,
  ) {
    const m = new Matrix4()
      .makeRotationZ(angle)
      .scale(new Vector3(w, h, d))
      .setPosition(x, y, z);
    if (!batch.has(name)) batch.set(name, []);
    batch.get(name)!.push(m);
  }
  function flush(group: Group) {
    for (const [mat, rows] of batch) {
      const mesh = new InstancedMesh(
        new BoxGeometry(),
        cityMaterial(env, mat),
        rows.length,
      );
      rows.forEach((m, i) => mesh.setMatrixAt(i, m));
      group.add(mesh);
    }
    batch.clear();
  }
  const apron = new Group();
  apron.rotation.y = b.yaw;
  apron.position.set(...b.origin);
  port.add(apron);
  for (const s of [-1, 1]) {
    box('Roof', s * 2400, -3, 30, 2220, 14, 1170);
    box('Concrete', s * 2110, 31, 0, 1110, 62, 62);
    for (let i = 0; i < 230; i++) {
      const x = s * (1320 + r() * 1960),
        z = r() * 840 - 420;
      if (Math.abs(z) < 62) continue;
      box(i % 4 ? 'Roof' : 'Concrete', x, 9, z, 40, 10 + r() * 9, 28);
      box('Amber', x, 16, z + 14, 0.68, 0.8, 1);
    }
    for (let i = 0; i < 5; i++) {
      const x = s * (1360 + i * 124);
      box('Steel', x, 42, 510, 7, 76, 11);
      box('Steel', x, 62, 510, 131, 4, 7);
      box('Alloy', x, 71, 510, 97, 2, 2, 0.42 * s);
      box('Red', x + 45 * s, 91, 510, 2, 2, 2);
      box('Hoist', x + 28 * s, 59, 510, 6, 2, 6);
      for (const dz of [-1.4, 1.4])
        box('Hoist', x + 28 * s, 47, 510 + dz, 0.27, 22, 0.27);
      box('Hoist', x + 28 * s, 35, 510, 5, 2, 10);
    }
  }
  // Moored cargo vessel with stacked containers and a raised wheelhouse.
  for (const [x, z] of [
    [-810, 286],
    [965, -227],
  ]) {
    box('Wire', x, 3, z, 130, 8, 23);
    box('Concrete', x + 46, 13, z, 19, 14, 20);
    box('Amber', x + 46, 17, z + 10.1, 13, 1, 1);
    box('Alloy', x + 46, 23, z, 0.54, 14, 0.54);
    box('Red', x + 46, 30, z, 0.83, 0.9, 0.83);
    for (let i = -4; i <= 2; i++)
      box(i % 2 ? 'Steel' : 'Roof', x + i * 13, 9, z, 12, 6 + r() * 4, 19);
  }
  flush(apron);
  box('Concrete', 0, 1, 0, 4096, 6, 5);
  for (let i = -24; i <= 24; i++) {
    const x = city.world.lighting.quaySpacing * i;
    box('Quay', x, 2, -35, 17, 5, 78);
    box('Steel', x, 5, -72, 0.24, 1, 0.24);
    box('Amber', x, 5.68, -72, 0.32, 0.38, 0.32);
    for (const side of [-1, 1]) {
      const edge = x + 8.15 * side;
      for (const z of [
        -71, -65, -59, -53, -47, -41, -35, -29, -23, -17, -11, -5,
      ]) {
        box('Steel', edge, 5, z, 0.11, 1.08, 0.11);
        if (z % 12 === -11)
          box('Wire', edge + side * 0.41, 1.47, z, 0.32, 3.22, 0.69);
      }
      for (const height of [5.05, 5.55])
        box('Alloy', edge, height, -38, 0.085, 0.095, 66);
      for (const z of [-70, -28]) {
        box('Concrete', edge - side * 0.85, 4.93, z, 0.54, 0.86, 0.54);
        box('Amber', edge - side * 0.85, 5.39, z, 0.45, 0.105, 0.45);
      }
    }
  }
  box('Roof', 0, 0, -2070, 6200, 6, 660);
  // Distant harbour skyline: stable silhouettes behind the navigation channel.
  for (let i = 0; i < city.world.terrain.distantBuildings; i++) {
    const x = r() * 6200 - 3100,
      z = -1780 - r() * 300,
      h = 8 + r() ** 4 * 139;
    box(
      i % 3 ? 'Smoke' : 'Glass',
      x,
      h * 0.5,
      z,
      11 + r() * 28,
      h,
      15 + r() * 21,
    );
  }
  for (let x = -640; x <= 640; x += 128)
    for (let z = 16; z < 1280; z += city.world.lighting.streetLampSpacing) {
      for (const side of [-1, 1]) {
        box('Steel', x + side * 10, ground + 3, z, 0.18, 6, 0.18);
        box('Roof', x + side * 9.5, ground + 6, z, 1.45, 0.14, 0.28);
      }
    }
  flush(port);
  const trunks: Matrix4[] = [],
    leaves: Matrix4[] = [];
  const Y = new Vector3(0, 1, 0);
  function limb(a: XYZ, d: XYZ, width: number, list: Matrix4[]) {
    const delta = new Vector3(...d);
    list.push(
      new Matrix4().compose(
        new Vector3(...a).addScaledVector(delta, 0.5),
        new Quaternion().setFromUnitVectors(Y, delta.clone().normalize()),
        new Vector3(width, delta.length(), width),
      ),
    );
  }
  for (const side of [-1, 1])
    for (let z = 22; z < 1280; z += 17) {
      if (Math.min(z % 128, 128 - (z % 128)) < 16) continue;
      const x = side * 12.7,
        h = 8 + r() * 7;
      limb([x, ground, z], [0.4, h, 0], 0.42, trunks);
      for (let i = 0; i < 11; i++) {
        const a = i * 2.4 + z;
        limb(
          [x + 0.4, h + ground, z],
          [Math.cos(a) * 4, r() * 3 - 1.8, Math.sin(a) * 4],
          1.32,
          leaves,
        );
      }
    }
  for (const list of [trunks, leaves]) {
    const palm = new InstancedMesh(
      new CylinderGeometry(0.16, 0.55, 1, 5),
      cityMaterial(env, list === trunks ? 'Roof' : 'Palm'),
      list.length,
    );
    list.forEach((m, i) => palm.setMatrixAt(i, m));
    port.add(palm);
  }
  return port;
}
