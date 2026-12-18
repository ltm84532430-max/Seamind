import { Group, Vector3, type Object3D } from 'three';
import type { City } from '../world/layout';
import { finish, prop } from '../world/props';
import type { Environment } from '../weather/state';
import type { HarborPhysics } from '../simulation/physics';
import { hulls } from './navigation';
import { wake } from './wake';
import { release } from '../../core/resource-manager';

export async function fleet(
  city: City,
  env: Environment,
  signal: AbortSignal,
  physics: HarborPhysics,
) {
  const root = new Group();
  const parts: Record<string, Object3D> = {};
  const traces = [
    wake(env, 2.8, 4.28),
    ...physics.ships.map(({ lane }) => {
      const [l, w] = hulls[lane.route.kind];
      return wake(env, w, l / 2);
    }),
  ];
  try {
    for (const t of traces) root.add(t.particles);
    for (const name of ['launch', 'tug', 'yacht', 'cargo', 'buoy', 'pontoon']) {
      const obj = await prop(city, name, name === 'cargo' ? 1 : 2, signal);
      parts[name] = obj;
      finish(obj, env);
      root.add(obj);
    }
  } catch (error) {
    release(root);
    throw error;
  }
  const buoys = physics.buoys.map((_, i) => {
    const obj = i === 0 ? parts.buoy : parts.buoy.clone();
    root.add(obj);
    return obj;
  });
  city.world.marine.berths.forEach(([x, z], i) => {
    const dock = i === 0 ? parts.pontoon : parts.pontoon.clone();
    dock.position.set(x - 3.6, 0, z);
    root.add(dock);
  });
  const forward = new Vector3();
  function update() {
    const boat = parts.launch;
    boat.position.copy(physics.position);
    boat.quaternion.copy(physics.attitude);
    forward.set(0, 0, -1).applyQuaternion(boat.quaternion);
    traces[0].update(boat.position, forward, physics.speed, physics.impact);
    physics.ships.forEach(({ lane, body }, i) => {
      const ship = parts[lane.route.kind];
      const p = body.translation(),
        q = body.rotation();
      ship.position.set(p.x, p.y, p.z);
      ship.quaternion.set(q.x, q.y, q.z, q.w);
      traces[i + 1].update(ship.position, lane.heading, lane.velocity);
    });
    physics.buoys.forEach(({ body }, i) => {
      const p = body.translation(),
        q = body.rotation();
      buoys[i].position.set(p.x, p.y, p.z);
      buoys[i].quaternion.set(q.x, q.y, q.z, q.w);
    });
  }
  update();
  return { root, update };
}
