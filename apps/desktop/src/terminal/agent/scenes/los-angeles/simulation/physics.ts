import R from '@dimforge/rapier3d-compat';
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { BoatTelemetry } from '../../core/contracts';
import { bridgePoint, type City } from '../world/layout';
import { surface } from '../ocean/waves';
import { PhysicsClock, STEP } from './clock';
import { hulls, nearestBerth, ShippingLane } from '../marine/navigation';

let initialized: Promise<void> | undefined;
const up = new Vector3(0, 1, 0);
const zero = { x: 0, y: 0, z: 0 };
const scale = 1600;
const samples = [-1, 1].flatMap((s) =>
  [-2.94, 0, 2.94].map((z) => new Vector3(s * 1.02, 0, z)),
);
export async function openPhysics(city: City) {
  await (initialized ??= R.init());
  return new HarborPhysics(city);
}
export class HarborPhysics {
  readonly world = new R.World({ x: 0, y: -9.81, z: 0 });
  readonly boat: R.RigidBody;
  readonly clock = new PhysicsClock();
  readonly keys = new Set<string>();
  readonly position = new Vector3();
  readonly attitude = new Quaternion();
  private last = new Vector3();
  private lastRotation = new Quaternion();
  private previousSpeed = 0;
  private berth = 0;
  private parked = true;
  private assist = false;
  readonly ships: { lane: ShippingLane; body: R.RigidBody }[] = [];
  readonly buoys: { body: R.RigidBody; x: number; z: number }[] = [];
  throttle = 0;
  impact = 0;
  speed = 0;
  private scratch = new Vector3();
  private waveWind = 1;
  constructor(private city: City) {
    this.world.timestep = STEP;
    const { bridge: b, marine, lighting } = city.world;
    function fixed(
      world: R.World,
      x: number,
      z: number,
      w: number,
      d: number,
      angle = 0,
      h = 9,
    ) {
      world.createCollider(
        R.ColliderDesc.cuboid(w / 2, h, d / 2)
          .setTranslation(x, 0, z)
          .setRotation(new Quaternion().setFromAxisAngle(up, angle))
          .setFriction(0.32)
          .setRestitution(0.13),
      );
    }
    fixed(this.world, 0, 25, 4300, 55);
    const coast = city.world.plan.coast;
    for (let i = 1; i < coast.length; i++) {
      const [x, z] = coast[i - 1],
        [u, v] = coast[i];
      if (z === 0 && v === 0) continue;
      fixed(
        this.world,
        (u + x) * 0.5,
        (z + v) * 0.5,
        1,
        Math.hypot(u - x, v - z) + 0.2,
        Math.atan2(u - x, v - z),
        4.1,
      );
    }
    fixed(this.world, 0, -1790, 4500, 100);
    for (const i of city.world.plan.piers)
      fixed(this.world, i * lighting.quaySpacing, -35, 17, 78);
    for (const [x, z] of marine.berths)
      fixed(this.world, x - 3.6, z, 2.5, 12, 0, 1);
    for (const s of [-1, 1]) {
      fixed(this.world, s * 1510, -835, 40, 1880);
      const place = (
        x: number,
        z: number,
        w: number,
        d: number,
        h?: number,
      ) => {
        const [px, , pz] = bridgePoint(b, x, 0, z);
        fixed(this.world, px, pz, w, d, b.yaw, h);
      };
      place((s * b.span) / 2, 0, 48, 82, 13);
      for (let k = 1; k <= 5; k++)
        place(s * (b.span / 2 + ((b.end - b.span / 2) * k) / 6), 0, 11, 32, 54);
      place(s * 2400, 30, 2220, 1170);
    }
    for (const [x, z] of [
      [-810, 286],
      [965, -227],
    ]) {
      const [px, , pz] = bridgePoint(b, x, 0, z);
      fixed(this.world, px, pz, 130, 23, b.yaw);
    }
    for (const route of marine.routes) {
      const lane = new ShippingLane(route);
      const [length, width] = hulls[route.kind];
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(lane.position.x, 0, lane.position.z)
          .setRotation(new Quaternion().setFromAxisAngle(up, lane.yaw)),
      );
      this.world.createCollider(
        R.ColliderDesc.cuboid(width * 0.5, 2, length * 0.5),
        body,
      );
      this.ships.push({ lane, body });
    }
    for (const [x, z] of marine.buoys) {
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(x, 0, z)
          .setLinearDamping(1.6)
          .setAngularDamping(2.8)
          .setCanSleep(false),
      );
      this.world.createCollider(
        R.ColliderDesc.ball(0.68).setMass(140).setRestitution(0.42),
        body,
      );
      this.buoys.push({ body, x, z });
    }
    this.boat = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setCanSleep(false)
        .setCcdEnabled(true)
        .setAngularDamping(2.65)
        .setLinearDamping(0.07),
    );
    this.world.createCollider(
      R.ColliderDesc.cuboid(1.36, 0.54, 4.06)
        .setMass(scale)
        .setFriction(0.26)
        .setRestitution(0.18),
      this.boat,
    );
    this.reset();
    this.world.updateSceneQueries();
  }
  get heading() {
    return new Vector3(0, 0, -1)
      .applyQuaternion(this.attitude)
      .setY(0)
      .normalize();
  }
  get moored() {
    return this.parked || this.assist;
  }
  reset() {
    const [x, z] = this.city.world.marine.berths[0];
    this.position.set(x, 0, z);
    this.attitude.identity();
    this.last.copy(this.position);
    this.lastRotation.identity();
    this.boat.setTranslation(this.position, true);
    this.boat.setRotation(this.attitude, true);
    this.boat.setLinvel(zero, true);
    this.boat.setAngvel(zero, true);
    this.boat.resetForces(true);
    this.boat.resetTorques(true);
    this.keys.clear();
    this.parked = true;
    this.assist = false;
    this.berth = 0;
    this.impact = this.speed = this.previousSpeed = this.throttle = 0;
  }
  input(key: string, down: boolean) {
    if (!down) {
      this.keys.delete(key);
      return;
    }
    if (this.keys.has(key)) return;
    this.keys.add(key);
    if (key === 'KeyR') {
      this.reset();
      return;
    }
    if (key === 'KeyE') {
      if (this.moored) {
        this.parked = this.assist = false;
      } else if (this.telemetry().canDock) {
        this.berth = nearestBerth(
          this.city.world.marine,
          this.position.x,
          this.position.z,
        ).index;
        this.assist = true;
        this.throttle = 0;
      }
    }
    if (['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(key))
      this.parked = this.assist = false;
  }
  telemetry(): BoatTelemetry {
    const t = nearestBerth(
      this.city.world.marine,
      this.position.x,
      this.position.z,
    );
    const dir = this.heading;
    const heading = ((Math.atan2(dir.x, -dir.z) * 180) / Math.PI + 360) % 360;
    const bearing =
      (Math.atan2(t.x - this.position.x, this.position.z - t.z) * 180) /
        Math.PI -
      heading;
    return {
      knots: this.speed * 1.94384,
      heading,
      distance: t.distance,
      bearing,
      moored: this.moored,
      impact: this.impact,
      throttle: this.throttle,
      canDock:
        t.distance < 7.5 &&
        this.speed < 1.85 &&
        Math.abs(dir.z) > 0.81 &&
        this.position.x > t.x - 1,
    };
  }
  private tick(t: number) {
    const b = this.boat,
      m = this.city.world.marine,
      drive = m.propulsion;
    const p = b.translation(),
      q = b.rotation(),
      v = b.linvel(),
      omega = b.angvel();
    this.last.set(p.x, p.y, p.z);
    this.lastRotation.set(q.x, q.y, q.z, q.w);
    b.resetForces(true);
    b.resetTorques(true);
    const f = new Vector3(0, 0, -1)
      .applyQuaternion(this.lastRotation)
      .setY(0)
      .normalize();
    const forward = v.x * f.x + v.z * f.z;
    const lateral = v.z * f.x - v.x * f.z;
    const held = (a: string, c: string) =>
      Number(this.keys.has(a) || this.keys.has(c));
    const throttle = held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown');
    const rudder = held('KeyA', 'ArrowLeft') - held('KeyD', 'ArrowRight');
    const brake = this.keys.has('Space');
    this.throttle = MathUtils.damp(
      this.throttle,
      brake ? 0 : throttle,
      4.5,
      STEP,
    );
    const thrust =
      this.throttle * (this.throttle > 0 ? drive.thrust : drive.reverse) -
      forward * Math.abs(forward) * drive.drag;
    const force = new Vector3(
      f.x * thrust + f.z * lateral * 2.3,
      0,
      f.z * thrust - f.x * lateral * 2.3,
    );
    if (brake) force.addScaledVector(new Vector3(v.x, 0, v.z), -drive.brake);
    let yaw =
      rudder *
      drive.rudder *
      Math.min(1, 0.26 + Math.abs(forward) * 0.16) *
      (forward < -0.3 ? -1 : 1);
    if (this.moored) {
      const [x, z] = m.berths[this.berth];
      force
        .set((x - p.x) * 1.55 - v.x * 2.32, 0, (z - p.z) * 1.55 - v.z * 2.32)
        .clampLength(0, 4);
      // Keep the nearer parallel heading so a stern-first approach never swings through the pontoon.
      yaw = MathUtils.clamp(f.x * (f.z > 0 ? -2.1 : 2.1), -0.65, 0.65);
      if (this.assist && Math.hypot(x - p.x, z - p.z) < 0.24) {
        this.assist = false;
        this.parked = true;
      }
    }
    b.addForce(force.multiplyScalar(scale), true);
    b.addTorque({ x: 0, y: (yaw * 3.5 - omega.y) * scale * 6, z: 0 }, true);
    // Six independent spring/damper samples apply both lift and righting torque.
    for (const s of samples) {
      const point = this.scratch.copy(s).applyQuaternion(this.lastRotation);
      const speed = v.y + omega.z * point.x - omega.x * point.z;
      point.add(this.last);
      const sea = surface(m.waves, point.x, point.z, t, this.waveWind);
      const trim =
        -s.z * 0.0019 * Math.max(0, forward) - s.x * yaw * 0.004 * forward;
      const lift = MathUtils.clamp(
        9.81 + (sea + trim - point.y) * 31 - speed * 6.7,
        0,
        45,
      );
      b.addForceAtPoint(
        { x: 0, y: (lift * scale) / samples.length, z: 0 },
        point,
        true,
      );
    }
    for (const { body, x, z } of this.buoys) {
      const a = body.translation(),
        w = body.linvel();
      body.resetForces(true);
      body.resetTorques(true);
      body.addForce(
        {
          x: (x - a.x) * 230,
          y:
            140 *
            (9.81 +
              26 * (surface(m.waves, a.x, a.z, t, this.waveWind) - a.y) -
              5 * w.y),
          z: (z - a.z) * 230,
        },
        true,
      );
    }
    for (const { lane, body } of this.ships) {
      const length = hulls[lane.route.kind][0];
      const ray = new R.Ray(lane.position, lane.heading);
      const blocked = this.world.castRay(
        ray,
        length * 0.5 + 18,
        true,
        undefined,
        undefined,
        undefined,
        body,
      );
      const rel = this.scratch.copy(this.last).sub(lane.position);
      const ahead = rel.dot(lane.heading);
      const near =
        ahead > 0 &&
        ahead < length * 0.5 + 20 &&
        Math.abs(rel.x * lane.heading.z - rel.z * lane.heading.x) <
          hulls[lane.route.kind][1] / 2 + 3;
      lane.advance(STEP, !!blocked || near, m, t, this.waveWind);
      body.setNextKinematicTranslation(lane.position);
      body.setNextKinematicRotation(
        new Quaternion().setFromEuler(
          new Euler(
            Math.sin(t) * 0.006,
            lane.yaw,
            Math.cos(t * 0.8) * 0.009,
            'YXZ',
          ),
        ),
      );
    }
    this.world.step();
    const velocity = b.linvel();
    this.speed = Math.hypot(velocity.x, velocity.z);
    this.impact = Math.max(0, this.impact - STEP * 1.8);
    if (this.previousSpeed - this.speed > 1.15)
      this.world.contactPairsWith(b.collider(0), () => {
        this.impact = Math.min(1, this.previousSpeed * 0.12);
      });
    this.previousSpeed = this.speed;
    if (Math.abs(b.translation().y) > 4 || !Number.isFinite(this.speed))
      this.reset();
  }
  advance(dt: number, wind: number) {
    this.waveWind = wind;
    const k = this.clock.advance(dt, (t) => this.tick(t));
    const p = this.boat.translation(),
      r = this.boat.rotation();
    this.position.copy(this.last).lerp(this.scratch.set(p.x, p.y, p.z), k);
    this.attitude
      .copy(this.lastRotation)
      .slerp(new Quaternion(r.x, r.y, r.z, r.w), k);
  }
  cameraDistance(eye: Vector3, dir: Vector3, max: number) {
    const hit = this.world.castRay(
      new R.Ray(eye, dir),
      max,
      true,
      undefined,
      undefined,
      undefined,
      this.boat,
    );
    return hit ? Math.max(0.2, hit.toi - 0.44) : max;
  }
  dispose() {
    this.world.free();
  }
}
