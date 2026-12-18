import R from '@dimforge/rapier3d-compat';
import {
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three';
import type { Building, City } from '../world/layout';
import type { HarborPhysics } from '../simulation/physics';
import { coastAt, northHeight } from '../districts/plan';
import { surface } from '../ocean/waves';
import { hulls } from '../marine/navigation';
import { lengths, type MainStreet } from '../traffic/queue';
import type { Environment } from '../weather/state';

const rotation = new Quaternion();
const radius = 0.48;
const hull = new R.Ball(radius);
const still = { x: 0, y: 0, z: 0 };
type Dynamic = { body: R.RigidBody; shape: R.Cuboid; offset: number };
// Airspace has no invisible navigation fences. Only shapes from the actual scene are queried.
export class Airspace {
  traffic?: MainStreet;
  private cars = {
    sedan: new R.Cuboid(0.97, 0.87, 2.3),
    taxi: new R.Cuboid(0.97, 0.87, 2.3),
    suv: new R.Cuboid(1.05, 0.91, 2.4),
    truck: new R.Cuboid(1.14, 1.38, 3.2),
  };
  private world = new R.World(still);
  private moving: Dynamic[] = [];
  private ready = new Set<string>();
  private dirty = true;
  private normal = new Vector3();
  private path = new Vector3();
  private position = new Vector3();
  private inside = (x: number, z: number) =>
    Math.abs(x) < 3000 && z >= -2980 && z < 3000;
  constructor(
    private city: City,
    private env: Environment,
    physics: HarborPhysics,
  ) {
    this.moving.push({
      body: physics.boat,
      shape: new R.Cuboid(1.46, 1.7, 4.4),
      offset: 1.27,
    });
    for (const { lane, body } of physics.ships) {
      const [length, width] = hulls[lane.route.kind];
      const height = { cargo: 24, yacht: 5, tug: 8 }[lane.route.kind];
      this.moving.push({
        body,
        shape: new R.Cuboid(width * 0.5, height * 0.5, length * 0.5),
        offset: height * 0.5,
      });
    }
    for (const { body } of physics.buoys)
      this.moving.push({
        body,
        shape: new R.Cuboid(0.69, 1, 0.69),
        offset: 0.9,
      });
    for (const [x, z] of city.world.marine.berths)
      this.box(x - 3.6, 0.28, z, 2.6, 1.4, 12);
  }
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    q = rotation,
  ) {
    this.world.createCollider(
      R.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
        .setTranslation(x, y, z)
        .setRotation(q),
    );
    this.dirty = true;
  }
  addScenery(group: Object3D) {
    group.updateWorldMatrix(true, true);
    const matrix = new Matrix4(),
      size = new Vector3(),
      p = new Vector3(),
      q = new Quaternion();
    group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      if (o instanceof InstancedMesh) {
        if (['Amber', 'Mark', 'Pearl', 'Red'].includes(o.name)) return;
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, matrix);
          matrix.premultiply(o.matrixWorld).decompose(p, q, size);
          if (Math.max(size.x, size.y, size.z) < 0.8) continue;
          this.box(p.x, p.y, p.z, size.x, size.y, size.z, q);
        }
      } else {
        // Use the stable middle detail mesh of each Blender landmark and bridge part.
        const geo = o.geometry,
          attr = geo.attributes.position;
        const data = new Float32Array(attr.count * 3);
        for (let i = 0; i < attr.count; i++)
          p.fromBufferAttribute(attr, i)
            .applyMatrix4(o.matrixWorld)
            .toArray(data, i * 3);
        const indices = geo.index
          ? new Uint32Array(geo.index.array)
          : Uint32Array.from({ length: attr.count }, (_, i) => i);
        this.world.createCollider(R.ColliderDesc.trimesh(data, indices));
        this.dirty = true;
      }
    });
  }
  district(file: string, blocks: Building[]) {
    if (this.ready.has(file)) return;
    const ground = this.city.world.ground;
    for (const [x, z, w, d, h, , seed] of blocks) {
      const high = h >= 72,
        setback = high && seed % 3 === 1;
      const base = setback ? h - 28 : h,
        topW = setback ? w * 0.82 : w,
        topD = setback ? d * 0.84 : d;
      this.box(x, ground + base / 2, z, w, base, d);
      if (setback) this.box(x, ground + h - 14, z, topW, 28, topD);
      this.box(x, ground + h + 0.35, z, topW + 0.45, 0.7, topD + 0.45);
      this.box(x, ground + h + 2, z, topW * 0.47, 3.45, topD * 0.38);
      if (high) this.box(x, ground + 3, z, w + 3, 6, d + 3);
    }
    this.ready.add(file);
  }
  floor(x: number, z: number) {
    const { world: w } = this.city;
    if (z >= coastAt(w.plan, x)) return w.ground;
    if (z <= -1740) return northHeight(x, z);
    return surface(
      w.marine.waves,
      x,
      z,
      this.env.clock.value,
      this.env.wind.value,
    );
  }
  clearance(p: Vector3) {
    const terrain = p.y - this.floor(p.x, p.z);
    const down = this.world.castRay(
      new R.Ray(p, { x: 0, y: -1, z: 0 }),
      Math.max(0, terrain),
      true,
    );
    return Math.max(0, down?.toi ?? terrain);
  }
  private nearby(p: Vector3, visit: (shape: R.Cuboid, q: R.Rotation) => void) {
    if (p.y > 36) return;
    for (const { body, shape, offset } of this.moving) {
      const center = body.translation();
      if (Math.abs(center.x - p.x) > 90 || Math.abs(center.z - p.z) > 90)
        continue;
      this.position.set(center.x, center.y + offset, center.z);
      visit(shape, body.rotation());
    }
    if (this.traffic && Math.abs(p.x) < 20 && p.y < 18 && p.z > 0) {
      for (const lane of this.traffic.lanes)
        for (const car of lane.cars) {
          const z =
            this.traffic.z(lane, car.front) -
            lengths[car.kind] * 0.5 * lane.direction;
          if (Math.abs(p.z - z) > 20) continue;
          const shape = this.cars[car.kind];
          this.position.set(
            lane.x,
            this.city.world.ground + shape.halfExtents.y,
            z,
          );
          visit(shape, rotation);
        }
    }
  }
  // A stationary camera can still be struck by traffic moving between ticks.
  // Limit the correction against static geometry (e.g. a quay or bridge pier).
  private separate(p: Vector3, v: Vector3) {
    let contact = false;
    this.nearby(p, (shape, q) => {
      const hit = shape.contactShape(this.position, q, hull, p, rotation, 0);
      if (!hit || hit.distance >= 0) return;
      const n = this.normal.copy(hit.normal1).normalize();
      const distance = 0.025 - hit.distance;
      const wall = this.world.castShape(p, rotation, n, hull, distance, false);
      p.addScaledVector(n, wall ? Math.max(0, wall.toi - 0.025) : distance);
      v.addScaledVector(n, -Math.min(0, v.dot(n)));
      contact = true;
    });
    return contact;
  }
  private sweep(p: Vector3, dir: Vector3, range: number) {
    let hit: R.ShapeTOI | null = this.world.castShape(
      p,
      rotation,
      dir,
      hull,
      range,
      false,
    );
    this.nearby(p, (shape, q) => {
      const obstacle = shape.castShape(
        this.position,
        q,
        still,
        hull,
        p,
        rotation,
        dir,
        hit?.toi ?? range,
        false,
      );
      if (obstacle) {
        const n = obstacle.normal1;
        const { x, y, z } = this.normal.set(n.x, n.y, n.z).applyQuaternion(q);
        hit = { ...obstacle, normal1: { x, y, z } };
      }
    });
    return hit;
  }
  move(p: Vector3, delta: Vector3, v: Vector3) {
    if (this.dirty) {
      this.world.updateSceneQueries();
      this.dirty = false;
    }
    let warning = '';
    const next = this.position.copy(p).add(delta);
    const step = this.city.world.districtSize;
    if (!this.inside(next.x, next.z)) {
      v.set(0, 0, 0);
      return '已达飞行边界';
    }
    if (
      this.city.districts.some(
        (d) =>
          next.x > d.x - 2 &&
          next.x < d.x + step + 2 &&
          next.z > d.z - 2 &&
          next.z < d.z + step + 2 &&
          !this.ready.has(d.file),
      )
    ) {
      v.set(0, 0, 0);
      return '街区加载中';
    }
    if (this.separate(p, v)) warning = '避让车船';
    for (let pass = 0; pass < 3 && delta.lengthSq() > 1e-10; pass++) {
      const len = delta.length(),
        dir = this.path.copy(delta).normalize();
      const margin = Math.min(10, v.length() * 0.27) + 0.15;
      const hit = this.sweep(p, dir, len + margin);
      if (!hit) {
        p.add(delta);
        break;
      }
      const n = this.normal.copy(hit.normal1).normalize();
      if (n.dot(dir) > 0) n.negate();
      warning = '接近障碍';
      if (hit.toi > len + 0.025) {
        const gain = Math.min(1, Math.max(0.22, hit.toi / margin));
        if (v.dot(n) < 0) v.addScaledVector(n, -v.dot(n) * (1 - gain) * 0.33);
        p.add(delta);
        break;
      }
      const advance = Math.max(0, hit.toi - 0.025);
      p.addScaledVector(dir, advance);
      delta.multiplyScalar(1 - advance / len);
      delta.addScaledVector(n, -delta.dot(n));
      v.addScaledVector(n, -v.dot(n));
      warning = '避障悬停';
    }
    const min = this.floor(p.x, p.z) + 0.6;
    if (p.y < min) {
      p.y = min;
      v.y = Math.max(0, v.y);
      warning = '最低高度';
    }
    if (p.y > 650) {
      p.y = 650;
      v.y = Math.min(0, v.y);
      warning = '最高高度';
    }
    return warning;
  }
  dispose() {
    this.world.free();
  }
}
