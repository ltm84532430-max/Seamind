import type { MathObjectDomain } from '../scene-graph/math-scene-types';
import { surfaceResolution } from '../scene-graph/surface-domain';
import { compileToBytecode, runBytecodeFast } from './math-bytecode-vm';

export { MAX_SURFACE_SAMPLES } from '../scene-graph/surface-domain';

export interface SurfaceGrid {
  disk: boolean;
  nx: number;
  ny: number;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
}

// Eight worst-case grids occupy < 11 MiB. Never key geometry on camera or presentation state.
const grids = new Map<string, SurfaceGrid>();

export function sampleSurface(
  expression: string,
  domain: MathObjectDomain,
  params: Record<string, number>,
): SurfaceGrid {
  const { min: x0, max: x1, min2: y0 = x0, max2: y1 = x1 } = domain;
  const disk = domain.surfaceBoundary === 'disk';
  const res = surfaceResolution(domain);
  const xMin = Math.min(x0, x1);
  const xMax = Math.max(x0, x1);
  const yMin = Math.min(y0, y1);
  const yMax = Math.max(y0, y1);
  if (
    ![xMin, xMax, yMin, yMax].every((v) => Number.isFinite(Math.fround(v))) ||
    xMin === xMax ||
    yMin === yMax
  )
    throw new Error('请设置有效且非零的曲面采样范围');
  const identifiers = new Set(
    expression.toLowerCase().match(/[a-z_][a-z_0-9]*/g),
  );
  const names = Object.keys(params)
    .filter((key) => !/^[xy]$/i.test(key) && identifiers.has(key.toLowerCase()))
    .sort();
  const key = JSON.stringify([
    expression,
    disk,
    xMin,
    xMax,
    yMin,
    yMax,
    res,
    names.map((n) => [n, params[n]]),
  ]);
  const hit = grids.get(key);
  if (hit) {
    grids.delete(key);
    grids.set(key, hit);
    return hit;
  }

  const program = compileToBytecode(expression, ['x', 'y', ...names]);
  const slots = Float64Array.from([0, 0, ...names.map((n) => params[n])]);
  const evaluate = (x: number, y: number) => {
    slots[0] = x;
    slots[1] = y;
    return runBytecodeFast(program, slots);
  };
  const n = res + 1;
  const positions = new Float32Array(n * n * 3);
  let zMin = Infinity,
    zMax = -Infinity;
  const heights = new Float64Array(n * n);
  const dx = (xMax - xMin) / res;
  const dy = (yMax - yMin) / res;
  // Map the whole square onto the disk. Every outer edge follows the rim,
  // with no discarded cells, seam or repeated vertices at the origin.
  const warp = disk
    ? Float64Array.from({ length: n }, (_, i) =>
        Math.sqrt(1 - 0.5 * ((2 * i) / res - 1) ** 2),
      )
    : null;
  for (let row = 0; row < n; row++) {
    const v = yMin + ((yMax - yMin) * row) / res;
    for (let col = 0; col < n; col++) {
      const u = xMin + ((xMax - xMin) * col) / res;
      const x = warp ? u * warp[row] : u;
      const y = warp ? v * warp[col] : v;
      const i = row * n + col;
      const z = evaluate(x, y);
      positions[3 * i] = x;
      positions[3 * i + 1] = y;
      // Invalid vertices stay unreferenced. Keep GPU attributes finite even for sqrt/log domains.
      if (Number.isFinite(Math.fround(z))) {
        heights[i] = z;
        positions[3 * i + 2] = z;
        zMin = Math.min(zMin, z);
        zMax = Math.max(zMax, z);
      } else {
        heights[i] = NaN;
      }
    }
  }

  // Test suspicious sign changes at their midpoint. A pole (1/x, tan) reverses the
  // local slope and overshoots both endpoints, unlike an ordinary zero crossing.
  function connected(i: number, stride: number, step: number) {
    const a = heights[i],
      b = heights[i + stride];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (a * b >= 0 || Math.abs(b - a) < step) return true;
    const mid = evaluate(
      (positions[i * 3] + positions[(i + stride) * 3]) / 2,
      (positions[i * 3 + 1] + positions[(i + stride) * 3 + 1]) / 2,
    );
    return (
      Number.isFinite(mid) && mid >= Math.min(a, b) && mid <= Math.max(a, b)
    );
  }

  const right = new Uint8Array(n * n);
  const up = new Uint8Array(n * n);
  let continuous = true;
  for (let i = 0; i < n * n; i++) {
    if (i % n < res) {
      if (connected(i, 1, dx)) right[i] = 1;
      else continuous = false;
    }
    if (i < n * res) {
      if (connected(i, n, dy)) up[i] = 1;
      else continuous = false;
    }
  }
  // All complete grids of the same resolution share one immutable index buffer.
  const reusable = continuous
    ? Array.from(grids.values()).find(
        (grid) => grid.nx === n && grid.indices.length === 6 * res * res,
      )?.indices
    : undefined;
  const elements = reusable ?? new Uint16Array(6 * res * res);
  let count = 0;
  if (!continuous) {
    zMin = Infinity;
    zMax = -Infinity;
  }
  function triangle(a: number, b: number, c: number) {
    elements[count++] = a;
    elements[count++] = b;
    elements[count++] = c;
    if (!continuous) {
      zMin = Math.min(zMin, heights[a], heights[b], heights[c]);
      zMax = Math.max(zMax, heights[a], heights[b], heights[c]);
    }
  }
  if (!reusable)
    for (let r = 0; r < res; r++) {
      for (let c = 0; c < res; c++) {
        const a = r * n + c,
          b = a + 1,
          d = a + n,
          e = d + 1;
        const bottom = right[a],
          top = right[d],
          left = up[a],
          side = up[b];
        if (bottom && top && left && side) {
          triangle(a, b, e);
          triangle(a, e, d);
        } else if (bottom && left && !Number.isFinite(heights[e]))
          triangle(a, b, d);
        else if (top && side && !Number.isFinite(heights[a])) triangle(b, e, d);
        else if (bottom && side && !Number.isFinite(heights[d]))
          triangle(a, b, e);
        else if (top && left && !Number.isFinite(heights[b])) triangle(a, e, d);
      }
    }
  if (!reusable && !count)
    throw new Error('当前范围没有可绘制的连续曲面，请检查公式与定义域');

  // Central differences, one-sided at open edges. Avoid sampling through holes.
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < n * n; i++) {
    const left = right[i - 1] || 0,
      bottom = up[i - n] || 0;
    const sx = left + right[i],
      sy = bottom + up[i];
    const a = i - left,
      b = i + right[i];
    const c = i - n * bottom,
      d = i + n * up[i];
    const uz = sx ? heights[b] - heights[a] : 0;
    const vz = sy ? heights[d] - heights[c] : 0;
    let gx = sx ? uz / (sx * dx) : 0;
    let gy = sy ? vz / (sy * dy) : 0;
    if (disk && sx && sy) {
      // Tangents are no longer axis-aligned. Solve for the gradient in math space.
      const ux = positions[b * 3] - positions[a * 3];
      const uy = positions[b * 3 + 1] - positions[a * 3 + 1];
      const vx = positions[d * 3] - positions[c * 3];
      const vy = positions[d * 3 + 1] - positions[c * 3 + 1];
      const det = ux * vy - uy * vx;
      if (det !== 0) {
        gx = (uz * vy - vz * uy) / det;
        gy = (vz * ux - uz * vx) / det;
      }
    }
    const inv = 1 / Math.sqrt(1 + gx * gx + gy * gy);
    normals[i * 3] = -gx * inv;
    normals[i * 3 + 1] = -gy * inv;
    normals[i * 3 + 2] = inv;
  }
  const grid = {
    disk,
    nx: n,
    ny: n,
    positions,
    normals,
    indices: reusable ?? elements.subarray(0, count),
    xMin,
    xMax,
    yMin,
    yMax,
    zMin,
    zMax,
  };
  if (grids.size >= 8) grids.delete(grids.keys().next().value!);
  grids.set(key, grid);
  return grid;
}
