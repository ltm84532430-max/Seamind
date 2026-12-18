import { CatmullRomCurve3, Vector3 } from 'three';
import type { MarineConfig } from '../world/layout';
import { surface } from '../ocean/waves';
export class ShippingLane {
  readonly curve: CatmullRomCurve3;
  readonly length: number;
  readonly position = new Vector3();
  readonly heading = new Vector3();
  progress: number;
  velocity: number;
  constructor(readonly route: MarineConfig['routes'][number]) {
    this.curve = new CatmullRomCurve3(
      route.path.map(([x, z]) => new Vector3(x, 0, z)),
      true,
      'centripetal',
    );
    this.length = this.curve.getLength();
    this.progress = route.phase;
    this.velocity = route.speed;
    this.curve.getPointAt(this.progress, this.position);
    this.curve.getTangentAt(this.progress, this.heading);
  }
  advance(
    dt: number,
    blocked: boolean,
    water: MarineConfig,
    t: number,
    wind: number,
  ) {
    this.velocity += Math.max(
      -2.6 * dt,
      Math.min(0.75 * dt, (blocked ? 0 : this.route.speed) - this.velocity),
    );
    this.progress = (this.progress + (dt * this.velocity) / this.length) % 1;
    this.curve.getPointAt(this.progress, this.position);
    this.curve.getTangentAt(this.progress, this.heading);
    const { x, z } = this.position;
    this.position.y = surface(water.waves, x, z, t, wind) * 0.35;
  }
  get yaw() {
    return Math.atan2(-this.heading.x, -this.heading.z);
  }
}
export const hulls = {
  tug: [17, 6.2],
  yacht: [23, 6.4],
  cargo: [88, 16],
} as const;

export function nearestBerth(config: MarineConfig, x: number, z: number) {
  let index = 0,
    distance = Infinity;
  config.berths.forEach(([bx, bz], i) => {
    const d = Math.hypot(x - bx, z - bz);
    if (d < distance) {
      distance = d;
      index = i;
    }
  });
  const [bx, bz] = config.berths[index];
  return { index, distance, x: bx, z: bz };
}
