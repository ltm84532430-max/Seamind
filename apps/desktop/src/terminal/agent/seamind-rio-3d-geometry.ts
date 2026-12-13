/**
 * Pure procedural geometry & spatial LOD model for the 3D Rio de Janeiro
 * Guanabara Bay dithered etching world.
 *
 * Coordinate system (world units):
 * - X: left (-140) to right (+140) across Guanabara Bay
 * - Y: elevation (0 = sea level, +28 = Corcovado peak, +17.5 = Sugarloaf dome)
 * - Z: depth (-170 = distant Serra dos Órgãos ranges, +55 = Corcovado foreground)
 *
 * Pure math module (zero DOM / WebGL dependencies) for deterministic unit testing.
 */

export type RioLodTier = 0 | 1 | 2;

export interface RioLodMetrics {
  readonly tier: RioLodTier;
  readonly zoomFactor: number;
  readonly activeChunks: number;
  readonly totalChunks: number;
  readonly renderedInstances: number;
}

export interface RioBuildingSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly rotY: number;
  readonly shade: number; // 0..1 brightness tint
  readonly hasSpire: boolean;
}

export interface RioTreeSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
}

export interface RioBoatSpec {
  readonly x: number;
  readonly z: number;
  readonly rotY: number;
  readonly scale: number;
  readonly phase: number;
  readonly heel: number;
  readonly shoreCluster: boolean;
}

export interface RioCityChunk {
  readonly id: string;
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly radius: number;
  readonly buildingsLod0: readonly RioBuildingSpec[];
  readonly buildingsLod1: readonly RioBuildingSpec[];
  readonly windowsLod2: readonly RioBuildingSpec[];
  readonly treesLod1: readonly RioTreeSpec[];
}

export const RIO_LANDMARKS = {
  corcovado: { x: 24, z: 36, baseY: 22.8 },
  sugarloaf: { x: -24, z: -12, peakY: 18.6 },
  urca: { x: -38, z: 2, peakY: 10.6 },
  rightHill: { x: 52, z: 16, peakY: 16.5 },
  defaultCamera: {
    pos: { x: 14, y: 31.5, z: 74 },
    target: { x: -2, y: 9.5, z: -16 },
    fov: 38,
  },
} as const;

function hash2(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += smoothNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function gaussianHill(
  x: number,
  z: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  height: number,
  power = 2,
): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  const d2 = dx * dx + dz * dz;
  if (d2 > 14) return 0;
  return height * Math.exp(-Math.pow(d2, power * 0.5));
}

/**
 * Evaluates procedural Rio de Janeiro terrain height at world (x, z).
 * Values <= 0 represent Guanabara Bay & Atlantic Ocean waters.
 */
export function evaluateRioElevation(x: number, z: number): number {
  let h = -2.2;

  // 1. Sugarloaf Mountain (Pão de Açúcar) — steep monolithic granite dome
  const sugarloaf = gaussianHill(x, z, -24, -12, 8.6, 8.2, 18.8, 2.7);
  const sugarloafShoulder = gaussianHill(x, z, -17, -15, 7.5, 6.2, 5.4, 2);
  // 2. Morro da Urca — companion rounded coastal hill
  const urca = gaussianHill(x, z, -38, 2, 12.5, 10.5, 11.4, 2.1);
  const urcaWest = gaussianHill(x, z, -56, 8, 17, 14, 13.8, 2);

  // 3. Corcovado foreground cliff (where Christ the Redeemer stands on the right)
  const corcovado = gaussianHill(x, z, 24, 36, 17, 14, 23.4, 2.2);
  const corcovadoRidge = gaussianHill(x, z, 10, 48, 24, 16, 11.2, 2);

  // 4. Right coastal hill behind Copacabana / Leme
  const rightHill = gaussianHill(x, z, 54, 14, 17, 15, 17.2, 2.1);
  const rightSpur = gaussianHill(x, z, 68, -6, 22, 18, 12.4, 2);

  // 5. Botafogo / Flamengo coastal flatland shelf for the dense hillside city
  const cityShelf =
    gaussianHill(x, z, -24, 26, 36, 17, 4.6, 2.4) +
    gaussianHill(x, z, 42, 24, 20, 14, 4.2, 2.2);

  // 6. Mid-bay island silhouettes & Niterói far shoreline
  const niteroiHills =
    gaussianHill(x, z, -62, -54, 30, 14, 13.2, 2) +
    gaussianHill(x, z, -10, -68, 34, 15, 11.8, 2) +
    gaussianHill(x, z, 44, -64, 30, 16, 14.5, 2) +
    gaussianHill(x, z, 88, -56, 28, 16, 15.2, 2);

  // 7. Distant Serra dos Órgãos mountain horizon ranges
  const farRangeFactor = Math.max(0, Math.min(1, (-z - 72) / 48));
  const farRidges =
    farRangeFactor > 0
      ? farRangeFactor *
        (11.5 +
          14.5 * Math.pow(fbm2D(x * 0.022 + 3.1, z * 0.028 - 1.7, 4), 1.35) +
          5.5 * Math.sin(x * 0.045 + 0.8))
      : 0;

  h = Math.max(
    h,
    -1.6 +
      sugarloaf +
      sugarloafShoulder +
      urca +
      urcaWest +
      corcovado +
      corcovadoRidge +
      rightHill +
      rightSpur +
      cityShelf +
      niteroiHills +
      farRidges,
  );

  // Carve clean Guanabara Bay water basin between Sugarloaf, right shore, and Niterói
  const bayCarve =
    gaussianHill(x, z, 6, -24, 24, 18, 12.5, 2.2) +
    gaussianHill(x, z, -12, -38, 30, 16, 10.5, 2.2) +
    gaussianHill(x, z, 28, -32, 20, 15, 9.5, 2.2);
  h -= bayCarve * (1 - Math.min(1, sugarloaf / 6));

  // Add subtle natural granite ridge detail on land above water
  if (h > 0.25) {
    const landMask = Math.min(1, (h - 0.25) / 4);
    const detail = (fbm2D(x * 0.095 + 11.4, z * 0.095 + 4.2, 3) - 0.5) * 2.1;
    // Keep the Corcovado summit plateau flat enough for the statue plaza
    const summitDist = Math.hypot(x - 24, z - 36);
    const plateauFlatten = Math.max(0, 1 - summitDist / 4.2);
    h += detail * landMask * (1 - plateauFlatten * 0.85);
    if (plateauFlatten > 0.25) {
      h =
        h * (1 - plateauFlatten * 0.7) +
        RIO_LANDMARKS.corcovado.baseY * (plateauFlatten * 0.7);
    }
  }

  return h;
}

