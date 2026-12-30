import { domainGuard } from './domain-guard';
import type { MathObjectDomain } from '../scene-graph/math-scene-types';
import {
  DISK_WARP_INSET,
  surfaceResolution,
} from '../scene-graph/surface-domain';
import {
  compileVmAst,
  parseVmExpression,
  evaluateSurfaceBatch,
  runBytecodeFast,
} from './math-bytecode-vm';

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
const programs = new Map<
  string,
  {
    program: ReturnType<typeof compileVmAst>;
    guard: ReturnType<typeof domainGuard>;
  }
>();

// Scratch belongs only to the synchronous sampler, never to a returned mesh.
// Keep one parameter-independent lattice for animation and slider edits.
function createScratch(count: number) {
  return {
    lattice: '',
    xs: new Float64Array(count),
    ys: new Float64Array(count),
    heights: new Float64Array(count),
    right: new Uint8Array(count),
    up: new Uint8Array(count),
  };
}
let scratch = createScratch(0);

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
  const programKey = JSON.stringify([expression, names]);
  const lattice = JSON.stringify([disk, xMin, xMax, yMin, yMax, res]);
  const key = JSON.stringify([
    programKey,
    lattice,
    names.map((n) => params[n]),
  ]);
  const hit = grids.get(key);
  if (hit) {
    grids.delete(key);
    grids.set(key, hit);
    return hit;
  }

  let compiled = programs.get(programKey);
  if (!compiled) {
    const variables = ['x', 'y', ...names];
    const ast = parseVmExpression(expression, variables);
    compiled = {
      program: compileVmAst(ast, variables),
      guard: domainGuard(ast, variables),
    };
    if (programs.size >= 16) programs.delete(programs.keys().next().value!);
    programs.set(programKey, compiled);
  }
  const { program, guard } = compiled;
  const slots = Float64Array.from([0, 0, ...names.map((n) => params[n])]);
  const evaluate = (x: number, y: number) => {
    slots[0] = x;
    slots[1] = y;
    return runBytecodeFast(program, slots);
  };
  const endSlots = guard ? slots.slice() : null;
  const n = res + 1;
  const positions = new Float32Array(n * n * 3);
  let zMin = Infinity,
    zMax = -Infinity;
  if (scratch.xs.length !== n * n) scratch = createScratch(n * n);
  const { xs, ys, heights, right, up } = scratch;
  const dx = (xMax - xMin) / res;
  const dy = (yMax - yMin) / res;
  if (scratch.lattice !== lattice) {
    // The four square edges map continuously to the rim of the disk.
    const warp = disk
      ? Float64Array.from({ length: n }, (_, i) =>
          i === res / 2
            ? 1
            : DISK_WARP_INSET * Math.sqrt(1 - 0.5 * ((2 * i - res) / res) ** 2),
        )
      : null;
    for (let row = 0; row < n; row++) {
      const v = disk
        ? yMax * ((2 * row - res) / res)
        : yMin + ((yMax - yMin) * row) / res;
      for (let col = 0; col < n; col++) {
        const u = disk
          ? xMax * ((2 * col - res) / res)
          : xMin + ((xMax - xMin) * col) / res;
        const i = row * n + col;
        xs[i] = warp ? u * warp[row] : u;
        ys[i] = warp ? v * warp[col] : v;
      }
    }
    scratch.lattice = lattice;
  }

  if (!evaluateSurfaceBatch(program, slots, xs, ys, heights)) {
    for (let i = 0; i < heights.length; i++)
      heights[i] = evaluate(xs[i], ys[i]);
  }
  let valid = true;
  for (let i = 0; i < heights.length; i++) {
    const z = heights[i];
    positions[3 * i] = xs[i];
    positions[3 * i + 1] = ys[i];
    // Invalid vertices stay unreferenced. Keep GPU attributes finite even for sqrt/log domains.
    if (Number.isFinite(Math.fround(z))) {
      positions[3 * i + 2] = z;
      zMin = Math.min(zMin, z);
      zMax = Math.max(zMax, z);
    } else {
      valid = false;
      heights[i] = NaN;
    }
  }

  // Test suspicious sign changes at their midpoint. A pole (1/x, tan) reverses the
  // local slope and overshoots both endpoints, unlike an ordinary zero crossing.
  function connected(i: number, stride: number, step: number) {
    const a = heights[i],
      b = heights[i + stride];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (guard && endSlots) {
      slots[0] = xs[i];
      slots[1] = ys[i];
      endSlots[0] = xs[i + stride];
      endSlots[1] = ys[i + stride];
      if (!guard(slots, endSlots)) return false;
    }
    if (a * b >= 0 || Math.abs(b - a) < step) return true;
    const mid = evaluate(
      (xs[i] + xs[i + stride]) / 2,
      (ys[i] + ys[i + stride]) / 2,
    );
    return (
      Number.isFinite(mid) && mid >= Math.min(a, b) && mid <= Math.max(a, b)
    );
  }

  let continuous = true;
  // The last row and column have no outgoing edges.
  right.fill(1);
  up.fill(1, 0, n * res);
  up.fill(0, n * res);
  for (let i = res; i < n * n; i += n) right[i] = 0;
  if (guard || !valid || (zMin < 0 && zMax > 0)) {
    for (let i = 0; i < n * n; i++) {
      if (right[i] && !connected(i, 1, dx)) {
        right[i] = 0;
        continuous = false;
      }
      if (up[i] && !connected(i, n, dy)) {
        up[i] = 0;
        continuous = false;
      }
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
      const ux = xs[b] - xs[a];
      const uy = ys[b] - ys[a];
      const vx = xs[d] - xs[c];
      const vy = ys[d] - ys[c];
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
