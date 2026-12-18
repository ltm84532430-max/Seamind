type Point = { x: number; y: number };

// Only previously inserted points can be partners. A cell width equal to
// the cutoff guarantees the 3×3 neighborhood covers every possible pair.
export function forEachNearbyPair<T extends Point>(
  points: readonly T[],
  radius: number,
  visit: (a: T, b: T, dx: number, dy: number, squared: number) => void,
) {
  const limit = radius * radius;
  const check = (a: T, b: T) => {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const d = dx * dx + dy * dy;
    if (d <= limit) visit(a, b, dx, dy, d);
  };
  if (points.length < 128) {
    for (let i = 0; i < points.length; i++)
      for (let j = i + 1; j < points.length; j++) check(points[i], points[j]);
    return;
  }
  const grid = new Map<number, Map<number, T[]>>();
  for (const b of points) {
    const x = Math.floor(b.x / radius),
      y = Math.floor(b.y / radius);
    for (let i = -1; i <= 1; i++) {
      const row = grid.get(y + i);
      if (!row) continue;
      for (let j = -1; j <= 1; j++) {
        const cell = row.get(x + j);
        if (cell) for (const a of cell) check(a, b);
      }
    }
    let row = grid.get(y);
    if (!row) grid.set(y, (row = new Map()));
    const cell = row.get(x);
    if (cell) cell.push(b);
    else row.set(x, [b]);
  }
}
