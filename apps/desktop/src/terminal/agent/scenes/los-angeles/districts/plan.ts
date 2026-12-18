import { bridgePoint, type City, type Plan } from '../world/layout';
import type { FlightMap } from '../../core/contracts';
export const launch = [0, 103, 930] as const;

// Coastline is ordered eastwards. The same profile defines decking, chart and navigable boundaries.
export function coastAt(plan: Plan, x: number) {
  const line = plan.coast;
  for (let i = 1; i < line.length; i++) {
    const [a, za] = line[i - 1],
      [b, zb] = line[i];
    if (x <= b) return za + (zb - za) * Math.max(0, (x - a) / (b - a));
  }
  return line[line.length - 1][1];
}
export function districtAt(x: number, z: number) {
  if (z < -1740) return '北岸山城';
  if (z < -560 && Math.abs(x) < 1380) return '跨湾大桥';
  if (z < 0 && Math.abs(x) > 1250) return '集装箱港';
  if (z < -100) return '雾港航道';
  if (z < 170) return '滨水步道';
  if (z > 1180 || Math.abs(x) > 1250) return '环城高速';
  return Math.abs(x) < 700 ? '金融中心' : '棕榈街区';
}
export function chart(city: City): FlightMap {
  const { bridge, plan, blockSize } = city.world;
  const landmarks = city.world.plots.map(({ x, z, w, d }) => [
    [x - w / 2, z - d / 2],
    [x + w / 2, z - d / 2],
    [x + w / 2, z + d / 2],
    [x - w / 2, z + d / 2],
    [x - w / 2, z - d / 2],
  ]);
  for (const side of [-1, 1]) {
    landmarks.push(
      [
        [1290, -555],
        [3510, -555],
        [3510, 615],
        [1290, 615],
        [1290, -555],
      ].map(([u, v]) => {
        const [x, , z] = bridgePoint(bridge, u * side, 0, v);
        return [x, z];
      }),
    );
  }

  const roads = plan.routes.map((r) => r.points.map(([x, , z]) => [x, z]));
  for (let i = -24; i <= 24; i++)
    roads.push([
      [i * blockSize, 0],
      [i * blockSize, 3072],
    ]);
  for (let i = 0; i <= 24; i++)
    roads.push([
      [-3072, i * blockSize],
      [3072, i * blockSize],
    ]);
  for (const i of plan.piers)
    roads.push([
      [i * city.world.lighting.quaySpacing, 0],
      [i * city.world.lighting.quaySpacing, -74],
    ]);
  return {
    roads,
    routeCount: plan.routes.length,
    landmarks,
    home: [launch[0], launch[2]],
    coast: [...plan.coast, [3072, 3072], [-3072, 3072]],
    bridge: [-1, 1].map((s) => {
      const [x, , z] = bridgePoint(bridge, s * bridge.end, 0, 0);
      return [x, z];
    }),
  };
}
export function northHeight(x: number, z: number) {
  const d = Math.min(1, Math.max(0, (-z - 1740) / 1260));
  return (
    3 +
    d * (91 + 28 * Math.cos(x * 0.004) + 22 * Math.sin(x * 0.008 + z * 0.005)) +
    d * d * 83
  );
}
