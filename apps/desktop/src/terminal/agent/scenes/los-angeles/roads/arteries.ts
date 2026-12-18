import { Vector3 } from 'three';
import type { Road } from '../world/layout';
import { northHeight } from '../districts/plan';
import type { Place } from '../districts/landscape';

export function buildRoads(routes: Road[], place: Place) {
  for (const { kind, points } of routes) {
    const elevated = kind === 'motorway' || kind === 'ramp';
    const wide = kind === 'motorway',
      hill = kind === 'hills';
    const width = wide ? 25 : kind === 'ramp' || hill ? 10 : 19;
    // The exporter bakes these same segments into the district reservations.
    const nodes = points.map((v) => new Vector3(...v));
    for (const p of nodes) if (hill) p.y = northHeight(p.x, p.z) + 0.42;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1],
        b = nodes[i];
      const dir = b.clone().sub(a),
        len = dir.length();
      const yaw = Math.atan2(dir.x, dir.z),
        pitch = -Math.asin(dir.y / len);
      const { x, y, z } = a.clone().lerp(b, 0.5);
      const level = y + (elevated ? 0 : 0.053);
      const thickness = elevated ? 1.6 : hill ? 1.24 : 0.13;
      const segment = (
        name: string,
        offset: number,
        dy: number,
        w: number,
        h: number,
        d: number,
      ) =>
        place(
          name,
          x + Math.cos(yaw) * offset,
          level + dy,
          z - Math.sin(yaw) * offset,
          w,
          h,
          d,
          yaw,
          pitch,
        );
      if (kind === 'avenue') {
        // Leave the reflective carriageway exposed. Curbs end before each crosswalk.
        const edge = Math.min(z % 128, 128 - (z % 128));
        if (edge > 23)
          for (const side of [-1, 1]) {
            segment('Concrete', side * 10.98, 0.066, 2.1, 0.23, len + 0.02);
            segment('Alloy', side * 9.95, 0.125, 0.14, 0.14, len + 0.02);
          }
        continue;
      }
      segment('Asphalt', 0, -thickness / 2, width, thickness, len + 0.56);
      segment('Mark', 0, 0.024, 0.17, 0.04, len + 0.04);
      for (const side of [-1, 1]) {
        if (!hill)
          segment('Mark', side * width * 0.223, 0.026, 0.15, 0.041, len * 0.49);
        if (elevated || hill)
          segment(
            'Concrete',
            side * (width / 2 - 0.25),
            0.41,
            0.5,
            0.88,
            len + 0.72,
          );
        else if (kind === 'boulevard' && Math.abs(x) > 20)
          segment(
            'Concrete',
            side * (width / 2 + 0.65),
            0.088,
            1.3,
            0.17,
            len + 0.04,
          );
        if (elevated && i % 2 === 0) {
          segment('Alloy', side * (width / 2 - 0.25), 3.6, 0.165, 7.2, 0.16);
          segment('Amber', side * (width / 2 - 0.25), 7.2, 0.6, 0.35, 0.72);
        }
      }
      if (elevated && i % 3 === 0 && level > 9) {
        place(
          'Concrete',
          x,
          (level - 1.6) / 2,
          z,
          2.45,
          level - 1.6,
          2.45,
          yaw,
        );
        segment('Steel', 0, -2.02, width * 0.81, 1.26, 2.64);
      }
    }
  }
}
