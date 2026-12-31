type Edge = 'top' | 'bottom';
type Segment =
  | [number, number, number, number, number, number]
  | [number, number, number, number, number, number, number, number];

// One profile for the SVG binding, the exposed stack and the moving leaf.
// Coordinates are local to a 1000 by 32 band on the open spread.
function profile(edge: Edge, fraction: number, depth: number): Segment[] {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const top = edge === 'top';
  const left = top ? 17 - 10 * f : 22 - 14 * f;
  const right = top ? 7 + 10 * f : 8 + 14 * f;
  const fold = top ? 27.5 : 5.5;
  const l = left + (29 - left) * depth;
  const r = right + (29 - right) * depth;
  const h = fold + (20 - fold) * depth;
  const arch = top ? -6 : -4;
  return [
    [0, l, 180, l - 1, 340, l + 4, 435, l + arch],
    [435, l + arch, 486, l + arch - 2, 500, h],
    [500, h, 516, r + arch - 2, 565, r + arch],
    [565, r + arch, 670, r + 3, 840, r - 2, 1000, r],
  ];
}

export function buildCurvedBookEdgePaths(edge: Edge, fraction: number) {
  const path = (depth: number) => {
    const parts = profile(edge, fraction, depth);
    return (
      `M 0 ${parts[0][1]} ` +
      parts
        .map(
          (part) => (part.length === 6 ? 'Q ' : 'C ') + part.slice(2).join(' '),
        )
        .join(' ')
    );
  };
  const surface = path(0);
  return {
    paperFillPath: `${surface} V ${edge === 'top' ? 32 : 0} H 0 Z`,
    strataPaths: Array.from({ length: 9 }, (_, i) => path((i + 1) / 10)),
    spineShadowPath: surface,
  };
}

function bezier(s: Segment, axis: 0 | 1, t: number) {
  const a = 1 - t;
  return s.length === 6
    ? a * a * s[axis] + 2 * a * t * s[axis + 2] + t * t * s[axis + 4]
    : a * a * a * s[axis] +
        3 * a * a * t * s[axis + 2] +
        3 * a * t * t * s[axis + 4] +
        t * t * t * s[axis + 6];
}

// The control points are not equally spaced in x. Invert x(t) only once
// per turn, then use texture coordinates for both geometry and printed ink.
export function sampleBookTrim(
  columns: number,
  fraction: number,
  spread: boolean,
) {
  const sample = (edge: Edge) => {
    const parts = profile(edge, fraction, 0);
    const top = edge === 'top';
    let k = 0;
    return Float32Array.from({ length: columns * 2 + 1 }, (_, i) => {
      if (!spread) return top ? 1 : 0;
      const x = (500 * i) / columns;
      while (x > parts[k][parts[k].length - 2]) k++;
      let lo = 0,
        hi = 1;
      for (let j = 0; j < 18; j++) {
        const t = (lo + hi) / 2;
        if (bezier(parts[k], 0, t) < x) lo = t;
        else hi = t;
      }
      return (top ? 1 : 0.032) - bezier(parts[k], 1, (lo + hi) / 2) / 1000;
    });
  };
  return { head: sample('top'), foot: sample('bottom') };
}
