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

// Wrap a flat sheet around an oblique cylinder. Only the component normal
// to the crease bends, preserving paper length even across a diagonal curl.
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
) {
  const p = unit(progress);
  const width = spread ? 1 : 2;
  const angle = 0.28 * grip * (1 - p) ** 1.4;
  const nx = Math.cos(angle),
    ny = Math.sin(angle);
  const travel = (2 * p) / nx;
  // Limit the bend near the spine so it can never pull the binding loose.
  const radius = Math.min(
    (0.28 * Math.sin(Math.PI * p) ** 0.68) / curl,
    Math.max(0, (2 * nx - travel) / Math.PI),
  );
  const arc = Math.PI * radius;
  // Solve for the crease position from the held corner, not vice versa.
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
  const base = Math.max(0, nx - tip);
  let i = 0;
  for (let row = 0; row <= rows; row++) {
    const y = aspect * (1 - (2 * row) / rows);
    const start = base + (ny * (y + aspect)) / width;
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

// Hermite release with continuous launch velocity and zero landing speed.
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
      return from + distance * (t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2);
    },
  };
}
