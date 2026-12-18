import {
  MainStreet,
  lengths,
  phase,
} from '../src/terminal/agent/scenes/los-angeles/traffic/queue';
import { cruisePose } from '../src/terminal/agent/scenes/los-angeles/cameras/director';
import { it, expect, describe } from 'vitest';
import { readFileSync } from 'node:fs';
import { openPhysics } from '../src/terminal/agent/scenes/los-angeles/simulation/physics';
import {
  PhysicsClock,
  STEP,
} from '../src/terminal/agent/scenes/los-angeles/simulation/clock';
import type { City } from '../src/terminal/agent/scenes/los-angeles/world/layout';
const city: City = JSON.parse(
  readFileSync(
    new URL('../public/scenes/los-angeles/manifest.json', import.meta.url),
    'utf8',
  ),
);
it('holds at red, releases queues and preserves the bumper gap in the rain', () => {
  const street = new MainStreet(city.world);
  let stopped = 0,
    go = 0,
    minimum = Infinity,
    violations = 0;
  for (let step = 0; step < 6000; step++) {
    street.advance(STEP, 1);
    for (const lane of street.lanes) {
      lane.cars.forEach((car, i) => {
        const next = lane.cars[(i + 1) % lane.cars.length];
        minimum = Math.min(
          minimum,
          ((next.front - car.front + street.length) % street.length) -
            lengths[next.kind],
        );
        const z = street.z(lane, car.front);
        for (const { z: centre, index } of street.signals) {
          const dist = (centre - z) * lane.direction - 12;
          if (Math.abs(dist) > 1) continue;
          const state = phase(street.clock.seconds, index);
          if (state === 'red' && dist < 0 && dist + car.speed * STEP >= 0)
            violations++;
          if (state === 'red' && car.speed === 0 && car.brake) stopped++;
          if (state === 'green' && car.speed > 1) go++;
        }
      });
    }
  }
  expect(violations).toBe(0);
  expect(minimum).toBeGreaterThan(1.79);
  expect(stopped).toBeGreaterThan(0);
  expect(go).toBeGreaterThan(0);
});
it('closes the flight loop and avoids buildings throughout the cruise', () => {
  const plots: number[][] = city.world.plots.map(({ x, z, h }) => [
    x,
    z,
    92,
    92,
    h,
  ]);
  for (const tile of city.districts)
    plots.push(
      ...JSON.parse(
        readFileSync(
          new URL('../public/scenes/los-angeles/' + tile.file, import.meta.url),
          'utf8',
        ),
      ),
    );
  const hits = new Set<number>();
  for (let i = 0; i < 1000; i++) {
    const { eye } = cruisePose(i / 10);
    if (
      plots.some(
        ([x, z, w, d, h]) =>
          eye.y < h + city.world.ground + 6 &&
          Math.abs(eye.x - x) < w / 2 + 4 &&
          Math.abs(eye.z - z) < d / 2 + 4,
      )
    )
      hits.add(Math.floor(i / 10));
  }
  expect([...hits]).toEqual([]);
  expect(cruisePose(0).eye.distanceTo(cruisePose(100).eye)).toBeLessThan(0.001);
});
describe('Fog Harbor buoyancy, navigation and controls', () => {
  it('limits catch-up to four steps', () => {
    const clock = new PhysicsClock();
    let steps = 0;
    clock.advance(90, () => steps++);
    expect(steps).toBe(4);
  });
  it('stays afloat, departs through the bridge, brakes, reverses and resets', async () => {
    const sim = await openPhysics(city);
    try {
      const advance = (n: number) => {
        for (let i = 0; i < n; i++) sim.advance(STEP, 1.1);
      };
      advance(300);
      expect(sim.telemetry().moored).toBe(true);
      expect(Math.abs(sim.position.y)).toBeLessThan(0.4);
      sim.input('KeyW', true);
      let crossed = false;
      for (let i = 0; i < 90; i++) {
        advance(60);
        expect(Math.abs(sim.position.y)).toBeLessThan(0.75);
        if (sim.position.z < -1020) {
          crossed = true;
          break;
        }
      }
      expect(crossed).toBe(true);
      sim.input('KeyW', false);
      sim.input('Space', true);
      advance(180);
      expect(sim.speed).toBeLessThan(0.6);
      sim.input('Space', false);
      const z = sim.position.z;
      sim.input('KeyS', true);
      advance(240);
      expect(sim.position.z).toBeGreaterThan(z + 5);
      sim.input('KeyR', true);
      advance(60);
      expect(sim.telemetry().distance).toBeLessThan(0.2);
      sim.input('KeyE', true);
      sim.input('KeyE', false);
      advance(20);
      expect(sim.telemetry().canDock).toBe(true);
      sim.input('KeyE', true);
      advance(120);
      expect(sim.moored).toBe(true);
    } finally {
      sim.dispose();
    }
  }, 15000);
  it('settles against another pontoon without swinging the bow through it', async () => {
    const sim = await openPhysics(city);
    try {
      const [x, z] = city.world.marine.berths[1];
      const yaw = Math.PI - 0.18;
      sim.input('KeyE', true);
      sim.input('KeyE', false);
      sim.boat.setTranslation({ x: x + 2, y: 0, z: z + 2 }, true);
      sim.boat.setRotation(
        { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
        true,
      );
      sim.advance(STEP * 2, 1);
      expect(sim.telemetry().canDock).toBe(true);
      sim.input('KeyE', true);
      for (let i = 0; i < 360; i++) sim.advance(STEP, 1.1);
      expect(sim.telemetry().distance).toBeLessThan(0.24);
      expect(sim.heading.z).toBeGreaterThan(0.98);
    } finally {
      sim.dispose();
    }
  });
  it('follows the rudder in open water and releases controls on reset', async () => {
    const sim = await openPhysics(city);
    try {
      sim.input('ArrowUp', true);
      for (let i = 0; i < 360; i++) sim.advance(STEP, 0.9);
      sim.input('ArrowRight', true);
      for (let i = 0; i < 48; i++) sim.advance(STEP, 0.9);
      expect(sim.heading.x).toBeGreaterThan(0.32);
      sim.input('KeyR', true);
      expect(sim.keys.size).toBe(0);
      expect(sim.moored).toBe(true);
    } finally {
      sim.dispose();
    }
  });
  it('does not tunnel through a pier or accept docking at speed', async () => {
    const sim = await openPhysics(city);
    try {
      sim.input('KeyE', true);
      sim.input('KeyE', false);
      sim.boat.setTranslation({ x: 0, y: 0, z: -95 }, true);
      sim.boat.setLinvel({ x: 0, y: 0, z: 14 }, true);
      sim.advance(STEP * 2, 1);
      expect(sim.telemetry().canDock).toBe(false);
      let impact = 0;
      for (let i = 0; i < 180; i++) {
        sim.advance(STEP, 1);
        impact = Math.max(sim.impact, impact);
        expect(sim.position.z).toBeLessThan(-76);
      }
      expect(impact).toBeGreaterThan(0.1);
    } finally {
      sim.dispose();
    }
  });
});
