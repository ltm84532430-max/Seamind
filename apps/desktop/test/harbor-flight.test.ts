import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { PerspectiveCamera, Vector3 } from 'three';
import { Flight } from '../src/terminal/agent/scenes/los-angeles/drone/flight';
import { Airspace } from '../src/terminal/agent/scenes/los-angeles/collision/airspace';
import {
  openPhysics,
  type HarborPhysics,
} from '../src/terminal/agent/scenes/los-angeles/simulation/physics';
import { uniforms } from '../src/terminal/agent/scenes/los-angeles/weather/state';
import {
  chart,
  northHeight,
} from '../src/terminal/agent/scenes/los-angeles/districts/plan';
import { landscape } from '../src/terminal/agent/scenes/los-angeles/districts/landscape';
import { release } from '../src/terminal/agent/scenes/core/resource-manager';
import type { City } from '../src/terminal/agent/scenes/los-angeles/world/layout';

const json = (path: string) =>
  JSON.parse(
    readFileSync(
      new URL('../public/scenes/los-angeles/' + path, import.meta.url),
      'utf8',
    ),
  );
const city: City = json('manifest.json');
const env = uniforms('after', false, city.world.marine.waves);
let sim: HarborPhysics;
beforeAll(async () => {
  sim = await openPhysics(city);
});
afterAll(() => sim.dispose());
function scene() {
  const space = new Airspace(city, env, sim);
  const drone = new Flight(space);
  return {
    space,
    drone,
    step: (n: number) => {
      for (let i = 0; i < n; i++) drone.advance(1 / 60);
    },
  };
}
describe('First person harbor flight', () => {
  it('blocks unloaded sectors, then follows heading independently of pitch and resets', () => {
    const { space, drone, step } = scene();
    try {
      drone.input('KeyW', true);
      step(10);
      expect(drone.telemetry().alert).toContain('加载');
      for (const tile of city.districts) space.district(tile.file, []);
      drone.look(Math.PI / 7.2, 0.45);
      step(90);
      expect(drone.position.x).toBeGreaterThan(10);
      expect(drone.position.y).toBeCloseTo(103);
      drone.input('Space', true);
      step(3);
      expect(drone.velocity.length()).toBe(0);
      drone.input('KeyR', true);
      expect(drone.telemetry().distance).toBe(0);
      expect(drone.keys.size).toBe(0);
      drone.zoom(-5000);
      step(90);
      const camera = new PerspectiveCamera();
      drone.camera(camera);
      expect(camera.fov).toBeCloseTo(25);
      drone.input('KeyQ', true);
      drone.hover();
      step(12);
      expect(drone.position.y).toBe(103);
    } finally {
      space.dispose();
    }
  });
  it('protects the minimum wave clearance, ceiling and flight boundary', () => {
    const { space, drone, step } = scene();
    try {
      drone.position.set(140, 2, -204);
      drone.input('KeyQ', true);
      step(50);
      expect(drone.telemetry().altitude).toBeCloseTo(0.6);
      drone.hover();
      drone.position.y = 649;
      drone.input('KeyE', true);
      step(90);
      expect(drone.position.y).toBe(650);
      drone.position.set(2999, 100, -400);
      drone.input('KeyD', true);
      step(60);
      expect(drone.position.x).toBeLessThan(3000);
    } finally {
      space.dispose();
    }
  });
  it('slides along a wall without tunneling, and can fly below a deck', () => {
    const { space } = scene();
    try {
      space.box(0, 36, -420, 80, 8, 34);
      space.box(12, 20, -395, 1, 35, 65);
      const p = new Vector3(0, 14, -380),
        v = new Vector3(21, 0, -38);
      space.move(p, v.clone(), v);
      expect(p.x).toBeLessThan(11.1);
      expect(p.z).toBeLessThan(-415);
      space.move(p, new Vector3(0, 50, 0), v);
      expect(p.y).toBeCloseTo(31.5, 1);
    } finally {
      space.dispose();
    }
  });
  it('moves a hovering drone clear when a vessel approaches it', async () => {
    const moving = await openPhysics(city);
    const space = new Airspace(city, env, moving);
    try {
      const { lane } = moving.ships.find((s) => s.lane.route.kind === 'cargo')!;
      const p = lane.position.clone().addScaledVector(lane.heading, 45);
      p.y = 10;
      const initial = p.clone();
      for (let i = 0; i < 60; i++) {
        moving.advance(1 / 60, 1);
        space.move(p, new Vector3(), new Vector3());
      }
      expect(p.distanceTo(initial)).toBeGreaterThan(1);
      expect(p.sub(lane.position).dot(lane.heading)).toBeGreaterThan(44.4);
    } finally {
      space.dispose();
      moving.dispose();
    }
  });
  it('keeps ground lots and landmarks outside the baked road corridors', () => {
    const lots = city.districts.flatMap((tile) =>
      (json(tile.file) as [number, number, number, number][]).map(
        ([x, z, w, d]) => ({ x, z, w, d }),
      ),
    );
    lots.push(...city.world.plots);
    for (const { kind, points } of city.world.plan.routes) {
      if (kind === 'hills') continue;
      const halfWidth = { avenue: 12, boulevard: 10, ramp: 5, motorway: 12.5 }[
        kind
      ];
      for (let i = 1; i < points.length; i++) {
        const [x, , z] = points[i - 1],
          [u, , v] = points[i];
        const dx = Math.abs(u - x),
          dz = Math.abs(v - z);
        expect(Math.hypot(dx, dz)).toBeLessThan(35);
        // Conservative rectangle around each road segment, including its ends.
        const intruder = lots.find(
          (lot) =>
            Math.abs(lot.x - (x + u) / 2) < (dx + lot.w) / 2 + halfWidth &&
            Math.abs(lot.z - (z + v) / 2) < (dz + lot.d) / 2 + halfWidth,
        );
        expect(intruder, kind + ' near ' + x + ',' + z).toBeUndefined();
      }
    }
  });
  it('keeps a route from the avenue to the channel and provides real terrain and chart data', () => {
    const { space, drone, step } = scene();
    const land = landscape(city, env);
    try {
      space.addScenery(land);
      for (const tile of city.districts)
        if (Math.abs(tile.x) < 600) space.district(tile.file, json(tile.file));
      drone.input('KeyW', true);
      drone.input('ShiftLeft', true);
      drone.input('KeyQ', true);
      step(615);
      drone.input('KeyQ', false);
      step(3000);
      expect(drone.position.z).toBeLessThan(-1100);
      expect(northHeight(0, -2800)).toBeGreaterThan(100);
      expect(chart(city).roads.length).toBeGreaterThan(50);
      expect(chart(city).bridge).toHaveLength(2);
    } finally {
      release(land);
      space.dispose();
    }
  }, 15000);
});
