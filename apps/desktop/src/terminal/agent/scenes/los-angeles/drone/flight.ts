import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { DroneTelemetry } from '../../core/contracts';
import { PhysicsClock, STEP } from '../simulation/clock';
import type { Airspace } from '../collision/airspace';
import { districtAt, launch } from '../districts/plan';

// Aligned with the main avenue, above the street and between the two towers.
export class Flight {
  readonly position = new Vector3(...launch);
  readonly velocity = new Vector3();
  readonly keys = new Set<string>();
  readonly clock = new PhysicsClock();
  private wish = new Vector3();
  private delta = new Vector3();
  private yaw = 0;
  private pitch = -0.19;
  private roll = 0;
  private fov = 70;
  private targetFov = 70;
  private warning = '';
  private hold = 0;
  constructor(private space: Airspace) {}
  hover() {
    this.keys.clear();
    this.velocity.set(0, 0, 0);
    this.roll = 0;
  }
  reset() {
    this.hover();
    this.position.set(...launch);
    this.yaw = 0;
    this.pitch = -0.19;
    this.targetFov = this.fov = 70;
    this.hold = 0;
    this.warning = '';
  }
  input(key: string, down: boolean) {
    if (!down) {
      this.keys.delete(key);
      return;
    }
    if (key === 'KeyR') {
      this.reset();
      return;
    }
    this.keys.add(key);
    if (key === 'Space') this.velocity.set(0, 0, 0);
  }
  look(dx: number, dy: number) {
    const gain = this.fov / 70;
    this.yaw += dx * 3.6 * gain;
    this.pitch = MathUtils.clamp(this.pitch - dy * 2.25 * gain, -1.55, 1.48);
  }
  zoom(wheel: number) {
    this.targetFov = MathUtils.clamp(this.targetFov + wheel * 0.04, 25, 90);
  }
  advance(dt: number, reduced = false) {
    this.clock.advance(dt, () => {
      const key = (k: string) => Number(this.keys.has(k));
      const slow = key('ControlLeft') || key('ControlRight');
      const boost = key('ShiftLeft') || key('ShiftRight');
      const speed = slow ? 2 : boost ? 35 : 12;
      const forward = key('KeyW') - key('KeyS'),
        right = key('KeyD') - key('KeyA');
      const y = key('KeyE') - key('KeyQ');
      const c = Math.cos(this.yaw),
        s = Math.sin(this.yaw);
      this.wish
        .set(s * forward + c * right, 0, -c * forward + s * right)
        .normalize()
        .multiplyScalar(speed);
      this.wish.y = y * (slow ? 2 : 8);
      if (key('Space')) this.wish.set(0, 0, 0);
      this.velocity.lerp(
        this.wish,
        1 - Math.exp(-(this.wish.lengthSq() ? 5.5 : 9) * STEP),
      );
      if (this.velocity.lengthSq() < 0.0001) this.velocity.set(0, 0, 0);
      const alert = this.space.move(
        this.position,
        this.delta.copy(this.velocity).multiplyScalar(STEP),
        this.velocity,
      );
      this.hold -= STEP;
      if (alert) {
        this.warning = alert;
        this.hold = 0.5;
      }
      this.roll = MathUtils.damp(
        this.roll,
        reduced ? 0 : -(this.velocity.x * c + this.velocity.z * s) * 0.0028,
        6,
        STEP,
      );
      this.fov = MathUtils.damp(this.fov, this.targetFov, 12, STEP);
    });
  }
  camera(camera: PerspectiveCamera) {
    camera.position.copy(this.position);
    camera.rotation.set(this.pitch, -this.yaw, this.roll, 'YXZ');
    camera.fov = this.fov;
    camera.near = 0.14;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  telemetry(): DroneTelemetry {
    const { x, z } = this.position;
    return {
      x,
      z,
      altitude: this.space.clearance(this.position),
      speed: this.velocity.length(),
      heading: ((MathUtils.radToDeg(this.yaw) % 360) + 360) % 360,
      distance: Math.hypot(x - launch[0], z - launch[2]),
      fov: this.fov,
      alert: this.hold > 0 ? this.warning : '',
      district: districtAt(x, z),
    };
  }
}
