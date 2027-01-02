export const papers = {
  thin: {
    label: '薄纸',
    duration: 470,
    bend: 1.42,
    transmission: 0.075,
    gloss: 0.04,
    pitch: 1.12,
  },
  book: {
    label: '书纸',
    duration: 550,
    bend: 1.14,
    transmission: 0.038,
    gloss: 0.065,
    pitch: 1,
  },
  coated: {
    label: '铜版纸',
    duration: 630,
    bend: 0.77,
    transmission: 0.01,
    gloss: 0.16,
    pitch: 0.87,
  },
};
export type DeskPaper = keyof typeof papers;
export const unit = (n: number) => Math.max(0, Math.min(1, n));

// Bend each strip around its own crease. The held corner leads, the centre
// bows and the free upper corner trails, including on a horizontal swipe.
export function shapeLeaf(
  positions: Float32Array,
  columns: number,
  rows: number,
  aspect: number,
  side: number,
  spread: boolean,
  progress: number,
  curl: number,
  grip: number,
  grabY = 1,
) {
  const p = unit(progress);
  const width = spread ? 1 : 2;
  const pulse = 4 * p * (1 - p);
  const tilt = Math.min(0.32 * grip, (0.65 * aspect) / width) * (1 - p) ** 1.4;
  const bias = 2 * unit(grabY) - 1;
  let i = 0;
  for (let row = 0; row <= rows; row++) {
    const v = row / rows;
    const y = aspect * (1 - 2 * v);
    const lag = (0.5 - v) * bias + 0.5 * Math.abs(bias);
    const phase =
      p - pulse * (lag * (0.045 + grip * 0.06) + 0.15 * v * (1 - v));
    const slope = tilt * bias * (1 - 0.82 * lag);
    const nx = 1 / Math.sqrt(1 + slope * slope);
    const ny = nx * slope;
    const travel = (2 * phase) / nx;
    // Limit the radius at the spine and solve the rolled arc from the
    // corner displacement. A straight tail follows a full half-circle.
    const radius = Math.min(
      (0.28 * Math.sin(Math.PI * phase) ** 0.68) / curl,
      Math.max(0, (2 * nx - travel) / Math.PI),
    );
    const arc = Math.PI * radius;
    let tip = (travel + arc) / 2;
    if (travel < arc) {
      let lo = 0,
        hi = arc;
      for (let k = 0; k < 16; k++) {
        const mid = (lo + hi) / 2;
        if (mid - radius * Math.sin(mid / radius) < travel) lo = mid;
        else hi = mid;
      }
      tip = (lo + hi) / 2;
    }
    const start = Math.max(0, nx - tip);
    for (let col = 0; col <= columns; col++) {
      const u = col / columns;
      const s = Math.max(0, u * nx - start);
      const theta = s < arc ? s / radius : Math.PI;
      const displacement = s - radius * Math.sin(theta) + Math.max(0, s - arc);
      positions[i++] =
        side * ((spread ? 0 : -1) + width * (u - nx * displacement));
      positions[i++] = y + width * ny * displacement;
      positions[i++] = width * radius * (1 - Math.cos(theta));
    }
  }
}

// Normalised time, travel and tangent at lift, roll, spine, fall and rest.
// Adjacent Hermite segments share a tangent so the velocity never snaps.
const stops = [
  [0, 0, 0],
  [0.15, 0.055, 0.77],
  [0.45, 0.395, 1.42],
  [0.65, 0.69, 1.4],
  [0.9, 0.977, 0.53],
  [1, 1, 0],
] as const;
function travelAt(t: number) {
  for (let i = 1; i < stops.length; i++) {
    const [end, to, exit] = stops[i];
    if (t > end) continue;
    const [start, from, enter] = stops[i - 1];
    const span = end - start;
    const u = (t - start) / span;
    return (
      from +
      (to - from) * u * u * (3 - 2 * u) +
      span * u * (1 - u) * ((1 - u) * enter - u * exit)
    );
  }
  return 1;
}

// Blend in the release speed without overshooting the binding.
export function releasePose(
  from: number,
  commit: boolean,
  speed: number,
  duration: number,
) {
  const distance = (commit ? 1 : 0) - from;
  const velocity = Math.max(0, speed * Math.sign(distance));
  const ms = Math.max(
    95,
    ((commit ? duration : 375) * Math.sqrt(Math.abs(distance))) /
      (1 + velocity * 0.15),
  );
  const slope = Math.min(
    2.6,
    (velocity * ms * 0.001) / Math.max(0.01, Math.abs(distance)),
  );
  return {
    ms,
    at(elapsed: number) {
      const t = unit(elapsed / ms);
      if (t === 1) return Number(commit);
      const pace = commit ? travelAt(t) : t * t * (3 - 2 * t);
      const flick = 1 - (1 - t) ** 3;
      return from + distance * (pace + ((flick - pace) * slope) / 3);
    },
  };
}