/**
 * Classifies active LOD tier from camera distance to the focal target.
 * - Tier 0 (Far / Panoramic): coarse silhouettes only, fine details culled
 * - Tier 1 (Mid Zoom): hillside residential blocks, trees, boats, cable car
 * - Tier 2 (Close Inspection): architectural windows, rooftop details, fine flora
 */
export function resolveRioLodTier(cameraDistance: number): RioLodTier {
  if (cameraDistance <= 36) return 2;
  if (cameraDistance <= 76) return 1;
  return 0;
}

/**
 * Generates spatially chunked city districts & hillside greenery so off-screen
 * or out-of-range chunks can be culled with zero GPU draw overhead.
 */
export function buildRioCityChunks(): RioCityChunk[] {
  let seed = 918273;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const zones: Array<{
    id: string;
    xMin: number;
    xMax: number;
    zMin: number;
    zMax: number;
    density: number;
    tallBias: number;
    treeDensity: number;
  }> = [
    // Right bayfront skyline (Botafogo / Flamengo high-rises visible in bottom-right of Image 1)
    {
      id: 'skyline-right',
      xMin: 34,
      xMax: 58,
      zMin: 18,
      zMax: 42,
      density: 72,
      tallBias: 1.85,
      treeDensity: 28,
    },
    // Center-left Botafogo / Urca coastal city blocks
    {
      id: 'botafogo-west',
      xMin: -54,
      xMax: -14,
      zMin: 12,
      zMax: 38,
      density: 115,
      tallBias: 0.95,
      treeDensity: 54,
    },
    // Mid-foreground lower slope neighborhood
    {
      id: 'flamengo-center',
      xMin: -14,
      xMax: 16,
      zMin: 18,
      zMax: 44,
      density: 92,
      tallBias: 1.05,
      treeDensity: 46,
    },
    // Far-left hillside settlements
    {
      id: 'urca-foothills',
      xMin: -72,
      xMax: -46,
      zMin: -4,
      zMax: 24,
      density: 64,
      tallBias: 0.72,
      treeDensity: 60,
    },
    // Corcovado forested slopes
    {
      id: 'corcovado-forest',
      xMin: 8,
      xMax: 40,
      zMin: 20,
      zMax: 48,
      density: 14,
      tallBias: 0.55,
      treeDensity: 85,
    },
    // Sugarloaf & Urca green foothills
    {
      id: 'sugarloaf-flora',
      xMin: -44,
      xMax: -12,
      zMin: -20,
      zMax: 10,
      density: 12,
      tallBias: 0.6,
      treeDensity: 75,
    },
  ];

  const chunks: RioCityChunk[] = [];

  for (const zone of zones) {
    const buildingsLod0: RioBuildingSpec[] = [];
    const buildingsLod1: RioBuildingSpec[] = [];
    const windowsLod2: RioBuildingSpec[] = [];
    const treesLod1: RioTreeSpec[] = [];

    for (let i = 0; i < zone.density; i += 1) {
      const bx = zone.xMin + rand() * (zone.xMax - zone.xMin);
      const bz = zone.zMin + rand() * (zone.zMax - zone.zMin);
      const by = evaluateRioElevation(bx, bz);
      // Only place buildings on habitable low/mid slopes above water & away from statue plaza
      if (by < 0.35 || by > 9.5) continue;
      if (Math.hypot(bx - 24, bz - 36) < 11.5) continue;
      if (Math.hypot(bx + 24, bz + 12) < 9.8) continue;

      const isTower = rand() < 0.24 * zone.tallBias;
      const w = isTower ? 1.1 + rand() * 1.2 : 0.75 + rand() * 0.95;
      const d = isTower ? 1.1 + rand() * 1.2 : 0.75 + rand() * 0.95;
      const h = isTower
        ? (2.6 + rand() * 5.2) * zone.tallBias
        : (0.85 + rand() * 1.85) * zone.tallBias;
      const rotY = (rand() - 0.5) * 0.45;
      const shade = 0.72 + rand() * 0.26;
      const spec: RioBuildingSpec = {
        x: bx,
        y: by - 0.35,
        z: bz,
        w,
        h,
        d,
        rotY,
        shade,
        hasSpire: isTower && rand() > 0.65,
      };

      // Major towers appear even at LOD 0 panorama; smaller neighborhood blocks appear at LOD 1+
      if (isTower || i % 3 === 0) {
        buildingsLod0.push(spec);
      } else {
        buildingsLod1.push(spec);
      }

      // Generate architectural window/balcony detail bands for LOD 2 close-up zoom!
      if (h > 1.7) {
        const floors = Math.min(6, Math.max(2, Math.floor(h / 0.85)));
        for (let f = 0; f < floors; f += 1) {
          windowsLod2.push({
            x: bx,
            y: by - 0.1 + (f + 0.55) * (h / (floors + 0.5)),
            z: bz,
            w: w * 1.03,
            h: 0.18,
            d: d * 1.03,
            rotY,
            shade: 0.14,
            hasSpire: false,
          });
        }
      }
    }

    for (let i = 0; i < zone.treeDensity; i += 1) {
      const tx = zone.xMin + rand() * (zone.xMax - zone.xMin);
      const tz = zone.zMin + rand() * (zone.zMax - zone.zMin);
      const ty = evaluateRioElevation(tx, tz);
      if (ty < 0.8 || ty > 19.5) continue;
      if (Math.hypot(tx - 24, tz - 36) < 4.5) continue;
      treesLod1.push({
        x: tx,
        y: ty - 0.1,
        z: tz,
        scale: 0.65 + rand() * 1.15,
      });
    }

    const centerX = (zone.xMin + zone.xMax) * 0.5;
    const centerZ = (zone.zMin + zone.zMax) * 0.5;
    const centerY = Math.max(1, evaluateRioElevation(centerX, centerZ));
    const radius =
      Math.hypot(zone.xMax - zone.xMin, zone.zMax - zone.zMin) * 0.55 + 8;

    chunks.push({
      id: zone.id,
      centerX,
      centerY,
      centerZ,
      radius,
      buildingsLod0,
      buildingsLod1,
      windowsLod2,
      treesLod1,
    });
  }

  return chunks;
}

