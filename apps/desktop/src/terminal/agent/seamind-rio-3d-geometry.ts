import { MathUtils, Vector3 } from 'three';

export type RioLodTier = 0 | 1 | 2;
export type RioCameraPreset =
  'overview' | 'christ' | 'sugarloaf' | 'harbor' | 'city';
export interface RioLodMetrics {
  tier: RioLodTier;
  zoomFactor: number;
  activeChunks: number;
  totalChunks: number;
  renderedInstances: number;
}
export interface RioSceneManifest {
  version: number;
  origin: [number, number];
  crs: number;
  west: number;
  north: number;
  size: number;
  step: number;
  monument: { file: string; triangles: number }[];
  files: Record<string, { bytes: number; sha256: string }>;
}

export const RIO_LANDMARKS = {
  corcovado: new Vector3(0, 701.2, 0),
  urca: new Vector3(4672, 220.6, 5),
  sugarloaf: new Vector3(5542, 392, -205),
};

// The origin is the foot of the monument. +X east, +Z south, +Y above sea level.
export const RIO_VIEWS: Record<
  RioCameraPreset,
  {
    pos: [number, number, number];
    look: [number, number, number];
    fov: number;
  }
> = {
  overview: { pos: [-157, 758, -28], look: [4, 718, -35], fov: 34 },
  christ: { pos: [84, 734, -29], look: [0, 714, 0], fov: 38 },
  sugarloaf: { pos: [6450, 509, -890], look: [5120, 181, -115], fov: 41 },
  harbor: { pos: [3534, 8, -577], look: [3750, 4, -556], fov: 41 },
  city: { pos: [3525, 186, -820], look: [3050, 59, -72], fov: 43 },
};

export function resolveRioLodTier(
  pixels: number,
  prev: RioLodTier = 0,
): RioLodTier {
  if (pixels > (prev === 2 ? 370 : 440)) return 2;
  if (pixels > (prev ? 78 : 96)) return 1;
  return 0;
}

export function newRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export class RioField {
  readonly width: number;
  constructor(
    readonly manifest: RioSceneManifest,
    readonly heights: Int16Array,
    readonly surface: Uint8Array,
  ) {
    this.width = manifest.size / manifest.step + 1;
    if (
      manifest.crs !== 31983 ||
      this.width !== 2049 ||
      heights.length !== this.width ** 2 ||
      surface.length !== heights.length * 2
    )
      throw Error('Invalid Rio terrain');
  }
  index(x: number, z: number) {
    const { west, north, step } = this.manifest;
    const cell = (v: number) =>
      MathUtils.clamp(Math.round(v / step), 0, this.width - 1);
    return cell(z - north) * this.width + cell(x - west);
  }
  // Use the same diagonal as the rendered grid. Bilinear interpolation cuts across cliffs.
  height(x: number, z: number) {
    const { west, north, step } = this.manifest;
    const n = this.width;
    const a = MathUtils.clamp((x - west) / step, 0, n - 1.00001);
    const b = MathUtils.clamp((z - north) / step, 0, n - 1.00001);
    const i = Math.floor(a),
      j = Math.floor(b),
      k = j * n + i;
    const u = a - i,
      v = b - j,
      H = this.heights;
    return (
      (u + v <= 1
        ? H[k] * (1 - u - v) + H[k + 1] * u + H[k + n] * v
        : H[k + n + 1] * (u + v - 1) +
          H[k + 1] * (1 - v) +
          H[k + n] * (1 - u)) * 0.1
    );
  }
  isOpenWater(x: number, z: number, radius = 12) {
    for (let i = 0; i < 9; i++) {
      const d = i === 8 ? 0 : radius;
      if (
        this.height(
          x + d * Math.cos((i * Math.PI) / 4),
          z + d * Math.sin((i * Math.PI) / 4),
        ) > -0.6
      )
        return false;
    }
    return true;
  }
}

export function buildRioBayBoats(field: RioField) {
  const rand = newRandom(44109);
  const boats: {
    x: number;
    z: number;
    phase: number;
    yaw: number;
    scale: number;
    kind: number;
  }[] = [];
  for (let i = 0; i < 290; i++) {
    const x = i === 0 ? 3580 : 3360 + rand() * 810;
    const z = i === 0 ? -568 : -230 - rand() * 1050;
    const kind = i === 0 ? 0 : i % 13 === 2 ? 2 : i % 5 === 1 ? 1 : 0;
    const radius = kind === 2 ? 43 : 22;
    if (
      !field.isOpenWater(x, z, radius) ||
      boats.some((b) => Math.hypot(x - b.x, z - b.z) < radius + 28)
    )
      continue;
    boats.push({
      x,
      z,
      kind,
      phase: rand() * Math.PI * 2,
      yaw: i === 0 ? -0.18 : rand() * 2 * Math.PI,
      scale: i === 0 ? 4 : 2.2 + rand() * 2.1,
    });
  }
  return boats;
}
