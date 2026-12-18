import { random, type City } from '../world/layout';
import { PhysicsClock, STEP } from '../simulation/clock';
export const lengths = { sedan: 4.6, suv: 4.8, taxi: 4.6, truck: 6.4 };
type Vehicle = {
  kind: keyof typeof lengths;
  speed: number;
  limit: number;
  front: number;
  next: number;
  brake: boolean;
};
type Lane = { x: number; direction: number; cars: Vehicle[] };
export function phase(t: number, crossing: number) {
  const time = (t + crossing * 7) % 34;
  return time < 17 ? 'green' : time < 20 ? 'amber' : 'red';
}
// Distances are measured along each lane from its entry point to the front bumper.
// Evaluate all gaps before moving any car, including the wrap-around pair.
export class MainStreet {
  readonly clock = new PhysicsClock();
  readonly lanes: Lane[] = [];
  readonly signals: { index: number; z: number }[] = [];
  readonly length: number;
  constructor(world: City['world']) {
    const { traffic, blockSize } = world;
    this.length = traffic.cityLength;
    const rng = random(traffic.seed + 1);
    for (let i = 1; i * blockSize < this.length - 20; i++)
      this.signals.push({ index: i, z: i * blockSize });
    for (const direction of [-1, 1])
      for (let n = 0; n < 2; n++) {
        const count = traffic.cityCarsPerLane + 4 * n;
        const cars: Vehicle[] = Array.from({ length: count }, (_, i) => {
          const roll = rng();
          return {
            kind:
              roll < 0.5
                ? 'sedan'
                : roll < 0.74
                  ? 'suv'
                  : roll < 0.91
                    ? 'taxi'
                    : 'truck',
            front: ((i + 0.22 + 0.54 * rng()) * this.length) / count,
            speed: 7 + rng() * 2,
            limit: 10 + 2 * n + rng() * 2,
            next: 0,
            brake: false,
          };
        });
        this.lanes.push({ x: direction * (2.1 + n * 4), direction, cars });
      }
  }
  z(lane: Lane, front: number) {
    return lane.direction === 1 ? front : this.length - front;
  }
  advance(dt: number, wet: number) {
    this.clock.advance(dt, (t) => {
      const decel = 4.4 - wet * 0.8;
      for (const lane of this.lanes) {
        const { cars, direction } = lane;
        for (let i = 0; i < cars.length; i++) {
          const car = cars[i],
            leader = cars[(i + 1) % cars.length];
          const gap =
            ((leader.front - car.front + this.length) % this.length) -
            lengths[leader.kind] -
            1.8;
          let limit = Math.min(
            car.limit * (1 - 0.16 * wet),
            Math.sqrt(
              Math.max(
                0,
                leader.speed ** 2 + 2 * decel * (gap - car.speed * 0.88),
              ),
            ),
          );
          let clear = gap;
          const z = this.z(lane, car.front);
          for (const light of this.signals) {
            const d = direction * (light.z - z) - 12;
            if (d < 0 || d > 65) continue;
            const state = phase(t, light.index);
            if (
              state === 'green' ||
              (state === 'amber' && car.speed ** 2 > 2 * decel * d)
            )
              continue;
            clear = Math.min(clear, d);
            limit = Math.min(limit, Math.sqrt(2 * decel * d));
          }
          const speed = Math.max(
            car.speed - decel * STEP,
            Math.min(car.speed + 1.85 * STEP, limit),
          );
          car.next = Math.max(0, Math.min(speed, (clear - 0.015) / STEP));
          car.brake = car.next < car.speed - 0.003 || car.next < 0.25;
        }
        for (const car of cars) {
          car.speed = car.next;
          car.front = (car.front + car.speed * STEP) % this.length;
        }
      }
    });
  }
}