export function buildRioBayBoats(): RioBoatSpec[] {
  let seed = 44109;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const boats: RioBoatSpec[] = [];

  // 1. Hero shoreline / lakeside sailboats anchored & gliding near Botafogo Cove & Urca bayfront
  const shorelineSeeds: Array<[number, number, number, number]> = [
    [-8.5, -5.5, 0.72, 1.05],
    [-4.2, -9.2, 0.48, 0.96],
    [2.4, -12.8, -0.35, 1.08],
    [8.8, -14.5, 0.85, 0.92],
    [-12.4, -16.2, 0.25, 0.98],
    [14.2, -18.4, -0.62, 0.88],
    [0.5, -20.5, 0.54, 1.02],
    [-6.8, -23.0, -0.18, 0.9],
    [11.5, -24.5, 0.36, 0.86],
    [19.2, -21.0, -0.45, 0.94],
  ];
  for (const [sx, sz, rotY, scale] of shorelineSeeds) {
    if (evaluateRioElevation(sx, sz) < -0.35) {
      boats.push({
        x: sx,
        z: sz,
        rotY,
        scale,
        phase: rand() * Math.PI * 2,
        heel: (rand() - 0.5) * 0.14,
        shoreCluster: true,
      });
    }
  }

  // 2. Open Guanabara Bay cruising fleet
  for (let i = 0; i < 42; i += 1) {
    const x = -28 + rand() * 64;
    const z = -44 + rand() * 44;
    if (evaluateRioElevation(x, z) > -0.4) continue;
    boats.push({
      x,
      z,
      rotY: rand() * Math.PI * 2,
      scale: 0.58 + rand() * 0.48,
      phase: rand() * Math.PI * 2,
      heel: (rand() - 0.5) * 0.18,
      shoreCluster: false,
    });
  }
  return boats;
}
